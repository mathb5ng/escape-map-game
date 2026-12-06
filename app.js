{
  const $ = (id) => document.getElementById(id);
  // 라운드 시작 시 보이는 지도: 서울. '전국 보기'로 한국 전체를 볼 수 있어요.
  const HOME = { lat: 37.545, lng: 126.99, level: 8 };
  const NATION = { lat: 36.3, lng: 127.8, level: 13 };

  // ---- 점수 계산 ----
  // 라운드당 최대 10,000점 = 지역 점수(최대 2,000, 수십 km 단위) + 동네 점수(최대 3,000, 몇 km 안에서 급감)
  //   + 정밀 보너스(최대 5,000, 100m마다 약 1/3로 감소). 20m 이내는 만점.
  const HINT_RATE = 0.4; // 힌트(매장 이름)를 보면 그 라운드 점수의 40%만
  const scoreFor = (km) => km <= 0.02 ? 10000 : Math.round(2000 * Math.exp(-km / 60) + 3000 * Math.exp(-km / 3) + 5000 * Math.exp(-km / 0.1));

  const haversine = (a, b) => {
    const R = 6371, r = Math.PI / 180;
    const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  const fmtKm = (km) => km < 1 ? Math.round(km * 1000) + ' m' : (km < 10 ? km.toFixed(2) : km.toFixed(1)) + ' km';
  const fmtN = (n) => n.toLocaleString('ko-KR');
  const shuffle = (a) => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const show = (id) => { for (const s of ['sStart', 'sGame', 'sFinal']) $(s).hidden = s !== id; window.scrollTo(0, 0); };

  // 이미지가 실제로 뜨는지 미리 확인
  const loadImg = (src, ms = 8000) => new Promise((res) => {
    const i = new Image(); let done = false;
    const end = (ok) => { if (!done) { done = true; res(ok); } };
    i.referrerPolicy = 'no-referrer';
    i.onload = () => end(i.naturalWidth > 0); i.onerror = () => end(false);
    // 큰 포스터는 늦게 뜰 수 있어서, 시간 초과는 '일단 통과'로 보고 실제 오류만 제외
    setTimeout(() => end(true), ms);
    i.src = src;
  });

  // 체인 구분: 매장 이름의 첫 단어 (예: '룸즈에이 강남점' → '룸즈에이')
  const chainOf = (store) => String(store).trim().split(/\s+/)[0].replace(/\d+호점?$/, '').toLowerCase();
  const normTheme = (name) => String(name).toLowerCase().replace(/[\s()\[\]:._\-!?]/g, '');

  // 포스터를 작게 줄여서 빨리 받기: 무료 이미지 변환 서비스(wsrv.nl)로 크기를 줄이고 webp로 받음.
  // 변환이 실패하면 원본 주소로 다시 시도.
  const small = (u, w) => 'https://wsrv.nl/?url=' + encodeURIComponent(u) + '&w=' + w + '&output=webp&q=80';
  const setPoster = (img, u, w, onFail) => {
    img.referrerPolicy = 'no-referrer';
    img.onerror = () => {
      if (img.dataset.fallback) { if (onFail) onFail(); return; }
      img.dataset.fallback = '1'; img.src = u;
    };
    img.src = small(u, w);
  };
  // 다음 라운드 포스터를 미리 받아두기
  const prefetch = (q) => { if (q) q.themes.forEach((t) => { const i = new Image(); i.referrerPolicy = 'no-referrer'; i.src = small(t.poster, 480); }); };

  // ---- 상태 ----
  let pool = [], rounds = 10, nick = '', mode = 'normal';
  const pools = {};
  let game = null; // { qs, i, total, log, guess, done }

  // ---- 시작 화면 ----
  // 한 판은 항상 10라운드
  try { $('nick').value = localStorage.getItem('nick') || ''; } catch (e) {}

  // ---- 난이도 (노멀: 평점 좋은 매장만 / 하드: 모든 매장) ----
  const MODE_FILE = { normal: 'data/questions.json', hard: 'data/questions_hard.json' };
  const MODE_NAME = { normal: '노멀', hard: '하드' };
  const modeSeg = $('modeSeg');
  function loadPool() {
    $('startBtn').disabled = true; $('startBtn').textContent = '문제 불러오는 중…';
    const m = mode;
    const p = pools[m] || (pools[m] = fetch(MODE_FILE[m], { cache: 'no-cache' }).then((r) => r.json())
      .then((qs) => qs.filter((q) => q && Array.isArray(q.themes) && q.themes.length && isFinite(q.lat) && isFinite(q.lng))));
    p.then((qs) => {
      if (m !== mode) return;
      pool = qs;
      $('startBtn').disabled = pool.length === 0;
      $('startBtn').textContent = pool.length ? MODE_NAME[m] + ' 모드 시작' : '문제가 없어요';
      $('poolNote').textContent = MODE_NAME[m] + ' 모드 · 10라운드 · 매장 ' + fmtN(pool.length) + '곳 · 테마 ' + fmtN(pool.reduce((a, q) => a + q.themes.length, 0)) + '개';
    }).catch(() => { delete pools[m]; $('startBtn').textContent = '문제를 불러오지 못했어요'; });
  }
  const setMode = (m) => {
    mode = m;
    for (const b of modeSeg.querySelectorAll('button')) b.setAttribute('aria-checked', String(b.dataset.mode === m));
    try { localStorage.setItem('mode', m); } catch (e) {}
    loadPool();
  };
  modeSeg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setMode(b.dataset.mode); });
  let savedMode = 'normal'; try { savedMode = localStorage.getItem('mode') === 'hard' ? 'hard' : 'normal'; } catch (e) {}
  setMode(savedMode);

  $('startForm').addEventListener('submit', (e) => { e.preventDefault(); startGame(); });
  $('againBtn').addEventListener('click', () => startGame());
  $('rankForm').addEventListener('submit', submitRank);
  $('homeBtn').addEventListener('click', () => show('sStart'));

  async function startGame() {
    nick = $('nick').value.trim().slice(0, 12);
    if (!nick) { $('poolNote').textContent = '닉네임을 먼저 적어 주세요. 랭킹에 자동 등록돼요.'; $('nick').focus(); return; }
    try { localStorage.setItem('nick', nick); } catch (e) {}
    $('startBtn').disabled = true; $('startBtn').textContent = '포스터 확인 중…';
    // 포스터가 뜨는 문제만 골라 라운드 수만큼 준비
    const picked = [];
    // 여러 매장을 동시에 확인해서 시작 대기 시간을 줄임
    const cand = shuffle(pool);
    const usedChains = new Set(), usedThemes = new Set();
    const check = async (q) => {
      const ok = await Promise.all(q.themes.map(async (t) => (await loadImg(small(t.poster, 480), 5000)) || loadImg(t.poster, 5000)));
      const themes = q.themes.filter((t, k) => ok[k]);
      return themes.length ? Object.assign({}, q, { themes }) : null;
    };
    for (let i = 0; i < cand.length && picked.length < rounds; ) {
      const batch = cand.slice(i, i + rounds - picked.length + 2); i += batch.length;
      for (const r of await Promise.all(batch.map(check))) {
        if (!r || picked.length >= rounds) continue;
        // 같은 체인(매장 이름 첫 단어)이나 같은 테마가 이미 나왔으면 건너뜀: 체인점끼리 포스터가 겹치는 경우 방지
        const chain = chainOf(r.store);
        const names = r.themes.map((t) => normTheme(t.name));
        if (usedChains.has(chain) || names.some((n) => usedThemes.has(n))) continue;
        usedChains.add(chain); names.forEach((n) => usedThemes.add(n));
        picked.push(r);
      }
    }
    $('startBtn').disabled = false; $('startBtn').textContent = MODE_NAME[mode] + ' 모드 시작';
    if (!picked.length) { $('poolNote').textContent = '포스터를 불러올 수 있는 문제가 없어요. 잠시 뒤 다시 시도해 주세요.'; return; }
    game = { qs: picked, i: 0, total: 0, log: [] };
    show('sGame');
    await ensureMap();
    startRound();
  }

  // ---- 카카오 지도 ----
  let K, map, guessOv, answerOv, line, mapReady;
  const pinHtml = (fill, ink, label) =>
    '<div class="pin"><span class="tag" style="background:' + fill + ';color:' + ink + '">' + label + '</span>' +
    '<svg viewBox="0 0 24 32" width="30" height="40" aria-hidden="true"><path d="M12 31s10-9.2 10-18A10 10 0 0 0 2 13c0 8.8 10 18 10 18z" fill="' + fill + '" stroke="' + ink + '" stroke-width="1.4"/><circle cx="12" cy="13" r="3.6" fill="' + ink + '"/></svg></div>';

  function ensureMap() {
    if (mapReady) return mapReady;
    mapReady = new Promise((resolve) => {
      const fail = () => { $('mapErr').style.display = 'flex'; resolve(); };
      const s = document.createElement('script');
      s.src = 'https://dapi.kakao.com/v2/maps/sdk.js?autoload=false&appkey=' + encodeURIComponent(KAKAO_JS_KEY);
      s.onerror = fail;
      s.onload = () => {
        try {
          kakao.maps.load(() => {
            K = kakao.maps;
            map = new K.Map($('map'), { center: new K.LatLng(HOME.lat, HOME.lng), level: HOME.level });
            map.setMaxLevel(13);
            map.addControl(new K.ZoomControl(), K.ControlPosition.RIGHT);
            guessOv = new K.CustomOverlay({ content: pinHtml('#F2A93B', '#1A1206', '내 핀'), yAnchor: 1, zIndex: 3 });
            answerOv = new K.CustomOverlay({ content: pinHtml('#2F6FE0', '#FFFFFF', '정답 매장'), yAnchor: 1, zIndex: 4 });
            line = new K.Polyline({ strokeWeight: 3, strokeColor: '#0F1720', strokeOpacity: 0.9, strokeStyle: 'dash' });
            K.event.addListener(map, 'click', onMapClick);
            $('tRoad').onclick = () => setType(false);
            $('tSky').onclick = () => setType(true);
            $('vSeoul').onclick = () => { map.setLevel(HOME.level); map.setCenter(new K.LatLng(HOME.lat, HOME.lng)); };
            $('vNation').onclick = () => { map.setLevel(NATION.level); map.setCenter(new K.LatLng(NATION.lat, NATION.lng)); };
            resolve();
          });
        } catch (e) { fail(); }
      };
      document.head.appendChild(s);
    });
    return mapReady;
  }
  function setType(sky) {
    if (!map) return;
    map.setMapTypeId(sky ? K.MapTypeId.HYBRID : K.MapTypeId.ROADMAP);
    $('tSky').classList.toggle('on', sky); $('tRoad').classList.toggle('on', !sky);
  }

  // ---- 라운드 ----
  function startRound() {
    const q = game.qs[game.i];
    game.guess = null; game.done = false;
    $('gRound').innerHTML = (game.i + 1) + ' <i>/ ' + game.qs.length + '</i>';
    $('gTotal').textContent = fmtN(game.total);
    game.hint = false;
    renderGallery(q);
    prefetch(game.qs[game.i + 1]);
    $('hintBtn').hidden = false; $('hintBtn').disabled = false;
    $('gHintShown').hidden = true;
    $('gHint').hidden = false; $('gAnswer').hidden = true; $('scoreBox').hidden = true;
    $('gStatus').textContent = '아직 핀을 찍지 않았어요';
    $('submitBtn').hidden = false; $('submitBtn').disabled = true; $('nextBtn').hidden = true;
    if (map) {
      guessOv.setMap(null); answerOv.setMap(null); line.setMap(null);
      map.relayout();
      map.setLevel(HOME.level); map.setCenter(new K.LatLng(HOME.lat, HOME.lng));
    }
  }

  function onMapClick(e) {
    if (!game || game.done) return;
    game.guess = e.latLng;
    guessOv.setPosition(e.latLng); guessOv.setMap(map);
    $('gStatus').textContent = '핀을 찍었어요. 다른 곳을 누르면 옮겨져요';
    $('submitBtn').disabled = false;
  }

  // ---- 포스터 갤러리 & 크게 보기 ----
  let lbList = [], lbAt = 0;
  function renderGallery(q) {
    const g = $('gGallery'); g.textContent = '';
    g.classList.toggle('one', q.themes.length === 1);
    $('gCount').textContent = q.themes.length + '개';
    q.themes.forEach((t, k) => {
      const b = document.createElement('button');
      b.type = 'button'; b.setAttribute('aria-label', (k + 1) + '번째 포스터 크게 보기');
      const im = document.createElement('img');
      im.alt = '방탈출 테마 포스터 ' + (k + 1); im.decoding = 'async';
      setPoster(im, t.poster, 480, () => { b.remove(); $('gCount').textContent = g.children.length + '개'; });
      b.appendChild(im);
      b.addEventListener('click', () => openLb(q.themes.map((x) => x.poster), k));
      g.appendChild(b);
    });
  }
  function openLb(list, k) { lbList = list; lbAt = k; drawLb(); $('lb').hidden = false; $('lbClose').focus(); }
  function drawLb() {
    const li = $('lbImg'); delete li.dataset.fallback; setPoster(li, lbList[lbAt], 1400);
    $('lbPos').textContent = (lbAt + 1) + ' / ' + lbList.length;
    $('lbPrev').disabled = $('lbNext').disabled = lbList.length < 2;
  }
  const lbMove = (d) => { lbAt = (lbAt + d + lbList.length) % lbList.length; drawLb(); };
  $('lbPrev').addEventListener('click', () => lbMove(-1));
  $('lbNext').addEventListener('click', () => lbMove(1));
  $('lbClose').addEventListener('click', () => { $('lb').hidden = true; });
  $('lb').addEventListener('click', (e) => { if (e.target === $('lb')) $('lb').hidden = true; });
  $('lb').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('lb').hidden = true;
    else if (e.key === 'ArrowLeft') lbMove(-1);
    else if (e.key === 'ArrowRight') lbMove(1);
  });

  // ---- 힌트 ----
  $('hintBtn').addEventListener('click', () => {
    if (!game || game.done || game.hint) return;
    game.hint = true;
    $('hStore').textContent = game.qs[game.i].store;
    $('gHintShown').hidden = false;
    $('hintBtn').hidden = true;
  });

  $('submitBtn').addEventListener('click', () => { if (game && game.guess) reveal(false); });

  // 정답 공개 (timeout: 시간이 다 돼서 자동 제출)
  function reveal(timeout) {
    if (!game || game.done) return;
    game.done = true;
    const q = game.qs[game.i];
    const g = game.guess, a = new K.LatLng(q.lat, q.lng);
    const km = g ? haversine({ lat: g.getLat(), lng: g.getLng() }, q) : null;
    const pts = g ? Math.round(scoreFor(km) * (game.hint ? HINT_RATE : 1)) : 0;
    game.total += pts;
    game.log.push({ q, km, pts, hint: game.hint });
    answerOv.setPosition(a); answerOv.setMap(map);
    if (g) {
      line.setPath([g, a]); line.setMap(map);
      const b = new K.LatLngBounds(); b.extend(g); b.extend(a);
      map.setBounds(b, 90, 70, 70, 70);
    } else {
      map.setLevel(7); map.setCenter(a);
    }
    $('rDist').textContent = g ? fmtKm(km) : '핀 없음';
    $('rScore').textContent = '+' + fmtN(pts) + (game.hint ? ' (힌트)' : '');
    $('scoreBox').hidden = false;
    $('gTotal').textContent = fmtN(game.total);
    $('aStore').textContent = q.store;
    $('aRegion').textContent = (q.region ? q.region + ' · ' : '') + '테마 ' + q.themes.length + '개';
    $('gHint').hidden = true; $('gAnswer').hidden = false;
    $('hintBtn').hidden = true; $('gHintShown').hidden = true;
    $('gStatus').textContent = timeout ? (g ? '시간 종료! 찍어둔 핀으로 제출했어요' : '시간 종료! 핀을 찍지 않아 0점이에요') : '정답 매장을 확인하세요';
    $('submitBtn').hidden = true; $('nextBtn').hidden = false;
    $('nextBtn').textContent = game.i + 1 < game.qs.length ? '다음 라운드' : '최종 결과 보기';
    $('nextBtn').focus();
  }

  $('nextBtn').addEventListener('click', () => {
    game.i++;
    if (game.i < game.qs.length) startRound(); else finish();
  });

  // ---- 최종 결과 ----
  function finish() {
    $('fTotal').textContent = fmtN(game.total);
    game.mode = mode;
    $('fNick').textContent = (nick ? nick + ' · ' : '') + MODE_NAME[mode] + ' 모드 · ' + game.qs.length + '라운드';
    const rows = $('fRows'); rows.textContent = '';
    game.log.forEach((r, i) => {
      const tr = document.createElement('tr');
      const td = (txt, cls) => { const c = document.createElement('td'); if (cls) c.className = cls; c.textContent = txt; tr.appendChild(c); return c; };
      td(String(i + 1));
      const c = td(r.q.store); const sm = document.createElement('small'); sm.textContent = (r.q.region ? r.q.region + ' · ' : '') + '테마 ' + r.q.themes.length + '개' + (r.hint ? ' · 힌트 사용' : ''); c.appendChild(sm);
      td(r.km == null ? '시간 초과' : fmtKm(r.km), 'num'); td(fmtN(r.pts), 'num');
      rows.appendChild(tr);
    });
    show('sFinal');
    setupRank();
  }

  // ---- 랭킹 (Firebase Firestore, 난이도·라운드 수별로 따로) ----
  const RANK_ON = typeof FIREBASE !== 'undefined' && FIREBASE && FIREBASE.projectId && !/YOUR_/.test(FIREBASE.projectId);
  const fsBase = () => 'https://firestore.googleapis.com/v1/projects/' + FIREBASE.projectId + '/databases/(default)/documents';
  const rankCol = (g) => 'rank_' + g.mode + '_10';
  let rankSent = false;
  function setupRank() {
    rankSent = false;
    $('rankTitle').textContent = '랭킹 · ' + MODE_NAME[game.mode] + ' 모드';
    $('rankNick').value = nick;
    $('rankMsg').textContent = '';
    if (RANK_ON && game.qs.length !== 10) { $('rankForm').hidden = true; $('rankMsg').textContent = '이번 판은 10라운드를 다 채우지 못해 랭킹에 등록할 수 없어요.'; loadRank(); return; }
    if (!RANK_ON) { $('rankForm').hidden = true; $('rankMsg').textContent = '랭킹 서버가 아직 연결되지 않았어요.'; $('rankList').textContent = ''; return; }
    $('rankBtn').disabled = false;
    if (nick) { $('rankForm').hidden = true; $('rankMsg').textContent = '랭킹에 등록하는 중…'; submitRank(); return; }
    $('rankForm').hidden = false;
    loadRank();
  }
  async function fetchRank(m) {
    const r = await fetch(fsBase() + ':runQuery?key=' + FIREBASE.apiKey, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ structuredQuery: { from: [{ collectionId: 'rank_' + m + '_10' }], orderBy: [{ field: { fieldPath: 'score' }, direction: 'DESCENDING' }], limit: 20 } })
    });
    if (!r.ok) throw new Error(r.status);
    return (await r.json()).filter((x) => x.document).map((x) => ({
      id: x.document.name.split('/').pop(), nick: x.document.fields.nick.stringValue, score: +x.document.fields.score.integerValue
    }));
  }
  function renderRank(list, rows, myId) {
    list.textContent = '';
    rows.forEach((row, i) => {
      const li = document.createElement('li'); if (row.id === myId) li.className = 'me';
      const a = document.createElement('span'); a.className = 'rk'; a.textContent = i + 1;
      const b = document.createElement('span'); b.className = 'nm'; b.textContent = row.nick;
      const c = document.createElement('span'); c.className = 'sc'; c.textContent = fmtN(row.score);
      li.append(a, b, c); list.appendChild(li);
    });
  }
  async function loadRank(myId) {
    const list = $('rankList'); list.textContent = '';
    try {
      const rows = await fetchRank(game.mode);
      if (!rows.length) { $('rankMsg').textContent = '아직 등록된 기록이 없어요. 첫 번째로 등록해 보세요!'; return; }
      renderRank(list, rows, myId);
    } catch (e) { $('rankMsg').textContent = '랭킹을 불러오지 못했어요.'; }
  }

  // ---- 첫 화면 랭킹 보기 ----
  let viewMode = 'normal', viewReq = 0;
  async function showRankView(m) {
    viewMode = m; const req = ++viewReq;
    $('rvSeg').querySelectorAll('button').forEach((b) => b.setAttribute('aria-checked', b.dataset.mode === m));
    const list = $('rvList'), msg = $('rvMsg'); list.textContent = '';
    if (!RANK_ON) { msg.textContent = '랭킹 서버가 아직 연결되지 않았어요.'; return; }
    msg.textContent = '불러오는 중…';
    try {
      const rows = await fetchRank(m);
      if (req !== viewReq) return;
      msg.textContent = rows.length ? '' : '아직 등록된 기록이 없어요.';
      renderRank(list, rows);
    } catch (e) { if (req === viewReq) msg.textContent = '랭킹을 불러오지 못했어요.'; }
  }
  $('rankViewBtn').addEventListener('click', () => { $('rv').hidden = false; showRankView(mode); });
  $('rvSeg').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => showRankView(b.dataset.mode)));
  $('rvClose').addEventListener('click', () => { $('rv').hidden = true; });
  $('rv').addEventListener('click', (e) => { if (e.target === $('rv')) $('rv').hidden = true; });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('rv').hidden) $('rv').hidden = true; });

  async function submitRank(e) {
    if (e) e.preventDefault();
    if (!RANK_ON || rankSent || !game) return;
    const name = $('rankNick').value.trim().slice(0, 12);
    if (!name) { $('rankMsg').textContent = '닉네임을 입력해 주세요.'; $('rankNick').focus(); return; }
    $('rankBtn').disabled = true;
    try {
      const r = await fetch(fsBase() + '/' + rankCol(game) + '?key=' + FIREBASE.apiKey, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: { nick: { stringValue: name }, score: { integerValue: String(game.total) }, rounds: { integerValue: String(game.qs.length) }, ts: { timestampValue: new Date().toISOString() } } })
      });
      if (!r.ok) throw new Error(r.status);
      const doc = await r.json();
      rankSent = true; nick = name; try { localStorage.setItem('nick', name); } catch (er) {}
      $('rankMsg').textContent = '“' + name + '” 이름으로 랭킹에 등록했어요!'; $('rankForm').hidden = true;
      loadRank(doc.name.split('/').pop());
    } catch (er) { $('rankBtn').disabled = false; $('rankForm').hidden = false; $('rankMsg').textContent = '자동 등록에 실패했어요. 아래 버튼으로 다시 시도해 주세요.'; loadRank(); }
  }
}
