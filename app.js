{
  const $ = (id) => document.getElementById(id);
  const HOME = { lat: 36.3, lng: 127.8, level: 13 };

  // ---- 점수 계산 ----
  // 라운드당 최대 5,000점 = 지역 점수(최대 2,000, 수십 km 단위) + 정밀 점수(최대 3,000, 몇 km 안에서 급감)
  // 50m 이내는 만점. 시간 안에 핀을 찍지 않으면 0점.
  const ROUND_SECONDS = 60;
  const scoreFor = (km) => km <= 0.05 ? 5000 : Math.round(2000 * Math.exp(-km / 60) + 3000 * Math.exp(-km / 3));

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
    setTimeout(() => end(false), ms);
    i.src = src;
  });

  // ---- 상태 ----
  let pool = [], rounds = 10, nick = '';
  let game = null; // { qs, i, total, log, guess, done }

  // ---- 시작 화면 ----
  const seg = $('roundSeg');
  const setRounds = (n) => {
    rounds = n;
    for (const b of seg.querySelectorAll('button')) b.setAttribute('aria-checked', String(+b.dataset.n === n));
  };
  seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setRounds(+b.dataset.n); });
  setRounds(10);
  try { $('nick').value = localStorage.getItem('nick') || ''; } catch (e) {}

  fetch('data/questions.json', { cache: 'no-cache' })
    .then((r) => r.json())
    .then((qs) => {
      pool = qs.filter((q) => q && q.poster && isFinite(q.lat) && isFinite(q.lng));
      $('startBtn').disabled = pool.length === 0;
      $('startBtn').textContent = pool.length ? '게임 시작' : '문제가 없어요';
      $('poolNote').textContent = '현재 문제 ' + fmtN(pool.length) + '개' + (pool.length < 15 ? ' · 문제가 라운드 수보다 적으면 있는 만큼만 출제돼요' : '');
    })
    .catch(() => { $('startBtn').textContent = '문제를 불러오지 못했어요'; });

  $('startForm').addEventListener('submit', (e) => { e.preventDefault(); startGame(); });
  $('againBtn').addEventListener('click', () => startGame());
  $('homeBtn').addEventListener('click', () => { stopTimer(); show('sStart'); });

  async function startGame() {
    nick = $('nick').value.trim();
    try { localStorage.setItem('nick', nick); } catch (e) {}
    $('startBtn').disabled = true; $('startBtn').textContent = '포스터 확인 중…';
    // 포스터가 뜨는 문제만 골라 라운드 수만큼 준비
    const picked = [];
    for (const q of shuffle(pool)) {
      if (picked.length >= rounds) break;
      if (await loadImg(q.poster)) picked.push(q);
    }
    $('startBtn').disabled = false; $('startBtn').textContent = '게임 시작';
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
  let timer = null;
  const stopTimer = () => { if (timer) { clearInterval(timer); timer = null; } };
  const drawTime = (s) => {
    $('gTime').textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    $('gTimeBox').classList.toggle('warn', s <= 10);
  };
  function startTimer() {
    stopTimer();
    const end = Date.now() + ROUND_SECONDS * 1000;
    drawTime(ROUND_SECONDS);
    timer = setInterval(() => {
      const left = Math.max(0, Math.ceil((end - Date.now()) / 1000));
      drawTime(left);
      if (left <= 0) { stopTimer(); reveal(true); }
    }, 250);
  }

  function startRound() {
    const q = game.qs[game.i];
    game.guess = null; game.done = false;
    startTimer();
    $('gRound').innerHTML = (game.i + 1) + ' <i>/ ' + game.qs.length + '</i>';
    $('gTotal').textContent = fmtN(game.total);
    $('gPoster').src = q.poster;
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

  $('submitBtn').addEventListener('click', () => { if (game && game.guess) reveal(false); });

  // 정답 공개 (timeout: 시간이 다 돼서 자동 제출)
  function reveal(timeout) {
    if (!game || game.done) return;
    game.done = true;
    stopTimer();
    const q = game.qs[game.i];
    const g = game.guess, a = new K.LatLng(q.lat, q.lng);
    const km = g ? haversine({ lat: g.getLat(), lng: g.getLng() }, q) : null;
    const pts = g ? scoreFor(km) : 0;
    game.total += pts;
    game.log.push({ q, km, pts });
    answerOv.setPosition(a); answerOv.setMap(map);
    if (g) {
      line.setPath([g, a]); line.setMap(map);
      const b = new K.LatLngBounds(); b.extend(g); b.extend(a);
      map.setBounds(b, 90, 70, 70, 70);
    } else {
      map.setLevel(7); map.setCenter(a);
    }
    $('rDist').textContent = g ? fmtKm(km) : '핀 없음';
    $('rScore').textContent = '+' + fmtN(pts);
    $('scoreBox').hidden = false;
    $('gTotal').textContent = fmtN(game.total);
    $('aTheme').textContent = q.theme;
    $('aStore').textContent = q.store + (q.region ? ' · ' + q.region : '');
    $('gHint').hidden = true; $('gAnswer').hidden = false;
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
    $('fNick').textContent = (nick ? nick + ' · ' : '') + game.qs.length + '라운드';
    const rows = $('fRows'); rows.textContent = '';
    game.log.forEach((r, i) => {
      const tr = document.createElement('tr');
      const td = (txt, cls) => { const c = document.createElement('td'); if (cls) c.className = cls; c.textContent = txt; tr.appendChild(c); return c; };
      td(String(i + 1));
      const c = td(r.q.theme); const sm = document.createElement('small'); sm.textContent = r.q.store + (r.q.region ? ' · ' + r.q.region : ''); c.appendChild(sm);
      td(r.km == null ? '시간 초과' : fmtKm(r.km), 'num'); td(fmtN(r.pts), 'num');
      rows.appendChild(tr);
    });
    show('sFinal');
  }
}
