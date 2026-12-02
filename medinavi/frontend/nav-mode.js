// 길안내 모드 (2026-12-02): 검색한 병원까지 앱을 바꾸지 않고 이 화면 안에서 내비게이션처럼 안내한다.
// - 경로·분기점 안내는 서버 /api/route(네이버 길찾기)를 그대로 쓴다. 검색 때 받은 경로는 서버가 5분 동안 저장해 두어 다시 부르지 않는다.
// - 실제 위치: 기기 GPS(watchPosition)로 따라가고, 경로에서 50m 넘게 벗어나면 현재 위치에서 경로를 다시 찾는다.
// - 시연 주행: 주소로 출발지를 정했거나 '시연 주행'을 누르면 경로를 따라 가상으로 달린다 (발표·시연용).
// - 안내는 참고용이다. 운전 중 조작하지 않도록 화면에 알리고, 실제 교통 상황·통제는 반영하지 못한다.
window.medinaviNav = (() => {
  const $ = selector => document.querySelector(selector);
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"})[ch]);
  const SIM_SPEED = 25;        // 시연 주행 속도 (m/초, 약 시속 90km)
  const SIM_SPEEDUP = 4;       // 시연은 4배속으로 보여 준다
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
  const distText = m => (m >= 1000 ? (m / 1000).toFixed(m >= 10000 ? 0 : 1) + "km" : Math.max(0, Math.round(m / 10) * 10) + "m");

  // ---- 화면 ----------------------------------------------------------------
  function build() {
    if (box) return;
    document.head.insertAdjacentHTML("beforeend", "<style>" +
      "#nav-mode{position:fixed;inset:0;z-index:9000;display:flex;flex-direction:column;background:#0b2a5b;font-family:inherit}" +
      "#nav-mode[hidden]{display:none}" +
      "#nav-turn{display:flex;align-items:center;gap:14px;padding:14px 16px calc(14px);padding-top:max(14px,env(safe-area-inset-top));color:#fff;background:#0b2a5b}" +
      "#nav-turn .nav-ico{width:56px;height:56px;flex:none;fill:none;stroke:#fff;stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round}" +
      "#nav-dist{font-size:30px;font-weight:800;line-height:1.1}#nav-text{font-size:15px;opacity:.9;margin-top:2px}" +
      "#nav-then{margin-left:auto;font-size:12px;opacity:.75;text-align:right}" +
      "#nav-map{flex:1;min-height:0;position:relative;background:#e8ecef}" +
      // 네이버 지도가 지도 칸에 position:relative를 덧씌워 inset만으로는 높이가 0이 된다 → 너비·높이를 직접 준다 (2026-12-02)
      "#nav-map-inner{position:absolute;inset:0;width:100%;height:100%}" +
      "#nav-follow{position:absolute;right:12px;bottom:12px;z-index:5;border:0;border-radius:22px;padding:10px 14px;background:#0e6e80;color:#fff;font-weight:700;box-shadow:0 2px 8px #0004}" +
      "#nav-banner{position:absolute;left:12px;right:12px;top:12px;z-index:5;padding:10px 12px;border-radius:10px;background:#fff7e6;color:#8a4b00;font-size:14px;font-weight:700;box-shadow:0 2px 8px #0002}" +
      "#nav-sheet{background:#fff;padding:12px 16px;padding-bottom:max(12px,env(safe-area-inset-bottom));box-shadow:0 -2px 10px #0002}" +
      "#nav-name{font-size:17px;font-weight:800;color:#0b2a5b}#nav-stats{display:flex;gap:16px;margin:6px 0 10px;font-size:14px;color:#374151}#nav-stats b{font-size:20px;color:#111827;margin-right:2px}" +
      "#nav-actions{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}#nav-actions .btn{min-height:46px;white-space:nowrap;font-size:14px;padding:0 6px;justify-content:center}#nav-actions #nav-call[hidden]{display:none}" +
      "#nav-safety{margin:8px 0 0;font-size:12px;color:#6b7280}" +
      ".nav-me{width:34px;height:34px;transform-origin:50% 50%}" +
      "</style>");
    document.body.insertAdjacentHTML("beforeend",
      '<section id="nav-mode" hidden role="dialog" aria-modal="true" aria-label="길안내">' +
        '<div id="nav-turn" aria-live="polite"><span id="nav-arrow"></span><div><div id="nav-dist">-</div><div id="nav-text">경로를 불러오고 있어요.</div></div><div id="nav-then"></div></div>' +
        '<div id="nav-map"><div id="nav-map-inner"></div><p id="nav-banner" hidden></p><button type="button" id="nav-follow" hidden>내 위치 따라가기</button></div>' +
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
    $("#nav-follow").addEventListener("click", () => { if (!nav) return; nav.follow = true; $("#nav-follow").hidden = true; if (nav.last) nav.map.setCenter(nav.last.latlng); });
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
    nav.line?.setMap(null);
    nav.line = new naver.maps.Polyline({map: nav.map, path: path.map(p => new naver.maps.LatLng(p[1], p[0])),
                                        strokeColor: "#147d52", strokeWeight: 8, strokeOpacity: 0.9});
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
    const segEnd = nav.path[Math.min(nav.seg + 1, nav.path.length - 1)];
    const heading = bearing(nav.path[nav.seg], segEnd);
    const latlng = new naver.maps.LatLng(shown[1], shown[0]);
    nav.last = {latlng};
    if (!nav.me) {
      nav.me = new naver.maps.Marker({map: nav.map, position: latlng, zIndex: 400,
        icon: {content: '<svg class="nav-me" viewBox="0 0 34 34"><circle cx="17" cy="17" r="15" fill="#0e6e80" stroke="#fff" stroke-width="3"/><path d="M17 7l7 17-7-4-7 4z" fill="#fff"/></svg>',
               anchor: new naver.maps.Point(17, 17)}});
    } else nav.me.setPosition(latlng);
    const arrow = nav.me.getElement?.()?.querySelector?.(".nav-me") || document.querySelector("#nav-map .nav-me");
    if (arrow) arrow.style.transform = "rotate(" + heading + "deg)";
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
      banner("시연 주행 중이에요 (경로를 따라 4배속으로 움직여요).");
      nav.timer = setInterval(() => {
        const along = Math.min(nav.total, nav.along + SIM_SPEED * SIM_SPEEDUP * 0.5);
        const at = pointAt(along);
        nav.seg = at.seg;
        nav.along = along;
        update(at.point[0], at.point[1]);
      }, 500);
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
    const map = new naver.maps.Map($("#nav-map-inner"), {center: new naver.maps.LatLng(origin.latitude, origin.longitude), zoom: 17,
                                                          scaleControl: false, mapDataControl: false});
    nav = {hospital, map, voice: true, follow: true, sim: false};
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
    $("#nav-map-inner").replaceChildren();
    document.body.style.overflow = "";
    document.dispatchEvent(new CustomEvent("medinavi-nav", {detail: {hpid, state: "stop"}}));
  }

  return {start, stop, turnOf, active: () => Boolean(nav)};
})();
