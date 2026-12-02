// 기본 화면(index.html) 전용. 2026-12-02 UI 작업(홈·검색 조건 확인·결과 목록·지도·병원 상세 거리뷰)을 반영했다. 기존 스크립트(map.js, symptom-recommend.js 등)는 고치지 않고,
// 그 결과를 읽어 시안 모양(홈 → 검색 조건 확인 → 검색 결과)과 구급대원 업무 흐름에 맞게 보여준다.
// - Pre-KTAS: 구급대원이 고른 값과 평가 시각만 기록·표시한다 (순위 반영 없음, AI가 정하지 않음).
// - 결과 카드: 공공데이터(병원 입력값)와 '이번 환자 수용 확인'(직접 연락 결과)을 나눠 보여준다.
// - 카드 넘기기는 버튼(이전/다음)으로도 할 수 있다 (스와이프만으로 조작하지 않게).
(() => {
  const $ = selector => document.querySelector(selector);
  const Case = window.medinaviCase;
  const icon = name => '<svg class="i" aria-hidden="true"><use href="#i-' + name + '"/></svg>';
  const esc = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[ch]));
  const origin = () => (typeof currentLocation === "undefined" ? null : currentLocation);   // map.js가 관리하는 출발지
  const smooth = () => (matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

  // ---- Pre-KTAS (구급대원 평가값) -------------------------------------------
  const ktasNames = {1: "소생", 2: "긴급", 3: "응급", 4: "준응급", 5: "비응급"};
  const ktasButtons = [...document.querySelectorAll(".ktas button")];
  function renderKtas() {
    const k = Case.ktasNow();
    for (const button of ktasButtons) button.setAttribute("aria-pressed", String(button.dataset.level === k?.level));
    // 2026-12-01: 단계별 뜻과 이 앱이 찾는 기관 등급을 보여준다 (data/recommendation_rules.json, 표준지침 2023:
    // 중증(1·2단계·미입력) = 지역응급의료센터 이상·중증외상은 권역외상센터, 경증(3~5단계) = 지역응급의료기관 이상).
    // 같은 버튼을 다시 누르면 미입력으로 돌아가는 동작은 그대로 둔다.
    const KTAS_GUIDE = {
      1: ["즉시 처치 필요", "지역응급의료센터 이상"],
      2: ["빠른 처치 필요", "지역응급의료센터 이상"],
      3: ["응급처치 필요", "지역응급의료기관 이상"],
      4: ["1~2시간 안 처치", "지역응급의료기관 이상"],
      5: ["긴급하지 않음", "지역응급의료기관 이상"],
    };
    const guide = k && KTAS_GUIDE[k.level];
    $("#ktas-state").innerHTML = guide
      ? k.level + "등급(" + ktasNames[k.level] + ") → <b>" + guide[1] + "</b>"
      : "미입력 → 중증으로 보고 <b>지역응급의료센터 이상</b>을 찾아요";
    $("#ktas-warn").hidden = !(k && Number(k.level) <= 2);
  }
  // 로고 아이콘 (2026-12-01): 미로틱킴이 ChatGPT로 뽑아 고른 시안을 SVG로 다시 그린 것.
  // 남색 둥근 사각 위 S자 민트 도로, 그 끝(오른쪽 위)에 흰 구급차. 구급차로 보이도록 지붕 경광등은 빨강.
  // 십자는 쓰지 않는다: 적십자 표장·유사 표장은 대한적십자사 조직법 제25조로 사용이 제한된다.
  const logo = document.querySelector(".home .logo");
  if (logo && !document.querySelector(".logo-mark")) {
    const ROAD = "M105 997C330 990 560 960 630 905C640 870 600 855 520 830C420 800 370 770 375 720C380 650 520 600 700 570" +
      "C820 552 950 545 1050 528Q1060 535 1045 550C1010 575 900 585 800 600C650 625 560 665 565 715C570 750 700 775 790 810" +
      "C860 840 870 960 820 1010C740 1090 450 1115 105 1120Z";
    const AMBULANCE = '<path d="M630 250H970Q985 250 992 265L1000 275Q1020 280 1030 295L1085 380Q1110 400 1110 420V490Q1110 512 1088 512H630Q593 512 593 475V290Q593 250 630 250Z" fill="#fff"/>' +
      '<path d="M900 300H990Q1000 300 1008 310L1048 372Q1056 392 1040 392H900Q888 392 888 380V312Q888 300 900 300Z" fill="var(--navy)"/>' +
      '<path d="M790 185H870Q885 185 887 200L890 240H778L781 200Q783 185 790 185Z" fill="#ef4444"/>' +
      '<circle cx="733" cy="512" r="72" fill="var(--navy)"/><circle cx="733" cy="512" r="47" fill="#fff"/>' +
      '<circle cx="990" cy="512" r="72" fill="var(--navy)"/><circle cx="990" cy="512" r="47" fill="#fff"/>';
    logo.insertAdjacentHTML("beforebegin",
      '<svg class="logo-mark" viewBox="48 48 1158 1158" width="38" height="38" aria-hidden="true" focusable="false">' +
      '<rect x="48" y="48" width="1158" height="1158" rx="215" fill="var(--navy)"/>' +
      '<path d="' + ROAD + '" fill="#5eead4"/>' + AMBULANCE + "</svg>");
    document.head.insertAdjacentHTML("beforeend", "<style>.logo-mark{flex:none;display:block;margin-right:-4px}</style>");
  }
  // 검색 조건 확인 시트의 적용 기준 상자: 기준 문장을 맨 위에, 그 아래에 '적용 기준 [표준지침 2023]' 순서로 둔다 (2026-12-02 요청).
  const guideCard = document.getElementById("sum-guide");
  const guideTitle = guideCard?.querySelector(".guide-title");
  const guideMain = document.getElementById("sum-guide-main");
  if (guideTitle && guideMain) {
    guideTitle.innerHTML = '적용 기준 <span class="tag dev">표준지침 2023</span>';
    guideMain.after(guideTitle);
    // 조건 수정 칸 맨 위의 '표준지침(2023) 기준 · 강원 지침 확인 전' 꼬리표는 숨긴다 (결과 화면의 같은 꼬리표는 그대로)
    document.head.insertAdjacentHTML("beforeend", "<style>#sum-guide .guide-title{margin:4px 0 0}#cond-edit .rules-badge{display:none}</style>");
  }
  // 병원 상세의 '정보 출처'·'조회 시점' 줄은 숨긴다 (2026-12-02 요청. 출처는 실시간 병상 아래 안내에 이미 있음)
  const detailFields = document.getElementById("detail-fields");
  if (detailFields) new MutationObserver(() => {
    for (const dt of detailFields.querySelectorAll("dt")) {
      if (!/^(정보 출처|조회 시점)$/.test(dt.textContent.trim()) || dt.classList.contains("nb-hide")) continue;
      dt.classList.add("nb-hide");
      dt.nextElementSibling?.classList.add("nb-hide");
    }
  }).observe(detailFields, {childList: true});
  // 홈 제목: 추천은 '가까운 순'이 아니라 진료 가능·병상을 먼저 보고 그다음 이동 시간을 본다 (멘토링 11/17 반영).
  // 그래서 '가장 가까운'을 빼고 환자 상태 기준임을 드러낸다. 수용 확정은 전화로 하므로 '받아줄' 같은 표현은 쓰지 않는다.
  const homeTitle = document.querySelector(".home .hero h1");
  if (homeTitle) homeTitle.innerHTML = "이번 환자, <em>어느 병원</em>으로 모실까요?";
  // Pre-KTAS 제목 오른쪽은 '구급대원 평가값'만 남기고 중증/경증 기준 문구는 뺀다 (아래 안내 줄이 등급별 기준을 보여줌).
  const ktasRight = document.querySelector("#ktas-label .right");
  if (ktasRight) ktasRight.textContent = "구급대원 평가값";
  // 1·2등급 때 뜨는 주황 안내에 중증외상 기준을 덧붙인다 (한 줄 안내가 두 줄로 넘치지 않게 여기로 옮김).
  const ktasWarn = $("#ktas-warn");
  if (ktasWarn && !ktasWarn.textContent.includes("권역외상센터")) ktasWarn.append(" 중증외상은 권역외상센터 기준으로 찾아요.");
  // 추가(표준지침 2023): 증상 추천(symptom-recommend.js)이 이 화면의 Pre-KTAS로 중증/경증 기준을 고른다.
  window.medinaviPreKtas = () => Case.ktasNow()?.level || "";
  for (const button of ktasButtons) {
    button.addEventListener("click", () => {
      const now = Case.ktasNow()?.level || "";
      Case.setKtas(now === button.dataset.level ? "" : button.dataset.level);   // 바꿀 때마다 시각과 함께 이력에 남긴다 (재평가)
    });
  }

  // ---- 출발지 (환자 위치) ---------------------------------------------------
  const locationButton = $("#my-location");
  const originLine = $("#origin-line");
  function originText() {
    const place = origin();
    if (!place) return "";
    return place.label ? "주소로 지정한 출발지: " + place.label : "기기 현재 위치를 출발지로 사용 중 (환자 위치와 다르면 주소로 지정하세요)";
  }
  function updateOrigin() {
    const status = $("#my-location-status").textContent;
    originLine.textContent = originText() || (status.includes("권한") || status.includes("못") || status.includes("초과")
      ? "기기 위치를 못 가져왔어요. 위 칸에 주소를 입력하세요"
      : "기기 위치 확인 중… (거부하면 위 칸에 주소를 입력하세요)");
    $("#origin-dot").dataset.on = String(Boolean(origin()));
    // 현재 출발지는 별도 상자 없이 주소 칸 안에 보여 준다 (입력 중에는 건드리지 않음).
    const input = $("#origin-query");
    const place = origin();
    if (document.activeElement !== input) {
      if (place?.label) { input.value = place.label; delete input.dataset.auto; }
      else if (place) showGpsAddress(place);
      else if (input.dataset.auto) { input.value = ""; delete input.dataset.auto; }
    }
    input.placeholder = "주소를 입력해주세요.";
    const done = $("#origin-status");
    if (place?.label && done.textContent.startsWith("출발지를 지정했어요")) done.textContent = "";
    if (dialog.open) fillSummary();
    renderResultsOrigin();
  }
  // 기기 위치를 쓰면 주소 칸에 현재 위치를 보여 준다. 네이버 지도 SDK의 주소 변환(Reverse Geocoding)이
  // 켜져 있으면 도로명 주소로, 아니면 'GPS'로 표시한다. 좌표는 화면에만 쓰고 저장·로그하지 않는다.
  let gpsKey = "";
  function showGpsAddress(place) {
    const input = $("#origin-query");
    const key = place.latitude.toFixed(5) + "," + place.longitude.toFixed(5);
    if (gpsKey === key && input.dataset.auto) return;
    gpsKey = key;
    input.dataset.auto = "gps";
    input.value = "현재 위치 (GPS)";
    const service = window.naver?.maps?.Service;
    if (!service?.reverseGeocode) return;
    service.reverseGeocode({
      coords: new naver.maps.LatLng(place.latitude, place.longitude),
      orders: [service.OrderType.ROAD_ADDR, service.OrderType.ADDR].join(","),
    }, (status, response) => {
      const address = status === service.Status.OK ? (response?.v2?.address?.roadAddress || response?.v2?.address?.jibunAddress || "").replace(/\s+/g, " ").trim() : "";
      if (!address || gpsKey !== key || input.dataset.auto !== "gps" || document.activeElement === input) return;
      input.value = "현재 위치: " + address;
    });
  }
  // 자동으로 채운 현재 위치 글자는 칸을 누르면 전체 선택돼 바로 새 주소를 입력할 수 있다.
  $("#origin-query").addEventListener("focus", event => { if (event.target.dataset.auto) event.target.select(); });
  $("#origin-query").addEventListener("input", event => { delete event.target.dataset.auto; });
  // 자동 표시 글자 그대로 '주소 검색'을 누르면 검색하지 않고 입력을 안내한다.
  $("#origin-search").addEventListener("submit", event => {
    const input = $("#origin-query");
    if (!input.dataset.auto) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    input.focus();
    $("#origin-status").textContent = "지금은 현재 위치를 쓰고 있어요. 다른 출발지는 주소를 입력한 뒤 검색하세요.";
  }, true);

  // '현재 위치 사용' 결과를 버튼 바로 아래에 보이게 알린다. (#origin-line은 화면 낭독기 전용이라, 실패해도 화면에는 아무 변화가 없었다.)
  const useLocation = $("#use-location");
  const useLocationHtml = useLocation.innerHTML;
  const useLocationNote = document.createElement("p");
  useLocationNote.id = "use-location-note";
  useLocationNote.setAttribute("role", "status");
  useLocationNote.style.cssText = "margin:6px 2px 0;font-size:14px;line-height:1.45;color:var(--wait)";
  useLocation.after(useLocationNote);
  let locationAsked = false;           // 사용자가 버튼을 눌렀을 때만 결과를 보여 준다 (처음 열 때 자동 요청은 조용히)
  function syncUseLocation() {
    const text = $("#my-location-status").textContent;
    const busy = locationAsked && text.startsWith("내 위치를 확인하고");
    useLocation.disabled = busy;
    useLocation.setAttribute("aria-busy", String(busy));
    useLocation.innerHTML = busy ? '<span class="spin" aria-hidden="true"></span>현재 위치 확인 중…' : useLocationHtml;
    if (!locationAsked || busy) { useLocationNote.textContent = ""; return; }
    if (text.includes("권한")) {
      useLocationNote.textContent = "위치 권한이 꺼져 있어요. 브라우저에서 이 사이트의 위치를 허용하거나(아이패드: 설정 › 개인정보 보호 및 보안 › 위치 서비스 › Safari 웹사이트), 위 칸에 주소를 입력해 주세요.";
    } else if (text.includes("초과") || text.includes("못") || text.includes("HTTPS") || text.includes("사용할 수 없")) {
      useLocationNote.textContent = text;
    } else {
      useLocationNote.textContent = "";
      locationAsked = false;
    }
  }
  new MutationObserver(syncUseLocation).observe($("#my-location-status"), {childList: true, characterData: true, subtree: true});
  useLocation.addEventListener("click", () => {
    locationAsked = true;
    if (locationButton.disabled) { useLocationNote.textContent = "지도를 준비하고 있어요. 잠시 후 다시 눌러 주세요."; return; }
    locationButton.click();
    syncUseLocation();
  });
  const originWatch = new MutationObserver(updateOrigin);
  for (const id of ["#my-location-status", "#route-info", "#status"]) originWatch.observe($(id), {childList: true, characterData: true, subtree: true});
  // 조건 확인 시트 안에서 출발지 주소를 다시 정한다 (홈으로 돌아가지 않음, 입력한 조건 유지).
  // 서버의 주소 검색(/api/geocode)과 map.js의 setAddressOrigin을 그대로 쓴다.
  const inline = $("#origin-inline");
  const q2 = $("#origin-q2");
  const q2Status = $("#origin-q2-status");
  const q2Results = $("#origin-q2-results");
  $("#origin-reset").addEventListener("click", event => {
    inline.hidden = !inline.hidden;
    event.currentTarget.setAttribute("aria-expanded", String(!inline.hidden));
    if (!inline.hidden) q2.focus();
  });
  let q2Request = null;
  async function searchInline() {
    const query = q2.value.trim();
    if (!query) { q2Status.textContent = "주소를 입력해주세요."; q2.focus(); return; }
    q2Request?.abort();
    const controller = new AbortController();
    q2Request = controller;
    q2Results.replaceChildren();
    q2Status.textContent = "주소를 찾고 있어요.";
    try {
      const response = await fetch("/api/geocode?query=" + encodeURIComponent(query), {signal: controller.signal});
      const body = await response.json().catch(() => null);
      if (!response.ok) throw new Error(typeof body?.detail === "string" ? body.detail : "주소 검색에 실패했어요.");
      const list = body?.results || [];
      q2Status.textContent = list.length ? "출발지로 쓸 주소를 고르세요." : "찾은 주소가 없어요. 도로명과 건물번호로 다시 입력해 주세요.";
      for (const item of list) {
        const label = item.road_address || item.jibun_address;
        const li = document.createElement("li");
        const pick = document.createElement("button");
        pick.type = "button";
        pick.textContent = label;
        pick.addEventListener("click", () => {
          if (typeof window.setAddressOrigin !== "function") { q2Status.textContent = "지도를 준비하고 있어요. 잠시 후 다시 골라 주세요."; return; }
          window.setAddressOrigin(item.latitude, item.longitude, label);
          q2Results.replaceChildren();
          q2.value = "";
          inline.hidden = true;
          $("#origin-reset").setAttribute("aria-expanded", "false");
          q2Status.textContent = "";
          setTimeout(() => { updateOrigin(); fillSummary(); });
          Case.toast("출발지를 바꿨어요: " + label);
        });
        li.append(pick);
        q2Results.append(li);
      }
    } catch (error) {
      if (error.name !== "AbortError") q2Status.textContent = error.message || "주소 검색에 실패했어요.";
    }
  }
  $("#origin-q2-go").addEventListener("click", searchInline);
  q2.addEventListener("keydown", event => { if (event.key === "Enter") { event.preventDefault(); searchInline(); } });
  document.addEventListener("originchange", () => setTimeout(updateOrigin));

  // 증상 분류 중에는 [검색] 버튼 글자를 진행 문구로 바꾼다. 버튼 아래 줄(#symptom-status)은 오류 안내에만 쓴다.
  const searchButton = $("#symptom-button");
  const searchStatus = $("#symptom-status");
  const searchLabelHtml = searchButton.innerHTML;
  const BUSY_TEXT = "증상을 분류하고 있어요.";
  function syncSearchButton() {
    const busy = searchButton.disabled;
    searchButton.classList.toggle("busy", busy);
    searchButton.setAttribute("aria-busy", String(busy));
    searchButton.innerHTML = busy ? '<span class="spin" aria-hidden="true"></span>' + BUSY_TEXT : searchLabelHtml;
    searchStatus.classList.toggle("sr", searchStatus.textContent.trim() === BUSY_TEXT);
  }
  new MutationObserver(syncSearchButton).observe(searchButton, {attributes: true, attributeFilter: ["disabled"]});
  new MutationObserver(syncSearchButton).observe(searchStatus, {childList: true, characterData: true, subtree: true});

  // 오프라인 안내: 새 검색·병상 조회가 실패할 수 있음을 알리고, 작업 건 기록은 그대로임을 알린다.
  const offline = $("#offline");
  const updateOnline = () => { offline.hidden = navigator.onLine !== false; };
  addEventListener("online", updateOnline);
  addEventListener("offline", updateOnline);
  updateOnline();

  // ---- ② 검색 조건 확인 시트 (AI 해석값 / 직접 입력값 구분) -----------------
  const dialog = $("#symptom-confirm");
  const edit = $("#cond-edit");
  const editToggle = $("#cond-edit-toggle");
  const category1 = $("#confirm-category");
  const category2 = $("#confirm-category2");
  const minutes = $("#rec-minutes");
  const type = $("#rec-type");
  // 나이 구분 (2026-12-02): symptom-recommend.js가 #confirm-age-group 값과 버튼을 관리한다.
  const ageGroup = $("#confirm-age-group");
  const ageKey = () => ageGroup?.value || "";
  const childNow = () => ageKey() === "infant" || ageKey() === "child";
  let aiValues = null;   // 시트가 열릴 때 AI가 채운 값 (사용자가 바꾸면 '직접 수정'으로 표시)
  // AI가 이동시간을 실제로 정했는지 알기 위해 증상 분류 응답에서 max_minutes만 기억한다 (원본 코드는 그대로 둠).
  let aiMinutes = null;
  const originalFetch = window.fetch.bind(window);
  window.fetch = async (resource, init) => {
    const response = await originalFetch(resource, init);
    if (String(resource).includes("/api/symptom/parse")) {
      aiMinutes = null;
      response.clone().json().then(body => { aiMinutes = body?.max_minutes ?? null; }).catch(() => {});
    }
    return response;
  };
  const tag = (kind, label) => ' <span class="tag ' + kind + '">' + label + '</span>';
  function categoryLabel() {
    const first = category1.selectedOptions[0]?.text || "-";
    const second = category2.value && category2.value !== category1.value ? category2.selectedOptions[0]?.text : "";
    return second ? (category1.value === "unclear" ? second : first + " + " + second) : first;
  }
  function fillSummary() {
    const place = origin();
    $("#sum-origin").innerHTML = esc(place ? (place.label || "기기 현재 위치") : "위치 확인 전") + tag("user", place?.label ? "주소" : "기기");
    const sameCategory = aiValues && aiValues.c1 === category1.value && aiValues.c2 === category2.value;
    $("#sum-category").innerHTML = esc(categoryLabel() + (childNow() ? " · 소아" : "")) + (aiValues ? (sameCategory ? tag("ai", "AI 해석") : tag("user", "직접 수정")) : tag("user", "직접 선택"));
    const sameMinutes = aiValues && aiValues.min === minutes.value;
    $("#sum-minutes").innerHTML = esc((minutes.value || "-") + "분 이내") + (sameMinutes ? (aiValues.minFromAi ? tag("ai", "AI 해석") : tag("user", "기본값")) : tag("user", "직접 수정"));
    const k = Case.ktasNow();
    // 표준지침(2023) 적용 기준: 분류·Pre-KTAS·나이·확인 항목으로 symptom-recommend.js가 정한 값을 보여준다.
    const guide = window.medinaviRecommend?.summary?.();
    // 기관 등급은 지침이 정한다. '기관 유형 더 좁히기'를 고르면 그 유형만 본다.
    $("#sum-type").innerHTML = guide
      ? esc(guide.level) + (type.value ? esc(" · " + type.value + "만") + tag("user", "직접 선택") : tag("dev", "지침 자동"))
      : esc(type.value || "제한 없음") + tag("user", type.value ? "직접 선택" : "필요하면 수정");
    // 평가 시각은 화면에 보이지 않고 작업 건 기록·전달 요약에만 남긴다.
    const severity = guide && !guide.fixed ? (guide.severity === "severe" ? " → 중증 기준" : " → 경증 기준") : "";
    $("#sum-ktas").innerHTML = esc((k ? k.level + "등급 (" + ktasNames[k.level] + ")" : "미입력") + severity) + tag("user", "구급대원 입력");
    $("#sum-ktas-warn").hidden = !(k && Number(k.level) <= 2);
    // 나이: AI가 고른 구분 그대로면 'AI 해석', 바꿨으면 '직접 선택', 모름이면 '일반 기준'
    if (guide) {
      const sameAge = aiValues && aiValues.age === ageKey();
      $("#sum-age").innerHTML = esc(guide.ageText) + (!guide.ageGroup
        ? tag("user", "일반 기준")
        : sameAge && aiValues.age ? tag("ai", "AI 해석") : tag("user", "직접 선택"));
      $("#sum-guide").hidden = false;
      $("#sum-guide-main").textContent = guide.guides.map(item => (guide.guides.length > 1 ? item.label + ": " : "") + item.title).join(" / ");
      // 2026-12-02 미로틱킴 요청: 쪽수(표준지침 p.○○, 경증은 p.○○)는 빼고, 두 분류일 때 안내만 남긴다.
      $("#sum-guide-src").textContent = guide.guides.length > 1 ? "두 분류 조건을 모두 보고, 기관 등급은 더 높은 쪽" : "";
      $("#flag-wrap").hidden = !guide.flags.length;
      const exclusions = guide.guides.filter(item => item.excluded).map(item => item.exclusion);
      $("#sum-guide-warn").hidden = !exclusions.length;
      $("#sum-guide-warn").textContent = exclusions.join(" ");
    }
  }
  // 확인창 값(분류·Pre-KTAS·나이·확인 항목)이 바뀌어 적용 기준이 다시 정해지면 요약도 다시 그린다.
  document.addEventListener("medinavi-guide-change", () => { if (dialog.open) fillSummary(); });
  // 2026-12-02: 조건 수정 중에는 아래 큰 버튼이 '조건 수정 완료'가 된다. 누르면 바뀐 값이 위 요약에 반영되고
  // 수정 칸이 닫힌다. 요약을 한 번 더 확인한 뒤 '이 조건으로 검색'을 눌러야 병원을 찾는다 (수정 중 바로 검색하지 않음).
  const goButton = $("#symptom-go");
  function setEdit(open) {
    edit.hidden = !open;
    editToggle.textContent = open ? "수정 닫기" : "조건 수정";
    editToggle.setAttribute("aria-expanded", String(open));
    editToggle.hidden = open;   // 수정 중에는 '조건 수정 완료' 하나로 닫는다
    goButton.textContent = open ? "조건 수정 완료" : "이 조건으로 검색";
  }
  editToggle.addEventListener("click", () => setEdit(edit.hidden));
  for (const control of [category1, category2, minutes, type, ageGroup].filter(Boolean)) {
    control.addEventListener("input", fillSummary);
    control.addEventListener("change", fillSummary);
  }
  new MutationObserver(() => {
    if (!dialog.open) return;
    setEdit(false);
    // symptom-recommend.js가 값을 채운 직후의 상태를 'AI 해석값'으로 기억한다.
    setTimeout(() => {
      const failed = $("#symptom-note").textContent.includes("직접");
      aiValues = failed ? null : {c1: category1.value, c2: category2.value, min: minutes.value, minFromAi: aiMinutes != null && String(aiMinutes) === minutes.value, age: ageKey()};
      if (failed) setEdit(true);   // AI가 실패하면 직접 고르도록 입력칸을 펼친다
      fillSummary();
    });
  }).observe(dialog, {attributes: true, attributeFilter: ["open"]});
  let searchLabel = "";
  $("#symptom-go").addEventListener("click", event => {
    if (!edit.hidden) {
      // 수정 중: 검색하지 않고(원래 검색 동작을 막고) 요약에 반영한 뒤 맨 위로 올려 다시 확인하게 한다.
      event.stopImmediatePropagation();
      event.preventDefault();
      fillSummary();
      setEdit(false);
      dialog.scrollTo({top: 0, behavior: smooth()});
      goButton.focus({preventScroll: true});
      return;
    }
    searchLabel = categoryLabel() + (childNow() ? " · 소아" : "");
    const sameCategory = aiValues && aiValues.c1 === category1.value && aiValues.c2 === category2.value;
    Case.setConditions({origin: origin()?.label || (origin() ? "기기 현재 위치" : ""), category: searchLabel, aiInterpreted: Boolean(sameCategory)});
  }, {capture: true});

  // ---- 화면 전환 (브라우저 뒤로가기 = 조건 입력으로) --------------------------
  const more = $("#more");
  const moreToggle = $("#more-toggle");
  function setView(view, push = true) {
    const toResults = view === "results";
    if (toResults === document.body.classList.contains("results")) return;
    document.body.classList.toggle("results", toResults);
    if (toResults && push) history.pushState({medinavi: "results"}, "");
    window.scrollTo(0, 0);
  }
  window.addEventListener("popstate", () => setView("home", false));
  $("#results-back").addEventListener("click", () => (history.state?.medinavi === "results" ? history.back() : setView("home")));

  // ---- 결과 화면 문구 정리 (원본 index.html은 고치지 않고 여기서 붙인다) -------------
  // ① 결과 화면 제목 아래에 '어디서 출발한 결과인지' 보여 주고, 누르면 조건 확인 시트에서 주소만 다시 정한다.
  document.head.insertAdjacentHTML("beforeend", "<style>" +
    "#results-origin{display:flex;align-items:center;gap:4px;max-width:100%;min-height:32px;margin:2px 0 0;padding:4px 0;border:0;background:none;color:inherit;font:inherit;font-size:13px;text-align:left;cursor:pointer}" +
    "#results-origin .o-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
    "#results-origin .o-change{flex:none;font-weight:700;text-decoration:underline;text-underline-offset:3px}" +
    "#results-origin:focus-visible{outline:2px solid currentColor;outline-offset:2px;border-radius:4px}" +
    // 카드의 AI 한 줄: 공공데이터 칸과 구분되게 연보라 배경, 기본 2줄까지(누르면 전체)
    ".ai-line{display:flex;gap:8px;align-items:flex-start;width:100%;min-height:44px;margin:0 0 6px;padding:8px 10px;border:1px solid #ddd6fe;border-radius:10px;background:#f5f3ff;color:#312e5c;font:inherit;font-size:14px;line-height:1.45;text-align:left;cursor:pointer}" +
    ".ai-line .ai-tag{flex:none;padding:1px 6px;border-radius:6px;background:#ede9fe;color:#4c3fa0;font-size:12px;font-weight:800;line-height:1.6}" +
    ".ai-line[aria-expanded=false] .ai-text{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}" +
    ".ai-line:focus-visible{outline:2px solid #5b4fa8;outline-offset:2px}" +
    ".ai-all{margin:6px 0 0}.ai-all>summary{min-height:44px;display:flex;align-items:center;font-size:14px;font-weight:700;color:#4c3fa0;cursor:pointer}" +
    ".ai-all[open]>summary{margin-bottom:4px}" +
    "</style>");
  // ④ 휴대폰 마감: 작은 글자·터치 크기·지도 범례 겹침·목록에서 보이는 병원 수 (원본 CSS는 그대로 두고 덮어쓴다)
  document.head.insertAdjacentHTML("beforeend", "<style>" +
    // 출발지 '변경': 보이는 줄 높이는 그대로, 누르는 영역만 44px
    "#results-origin{min-height:44px;margin:-6px 0}" +
    // 지도 범례가 오른쪽 확대·축소 버튼 밑으로 들어가지 않게
    // 2026-12-02 미로틱킴 요청: 지도 위 '핀 번호 = 카드 번호 · 의료적 우선순위 아님' 안내는 뺀다 (모든 결과 화면)
    ".map-legend{display:none!important}" +
    // 2026-12-02: 검색 결과 제목 아래 '필수 조건 충족 n곳 · 이동시간순 · 분류' 줄은 빼고, '검색 결과' 제목을 키운다.
    // (지도 보기의 '현 위치 기준 가까운 순…' 안내는 그대로)
    // 지도 보기의 '현 위치 기준 가까운 순 · …' 줄도 숨긴다 (2026-12-02) → 결과 화면 제목 아래 회색 줄은 모두 숨김
    "#results-sub{display:none}" +
    // 2026-12-02: 결과 화면 오른쪽 위 '목록' 버튼은 뺀다 (목록은 아래 시트·손잡이로 연다)
    "#list-open{display:none!important}" +
    // 2026-12-02: 카드 병원 이름 오른쪽의 작은 › 화살표는 뺀다 (이름을 누르면 상세가 열리는 동작은 그대로)
    ".rcard .chev{display:none}" +
    // 2026-12-02: 상세 보기 맨 위의 '조회 기관 50곳 · 지도에 검색 결과 5곳 표시', '출발지: … 내 위치를 누르면…' 안내는 숨긴다 (내용은 계속 갱신됨)
    "#more > #status,#more > #my-location-status{display:none}" +
    // 2026-12-02: 상세 보기 아래 추천 영역의 '표준지침(2023) 기준 · 강원 지침 확인 전' 꼬리표와
    // '흉통 · … · 조건 일치 5곳 … 제외' 요약 줄은 숨긴다 (내용은 계속 갱신되어 화면 동작에 쓰임)
    "#recommend-area > .rules-badge,#recommend-area > #recommend-status{display:none}" +
    // '환자 상태가 바뀌었나요? → 바꿔서 다시 찾기' 칸도 숨긴다 (미로틱킴 결정 2026-12-02. 바뀐 조건은 홈에서 다시 검색)
    "#refine-form{display:none!important}" +
    // 카드 아래 끝 ~ 병원 상세정보 상자 사이를 0.5cm(약 19px)로 맞춘다
    "#more > #hospital-detail{margin-top:9px}" +
    // 2026-12-02: 상세의 '출발지 기준 · 이동거리 · 예상 n분' 줄은 카드에 같은 내용이 있어 검색 결과에서는 숨긴다
    // (지도 보기에서는 카드가 없어 이 줄이 유일한 이동시간 표시라 남긴다)
    "body:not(.map-mode) #more #route-info{display:none}" +
    "#detail-fields .nb-hide{display:none}" +
    // '필터' 버튼은 흰 상단 바의 세로 가운데에, '출발:' 줄은 왼쪽으로 0.3cm(약 11px) 당긴다 (2026-12-02 요청)
    ".results-head .head-btns{align-self:center}" +
    "#results-origin{margin-left:-11px}" +
    // 제목 아래 안내 줄을 숨긴 뒤 제목 칸이 '검색 결과' 글자 폭으로 줄어 주소가 '…'로 잘렸다 → 제목 칸이 남은 폭을 다 쓰게
    ".rh-main>div:not(.head-btns){flex:1}" +
    ".results-head h2{font-size:24px;letter-spacing:-.4px}" +
    "@media (max-width:400px){.results-head h2{font-size:21px}}" +
    // 제목을 뒤로(<) 화살표 바로 오른쪽에 붙이고, 화살표 높이를 제목 글줄 가운데에 맞춘다
    // 화살표 끝과 제목 사이 약 21px (미로틱킴 요청: 붙인 상태에서 0.4cm ≈ 15px 더 띄움)
    ".rh-main{gap:0}#results-back{width:36px;height:36px;justify-items:end;margin-right:8px}" +
    ".tag{font-size:12px}" +
    ".guide-banner summary{min-height:44px;line-height:44px}" +
    ".layer .layer-h{margin:0 0 4px;font-size:13px;color:var(--muted);font-weight:700}" +
    ".explain-foot{font-size:13px}" +
    // 2026-12-01: 맨 위 '작업 건' 띠는 화면에서 뺀다. 기록은 서버 JSON(data/cases/)에 계속 저장되고, 홈 메뉴 '작업 건·연락 기록'에서 열 수 있다.
    ".casebar{display:none!important}body.results .results-head{top:0}.offline{top:0}" +
    // 추천 목록 줄 간격만 조금 줄인다 (시트를 높이면 지도에 5곳 핀이 다 안 보여서 높이는 그대로 둔다)
    "@media (max-width:599px){.pick-list button{padding:6px 12px}}" +
    // 2026-12-01: 아이패드(폭 600 이상) 홈 화면. 입력칸·버튼을 키우고, 검색 버튼 아래에 '최근 작업 건'과 안내 3칸을 붙인다.
    // 휴대폰 폭(599 이하)은 원래 화면 그대로 둔다.
    ".home-case{display:none}" +
    "@media (min-width:600px){" +
      ".home .hero{padding:26px 28px 0}.home .hero h1{font-size:27px}" +
      ".home .home-form{padding-left:28px;padding-right:28px}" +
      ".home .field-label{font-size:16px;margin-top:26px}" +
      ".home .searchbox{padding:16px}#origin-query,#symptom-query{font-size:17px}#symptom-query{min-height:80px}" +
      "#use-location{min-height:52px;font-size:16px}" +
      ".home .ktas{gap:10px}.home .ktas button{height:62px;font-size:21px}.home .ktas button small{font-size:12px}" +
      "#symptom-button{min-height:58px;font-size:18px}" +
      // 작업 건은 따로 상자를 만들지 않고, 하단 안내 칸의 맨 윗줄로 넣는다 (검색 버튼이 화면의 중심으로 남게).
      ".home-case{display:flex;grid-column:1/-1;align-items:center;gap:10px;width:100%;min-height:50px;padding:0 18px;" +
        "border:none;border-bottom:1px solid var(--line);background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}" +
      ".home-case:hover{background:#eef1f5}.home-case:focus-visible{outline:3px solid var(--teal);outline-offset:-3px}" +
      ".home-case .hc-k{font-size:13px;font-weight:600;color:var(--muted)}" +
      ".home-case .hc-v{font-size:14px;font-weight:700;color:#1f2937;font-variant-numeric:tabular-nums}" +
      ".home-case .hc-v.empty{font-weight:500;color:var(--muted)}" +
      ".home-case .hc-go{margin-left:auto;font-size:13px;font-weight:700;color:var(--teal);white-space:nowrap}" +
      ".home .trust{margin:auto 28px 20px;border:1px solid var(--line);border-radius:14px;overflow:hidden}" +
      ".home .trust div{padding:16px 8px;font-size:13px}" +
    "}" +
    "body.map-mode .map-legend,body.map-mode #card-prev,body.map-mode #card-next{display:none}" +
    // 지도 오른쪽 '내 위치' 화살표 버튼: 숨긴 글자(크기 0)가 격자 한 칸을 차지해 아이콘이 아래로 밀려 있었다 → 가운데 정렬
    "#my-location{display:flex;align-items:center;justify-content:center}" +
    "</style>");
  // 홈 하단 안내 칸 맨 윗줄 '주변 병원 지도' (아이패드 폭에서만 보임). 추천을 받기 전에 출발지 주변에 어떤 응급의료기관이
  // 있는지 전체 핀으로 보여준다. 메뉴의 '지도에서 전체 기관 보기'와 같은 화면을 열고, 출발지가 있으면 그 주변으로 확대한다.
  // (작업 건 기록은 메뉴 '작업 건·연락 기록·전달 요약'에서 계속 열 수 있다.)
  (() => {
    const trust = document.querySelector(".home .trust");
    if (!trust) return;
    const row = document.createElement("button");
    row.type = "button";
    row.className = "home-case";
    row.innerHTML = '<span class="hc-k">주변 병원</span><span class="hc-v"></span><span class="hc-go">지도 보기 ›</span>';
    trust.prepend(row);
    const value = row.querySelector(".hc-v");
    const here = () => (typeof currentLocation === "undefined" ? null : currentLocation);
    const render = () => {
      value.classList.toggle("empty", !here());
      value.textContent = here() ? "출발지 근처 응급의료기관 한눈에" : "출발지를 정하면 그 주변으로 보여줘요";
      row.setAttribute("aria-label", "주변 응급의료기관 지도 보기");
    };
    render();
    document.addEventListener("originchange", () => setTimeout(render));
    new MutationObserver(render).observe(document.getElementById("my-location-status"), {childList: true, characterData: true, subtree: true});
    row.addEventListener("click", () => {
      const place = here();
      // 출발지가 없으면 '주변'을 정할 수 없으므로 지도를 열지 않고 출발지 입력으로 안내한다.
      if (!place) {
        value.classList.remove("empty");
        value.style.color = "var(--wait)";
        value.textContent = "출발지를 먼저 정해 주세요 ↑";
        const input = document.getElementById("origin-query");
        input?.scrollIntoView({block: "center", behavior: "smooth"});
        input?.focus({preventScroll: true});
        setTimeout(() => { value.style.color = ""; render(); }, 3500);
        return;
      }
      // 전체 보기가 지도를 강원 전체로 맞출 때, 그 한 번만 출발지 중심(약 반경 20~30km)으로 바꾼다.
      if (place) window.__medinaviNearby = map => {
        map.setCenter(new naver.maps.LatLng(place.latitude, place.longitude));
        map.setZoom(11);
        return true;
      };
      document.getElementById("menu-map").click();
      // 지도 범위 맞춤이 연달아 두 번 일어난다(전체 보기 → 이전 검색 결과 맞춤). 둘 다 출발지 중심으로 바꾸도록 잠시 유지한다.
      setTimeout(() => { window.__medinaviNearby = null; }, 600);
    });
  })();

  // ---- 주변 병원 지도 (결과 화면 '지도 보기' 모드) -------------------------------
  // 팀장님 hospital-route-view.js는 고치지 않고, 지도 보기 모드일 때만 원래 병원 핀을 숨기고 이 레이어를 보여준다.
  // - 핀 색 = 기관 유형(권역센터·지역센터·지역기관). 출발지 핀(파랑)과 구분된다.
  // - 확대(줌 12 이상)하면 핀 옆에 짧은 병원 이름을 붙인다.
  // - 병원을 골라도 다른 핀은 흐리게 남겨 주변을 계속 볼 수 있다.
  // - 이전 검색 결과가 있어도 지도 보기에서는 전체 병원을 보여준다 (검색 결과는 지우지 않음).
  window.medinaviNearby = (() => {
    const hrv = window.hospitalRouteView;
    if (!hrv) return null;
    const pins = [];
    let nmap = null, layer = [], selectedId = null, on = false, meLabel = null;
    const active = () => document.body.classList.contains("results") && document.body.classList.contains("map-mode");
    const LEVELS = [
      [/권역/, "권역응급의료센터", "#b45309"],
      [/지역응급의료센터/, "지역응급의료센터", "#0e6e80"],
      [/지역응급의료기관/, "지역응급의료기관", "#475569"],
    ];
    const levelOf = h => {
      const type = String(h.dutyEmclsName || "");
      for (const [pattern, name, color] of LEVELS) if (pattern.test(type)) return {name, color};
      return {name: type || "기관 유형 확인 필요", color: "#94a3b8"};
    };
    const shortName = full => {
      let name = String(full || "").replace(/^(의료법인|재단법인|학교법인|사회복지법인)\s*/, "")
        .replace(/^[가-힣]{1,8}(의료재단|재단)\s*/, "").replace(/강원특별자치도|강원도/, "").trim();
      return name.length > 9 ? name.slice(0, 8) + "…" : name;
    };
    const escText = value => String(value ?? "").replace(/[&<>"']/g, ch => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"}[ch]));
    const km = (a, b, c, d) => {
      const r = Math.PI / 180, x = Math.sin((c - a) * r / 2), y = Math.sin((d - b) * r / 2);
      return 12742 * Math.asin(Math.sqrt(x * x + Math.cos(a * r) * Math.cos(c * r) * y * y));
    };

    // 원래 핀 등록을 가로채 목록을 모은다. 원래 핀의 setMap은 '원래 보여야 하는 상태'만 기억하고, 지도 보기 중에는 숨긴다.
    const register = hrv.register;
    hrv.register = (map, hospital, marker) => {
      if (!nmap) naver.maps.Event.addListener(map, "zoom_changed", () => on && paint());
      nmap = map;
      const raw = marker.setMap.bind(marker);
      const pin = {hospital, marker, raw, wanted: marker.getMap()};
      marker.setMap = target => { pin.wanted = target; raw(on ? null : target); };
      pins.push(pin);
      return register(map, hospital, marker);
    };
    const select = hrv.select;
    hrv.select = hospital => { selectedId = hospital?.hpid || null; const result = select(hospital); paint(); return result; };
    const showAll = hrv.showAll;
    hrv.showAll = () => { selectedId = null; const result = showAll(); paint(); return result; };

    function icon(pin, zoom, near) {
      const level = levelOf(pin.hospital);
      const picked = pin.hospital.hpid === selectedId;
      const [w, h] = picked ? [38, 52] : [28, 38];
      // 이름: 고른 병원, 출발지에서 가까운 5곳, 또는 많이 확대했을 때(줌 13 이상)
      const label = picked || near.has(pin.hospital.hpid) || zoom >= 13 ? '<span class="nb-name">' + escText(shortName(pin.hospital.dutyName)) + "</span>" : "";
      return {
        content: '<div class="nb-pin' + (selectedId && !picked ? " dim" : "") + '"><svg width="' + w + '" height="' + h + '" viewBox="0 0 22 30" aria-hidden="true">' +
          '<path d="M11 29C8 24 1 17 1 11a10 10 0 0 1 20 0c0 6-7 13-10 18Z" fill="' + level.color + '" stroke="#fff" stroke-width="1.5"/>' +
          '<circle cx="11" cy="11" r="4" fill="#fff"/></svg>' + label + "</div>",
        size: new naver.maps.Size(w, h),
        anchor: new naver.maps.Point(w / 2, h),
      };
    }
    function paint() {
      const want = active();
      if (want !== on) {
        on = want;
        for (const pin of pins) pin.raw(on ? null : pin.wanted);
        if (!on) for (const marker of layer) marker.setMap(null);
      }
      if (!on) { meLabel?.setMap(null); return; }
      if (!nmap) return;
      // 파란 출발지 핀 옆에 '내 위치' 이름표 (원래 핀은 map.js 것이라 그대로 두고, 이름표만 같은 자리에 겹쳐 놓는다)
      const place = typeof currentLocation === "undefined" ? null : currentLocation;
      if (place) {
        const position = new naver.maps.LatLng(place.latitude, place.longitude);
        // 주소 출발지는 높이 41px 파란 핀, 기기 위치는 18px 빨간 점 → 이름표를 그 오른쪽 위에 붙인다
        const anchor = place.label ? new naver.maps.Point(-16, 40) : new naver.maps.Point(-12, 11);
        if (!meLabel) meLabel = new naver.maps.Marker({position, map: nmap, clickable: false, zIndex: 1100,
          icon: {content: '<span class="nb-me">내 위치</span>', size: new naver.maps.Size(56, 22), anchor}});
        meLabel.setPosition(position);
        meLabel.setIcon({content: '<span class="nb-me">내 위치</span>', size: new naver.maps.Size(56, 22), anchor});
        meLabel.setMap(nmap);
      } else meLabel?.setMap(null);
      if (!layer.length) {
        layer = pins.map(pin => {
          const marker = new naver.maps.Marker({position: pin.marker.getPosition(), map: nmap, title: pin.hospital.dutyName});
          naver.maps.Event.addListener(marker, "click", () => open(pin.hospital.hpid, false));
          marker.__pin = pin;
          return marker;
        });
      }
      const zoom = nmap.getZoom();
      const near = new Set(list().slice(0, 5).map(entry => entry.hpid));
      for (const marker of layer) {
        marker.setMap(nmap);
        marker.setIcon(icon(marker.__pin, zoom, near));
        marker.setZIndex(marker.__pin.hospital.hpid === selectedId ? 600 : 200);
      }
    }
    // 출발지 기준 직선거리 순 (실제 도로 이동시간은 상세에서 조회)
    function list() {
      const place = typeof currentLocation === "undefined" ? null : currentLocation;
      if (!place) return [];
      return pins.map(pin => {
        const position = pin.marker.getPosition();
        const level = levelOf(pin.hospital);
        return {hpid: pin.hospital.hpid, name: pin.hospital.dutyName, km: km(place.latitude, place.longitude, position.lat(), position.lng()), level: level.name, color: level.color};
      }).sort((a, b) => a.km - b.km);
    }
    function open(hpid, pan = true) {
      const pin = pins.find(item => item.hospital.hpid === hpid);
      if (!pin || typeof window.showHospitalDetail !== "function") return;
      window.showHospitalDetail(pin.hospital, window.medinaviData, hrv.routeFor(hpid));
      if (pan && nmap) nmap.panTo(pin.marker.getPosition());
    }
    new MutationObserver(paint).observe(document.body, {attributes: true, attributeFilter: ["class"]});
    // 출발지가 바뀌면(주소 지정·현재 위치) 이름표 자리를 옮긴다
    document.addEventListener("originchange", () => setTimeout(paint));
    new MutationObserver(paint).observe(document.getElementById("my-location-status"), {childList: true, characterData: true, subtree: true});
    // 색 범례 (지도 보기 모드에서만 보임)
    document.querySelector(".map-legend")?.insertAdjacentHTML("afterend",
      '<p class="nb-legend"><i style="background:#b45309"></i>권역센터 <i style="background:#0e6e80"></i>지역센터 <i style="background:#475569"></i>지역기관 <i style="background:#1d4ed8"></i>출발지</p>');
    document.head.insertAdjacentHTML("beforeend", "<style>" +
      ".nb-pin{position:relative}.nb-pin.dim{opacity:.45}" +
      ".nb-name{position:absolute;left:100%;top:3px;margin-left:2px;padding:1px 6px;border:1px solid #cbd5e1;border-radius:6px;background:#fffffff2;color:#0f172a;font:700 12px/1.5 system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 2px #0002}" +
      ".nb-legend{display:none;position:absolute;left:8px;top:8px;z-index:2;margin:0;padding:4px 8px;border-radius:8px;background:#ffffffe6;font-size:12px;color:#374151}" +
      ".nb-legend i{display:inline-block;width:9px;height:9px;margin:0 3px 0 6px;border-radius:50%;vertical-align:0}.nb-legend i:first-child{margin-left:0}" +
      "body.map-mode .nb-legend{display:block}" +
      ".nb-me{display:inline-block;padding:1px 7px;border:1px solid #fff;border-radius:6px;background:#1d4ed8;color:#fff;font:700 12px/1.6 system-ui,sans-serif;white-space:nowrap;box-shadow:0 1px 3px #0003}" +
      // 지도 보기는 추천 결과가 아니므로, 이전 검색의 AI 설명·적용 기준 배너는 숨긴다 (검색 결과 화면으로 돌아가면 다시 보임).
      "body.map-mode #explain-area,body.map-mode #guide-banner{display:none!important}" +
      "</style>");
    // 가까운 병원 목록 시트 내리기/올리기: 시트 위에 붙은 흰 손잡이 탭(약 3cm)을 누르거나 끌어서 시트를 끝까지 내리고 올린다.
    // 내리면 시트는 화면 아래로 숨고 손잡이 탭만 바닥에 남는다. (팀장님 원본 시트는 그대로, 위치만 옮김)
    const pick = document.getElementById("pick");
    const sheet = document.getElementById("result-sheet");
    const grip = document.createElement("button");
    grip.type = "button";
    grip.className = "nb-grip";
    grip.setAttribute("aria-controls", "result-sheet");
    grip.innerHTML = '<span class="bar" aria-hidden="true"></span>';
    document.body.append(grip);
    // 손잡이 탭을 시트 윗변에 붙인다 (시트 높이가 바뀌면 따라 움직임)
    const placeGrip = () => {
      const top = sheet.getBoundingClientRect().top;
      grip.style.bottom = (document.body.classList.contains("nb-collapsed") ? 0 : Math.max(0, innerHeight - top)) + "px";
    };
    new ResizeObserver(placeGrip).observe(sheet);
    addEventListener("resize", placeGrip);
    sheet.addEventListener("transitionend", placeGrip);
    // 2026-12-02: 지도 보기뿐 아니라 추천 결과(추천 목록·카드)에서도 같은 손잡이로 내리고 올린다.
    const canFold = () => document.body.classList.contains("results") && !document.body.classList.contains("map-failed") && !document.body.classList.contains("sheet-open");
    function setCollapsed(collapsed) {
      document.body.classList.toggle("nb-collapsed", collapsed);
      grip.setAttribute("aria-expanded", String(!collapsed));
      const what = document.body.classList.contains("map-mode") ? "가까운 병원 목록" : "추천 목록";
      grip.setAttribute("aria-label", what + (collapsed ? " 올리기" : " 내리기"));
      if (!collapsed) sheet.scrollTop = 0;
      requestAnimationFrame(placeGrip);
    }
    setCollapsed(false);
    new MutationObserver(() => requestAnimationFrame(placeGrip)).observe(document.body, {attributes: true, attributeFilter: ["class"]});
    let dragStart = null, dragged = false;
    const title = pick?.querySelector(".pick-title");
    for (const handle of [grip, title].filter(Boolean)) {
      handle.addEventListener("pointerdown", event => {
        if (!canFold()) return;
        dragStart = event.clientY; dragged = false;
        handle.setPointerCapture?.(event.pointerId);
      });
      handle.addEventListener("pointermove", event => {
        if (dragStart == null) return;
        const dy = event.clientY - dragStart;
        if (Math.abs(dy) < 30) return;
        dragged = true;
        setCollapsed(dy > 0);   // 아래로 끌면 접고, 위로 끌면 펼친다
        dragStart = null;
      });
      handle.addEventListener("pointerup", () => { dragStart = null; });
      handle.addEventListener("click", () => {
        if (!canFold()) return;
        if (dragged) { dragged = false; return; }
        setCollapsed(!document.body.classList.contains("nb-collapsed"));
      });
    }
    document.head.insertAdjacentHTML("beforeend", "<style>" +
      ".nb-grip{display:none}" +
      "@media (max-width:1023px){" +
        "body.results:not(.sheet-open):not(.map-failed) .nb-grip{display:grid;place-items:center;position:fixed;z-index:7;left:50%;transform:translateX(-50%);width:112px;height:28px;padding:0;border:0;border-radius:14px 14px 0 0;background:#fff;box-shadow:0 -4px 10px #0000001f;cursor:grab;touch-action:none}" +
        ".nb-grip .bar{width:40px;height:5px;border-radius:3px;background:#cbd5e1}" +
        ".nb-grip:focus-visible{outline:2px solid var(--teal);outline-offset:-2px}" +
        "body.results .result-sheet{transition:transform .22s cubic-bezier(.23,1,.32,1)}" +
        "body.results.nb-collapsed:not(.sheet-open):not(.map-failed) .result-sheet{transform:translateY(100%);box-shadow:none}" +
        "body.results .pick-title{cursor:pointer;touch-action:none;user-select:none}" +
      "}" +
      "@media (max-width:1023px) and (prefers-reduced-motion:reduce){body.results .result-sheet{transition:none}}" +
      "</style>");
    return {list, open, paint, setCollapsed};
  })();
  // 범례는 휴대폰 폭에서 한 줄에 들어가게 줄인다 (뜻은 같음: 핀 번호는 카드 번호이고 의료적 우선순위가 아님).
  const legend = $(".map-legend");
  if (legend) legend.textContent = "핀 번호 = 카드 번호 · 의료적 우선순위 아님";
  // 결과 머리글에 출발지 줄이 더해져 높이가 바뀌므로, 지도 시작 위치(--rh)를 실제 머리글 아래로 맞춘다 (지도 위쪽이 가려지지 않게).
  const resultsHead = $(".results-head");
  new ResizeObserver(() => {
    const bottom = resultsHead.getBoundingClientRect().bottom;
    if (bottom > 0) document.documentElement.style.setProperty("--rh", Math.ceil(bottom) + "px");
  }).observe(resultsHead);
  const resultsOrigin = document.createElement("button");
  resultsOrigin.type = "button";
  resultsOrigin.id = "results-origin";
  $("#results-sub").after(resultsOrigin);
  function renderResultsOrigin() {
    const place = origin();
    // 휴대폰 폭에서 앞부분 '강원특별자치도'에 칸을 다 쓰지 않도록 도 이름은 뺀다 (전체 주소는 aria-label에 유지).
    const full = place ? (place.label || "기기 현재 위치") : "위치 확인 전";
    const label = full.replace(/^강원(특별자치)?도\s+/, "");
    // 지도 보기(주변 병원)에서는 '현 위치:'로 부른다 (검색 결과에서는 '출발:').
    const prefix = document.body.classList.contains("map-mode") ? "현 위치: " : "출발: ";
    resultsOrigin.innerHTML = icon("pin") + '<span class="o-text">' + prefix + esc(label) + '</span><span class="o-change">변경</span>';
    resultsOrigin.setAttribute("aria-label", "출발지 " + full + ", 눌러서 주소 바꾸기");
  }
  renderResultsOrigin();
  // 조건 확인 시트를 같은 조건 그대로 다시 열고 주소 칸만 펼친다. 주소를 고른 뒤 '이 조건으로 검색'을 누르면 다시 찾는다.
  let keepAiValues = null;
  resultsOrigin.addEventListener("click", () => {
    keepAiValues = aiValues;
    dialog.showModal();
    setTimeout(() => {
      if (keepAiValues) { aiValues = keepAiValues; keepAiValues = null; fillSummary(); }   // 다시 열어도 'AI 해석/직접 수정' 표시는 처음 그대로
      setEdit(true);                 // 주소 칸은 '조건 수정' 안에 있다
      inline.hidden = false;
      $("#origin-reset").setAttribute("aria-expanded", "true");
      q2.focus();
      q2.scrollIntoView({block: "center", behavior: smooth()});
    }, 30);
  });

  // ② AI 설명은 참고용임을 제목에서 바로 알리고, '1순위'는 의료적 우선순위로 읽히지 않게 '1번'(카드 번호)으로 바꾼다.
  const explainLabel = $("#explain-box .explain-label");
  if (explainLabel) explainLabel.textContent = "AI 설명(참고)";
  const explainReasons = $("#explain-reasons");
  // ③ 병원별 긴 설명은 각 카드의 'AI 참고' 한 줄로 옮기고, 아래 전체 목록은 접어 둔다 (요약 문단·안내 문구는 그대로).
  const reasonsFold = document.createElement("details");
  reasonsFold.className = "ai-all";
  reasonsFold.innerHTML = '<summary>병원별 AI 설명 전체 보기</summary>';
  explainReasons.before(reasonsFold);
  reasonsFold.append(explainReasons);
  // 2026-12-02 미로틱킴 요청: 'AI 설명(참고)' 제목과 요약 문단은 숨기고, 병원별 설명(왜 그 번호인지)만 보여 준다.
  // 구급대원이 순서의 이유를 바로 읽도록 병원별 설명은 펼친 채로 둔다. 맨 아래 '참고용·전화 확인' 안내는 그대로.
  reasonsFold.open = true;
  // 표준지침 적용 기준 배너는 결과 시트 맨 위 대신 AI 설명 아래로 옮긴다 (2026-12-02 요청, 내용·동작은 그대로)
  const guideBanner = $("#guide-banner"), explainArea = $("#explain-area");
  if (guideBanner && explainArea) {
    // 결과 시트의 맨 끝으로 둔다: 목록 보기에서는 AI 설명 바로 아래, 상세 보기에서는 상세 정보 맨 아래 (2026-12-02)
    $("#result-sheet").append(guideBanner);
    document.head.insertAdjacentHTML("beforeend", "<style>#result-sheet > #guide-banner:last-child{margin:10px 0 0}</style>");
  }
  document.head.insertAdjacentHTML("beforeend", "<style>#explain-box .explain-label,#explain-summary{display:none}#explain-box .ai-all{margin-top:0}</style>");
  new MutationObserver(() => {
    const items = [...explainReasons.querySelectorAll("li")];
    for (const strong of explainReasons.querySelectorAll("li > strong")) {
      const text = strong.textContent.replace(/^(\d+)순위 /, "$1번 ");
      if (text !== strong.textContent) strong.textContent = text;
    }
    reasonsFold.querySelector("summary").textContent = "병원별 AI 설명 전체 보기" + (items.length ? " (" + items.length + "곳)" : "");
    // 카드와는 병원 이름으로 맞춘다 (번호가 어긋나도 엉뚱한 카드에 붙지 않게). 문장 앞의 '○○병원은'은 카드 제목과 겹쳐 뺀다.
    aiLines.clear();
    for (const item of items) {
      const strong = item.querySelector("strong");
      const name = (strong?.textContent || "").replace(/^\d+번 /, "").replace(/:\s*$/, "").trim();
      const card = [...track.children].find(child => child.dataset?.name === name);
      if (!card) continue;
      const full = item.textContent.slice((strong?.textContent || "").length).trim()
        .replace(new RegExp("^" + name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(은|는|의)?\\s*"), "");
      if (full) aiLines.set(card.dataset.hpid, {full});
    }
    for (const card of track.children) {
      if (!card.dataset?.hpid) continue;
      card.querySelector(".ai-line")?.remove();
      const html = aiLineHtml(card.dataset.hpid);
      if (html) card.querySelector(".layer")?.insertAdjacentHTML("afterend", html);
    }
    requestAnimationFrame(fitTrack);
  }).observe(explainReasons, {childList: true, subtree: true});
  // 상세 토글은 이름을 바꾸지 않고 '상세 보기/상세 닫기'로 같은 대상을 가리킨다 (전에는 '지도 보기'로 바뀌어 다른 버튼처럼 보였다).
  function moreLabel(open) { return open ? "상세 닫기" : "상세 보기"; }   // 2026-12-02: 뒤의 작은 ▴/▾ 화살표는 뺌
  function setMore(open) {
    more.hidden = !open;
    document.body.classList.toggle("sheet-open", open);
    moreToggle.setAttribute("aria-expanded", String(open));
    moreToggle.textContent = moreLabel(open);
    // 카드 안의 같은 버튼도 맞춘다 (이송 후보 추가 자리에 둠).
    for (const button of document.querySelectorAll('.rcard [data-act="more"]')) {
      button.setAttribute("aria-expanded", String(open));
      button.lastChild.textContent = moreLabel(open);
    }
  }
  moreToggle.addEventListener("click", () => setMore(more.hidden));
  // 상단 '목록' = 추천 목록 보기로 (추천 목록이 없으면 전체 목록·상세를 연다)
  $("#list-open").addEventListener("click", () => {
    if (!$("#pick").hidden) { setMore(false); setListMode(true); $("#result-sheet").scrollTop = 0; return; }
    setMore(true);
    $("#recommend-area").hidden ? null : $("#recommend-results").scrollIntoView({behavior: smooth(), block: "start"});
  });

  // 지도를 못 불러오면 지도를 숨기고 목록으로 계속 일할 수 있게 한다.
  new MutationObserver(() => {
    const failed = /지도를 (불러오지|표시하지) 못|지도.*실패/.test($("#status").textContent);
    document.body.classList.toggle("map-failed", failed);
    if (failed) setMore(true);
  }).observe($("#status"), {childList: true, characterData: true, subtree: true});

  // 필터·메뉴 시트
  const filterSheet = $("#filter-sheet");
  const menuSheet = $("#menu-sheet");
  for (const button of document.querySelectorAll("[data-close]")) button.addEventListener("click", () => button.closest("dialog").close());
  $("#filter-open").addEventListener("click", () => filterSheet.showModal());
  $("#menu-open").addEventListener("click", () => menuSheet.showModal());
  $("#menu-filter").addEventListener("click", () => { menuSheet.close(); filterSheet.showModal(); });
  $("#menu-case").addEventListener("click", () => { menuSheet.close(); Case.openCase(); });
  $("#menu-map").addEventListener("click", () => {
    menuSheet.close();
    source = "map";
    renderCards();
    setView("results");
    $("#all").click();
  });


  // ---- 추가(표준지침 2023): 결과 위 적용 기준 배너와 경고 -------------------
  const banner = $("#guide-banner");
  document.addEventListener("medinavi-recommend-done", event => {
    const result = event.detail;
    if (!banner || !result) return;
    const head = result.guides.map(item => item.title).join(" / ");
    $("#guide-banner-main").textContent = head + (result.severityText ? " · " + result.severityText.replace(/ 기준$/, "") : "") + " · " + result.ageText;
    const notes = $("#guide-banner-notes");
    notes.replaceChildren();
    for (const text of [...result.guides.map(item => item.label + ": " + item.title + (item.source ? " (" + item.source + ")" : "")), ...result.notes,
      "조건은 맞지만 지침 등급보다 낮은 가까운 기관은 '의료지도 필요'로 따로 보여줘요."]) {
      const li = document.createElement("li");
      li.textContent = text;
      notes.append(li);
    }
    const warn = [result.helicopter, ...result.exclusions].filter(Boolean).join(" ");
    $("#guide-banner-warn").hidden = !warn;
    $("#guide-banner-warn").textContent = warn;
    banner.hidden = false;
  });
  // 조건 검색이나 새 추천을 시작하면 이전 기준 배너를 숨긴다.
  document.addEventListener("medinavi-search", () => { if (banner) banner.hidden = true; });

  // ---- ③ 결과 카드 --------------------------------------------------------
  const track = $("#card-track");
  const count = $("#card-count");
  const sub = $("#results-sub");
  const recommendArea = $("#recommend-area");
  const recommendList = $("#recommend-results");
  const recommendStatus = $("#recommend-status");
  const conditionList = $("#search-results");
  let source = "";          // recommend | condition | map
  let quiet = false;        // 카드 넘기기로 선택할 때는 상세 패널을 펼치지 않는다
  let shown = 0;

  const hospitalOf = id => window.medinaviData?.items?.find(hospital => hospital.hpid === id) || null;
  const listOf = () => (source === "recommend" ? recommendList : source === "condition" ? conditionList : null);
  const MAX_CARDS = 5;
  // 순위에 들지 못한 기관도 빼지 않고 이름표를 달아 5장까지 채운다 (교수님 피드백: 확인 필요 기관은 아래에 표시).
  const TIERS = [
    {id: "guided", list: "#recommend-guided-list", label: "의료지도 필요", cls: "t-guided"},
    {id: "partial", list: "#recommend-partial-list", label: "일부 조건 일치", cls: "t-partial"},
    {id: "unknown", list: "#recommend-unknown-list", label: "조건 확인 필요", cls: "t-unknown"},
    {id: "capacity", list: "#recommend-capacity-list", label: "지금 수용 어려움", cls: "t-busy"},
  ];
  function supplementEntries(have) {
    const out = [];
    const seen = new Set(have.map(entry => entry.hpid));
    for (const tier of TIERS) {
      for (const item of $(tier.list)?.children || []) {
        if (have.length + out.length >= MAX_CARDS) return out;
        const button = item.querySelector("button[data-hpid]");
        // call.js가 붙인 전화 버튼(<a>) 글자는 빼고 읽는다.
        const text = button ? button.textContent : [...item.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent).join("");
        const name = text.split(" · ")[0].trim();
        // '조건 확인 필요' 목록은 기관 ID가 없어 이름으로 찾는다. 같은 이름이 여러 곳이면 넣지 않는다.
        const matches = button ? [hospitalOf(button.dataset.hpid)].filter(Boolean) : (window.medinaviData?.items || []).filter(h => h.dutyName === name);
        if (matches.length !== 1 || seen.has(matches[0].hpid)) continue;
        seen.add(matches[0].hpid);
        out.push({hpid: matches[0].hpid, hospital: matches[0], minutes: text.match(/약 (\d+)분/)?.[1], km: "", first: text,
          tier, reason: text.split(" — ").slice(1).join(" — ").trim()});
      }
    }
    return out;
  }
  function entries() {
    const list = listOf();
    const ranked = list ? [...list.children].map(item => {
      const main = item.querySelector(":scope > button[data-hpid]");
      if (!main) return null;
      const first = main.textContent.split("\n")[0];
      return {hpid: main.dataset.hpid, hospital: hospitalOf(main.dataset.hpid) || {}, minutes: first.match(/약 (\d+)분/)?.[1], km: first.match(/([\d.]+)km/)?.[1], first};
    }).filter(Boolean) : [];
    return source === "recommend" ? ranked.concat(supplementEntries(ranked)) : ranked;
  }

  // 증상과 직접 관련된 시술·장비(중증질환·장비 판정)를 최대 3개 꺼낸다. 참고 항목이어도 판단에 필요하므로 포함한다.
  // 상태는 가능 / 불가 / 정보 없음(병원 미제공·실시간 없음)으로 바꿔 보여 준다. 판정(순위)은 바꾸지 않는다.
  const CAP_LABEL = {"가능": {text: "가능", cls: "st-ok", mark: "✓"}, "불가": {text: "불가", cls: "st-bad", mark: "✖"}, "확인 필요": {text: "정보 없음", cls: "st-unk", mark: "?"}};
  function keyCaps(hpid) {
    const seen = new Set();
    return (window.medinaviJudge?.checksFor?.(hpid) || [])
      .filter(check => (check.type === "illness" || check.type === "equipment") && !seen.has(check.name) && seen.add(check.name))
      .slice(0, 3)
      .map(check => ({name: check.name, ...(CAP_LABEL[check.status] || CAP_LABEL["확인 필요"])}));
  }
  // 병원 공지가 있으면 '조건 일치'를 초록으로 두지 않는다 (공지 내용을 먼저 확인하라는 표시, 판정은 그대로).
  const hasNotice = hpid => Boolean(window.medinaviRealtime?.noticeText?.(hpid));
  // AI 설명(참고)의 병원별 문장을 카드에 한 줄로 붙인다. hpid → {short, full}. 새 검색이면 비운다.
  const aiLines = new Map();
  function aiLineHtml(hpid) {
    const line = aiLines.get(hpid);
    if (!line) return "";
    return '<button type="button" class="ai-line" data-act="ai" aria-expanded="false">' +
      '<span class="ai-tag">AI 참고</span><span class="ai-text">' + esc(line.full) + '</span></button>';
  }
  // '조건 일치 2/2'만으로는 무엇이 맞았는지 모르므로, 충족한 조건 이름을 붙인다 (예: 조건 일치 2/2: 응급실 병상·순환기내과).
  function matchText(checks) {
    const n = status => checks.filter(check => check.status === status).length;
    const ok = checks.filter(check => check.status === "가능").map(check => check.name);
    return "조건 일치 " + n("가능") + "/" + checks.length + (ok.length ? ": " + ok.join("·") : "") +
      (n("확인 필요") ? " · 확인 필요 " + n("확인 필요") : "") + (n("불가") ? " · 불일치 " + n("불가") : "");
  }

  function cardOf(entry, index) {
    const {hpid, hospital, minutes: time, km, first} = entry;
    const name = hospital.dutyName || first;
    const phone = Case.phoneOf(hospital);
    const realtime = window.medinaviRealtime?.summary?.(hpid) || "";
    const notice = window.medinaviRealtime?.noticeText?.(hpid) || "";
    const contact = Case.current(hpid);
    const info = Case.STATUS[contact?.status || "none"];
    const isCandidate = Case.isCandidate(hpid);
    // 이번 검색 조건 판정(공공데이터): 개수로 요약하고, 조건별 근거는 펼쳐서 본다. 확인 필요·불일치는 항상 보인다.
    const judge = window.medinaviJudge;
    const checks = (judge?.checksFor?.(hpid) || []).filter(check => check.kind !== "reference");
    const n = status => checks.filter(check => check.status === status).length;
    const noticeWarn = Boolean(notice) && !n("불가");
    const condLine = checks.length
      ? '<li class="' + (n("불가") ? "st-bad" : (n("확인 필요") || noticeWarn) ? "st-wait" : "st-ok") + '"><span class="mark" aria-hidden="true">' + (n("불가") ? "✖" : noticeWarn ? "!" : n("확인 필요") ? "?" : "✓") + '</span><span>' +
          esc(matchText(checks)) +
          (noticeWarn ? ' · <strong>공지 확인 필요</strong>' : '') +
          '<details class="why"><summary>조건별 근거</summary><ul>' + checks.map(check => '<li>' + esc(judge.checkText(check)) + '</li>').join("") + '</ul></details></span></li>'
      : source === "condition"
        ? '<li class="st-ok"><span class="mark" aria-hidden="true">✓</span><span>고른 조건(기관 유형·과목·질환): 조회 정보상 일치</span></li>'
        : '<li class="st-unk"><span class="mark" aria-hidden="true">?</span><span>조건별 판정 정보 없음</span></li>';
    const tier = entry.tier;
    const rankBadge = tier
      ? '<span class="rank ' + tier.cls + '">' + (index + 1) + ' 참고<small>' + tier.label + '</small></span>'
      : '<span class="rank">' + (index + 1) + '<small>이동시간순</small></span>';
    // 의료지도 필요: 조건은 맞지만 지침 등급보다 낮은 기관 (표준지침: 의료지도를 받으면 가까운 기관으로 이송 가능)
    const guidedText = tier?.id === "guided" ? (entry.reason || "").replace(/ · 조건 일치$/, "") : "";
    const tierLine = tier?.id === "guided"
      ? '<li class="st-wait"><span class="mark" aria-hidden="true">△</span><span>지침 등급보다 낮은 기관' + (guidedText ? ': ' + esc(guidedText) : '') +
          ' · 의료지도를 받으면 이송할 수 있어요</span></li>'
      : tier
      ? '<li class="' + (tier.id === "capacity" ? "st-bad" : "st-wait") + '"><span class="mark" aria-hidden="true">' + (tier.id === "capacity" ? "✖" : "?") + '</span><span>' +
          tier.label + (entry.reason ? ': ' + esc(entry.reason) : '') + ' · 병원에 직접 확인 필요</span></li>'
      : condLine;
    return '<article class="rcard' + (tier ? ' is-ref' : '') + '" data-index="' + index + '" data-hpid="' + esc(hpid) + '" data-name="' + esc(name) + '" data-tier="' + (tier?.id || "") + '" aria-label="' + (index + 1) + '번째 기관' + (tier ? ', ' + tier.label : '') + '">' +
      '<button type="button" class="rcard-top" data-act="route" aria-label="' + esc(name) + ' 경로 보기">' + rankBadge +
      '<span><span class="rname">' + esc(name) + '</span>' + (isCandidate ? '<span class="cand-flag">이송 후보</span>' : '') +
      '<span class="rtype">' + esc(window.medinaviJudge?.typeText(hospital) || hospital.dutyEmclsName || "기관 구분 확인 필요") + '</span></span><span class="chev">' + icon("next") + '</span></button>' +
      (time ? '<p class="rtime">' + icon("car") + '예상 ' + time + '분' + (km ? ' · ' + km + 'km' : '') + ' <small>일반 자동차 기준</small></p>' : '<p class="rtime">' + icon("car") + '이동시간 확인 필요</p>') +
      '<div class="layer"><p class="layer-h">공공데이터 · 병원 입력값 (실제와 다를 수 있음)</p><ul>' +
        tierLine +
        keyCaps(hpid).map(cap => '<li class="' + cap.cls + ' cap"><span class="mark" aria-hidden="true">' + cap.mark + '</span><span>' +
          esc(cap.name) + ': <strong>' + cap.text + '</strong></span></li>').join("") +
        (realtime ? '<li><span class="mark" aria-hidden="true">▣</span><span>' + esc(realtime) + '</span></li>'
                  : '<li class="st-unk"><span class="mark" aria-hidden="true">?</span><span>병상 정보 미제공 (0이나 불가가 아님)</span></li>') +
        (notice ? '<li class="st-wait"><span class="mark" aria-hidden="true">!</span><span>' + esc(notice) + '</span></li>' : '') +
      '</ul></div>' +
      aiLineHtml(hpid) +
      // [보류 2026-11-19] '이번 환자 수용 확인' 칸은 카드에서 뺐다. 연락 기록 기능(결과 기록·작업 건)은 그대로 동작한다.
      // 나중에 결과 화면에서 병원 이름 옆 작은 표시(연락한 병원만)로 다시 넣을지 정한다. (contact·info 값은 그때 쓴다)
      '<div class="ractions">' +
        (phone ? '<a class="btn teal" data-act="call" href="tel:' + esc(phone.number.replace(/-/g, "")) + '" aria-label="' + phone.kind + ' 전화 ' + esc(phone.number) + ' (전화 앱 열기)">' + icon("phone") + phone.kind + ' 전화</a>'
               : '<a class="btn" aria-disabled="true">' + icon("phone") + '등록 번호 없음</a>') +
        // 2026-12-02 길안내 모드: 앱을 바꾸지 않고 이 화면에서 병원까지 안내 (nav-mode.js)
        '<button type="button" class="btn navy" data-act="nav" aria-label="' + esc(name) + ' 길안내 시작">' + icon("nav") + '길안내</button>' +
        '<button type="button" class="btn small" data-act="more" aria-controls="more" aria-expanded="' + !more.hidden + '">' + icon("list") + moreLabel(!more.hidden) + '</button>' +
      '</div></article>';
  }

  function renderCards(keep = false) {
    const list = entries();
    Case.setResults(list.map(entry => ({hpid: entry.hpid, name: entry.hospital.dutyName, minutes: entry.minutes, km: entry.km})));
    if (!keep) { shown = 0; window.medinaviNearby?.setCollapsed(false); }   // 새 결과는 목록을 올린 상태로 시작
    // 지도 보기(추천 전 전체 핀)에서는 제목을 '주변 병원'으로 하고, 번호 핀이 없으므로 '핀 번호' 범례를 숨긴다.
    const headTitle = document.querySelector(".results-head h2");
    if (headTitle) headTitle.textContent = source === "map" ? "주변 병원" : "검색 결과";
    document.body.classList.toggle("map-mode", source === "map");
    renderResultsOrigin();   // '현 위치:' / '출발:' 말머리를 모드에 맞춘다
    const pickTitle = $(".pick-title")?.firstChild;
    if (pickTitle) pickTitle.textContent = source === "map" ? "가까운 병원 " : "추천 목록 ";
    if (source === "map") {
      // 지도 보기: 출발지 기준 가까운 순 목록(직선거리 상위 8곳)을 추천 목록 자리에 보여준다. 추천 순위가 아니다.
      const near = window.medinaviNearby?.list() || [];
      if (!keep) { setMore(false); window.medinaviNearby?.setCollapsed(false); $("#result-sheet").scrollTop = 0; }   // 새로 들어오면 이전 상세는 닫고 목록을 펼친 채 맨 위부터
      count.textContent = "";
      track.innerHTML = '<p class="empty-card">지도에서 병원 핀을 누르면 상세 정보가 열려요.</p>';
      if (!near.length) {
        sub.textContent = "강원 응급의료기관 " + (window.medinaviData?.items?.length || "") + "곳 · 핀을 누르면 상세";
        renderPick([]);
        return;
      }
      sub.textContent = "현 위치 기준 가까운 순 · 핀이나 목록을 누르면 상세";
      pickBox.hidden = false;
      $("#pick-note").textContent = "(직선거리 · 실제 이동시간은 상세에서)";
      pickList.innerHTML = near.slice(0, 8).map((entry, index) =>
        '<li><button type="button" data-nb="' + esc(entry.hpid) + '" style="border-left-color:' + entry.color + '">' +
        '<span><span class="p-rank">' + (index + 1) + '</span><span class="p-name">' + esc(entry.name) + '</span></span>' +
        '<span class="p-sub">' + entry.km.toFixed(1) + "km · " + esc(entry.level) + "</span></button></li>").join("");
      setListMode(true);
      return;
    }
    track.innerHTML = list.map(cardOf).join("");
    renderPick(list);
    // 결과(기관 구성)가 새로 바뀌었을 때만 추천 목록 보기로 시작한다. 같은 결과를 다시 그릴 때는 지금 보기를 유지한다.
    const listKey = source + ":" + list.map(entry => entry.hpid).join(",");
    if (!keep && listKey !== lastListKey) { lastListKey = listKey; setListMode(list.length > 0); }
    const busy = source === "recommend" && /있어요\.$/.test(recommendStatus.textContent);   // "…확인하고 있어요."
    const rankedCount = list.filter(entry => !entry.tier).length;
    const refCount = list.length - rankedCount;
    if (list.length) {
      sub.textContent = (source === "recommend" ? "필수 조건 충족 " : "조건 일치 ") + rankedCount + "곳" + (refCount ? " + 참고 " + refCount + "곳" : "") + " · 이동시간순 · " + (searchLabel && source === "recommend" ? searchLabel : "직접 검색");
      count.textContent = (shown + 1) + " / " + list.length;
      if (keep) track.scrollLeft = shown * track.clientWidth;
    } else if (busy || (source === "recommend" && !recommendStatus.textContent)) {
      sub.textContent = recommendStatus.textContent || "조건에 맞는 기관을 찾고 있어요.";
      count.textContent = "";
      track.innerHTML = '<p class="empty-card">' + esc(sub.textContent) + '</p>';
    } else {
      sub.textContent = "필수 조건을 모두 충족한 기관이 없어요.";
      count.textContent = "";
      track.innerHTML = '<p class="empty-card">' + esc(recommendStatus.textContent || "조건을 바꿔 다시 찾아 주세요.") +
        '<br><span class="note">조건은 자동으로 넓히지 않아요. 아래 \'확인 필요\'·\'지금 수용 어려움\' 목록을 보거나 조건을 직접 바꿔 주세요.</span></p>';
      setMore(true);
    }
    $("#card-prev").disabled = shown <= 0;
    $("#card-next").disabled = shown >= list.length - 1;
  }

  // ---- 추천 목록 보기 (결과 화면 기본) → 항목을 누르면 카드 + 상세 ----------------
  var lastListKey = "";   // renderCards가 먼저 정의돼 있어 var로 둔다

  // 지도 번호 핀: 선택하지 않은 번호 핀은 연두색으로 (선택된 핀만 짙은 녹색·크게).
  // 핀 모양은 hospital-route-view.js(원본)가 만들므로, 그 색(#126c60)만 바꿔 그리도록 지도 핀의 setIcon을 감싼다.
  const UNSELECTED = 'fill="#126c60"';
  const LIGHT = 'fill="#7cb342"';
  (function patchPins(tries) {
    const proto = window.naver?.maps?.Marker?.prototype;
    if (!proto) { if (tries < 100) setTimeout(() => patchPins(tries + 1), 200); return; }
    if (proto.__medinaviLight) return;
    const setIcon = proto.setIcon;
    proto.setIcon = function (icon) {
      if (icon && typeof icon.content === "string" && icon.content.includes(UNSELECTED)) icon = {...icon, content: icon.content.replace(UNSELECTED, LIGHT)};
      return setIcon.call(this, icon);
    };
    proto.__medinaviLight = true;
    // 검색 직후 1번 경로를 그릴 때 지도가 경로에만 확대되지 않도록, 그 한 번은 결과 5곳 + 출발지가 모두 보이게 맞춘다.
    const mapProto = window.naver.maps.Map.prototype;
    const fitBounds = mapProto.fitBounds;
    mapProto.fitBounds = function (bounds, margin) {
      // 홈 '주변 병원 지도'에서 연 경우: 강원 전체 대신 출발지 주변으로 맞춘다 (한 번만).
      const nearby = window.__medinaviNearby;
      if (nearby && nearby(this)) return;
      if (fitAllNext) {
        fitAllNext = false;
        const all = allResultsBounds();
        // 아이패드 폭(600px 이상)에서는 지도가 결과 시트 밑까지 깔리므로, 시트에 가린 만큼 아래 여백을 더 준다 (5곳 핀이 시트 뒤에 숨지 않게).
        const shell = document.querySelector(".map-shell")?.getBoundingClientRect();
        const sheetTop = document.getElementById("result-sheet")?.getBoundingClientRect().top;
        const hidden = shell && Number.isFinite(sheetTop) ? Math.max(0, shell.bottom - sheetTop) : 0;
        if (all) return fitBounds.call(this, all, {top: 60, right: 60, bottom: 50 + hidden, left: 50});
      }
      return fitBounds.call(this, bounds, margin);
    };
  })(0);
  var fitAllNext = false;
  function allResultsBounds() {
    const bounds = new naver.maps.LatLngBounds();
    let count = 0;
    for (const card of track.children) {
      const hospital = hospitalOf(card.dataset?.hpid);
      const lat = Number(hospital?.wgs84Lat), lon = Number(hospital?.wgs84Lon);
      if (hospital && Number.isFinite(lat) && Number.isFinite(lon) && String(hospital.wgs84Lat).trim()) { bounds.extend(new naver.maps.LatLng(lat, lon)); count++; }
    }
    const place = origin();
    if (place) bounds.extend(new naver.maps.LatLng(place.latitude, place.longitude));
    return count ? bounds : null;
  }
  const pickBox = $("#pick");
  const pickList = $("#pick-list");
  function setListMode(on) {
    document.body.classList.toggle("list-mode", Boolean(on) && !pickBox.hidden);
    requestAnimationFrame(fitTrack);
  }
  function condSummary(hpid) {
    const judge = window.medinaviJudge;
    const checks = (judge?.checksFor?.(hpid) || []).filter(check => check.kind !== "reference");
    if (!checks.length) return source === "condition" ? {text: "고른 조건: 조회 정보상 일치", cls: "p-ok"} : null;
    const n = status => checks.filter(check => check.status === status).length;
    const noticeWarn = hasNotice(hpid) && !n("불가");
    // 목록 한 줄은 길면 말줄임되므로 '공지 확인 필요'를 앞에 둔다 (안전 경고가 잘리지 않게).
    return {text: (noticeWarn ? "공지 확인 필요 · " : "") + matchText(checks),
            cls: n("불가") ? "p-bad" : (n("확인 필요") || noticeWarn) ? "p-wait" : "p-ok"};
  }
  // 목록 한 줄 요약: '가능'이 아닌 핵심 시술·장비만 짧게 (모두 가능이면 표시하지 않음)
  function capsLine(hpid) {
    const weak = keyCaps(hpid).filter(cap => cap.text !== "가능");
    if (!weak.length) return null;
    return {text: weak.map(cap => cap.name + " " + cap.text).join(" · "), cls: weak.some(cap => cap.text === "불가") ? "p-bad" : "p-wait"};
  }
  // 2026-12-02: 추천 목록의 '응급실 14/17 (원활) · 6분 전' 줄에서 '(원활)' 자리에 작은 병상 게이지(아래가 트인 원형, 270°)를 넣는다.
  // 채워진 길이 = 가용/전체 병상, 색 = 혼잡도(realtime.js 기준: 50% 이상 원활=초록, 20~50% 보통=주황, 20% 미만=부족·0 이하=포화 빨강),
  // 원 안 글자 = 원활/보통/부족/포화. 왼쪽 색 막대(추천·참고 구분)는 원래대로 둔다.
  const GAUGE_COLOR = {원활: "#16a34a", 보통: "#f59e0b", 혼잡: "#dc2626", 포화: "#dc2626"};
  const GAUGE_WORD = {원활: "원활", 보통: "보통", 혼잡: "부족", 포화: "포화"};
  function bedLine(hpid, text) {
    const match = text.match(/응급실 (-?\d+)(?:\/(\d+))?/);
    const level = window.medinaviRealtime?.level?.(hpid) || "";
    if (!match || !GAUGE_COLOR[level]) return esc(text);
    const available = Number(match[1]), total = match[2] ? Number(match[2]) : null;
    const ratio = total > 0 ? Math.max(0, Math.min(1, available / total)) : 0;
    const r = 15, c = 2 * Math.PI * r, arc = c * 0.75;   // 270° (아래 90°는 비움)
    const ring = (len, color) => '<circle cx="19" cy="19" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="3.5" stroke-linecap="round"' +
      ' stroke-dasharray="' + len.toFixed(1) + ' ' + c.toFixed(1) + '" transform="rotate(135 19 19)"/>';
    const gauge = '<span class="bed-gauge" role="img" aria-label="' + GAUGE_WORD[level] + '"><svg viewBox="0 0 38 38" aria-hidden="true">' +
      ring(arc, "#e5e7eb") + (ratio > 0 ? ring(arc * ratio, GAUGE_COLOR[level]) : "") + "</svg>" +
      '<b style="color:' + GAUGE_COLOR[level] + '">' + GAUGE_WORD[level] + "</b></span>";
    // '(원활)', '(포화 · 대기 3)' 같은 괄호 부분을 게이지로 바꾼다
    const [before, after] = text.split(/\s*\((?:원활|보통|혼잡|포화)[^)]*\)/);
    return esc(before) + gauge + esc(after ?? "");
  }
  document.head.insertAdjacentHTML("beforeend", "<style>" +
    // 줄이 넘치는 글을 자르는 원래 규칙(overflow:hidden) 때문에 게이지 위아래가 잘렸다 → 이 줄만 자르지 않고 위아래 3px 여유
    ".pick-list .bed-line{display:flex;align-items:center;gap:0;white-space:nowrap;overflow:visible;padding:3px 0}" +
    ".bed-gauge{position:relative;display:inline-block;flex:none;width:38px;height:38px;margin:0 4px 0 6px}" +
    ".bed-gauge svg{width:38px;height:38px;display:block}" +
    // 2026-12-02: 추천 목록 칸 테두리 = 응급실 병상 상태 색 (원활 초록·보통 주황·부족/포화 빨강·정보 없음 회색),
    // 왼쪽만이 아니라 네 변 모두, 진한 색 → 옅은 색으로 흐르는 그라데이션 + 안쪽에 아주 옅은 같은 색 기운.
    // (전에는 왼쪽 막대가 병상이 아니라 추천/참고 구분 색이라 '보통'도 초록으로 보였다)
    // 안쪽은 흰색으로 통일하고, 그라데이션은 칸 바깥으로 번지는 옅은 빛(그림자)으로 준다 (2026-12-02 요청)
    // 색이 글씨보다 튀지 않도록 옅은 색·가는 테두리·약한 빛으로 (2026-12-02 요청)
    ".pick-list button[data-bed]{border:1.5px solid transparent!important;" +
      "background:linear-gradient(#fff,#fff) padding-box,linear-gradient(135deg,var(--b1),var(--b2)) border-box;" +
      "box-shadow:0 0 8px var(--bg)}" +
    ".pick-list{gap:10px;padding:4px 2px}" +
    '.pick-list button[data-bed="원활"]{--b1:#86efac;--b2:#dcfce7;--bg:#16a34a1f}' +
    '.pick-list button[data-bed="보통"]{--b1:#fcd34d;--b2:#fef3c7;--bg:#f59e0b1f}' +
    '.pick-list button[data-bed="혼잡"],.pick-list button[data-bed="포화"]{--b1:#fca5a5;--b2:#fee2e2;--bg:#dc26261f}' +
    '.pick-list button[data-bed="없음"]{--b1:#cbd5e1;--b2:#f1f5f9;--bg:#4755591a}' +
    // 목록 번호(1~5)는 검정 (병상 색과 헷갈리지 않게)
    ".pick-list .p-rank,.pick-list button[data-tier] .p-rank{color:#111827!important}" +
    ".bed-gauge b{position:absolute;left:0;right:0;top:12px;text-align:center;font-size:11px;font-weight:800;line-height:1.2}" +
    "</style>");
  function renderPick(list) {
    if (!list.length || source === "map") { pickBox.hidden = true; document.body.classList.remove("list-mode"); return; }
    pickBox.hidden = false;
    const refs = list.filter(entry => entry.tier).length;
    $("#pick-note").textContent = "(" + (source === "recommend" ? "필수 조건 충족" : "조건 일치") + " · 이동시간순" + (refs ? " · 참고 " + refs + "곳" : "") + ")";
    pickList.innerHTML = list.map((entry, index) => {
      const {hpid, hospital, minutes: time, km, tier, reason} = entry;
      const cond = tier ? {text: tier.label + (reason ? ": " + reason : ""), cls: tier.id === "capacity" ? "p-bad" : "p-wait"} : condSummary(hpid);
      const realtime = window.medinaviRealtime?.summary?.(hpid) || "";
      const notice = window.medinaviRealtime?.noticeText?.(hpid) || "";
      return '<li><button type="button" data-i="' + index + '"' + (tier ? ' data-tier="' + tier.id + '"' : '') + ' data-bed="' + (window.medinaviRealtime?.level?.(hpid) || "없음") + '">' +
        '<span class="p-name"><span class="p-rank">' + (index + 1) + '.</span> ' + esc(hospital.dutyName || entry.first) + (tier ? ' <span class="note">(참고)</span>' : '') + '</span>' +
        '<span class="p-sub">' + esc(window.medinaviJudge?.typeText(hospital) || hospital.dutyEmclsName || "기관 구분 확인 필요") + (time ? ' · 약 ' + time + '분' : '') + (km ? ' · ' + km + 'km' : '') + '</span>' +
        (cond ? '<span class="' + cond.cls + '">' + esc(cond.text) + '</span>' : '') +
        (!tier && capsLine(hpid) ? '<span class="' + capsLine(hpid).cls + '">' + esc(capsLine(hpid).text) + '</span>' : '') +
        // 병원 공지를 먼저, 응급실 병상(게이지·개수·갱신 시각)을 맨 아래 줄에 둔다 (2026-12-02 요청)
        (notice ? '<span class="p-wait">' + esc(notice) + '</span>' : '') +
        (realtime ? '<span class="bed-line">' + bedLine(hpid, realtime) + '</span>' : '<span class="p-sub">병상 정보 미제공 (0이나 불가가 아님)</span>') +
        '</button></li>';
    }).join("");
    // 2026-12-02: 상세 보기 아래 '추천 목록'도 위 추천 목록과 같은 모양(병상 게이지·상태 색 테두리)으로 보여 주고,
    // 각 병원 아래에 원래 목록의 응급실 전화 버튼을 그대로 붙인다. (원래 #recommend-results는 숨기고 동작은 그대로 둔다)
    if (source === "recommend") {
      morePick.innerHTML = pickList.innerHTML;
      morePick.querySelectorAll("li").forEach((item, index) => {
        const call = window.medinaviCall?.link?.(list[index]?.hospital);
        if (call) {
          // 전화 링크를 둥근 알약 버튼으로: 📞 글자 대신 전화 아이콘 + '응급실 전화' + 번호 (누르면 전화 거는 동작은 그대로)
          const number = (call.textContent.match(/[\d-]{7,}/) || [""])[0];
          call.classList.add("more-pick-call");
          call.innerHTML = '<span class="mpc-icon">' + icon("phone") + '</span><span class="mpc-label">응급실 전화</span>' +
            (number ? '<span class="mpc-num">' + esc(number) + "</span>" : "");
          item.append(call);
        }
      });
    }
  }
  // 상세 보기 안의 추천 목록 (위 renderPick이 채움). 누르면 위 목록과 똑같이 그 병원 카드로 간다.
  const morePick = document.createElement("ol");
  morePick.className = "pick-list more-pick";
  morePick.setAttribute("aria-label", "추천 목록");
  $("#recommend-results")?.after(morePick);
  morePick.addEventListener("click", event => {
    const button = event.target.closest("button[data-i]");
    if (!button) return;
    setMore(false);
    openCard(Number(button.dataset.i), false);
  });
  document.head.insertAdjacentHTML("beforeend", "<style>" +
    "#recommend-results{display:none}" +
    ".more-pick{margin:6px 0 10px}.more-pick li{display:grid;gap:4px}" +
    ".more-pick .more-pick-call{justify-self:start;display:inline-flex;align-items:center;gap:6px;min-height:36px;margin:0 0 4px 4px;padding:4px 14px 4px 4px;" +
      "border:1px solid #b9dfe5;border-radius:999px;background:#eef8fa;color:var(--teal);font-size:14px;font-weight:700;text-decoration:none}" +
    ".more-pick .more-pick-call:active{transform:scale(.97)}" +
    ".more-pick .more-pick-call:focus-visible{outline:2px solid var(--teal);outline-offset:2px}" +
    ".more-pick .mpc-icon{display:grid;place-items:center;width:28px;height:28px;border-radius:50%;background:var(--teal);color:#fff}" +
    ".more-pick .mpc-icon svg{width:16px;height:16px}" +
    ".more-pick .mpc-num{font-weight:500;color:#0f5664;font-variant-numeric:tabular-nums}" +
    "</style>");
  function openCard(index, withDetail) {
    const card = track.children[index];
    if (!card?.dataset?.hpid) return;
    setListMode(false);
    shown = index;
    track.scrollLeft = index * track.clientWidth;
    count.textContent = (index + 1) + " / " + track.children.length;
    $("#card-prev").disabled = index <= 0;
    $("#card-next").disabled = index >= track.children.length - 1;
    requestAnimationFrame(fitTrack);
    pressOriginal(card.dataset.hpid, withDetail);
    // 카드가 맨 위에 보이고 그 아래로 상세가 이어지게 한다 (상세로 건너뛰지 않음).
    for (const delay of [150, 500]) setTimeout(() => { $("#result-sheet").scrollTop = 0; }, delay);
  }
  pickList.addEventListener("click", event => {
    const button = event.target.closest("button[data-i]");
    // 2026-12-02: 목록 항목을 누르면 상세까지 펼치지 않고, 지도 번호 핀을 누른 것처럼 그 병원 카드(요약)만 보여 준다.
    if (button) openCard(Number(button.dataset.i), false);
    const near = event.target.closest("button[data-nb]");   // 지도 보기의 가까운 병원 목록
    if (near) window.medinaviNearby?.open(near.dataset.nb);
  });
  $("#back-list").addEventListener("click", () => { setMore(false); setListMode(true); $("#result-sheet").scrollTop = 0; });

  // 카드 버튼: 경로 = 원본 목록 버튼을 눌러 지도에 경로 표시, 이름 = 상세 펼치기
  function pressOriginal(hpid, showDetail) {
    const selector = 'button[data-hpid="' + CSS.escape(hpid) + '"]';
    const main = listOf()?.querySelector(selector) || $("#recommend-area").querySelector(selector);
    if (!main) {
      // '조건 확인 필요' 기관은 원본 목록에 버튼이 없어 상세를 바로 연다 (경로는 상세에서 조회).
      const hospital = hospitalOf(hpid);
      if (!hospital || typeof window.showHospitalDetail !== "function") return;
      quiet = !showDetail;
      window.showHospitalDetail(hospital, window.medinaviData);
      setTimeout(() => { quiet = false; });
      if (showDetail) { setMore(true); setTimeout(() => $("#hospital-detail").scrollIntoView({behavior: smooth(), block: "start"}), 50); }
      return;
    }
    quiet = !showDetail;
    main.click();
    setTimeout(() => { quiet = false; });   // 상세 패널 감시(MutationObserver)가 끝난 뒤 푼다
    if (showDetail) {
      setMore(true);
      setTimeout(() => $("#hospital-detail").scrollIntoView({behavior: smooth(), block: "start"}), 50);
    }
  }
  track.addEventListener("click", event => {
    const button = event.target.closest("[data-act]");
    const card = event.target.closest(".rcard");
    if (!button || !card) return;
    const {hpid, name} = card.dataset;
    const act = button.dataset.act;
    if (act === "ai") {               // AI 한 줄: 누르면 전체 문장, 다시 누르면 접기
      const open = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(open));
      requestAnimationFrame(fitTrack);
      return;
    }
    if (act === "more") setMore(more.hidden);
    else if (act === "nav") window.medinaviNav?.start(hpid);
    else if (act === "call") Case.dialed(hpid, name);      // 전화 앱 열기만 기록 (통화·수용 확인 아님)
    else if (act === "record") Case.openContact(hpid, name);
    else if (act === "candidate") {
      if (Case.toggleCandidate(hpid, name) === false) {
        Case.toast("이송 후보는 최대 " + Case.MAX_CANDIDATES + "곳이에요. 작업 건에서 하나를 뺀 뒤 추가해 주세요.");
        return;
      }
      Case.toast(Case.isCandidate(hpid)
        ? name + "을 이송 후보에 추가했어요 (" + Case.candidateCount() + "/" + Case.MAX_CANDIDATES + "). 병원 배정·접수가 아니에요."
        : "이송 후보에서 뺐어요. 연락 기록은 그대로 남아요.");
    } else pressOriginal(hpid, act === "detail");
  });
  function go(index) {
    const card = track.children[index];
    if (!card) return;
    track.scrollTo({left: index * track.clientWidth, behavior: smooth()});
  }
  $("#card-prev").addEventListener("click", () => go(shown - 1));
  $("#card-next").addEventListener("click", () => go(shown + 1));
  // 옆으로 넘기면(또는 이전/다음) 그 병원을 지도에서 강조하고 경로를 보여준다 (검색 때 받은 경로를 다시 씀).
  let swipeTimer = null;
  track.addEventListener("scroll", () => {
    clearTimeout(swipeTimer);
    swipeTimer = setTimeout(() => {
      const index = Math.round(track.scrollLeft / (track.clientWidth || 1));
      if (index === shown || !track.children[index]?.dataset.hpid) return;
      shown = index;
      fitTrack();
      count.textContent = (shown + 1) + " / " + track.children.length;
      $("#card-prev").disabled = shown <= 0;
      $("#card-next").disabled = shown >= track.children.length - 1;
      pressOriginal(track.children[index].dataset.hpid, false);
    }, 150);
  });

  // 원본 결과가 바뀌면 카드를 다시 만든다 (항목이 하나씩 추가되므로 한 번에 모아서).
  let pending = 0;
  function refresh(from) {
    if (from) source = from;
    cancelAnimationFrame(pending);
    pending = requestAnimationFrame(() => {
      const same = (source + ":" + entries().map(entry => entry.hpid).join(",")) === lastListKey;
      renderCards(same);              // 같은 결과면 보던 카드·보기를 유지
      if (!same) track.scrollLeft = 0;
      pinAll(); autoRouteFirst(); fitTrack(); setTimeout(autoExplain, 300);
    });
  }
  // 카드 영역 높이를 지금 보이는 카드에 맞춘다 (긴 카드 때문에 아래 AI 설명이 밀려나지 않게).
  function fitTrack() {
    const card = track.children[shown] || track.children[0];
    track.style.height = card && card.classList.contains("rcard") ? (card.offsetHeight + 6) + "px" : "";   // 버튼 테두리가 잘리지 않게 여유 6px
  }
  new ResizeObserver(fitTrack).observe(track);
  track.addEventListener("toggle", () => requestAnimationFrame(fitTrack), true);   // '조건별 근거'를 펼치면 높이를 다시 맞춘다
  // 검색이 끝나면 AI 결과 설명을 자동으로 받는다 (같은 결과에서는 한 번만 · AI 호출 1회).
  let explainKey = "";
  function autoExplain() {
    if (source !== "recommend") return;
    const button = $("#explain-button");
    const key = [...track.children].map(card => card.dataset?.hpid).join(",");
    if (!key || key === explainKey || $("#explain-area").hidden || button.disabled) return;
    explainKey = key;
    aiLines.clear();                   // 새 결과에는 이전 AI 문장을 붙이지 않는다
    for (const line of track.querySelectorAll(".ai-line")) line.remove();
    explainRetried = false;
    button.click();
  }
  // 2026-12-02: AI 설명이 가끔 서버에서 실패한다(502 "AI 설명을 만들지 못했어요"). 같은 결과에 대해 한 번만 자동으로 다시 받는다.
  // (근본 원인은 app.py 쪽 — 응답 길이 제한·대기 시간. 팀장님 파일이라 여기서는 고치지 않음)
  let explainRetried = false;
  new MutationObserver(() => {
    const status = $("#explain-status");
    if (explainRetried || source !== "recommend" || !/만들지 못했어요|반환하지 못했어요/.test(status.textContent)) return;
    explainRetried = true;
    status.textContent = "AI 설명을 다시 받아 오고 있어요.";
    setTimeout(() => {
      const button = $("#explain-button");
      if (!button.disabled && source === "recommend") button.click();
    }, 1500);
  }).observe($("#explain-status"), {childList: true, characterData: true, subtree: true});
  // 검색이 끝나면 1번 병원 경로를 바로 보여 준다 (같은 결과에서는 한 번만, 상세는 펼치지 않음).
  let autoKey = "";
  function autoRouteFirst() {
    const first = track.children[0]?.dataset?.hpid;
    if (!first) { autoKey = ""; return; }
    const key = source + ":" + [...track.children].map(card => card.dataset.hpid).join(",");
    if (key === autoKey) return;
    autoKey = key;
    fitAllNext = true;                 // 1번 경로를 그려도 화면은 5곳 전체가 보이게
    setTimeout(() => { fitAllNext = false; }, 8000);
    pressOriginal(first, false);
  }
  // 참고 카드(3~5번 등)도 지도에 같은 번호 핀으로 표시한다. 원본 핀 기능(showSearchResults)에 카드 순서대로 넘긴다.
  let pinnedKey = "";
  function pinAll() {
    if (source !== "recommend" || !window.hospitalRouteView || !window.naver?.maps) return;
    const list = entries();
    if (!list.some(entry => entry.tier)) { pinnedKey = ""; return; }
    const key = list.map(entry => entry.hpid).join(",");
    if (key === pinnedKey) return;   // 같은 결과로 다시 부르면 선택·경로가 풀리므로 한 번만
    pinnedKey = key;
    const view = window.hospitalRouteView;
    window.hospitalRouteView?.showSearchResults(list.map(entry => ({hospital: entry.hospital, route: entry.tier ? null : view.routeFor(entry.hpid)})));
  }
  new MutationObserver(() => {
    if (!recommendArea.hidden) {
      // 지도 보기(주변 병원)를 보는 중에 앞서 누른 추천 검색이 끝나도 화면을 추천 결과로 바꾸지 않는다 (알림만).
      if (source === "map" && document.body.classList.contains("results")) {
        Case.toast("추천 검색이 끝났어요. 결과는 홈에서 검색을 다시 누르면 볼 수 있어요.");
        return;
      }
      setMore(false);
      setView("results");
      refresh("recommend");
    } else if (source === "recommend") {
      // 출발지를 바꾸는 등으로 추천이 지워지면 조건 입력으로 돌아간다.
      source = "";
      if (document.body.classList.contains("results")) history.state?.medinavi === "results" ? history.back() : setView("home");
    }
  }).observe(recommendArea, {attributes: true, attributeFilter: ["hidden"]});
  new MutationObserver(() => { if (source === "recommend") refresh(); }).observe(recommendList, {childList: true});
  new MutationObserver(() => { if (source === "recommend") refresh(); }).observe(recommendStatus, {childList: true, characterData: true, subtree: true});
  new MutationObserver(() => {
    if (!conditionList.children.length) return;
    filterSheet.close();
    setMore(false);
    setView("results");
    refresh("condition");
  }).observe(conditionList, {childList: true});
  // 연락 기록·후보가 바뀌면 지금 보던 카드 위치를 유지한 채 다시 그린다.
  Case.onChange(() => { renderKtas(); if (source === "recommend" || source === "condition") { renderCards(true); fitTrack(); } if (dialog.open) fillSummary(); });

  // 지도 번호 핀을 누르면 아래 카드도 그 병원으로 넘긴다 (상세는 펼치지 않음).
  // map.js의 showHospitalDetail을 감싸기만 하고, 원래 동작(상세 채우기·경로 표시)은 그대로 실행한다.
  const originalDetail = window.showHospitalDetail;
  if (typeof originalDetail === "function") {
    window.showHospitalDetail = function (hospital) {
      const index = [...track.children].findIndex(card => card.dataset?.hpid === hospital?.hpid);
      const fromPin = !quiet && index >= 0 && document.body.classList.contains("results") && !more.contains(document.activeElement);
      if (fromPin) quiet = true;
      const result = originalDetail.apply(this, arguments);
      if (fromPin) {
        setTimeout(() => { quiet = false; });
        setListMode(false);   // 목록 보기 중이면 그 병원 카드로 바꾼다
        shown = index;
        fitTrack();
        track.scrollTo({left: index * track.clientWidth, behavior: smooth()});
        count.textContent = (index + 1) + " / " + track.children.length;
        $("#card-prev").disabled = index <= 0;
        $("#card-next").disabled = index >= track.children.length - 1;
      }
      return result;
    };
  }

  // 지도 핀·전체 목록에서 병원을 고르면 결과 화면에서 상세 정보를 펼친다.
  const detail = $("#hospital-detail");
  new MutationObserver(() => {
    if (detail.hidden || quiet) return;
    if (menuSheet.open) menuSheet.close();
    if (!document.body.classList.contains("results")) { if (!source) { source = "map"; renderCards(); } setView("results"); }
    setMore(true);
    setTimeout(() => detail.scrollIntoView({behavior: smooth(), block: "start"}), 50);
  }).observe(detail, {attributes: true, attributeFilter: ["hidden"]});

  // ---- 병원 상세 맨 위 거리뷰 사진 (2026-12-02) ----------------------------------
  // 네이버 지도 파노라마(거리뷰)로 병원 좌표 근처의 실제 거리 사진을 '병원 상세정보' 제목과 '기관명' 사이에 보여 준다.
  // 남의 사진을 가져오지 않고 지도 서비스의 거리 사진만 쓴다. 가장 가까운 촬영 지점에서 병원 쪽을 바라보게 방향을 맞춘다.
  // (index.html 지도 불러오기에 submodules=geocoder,panorama 포함 — 2026-12-02 반영)
  const panoBox = document.createElement("div");
  panoBox.className = "detail-pano";
  panoBox.innerHTML = '<div class="detail-pano-view" aria-label="병원 주변 거리뷰 사진 (손가락으로 돌려 볼 수 있음)" role="img"></div>' +
    '<p class="detail-pano-note">네이버 지도 거리뷰 · 촬영 시점에 따라 실제와 다를 수 있어요</p>';
  $("#detail-fields")?.before(panoBox);
  let panorama = null, panoTarget = null;
  const bearing = (from, to) => {
    const r = Math.PI / 180, dLon = (to.lng() - from.lng()) * r;
    const y = Math.sin(dLon) * Math.cos(to.lat() * r);
    const x = Math.cos(from.lat() * r) * Math.sin(to.lat() * r) - Math.sin(from.lat() * r) * Math.cos(to.lat() * r) * Math.cos(dLon);
    return (Math.atan2(y, x) / r + 360) % 360;
  };
  // 병원 대표 외관 사진: frontend/hospital_photos/<기관ID>.jpg 가 있으면 그 사진을, 없으면 거리뷰를 보여 준다.
  // (사진은 병원·촬영자에게 사용 허락을 받은 것만 넣는다 — hospital_photos/README.md 참고)
  const photo = document.createElement("img");
  photo.className = "detail-photo";
  photo.alt = "";
  photo.decoding = "async";
  panoBox.prepend(photo);
  let photoFor = "";
  function showPhotoOrPano(hospital) {
    const hpid = String(hospital?.hpid || "");
    photoFor = hpid;
    panoBox.classList.remove("has-photo");
    if (!/^[A-Za-z0-9]+$/.test(hpid)) return showPano(hospital);
    photo.onload = () => {
      if (photoFor !== hpid) return;
      panoBox.hidden = false;
      panoBox.classList.add("has-photo");
      photo.alt = (hospital.dutyName || "병원") + " 외관 사진";
    };
    photo.onerror = () => { if (photoFor === hpid) showPano(hospital); };
    photo.src = "/static/hospital_photos/" + hpid + ".jpg";
  }
  function showPano(hospital) {
    const lat = Number(hospital?.wgs84Lat), lon = Number(hospital?.wgs84Lon);
    if (!window.naver?.maps?.Panorama || !Number.isFinite(lat) || !Number.isFinite(lon) || !lat || !lon) {
      panoBox.hidden = true;
      return;
    }
    panoBox.hidden = false;
    panoBox.classList.remove("empty");
    panoTarget = new naver.maps.LatLng(lat, lon);
    drawPano();
  }
  // 상세가 접혀 있을 때(크기 0)는 그리지 않고, 보이게 되는 순간 그린다
  const panoView = panoBox.querySelector(".detail-pano-view");
  function drawPano() {
    if (!panoTarget || !panoView.offsetWidth) return;
    if (!panorama) {
      panorama = new naver.maps.Panorama(panoView, {
        position: panoTarget, pov: {pan: 0, tilt: 0, fov: 100},
        aroundControl: false, zoomControl: false, flightSpot: false, logoControl: true,
      });
      // 촬영 지점이 정해지면 병원 쪽을 바라보게 돌린다
      naver.maps.Event.addListener(panorama, "pano_changed", () => {
        const at = panorama.getPosition();
        if (at && panoTarget) panorama.setPov({pan: bearing(at, panoTarget), tilt: 5, fov: 100});
      });
      // 근처에 거리뷰가 없으면 안내만 남긴다
      naver.maps.Event.addListener(panorama, "pano_status", status => {
        panoBox.classList.toggle("empty", status !== "OK");
      });
    } else {
      panorama.setPosition(panoTarget);
    }
  }
  let panoWidth = 0;
  new ResizeObserver(() => {
    const width = panoView.offsetWidth;
    if (width && width !== panoWidth) drawPano();
    panoWidth = width;
  }).observe(panoView);
  const detailForPano = window.showHospitalDetail;
  if (typeof detailForPano === "function") {
    window.showHospitalDetail = function (hospital) {
      const result = detailForPano.apply(this, arguments);
      try { showPhotoOrPano(hospital); } catch (error) { panoBox.hidden = true; }
      return result;
    };
  }
  document.head.insertAdjacentHTML("beforeend", "<style>" +
    ".detail-pano{margin:4px 0 12px}.detail-pano[hidden]{display:none}" +
    ".detail-pano-view{width:100%;height:190px;border-radius:10px;overflow:hidden;background:#e5ebf1}" +
    ".detail-pano-note{margin:4px 0 0;font-size:12px;color:var(--muted)}" +
    ".detail-pano.empty .detail-pano-view{display:none}" +
    ".detail-pano.empty .detail-pano-note::before{content:'이 병원 주변에는 거리뷰 사진이 없어요 · '}" +
    ".detail-photo{display:none;width:100%;height:190px;object-fit:cover;border-radius:10px;background:#e5ebf1}" +
    ".detail-pano.has-photo .detail-photo{display:block}" +
    ".detail-pano.has-photo .detail-pano-view,.detail-pano.has-photo .detail-pano-note{display:none}" +
    "</style>");

  renderKtas();
  updateOrigin();
})();
