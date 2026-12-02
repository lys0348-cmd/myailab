// 길안내 모드 (2026-12-02): 검색한 병원까지 앱을 바꾸지 않고 이 화면 안에서 내비게이션처럼 안내한다.
// - 경로·분기점 안내는 서버 /api/route(네이버 길찾기)를 그대로 쓴다. 검색 때 받은 경로는 서버가 5분 동안 저장해 두어 다시 부르지 않는다.
// - 실제 위치: 기기 GPS(watchPosition)로 따라가고, 경로에서 50m 넘게 벗어나면 현재 위치에서 경로를 다시 찾는다.
// - 시연 주행: 주소로 출발지를 정했거나 '시연'을 누르면 경로를 따라 2배속으로 가상 주행한다 (발표·시연용).
// - 화면은 실제 내비처럼 진행 방향이 위로 오게 돌리고 비스듬히 기울여 보여 준다 (네이버 지도 GL: tilt·rotation, 2026-12-02).
//   GL을 못 쓰는 기기(그래픽 가속이 꺼진 PC 등)에서는 네이버 지도가 평면 지도로 그리므로, 지도 칸 자체를 CSS로 기울이고 돌려
//   같은 내비 화면처럼 보이게 한다 (2026-12-03, PC에서 지도가 평면·구급차 방향 고정으로 보이던 문제).
// - 안내는 참고용이다. 운전 중 조작하지 않도록 화면에 알리고, 실제 교통 상황·통제는 반영하지 못한다.
window.medinaviNav = (() => {
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[ch]);
  const SIM_SPEED = 25;        // 시연 주행 속도 (m/초, 약 시속 90km)
  const SIM_SPEEDUP = 2;       // 시연은 2배속으로 보여 준다 (4배속은 너무 빨라 2026-12-02 조정)
  const SIM_TICK = 100;        // 시연 화면 갱신 간격(ms) — 짧을수록 부드럽게 움직인다
  const TILT = 55;             // 지도 기울기(도). 0이면 위에서 내려다보는 평면
  const ZOOM = 17.5;
  const FLAT_TILT = 48;        // 평면 지도(GL 없음)를 CSS로 기울이는 각도(도)
  const OFF_ROUTE_M = 50;      // 경로에서 이만큼 벗어나면 이탈로 본다
  const ARRIVE_M = 30;         // 목적지까지 이 안쪽이면 도착
  let nav = null;              // 진행 중인 안내 상태
  let box = null;              // 화면 요소

  // ---- 거리 계산 ----------------------------------------------------------
  const R = 6371000;
  const rad = degree => degree * Math.PI / 180;
  function meters(a, b) {
    const dLat = rad(b[1] - a[1]), dLon = rad(b[0] - a[0]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[1])) * Math.cos(rad(b[1])) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  function bearing(a, b) {
    const y = Math.sin(rad(b[0] - a[0])) * Math.cos(rad(b[1]));
    const x = Math.cos(rad(a[1])) * Math.sin(rad(b[1])) - Math.sin(rad(a[1])) * Math.cos(rad(b[1])) * Math.cos(rad(b[0] - a[0]));
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }
  // 점 p를 선분 a-b 위에 내렸을 때의 비율(0~1)과 거리. 짧은 구간이라 평면으로 계산한다.
  function onSegment(p, a, b) {
    const k = Math.cos(rad(p[1]));
    const ax = (a[0] - p[0]) * k, ay = a[1] - p[1], bx = (b[0] - p[0]) * k, by = b[1] - p[1];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    const point = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    return {t, point, off: meters(p, point)};
  }

  // ---- 분기점 안내 모양 -------------------------------------------------------
  // 네이버 길찾기 guide.type 코드 → 화살표 각도(위가 0°, 오른쪽 +)와 짧은 말. 시계 방향 안내는 시각을 각도로 바꾼다.
  const clock = hour => (hour <= 6 ? hour * 30 : (hour - 12) * 30);
  function turnOf(type) {
    const simple = {1: [0, "직진"], 2: [-90, "좌회전"], 3: [90, "우회전"], 4: [-45, "왼쪽 방향"], 5: [45, "오른쪽 방향"], 6: ["u", "유턴"], 8: [-90, "비보호 좌회전"],
                    41: [-45, "왼쪽 도로 진입"], 42: [45, "오른쪽 도로 진입"], 81: [-30, "왼쪽 합류"], 82: [30, "오른쪽 합류"], 87: ["flag", "경유지"], 88: ["flag", "목적지"]};
    if (simple[type]) return {angle: simple[type][0], word: simple[type][1]};
    if (type >= 11 && type <= 16) { const hour = [8, 9, 11, 1, 3, 4][type - 11]; return {angle: clock(hour), word: hour + "시 방향"}; }
    const rotary = type >= 91 ? type - 70 : type;   // 회전 교차로(91~104)는 로터리(21~34)와 같은 모양
    if (rotary >= 21 && rotary <= 34) {
      if (rotary === 21 || rotary === 28) return {angle: 0, word: "회전교차로 직진"};
      if (rotary === 22 || rotary === 34) return {angle: "u", word: "회전교차로 유턴"};
      const hour = rotary <= 27 ? rotary - 16 : rotary - 28;
      return {angle: clock(hour), word: "회전교차로 " + hour + "시 방향"};
    }
    if ((type >= 57 && type <= 65) || type === 76 || type === 78) return {angle: -30, word: "왼쪽 길"};
    if ((type >= 66 && type <= 74) || type === 77 || type === 79) return {angle: 30, word: "오른쪽 길"};
    return {angle: 0, word: type >= 121 ? "톨게이트" : "직진"};
  }
  function arrowSvg(angle) {
    if (angle === "flag") return '<svg viewBox="0 0 24 24" class="nav-ico"><path d="M6 21V4h11l-2 4 2 4H6"/></svg>';
    if (angle === "u") return '<svg viewBox="0 0 24 24" class="nav-ico"><path d="M8 20V9a4 4 0 0 1 8 0v6"/><path d="m12 12 4 4 4-4"/></svg>';
    return '<svg viewBox="0 0 24 24" class="nav-ico" style="transform:rotate(' + angle + 'deg)"><path d="M12 21V4"/><path d="m5 11 7-7 7 7"/></svg>';
  }
  // 내 위치 = 위에서 본 구급차 (앞이 위쪽). 앞유리·경광등(빨강·파랑)·지붕 십자·옆 띠.
  const AMBULANCE = '<svg class="nav-me" viewBox="0 0 44 72" aria-label="구급차">' +
    '<rect x="6" y="4" width="32" height="64" rx="8" fill="#fff" stroke="#9aa3ab" stroke-width="1.5"/>' +
    '<path d="M9 16q13-9 26 0v4H9z" fill="#1e3a5f"/>' +
    '<rect x="10" y="23" width="12" height="5" rx="2" fill="#e02424"/><rect x="22" y="23" width="12" height="5" rx="2" fill="#1f6fd1"/>' +
    '<path d="M19 36h6v6h6v6h-6v6h-6v-6h-6v-6h6z" fill="#e02424"/>' +
    '<rect x="6" y="60" width="32" height="3" fill="#ff8c1a"/><rect x="9" y="64" width="26" height="2" rx="1" fill="#c9ced6"/></svg>';
  const distText = m => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + "km" : Math.max(0, Math.round(m / 10) * 10) + "m");

  // ---- 화면 ----------------------------------------------------------------
  function build() {
    if (box) return;
    document.head.insertAdjacentHTML("beforeend", "<style>" +
      "#nav-mode{position:fixed;inset:0;z-index:9000;display:flex;flex-direction:column;background:#0b2a5b;font-family:inherit}" +
      "#nav-mode[hidden]{display:none}" +
      // 안내 표시: 지도 왼쪽 위에 떠 있는 카드 (2026-12-02 요청)
      "#nav-turn{position:absolute;left:12px;top:max(12px,env(safe-area-inset-top));z-index:6;max-width:min(70%,330px);display:flex;align-items:center;gap:12px;" +
        "padding:12px 14px;border-radius:14px;color:#fff;background:#0b2a5bf2;box-shadow:0 4px 14px #0005}" +
      "#nav-turn .nav-ico{width:48px;height:48px;flex:none;fill:none;stroke:#fff;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}" +
      "#nav-dist{font-size:26px;font-weight:800;line-height:1.1}#nav-text{font-size:14px;opacity:.92;margin-top:2px;line-height:1.35}" +
      "#nav-then{font-size:12px;opacity:.75;margin-top:4px}#nav-then:empty{display:none}" +
      // 좌·우회전이 300m 안이면 화면 가운데에 남은 거리를 깜빡이며 크게 보여 준다
      "#nav-center{position:absolute;left:50%;top:38%;z-index:6;transform:translate(-50%,-50%);display:flex;align-items:center;gap:10px;" +
        "padding:12px 20px;border-radius:18px;background:#0b2a5bdd;color:#fff;box-shadow:0 6px 20px #0006;animation:nav-blink 1s ease-in-out infinite;pointer-events:none}" +
      "#nav-center[hidden]{display:none}#nav-center .nav-ico{width:44px;height:44px;fill:none;stroke:#fff;stroke-width:2.8;stroke-linecap:round;stroke-linejoin:round}" +
      "#nav-center b{font-size:40px;font-weight:800;line-height:1}" +
      "@keyframes nav-blink{0%,100%{opacity:1}50%{opacity:.25}}" +
      "#nav-map{flex:1;min-height:0;position:relative;overflow:hidden;background:#e8ecef}" +
      // 네이버 지도가 지도 칸에 position:relative를 덧씌워 inset만으로는 높이가 0이 된다 → 너비·높이를 직접 준다 (2026-12-02)
      // 지도 칸을 아래로 50% 더 길게 두어, 지도 가운데(구급차 위치)가 화면 아래쪽 3/4 지점에 오게 한다 (실제 내비처럼 앞쪽을 넓게).
      // 구급차를 화면 아래로 약 1cm(38px) 더 내리려고 지도 칸을 그만큼(×2) 더 길게 둔다 (2026-12-02 요청).
      "#nav-map-inner{position:absolute;left:0;top:0;width:100%;height:calc(150% + 76px)}" +
      // 평면 지도 대체 화면: 지도 칸을 크게 만들어 구급차 지점(화면 아래 3/4)에 중심을 두고, 원근을 주어 기울이고 돌린다.
      "#nav-map.flat3d{perspective:820px;perspective-origin:50% 40%;background:linear-gradient(#dfe6ee,#e8ecef 40%)}" +
      "#nav-map.flat3d #nav-map-inner{left:50%;top:calc(75% + 38px);width:var(--nav-s,2400px);height:var(--nav-s,2400px);transform-origin:50% 50%;transition:transform .2s linear}" +
      "#nav-follow{position:absolute;right:12px;bottom:64px;z-index:5;border:0;border-radius:22px;padding:10px 14px;background:#0e6e80;color:#fff;font-weight:700;box-shadow:0 2px 8px #0004}" +
      "#nav-banner{position:absolute;left:12px;right:12px;bottom:12px;margin:0;z-index:5;padding:10px 12px;border-radius:10px;background:#fff7e6;color:#8a4b00;font-size:14px;font-weight:700;box-shadow:0 2px 8px #0002}" +
      "#nav-sheet{background:#fff;padding:12px 16px;padding-bottom:max(12px,env(safe-area-inset-bottom));box-shadow:0 -2px 10px #0002}" +
      "#nav-name{font-size:17px;font-weight:800;color:#0b2a5b}#nav-stats{display:flex;gap:16px;margin:6px 0 10px;font-size:14px;color:#374151}#nav-stats b{font-size:20px;color:#111827;margin-right:2px}" +
      "#nav-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}#nav-actions .btn{min-height:46px;white-space:nowrap;font-size:14px;padding:0 6px;justify-content:center}#nav-actions #nav-call[hidden]{display:none}" +
      "#nav-safety{margin:8px 0 0;font-size:12px;color:#6b7280}" +
      ".nav-me{width:44px;height:72px;transform-origin:50% 50%;filter:drop-shadow(0 3px 3px #0004)}" +
      "</style>");
    document.body.insertAdjacentHTML("beforeend",
      '<section id="nav-mode" hidden role="dialog" aria-modal="true" aria-label="길안내">' +
        '<div id="nav-map"><div id="nav-map-inner"></div>' +
          '<div id="nav-turn" aria-live="polite"><span id="nav-arrow"></span><div><div id="nav-dist">-</div><div id="nav-text">경로를 불러오고 있어요.</div><div id="nav-then"></div></div></div>' +
          '<div id="nav-center" hidden aria-hidden="true"><span id="nav-center-arrow"></span><b id="nav-center-dist"></b></div>' +
          '<p id="nav-banner" hidden></p><button type="button" id="nav-follow" hidden>내 위치 따라가기</button></div>' +
        '<div id="nav-sheet"><div id="nav-name">-</div>' +
          '<div id="nav-stats"><span><b id="nav-left-km">-</b>남음</span><span><b id="nav-left-min">-</b>분</span><span>도착 <b id="nav-eta">-</b></span></div>' +
          '<div id="nav-actions"><a class="btn teal" id="nav-call" hidden aria-label="응급실 전화">전화</a>' +
            '<button type="button" class="btn" id="nav-voice" aria-pressed="true">음성 켬</button>' +
            '<button type="button" class="btn" id="nav-sim" aria-pressed="false">시연</button>' +
            '<button type="button" class="btn navy" id="nav-stop">종료</button></div>' +
          '<p id="nav-safety">운전 중에는 조작하지 마세요 · 동승 대원이 확인 · 실제 교통 상황·통제와 다를 수 있어요</p></div>' +
      '</section>');
    box = $("#nav-mode");
    $("#nav-stop").addEventListener("click", stop);
    $("#nav-voice").addEventListener("click", () => {
      if (!nav) return;
      nav.voice = !nav.voice;
      if (!nav.voice) window.speechSynthesis?.cancel();
      paintButtons();
    });
    $("#nav-sim").addEventListener("click", () => { if (nav) setSource(nav.sim ? "gps" : "sim"); });
    document.addEventListener("keydown", event => { if (event.key === "Escape" && nav) stop(); });
    $("#nav-follow").addEventListener("click", () => {
      if (!nav) return;
      nav.follow = true;
      $("#nav-follow").hidden = true;
      if (nav.gl) { nav.map.setTilt(TILT); nav.map.setZoom(ZOOM); }
      else nav.map.setZoom(ZOOM);
      if (nav.last) nav.map.setCenter(nav.last.latlng);
    });
  }
  function paintButtons() {
    $("#nav-voice").textContent = nav.voice ? "음성 켬" : "음성 끔";
    $("#nav-voice").setAttribute("aria-pressed", String(nav.voice));
    $("#nav-sim").textContent = nav.sim ? "실제 위치" : "시연";
    $("#nav-sim").setAttribute("aria-pressed", String(nav.sim));
  }
  function banner(text) {
    const el = $("#nav-banner");
    el.textContent = text || "";
    el.hidden = !text;
  }
  function speak(text) {
    if (!nav?.voice || !text || !window.speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") return;
    const say = new SpeechSynthesisUtterance(text);
    say.lang = "ko-KR";
    say.rate = 1.05;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(say);
  }

  // ---- 경로 ----------------------------------------------------------------
  async function fetchRoute(hpid, lat, lon) {
    const params = new URLSearchParams({hospital_id: hpid, start_lat: lat, start_lon: lon});
    const response = await fetch("/api/route?" + params);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.detail || "경로를 찾지 못했어요.");
    if (!Array.isArray(body.path) || body.path.length < 2) throw new Error("도로 경로 좌표를 받지 못했어요.");
    return body;
  }
  function useRoute(route) {
    const path = route.path.map(point => [Number(point[0]), Number(point[1])]);
    const cum = [0];
    for (let i = 1; i < path.length; i++) cum.push(cum[i - 1] + meters(path[i - 1], path[i]));
    Object.assign(nav, {route, path, cum, total: cum[cum.length - 1] || 1, seg: 0, along: 0, offCount: 0, said: new Set(),
                        guide: (route.guide || []).filter(item => item.i > 0).sort((a, b) => a.i - b.i)});
    // 갈 길만 굵게 그린다 (지나온 길은 지움). 테두리 선 위에 밝은 선을 겹쳐 지도 위에서 잘 보이게 한다.
    // 굵기: 예전 8px보다 약 3mm(11px) 두껍게 (2026-12-02 요청)
    nav.latlngs = path.map(p => new naver.maps.LatLng(p[1], p[0]));
    nav.lineEdge?.setMap(null);
    nav.line?.setMap(null);
    nav.lineEdge = new naver.maps.Polyline({map: nav.map, path: nav.latlngs, strokeColor: "#0b5a37", strokeWeight: 21, strokeOpacity: 0.95, strokeLineCap: "round", strokeLineJoin: "round"});
    nav.line = new naver.maps.Polyline({map: nav.map, path: nav.latlngs, strokeColor: "#22b26b", strokeWeight: 15, strokeOpacity: 1, strokeLineCap: "round", strokeLineJoin: "round"});
    nav.goal?.setMap(null);
    const end = path[path.length - 1];
    nav.goal = new naver.maps.Marker({map: nav.map, position: new naver.maps.LatLng(end[1], end[0]), zIndex: 200,
      icon: {content: '<div style="padding:4px 8px;border-radius:8px;background:#d62728;color:#fff;font:700 12px system-ui;white-space:nowrap">' + esc(nav.hospital.dutyName) + '</div>',
             anchor: new naver.maps.Point(20, 30)}});
  }
  // 위치를 경로 위에 맞춘다. 직전 위치 근처부터 앞쪽을 먼저 찾아 되돌아간 구간에 붙지 않게 한다.
  function project(p) {
    const n = nav.path.length;
    const from = Math.max(0, nav.seg - 3), to = Math.min(n - 2, nav.seg + 120);
    let best = null;
    const scan = (a, b) => {
      for (let i = a; i <= b; i++) {
        const hit = onSegment(p, nav.path[i], nav.path[i + 1]);
        if (!best || hit.off < best.off) best = {...hit, seg: i};
      }
    };
    scan(from, to);
    if (best.off > OFF_ROUTE_M && (from > 0 || to < n - 2)) scan(0, n - 2);
    best.along = nav.cum[best.seg] + (nav.cum[best.seg + 1] - nav.cum[best.seg]) * best.t;
    return best;
  }
  function pointAt(along) {
    let i = Math.max(0, nav.seg - 1);
    while (i < nav.path.length - 2 && nav.cum[i + 1] < along) i++;
    const a = nav.path[i], b = nav.path[i + 1], span = nav.cum[i + 1] - nav.cum[i];
    const t = span ? Math.max(0, Math.min(1, (along - nav.cum[i]) / span)) : 0;
    return {point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], seg: i};
  }

  // ---- 위치가 바뀔 때마다 ------------------------------------------------------
  function update(lon, lat, accuracy = 0) {
    if (!nav?.path) return;
    const p = [lon, lat];
    const hit = project(p);
    // 실제 위치일 때만 경로 이탈을 본다 (GPS 오차가 큰 값은 건너뜀).
    if (!nav.sim && accuracy < 60) {
      nav.offCount = hit.off > OFF_ROUTE_M ? nav.offCount + 1 : 0;
      if (nav.offCount >= 3) reroute(lat, lon);
    }
    if (hit.off <= OFF_ROUTE_M || nav.sim) { nav.seg = hit.seg; nav.along = Math.max(nav.sim ? 0 : nav.along - 30, hit.along); }
    const shown = nav.sim || hit.off <= OFF_ROUTE_M ? hit.point : p;
    // 진행 방향: 지금 위치에서 경로를 따라 40m 앞 지점 쪽. 모퉁이에서 화면이 갑자기 돌지 않게 조금씩 따라간다.
    const ahead = pointAt(Math.min(nav.total, nav.along + 40)).point;
    const target = meters(shown, ahead) > 3 ? bearing(shown, ahead) : (nav.heading ?? 0);
    const turnBy = ((target - (nav.heading ?? target)) + 540) % 360 - 180;
    nav.heading = ((nav.heading ?? target) + turnBy * (nav.sim ? 0.25 : 0.6) + 360) % 360;
    const heading = nav.heading;
    const latlng = new naver.maps.LatLng(shown[1], shown[0]);
    nav.last = {latlng};
    // 지나온 길은 지우고 지금 위치(경로 위로 맞춘 점)부터 목적지까지만 남긴다.
    const rest = [new naver.maps.LatLng(hit.point[1], hit.point[0]), ...nav.latlngs.slice(nav.seg + 1)];
    if (rest.length >= 2) { nav.line.setPath(rest); nav.lineEdge.setPath(rest); }
    if (!nav.me) {
      nav.me = new naver.maps.Marker({map: nav.map, position: latlng, zIndex: 400,
        icon: {content: AMBULANCE, anchor: new naver.maps.Point(22, 36)}});
    } else nav.me.setPosition(latlng);
    // 지도를 진행 방향으로 돌려 구급차는 늘 위를 향하게 한다.
    // GL 지도면 네이버 지도가 직접 돌리고 기울이고, 평면 지도면 지도 칸을 CSS로 돌리고 기울인다.
    setMode(glOn(nav.map));
    if (nav.follow) {
      if (nav.gl) {
        nav.map.setRotation(heading);
        // 지도를 처음 만들 때 준 기울기가 적용되지 않는 경우가 있어, 따라가는 동안에는 기울기를 계속 맞춘다.
        if (Math.abs((nav.map.getTilt?.() || 0) - TILT) > 1) nav.map.setTilt(TILT);
      } else {
        // 359°→1°처럼 넘어갈 때 한 바퀴 돌지 않도록 각도를 이어서 센다.
        nav.turn += ((heading - nav.turn) % 360 + 540) % 360 - 180;
        $("#nav-map-inner").style.transform = "translate(-50%,-50%) rotateX(" + FLAT_TILT + "deg) rotateZ(" + (-nav.turn).toFixed(2) + "deg)";
      }
    }
    const car = nav.me.getElement?.()?.querySelector?.(".nav-me") || document.querySelector("#nav-map .nav-me");
    // GL 지도는 표시를 지도와 따로 그리므로 지도 회전만큼 빼 주고, 평면 대체 화면은 구급차가 지도 칸 안에서 함께 돌므로
    // 지도 기준(북쪽 0°) 방향 그대로 돌려 두면 화면에서는 위를 향한다.
    const mapTurn = nav.gl ? (nav.map.getRotation?.() || 0) : 0;
    // 평면 대체 화면에서는 구급차도 함께 눕혀지므로 세로로 늘려 원래 모양에 가깝게 보이게 한다.
    const stand = nav.gl ? "" : " scaleY(" + (1 / Math.cos(FLAT_TILT * Math.PI / 180)).toFixed(2) + ")";
    if (car) car.style.transform = "rotate(" + (((heading - mapTurn) % 360 + 360) % 360) + "deg)" + stand;
    if (nav.follow) nav.map.setCenter(latlng);
    paint();
  }
  function paint() {
    const left = Math.max(0, nav.total - nav.along);
    const minutes = left <= ARRIVE_M ? 0 : Math.max(1, Math.ceil(nav.route.duration_ms * (left / nav.total) / 60000));
    $("#nav-left-km").textContent = distText(left);
    $("#nav-left-min").textContent = String(minutes);
    const eta = new Date(Date.now() + minutes * 60000);
    $("#nav-eta").textContent = String(eta.getHours()).padStart(2, "0") + ":" + String(eta.getMinutes()).padStart(2, "0");
    if (left <= ARRIVE_M) return arrive();
    const ahead = nav.guide.filter(item => nav.cum[item.i] > nav.along + 3);
    const next = ahead[0];
    if (!next) {
      $("#nav-center").hidden = true;
      $("#nav-arrow").innerHTML = arrowSvg(0);
      $("#nav-dist").textContent = distText(left);
      $("#nav-text").textContent = "목적지까지 경로를 따라가세요";
      $("#nav-then").textContent = "";
      return;
    }
    const turn = turnOf(next.type);
    const toTurn = nav.cum[next.i] - nav.along;
    $("#nav-arrow").innerHTML = arrowSvg(turn.angle);
    $("#nav-dist").textContent = distText(toTurn);
    $("#nav-text").textContent = next.text || turn.word;
    // 좌·우회전(직진·도착이 아닌 분기점)이 300m 안이면 화면 가운데에 남은 거리를 깜빡이며 보여 준다.
    const turning = typeof turn.angle === "string" ? turn.angle === "u" : Math.abs(turn.angle) >= 30;
    const center = $("#nav-center");
    if (turning && toTurn <= 300) {
      if (center.dataset.key !== String(next.i)) { center.dataset.key = String(next.i); $("#nav-center-arrow").innerHTML = arrowSvg(turn.angle); }
      $("#nav-center-dist").textContent = distText(toTurn);
      center.hidden = false;
    } else center.hidden = true;
    const after = ahead[1];
    $("#nav-then").textContent = after && nav.cum[after.i] - nav.cum[next.i] < 300 ? "이어서 " + turnOf(after.type).word : "";
    // 음성: 분기점마다 멀리서 한 번, 가까이서 한 번만 말한다.
    const key = next.i + ":";
    if (toTurn <= 80 && !nav.said.has(key + "near")) {
      nav.said.add(key + "near"); nav.said.add(key + "far");
      speak(next.type === 88 ? "곧 목적지입니다." : "잠시 후 " + turn.word + "입니다.");
    } else if (toTurn <= 400 && toTurn > 120 && !nav.said.has(key + "far")) {
      nav.said.add(key + "far");
      speak(distText(toTurn).replace("m", "미터").replace("km", "킬로미터") + " 앞, " + (next.text || turn.word) + "입니다.");
    }
  }
  function arrive() {
    if (nav.arrived) return;
    nav.arrived = true;
    stopSource();
    banner("");
    $("#nav-center").hidden = true;
    $("#nav-arrow").innerHTML = arrowSvg("flag");
    $("#nav-dist").textContent = "도착";
    $("#nav-text").textContent = nav.hospital.dutyName + " 부근이에요. 응급실 입구를 확인해 주세요.";
    $("#nav-then").textContent = "";
    speak("목적지 부근입니다. 안내를 종료합니다.");
  }
  async function reroute(lat, lon) {
    if (nav.rerouting || Date.now() - (nav.reroutedAt || 0) < 20000) return;
    nav.rerouting = true;
    nav.reroutedAt = Date.now();
    banner("경로를 벗어났어요. 현재 위치에서 다시 찾고 있어요.");
    speak("경로를 다시 탐색합니다.");
    const current = nav;
    try {
      const route = await fetchRoute(current.hospital.hpid, lat, lon);
      if (nav !== current) return;   // 다시 찾는 사이 안내를 끝낸 경우
      useRoute(route);
      banner("");
    } catch (error) {
      banner((error.message || "경로를 다시 찾지 못했어요.") + " 기존 경로로 안내해요.");
    } finally {
      current.rerouting = false;
      current.offCount = 0;
    }
  }

  // ---- 위치 출처: 실제 GPS 또는 시연 주행 ------------------------------------------
  function stopSource() {
    if (nav?.watch != null) navigator.geolocation?.clearWatch(nav.watch);
    if (nav?.timer) clearInterval(nav.timer);
    if (nav) { nav.watch = null; nav.timer = null; }
  }
  function setSource(kind) {
    stopSource();
    nav.sim = kind === "sim";
    nav.arrived = false;
    paintButtons();
    if (nav.sim) {
      banner("시연 주행 중이에요 (경로를 따라 2배속으로 움직여요).");
      nav.timer = setInterval(() => {
        const along = Math.min(nav.total, nav.along + SIM_SPEED * SIM_SPEEDUP * SIM_TICK / 1000);
        const at = pointAt(along);
        nav.seg = at.seg;
        nav.along = along;
        update(at.point[0], at.point[1]);
      }, SIM_TICK);
      return;
    }
    if (!navigator.geolocation) {
      banner("이 기기에서는 위치를 쓸 수 없어요. '시연'을 누르면 경로를 따라 미리 볼 수 있어요.");
      return;
    }
    banner("기기 위치를 따라가요.");
    nav.watch = navigator.geolocation.watchPosition(
      position => { banner(""); update(position.coords.longitude, position.coords.latitude, position.coords.accuracy || 0); },
      error => banner("위치를 받지 못했어요 (" + (error.code === 1 ? "권한 거부" : "신호 없음") + "). '시연'을 누르면 경로를 따라 미리 볼 수 있어요."),
      {enableHighAccuracy: true, maximumAge: 1000, timeout: 15000});
  }

  // ---- GL / 평면 지도 --------------------------------------------------------
  // 네이버 지도는 gl:true를 줘도 기기가 WebGL을 못 쓰면 평면(타일) 지도로 그린다. 이때도 setRotation·setTilt 함수는
  // 남아 있어 함수 유무로는 알 수 없으므로, 실제 그리는 방식(renderMode 2 = GL)을 확인한다.
  function glOn(map) {
    if (typeof map.setRotation !== "function" || typeof map.setTilt !== "function") return false;
    const mode = map.get?.("renderMode");
    if (mode === 1 || mode === 2) return mode === 2;
    return typeof map._isGLModeActive === "function" ? Boolean(map._isGLModeActive()) : true;
  }
  function setMode(gl) {
    if (!nav || nav.gl === gl) return;
    nav.gl = gl;
    const area = $("#nav-map");
    const inner = $("#nav-map-inner");
    area.classList.toggle("flat3d", !gl);
    if (gl) inner.style.transform = "";
    else {
      // 기울여도 화면 위쪽까지 지도가 차도록 지도 칸을 화면보다 넉넉히 크게 둔다.
      const size = Math.round(Math.max(area.clientWidth, area.clientHeight, 600) * 2.6);
      inner.style.setProperty("--nav-s", size + "px");
      nav.turn = nav.heading ?? 0;
      inner.style.transform = "translate(-50%,-50%) rotateX(" + FLAT_TILT + "deg) rotateZ(" + (-nav.turn).toFixed(2) + "deg)";
    }
    nav.map.setSize?.(new naver.maps.Size(inner.offsetWidth, inner.offsetHeight));
    if (nav.last) nav.map.setCenter(nav.last.latlng);
  }

  // ---- 시작·종료 -------------------------------------------------------------
  async function start(hpid) {
    const hospital = window.medinaviData?.items?.find(item => item.hpid === hpid);
    const origin = typeof currentLocation === "undefined" ? null : currentLocation;
    if (!hospital || !origin || !window.naver?.maps) return false;
    build();
    stop();
    box.hidden = false;
    document.body.style.overflow = "hidden";
    $("#nav-name").textContent = hospital.dutyName;
    const call = window.medinaviCall;
    const number = call ? call.dialable(hospital.dutyTel3) || call.dialable(hospital.dutyTel1) : "";
    $("#nav-call").hidden = !number;
    if (number) $("#nav-call").href = "tel:" + number;
    $("#nav-arrow").innerHTML = arrowSvg(0);
    $("#nav-dist").textContent = "-";
    $("#nav-text").textContent = "경로를 불러오고 있어요.";
    // GL(벡터) 지도로 기울이고 돌린다. 기기가 GL을 못 쓰면 네이버 지도가 평면 지도로 대신 그린다.
    const map = new naver.maps.Map($("#nav-map-inner"), {gl: true, tilt: TILT, rotation: 0, center: new naver.maps.LatLng(origin.latitude, origin.longitude),
                                                          zoom: ZOOM, scaleControl: false, mapDataControl: false, zoomControl: false});
    nav = {hospital, map, gl: null, turn: 0, voice: true, follow: true, sim: false};
    setMode(glOn(map));
    naver.maps.Event.addListener(map, "dragstart", () => { if (!nav) return; nav.follow = false; $("#nav-follow").hidden = false; });
    paintButtons();
    try {
      useRoute(await fetchRoute(hpid, origin.latitude, origin.longitude));
    } catch (error) {
      $("#nav-text").textContent = error.message || "경로를 찾지 못했어요.";
      return true;
    }
    if (!nav || nav.hospital !== hospital) return true;   // 불러오는 사이 종료한 경우
    update(nav.path[0][0], nav.path[0][1]);
    speak(hospital.dutyName + "까지 안내를 시작합니다. 약 " + Math.ceil(nav.route.duration_ms / 60000) + "분 걸립니다.");
    // 주소로 출발지를 정했으면(기기 위치가 아니면) 시연 주행으로, 기기 위치면 실제 GPS로 시작한다.
    setSource(origin.label || new URLSearchParams(location.search).has("nav_sim") ? "sim" : "gps");
    try { nav.wake = await navigator.wakeLock?.request("screen"); } catch { /* 화면 꺼짐 방지를 못 해도 안내는 계속 */ }
    document.dispatchEvent(new CustomEvent("medinavi-nav", {detail: {hpid, state: "start"}}));
    return true;
  }
  function stop() {
    if (!nav) { if (box) box.hidden = true; return; }
    stopSource();
    window.speechSynthesis?.cancel();
    nav.wake?.release?.().catch?.(() => {});
    nav.map?.destroy?.();
    const hpid = nav.hospital?.hpid;
    nav = null;
    box.hidden = true;
    banner("");
    $("#nav-follow").hidden = true;
    $("#nav-center").hidden = true;
    $("#nav-map-inner").replaceChildren();
    $("#nav-map-inner").style.transform = "";
    $("#nav-map").classList.remove("flat3d");
    document.body.style.overflow = "";
    document.dispatchEvent(new CustomEvent("medinavi-nav", {detail: {hpid, state: "stop"}}));
  }

  return {start, stop, turnOf, active: () => Boolean(nav)};
})();
