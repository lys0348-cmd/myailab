"""실제 구급 이송 기록으로 MediNavi 추천을 사후검증한다. (정보공개청구 자료: 강원 2025년 구급 이송)

실행 (medinavi 폴더에서, 먼저 다른 창에서 내 PC 서버를 띄운다: uvicorn app:app):
    python tools/validate_transfers.py --data "C:/경로/강원_구급이송_2025.xlsx"
    python tools/validate_transfers.py --data 자료.xlsx --limit 300          # 먼저 300건만 시험
    python tools/validate_transfers.py --data 자료.xlsx --server https://medinavi.onrender.com

무엇을 하나
  1. 기록마다 출발지(읍면동)를 주소 검색(/api/geocode)으로 좌표로 바꾼다. 같은 읍면동은 한 번만 검색한다.
  2. 출발지마다 가까운 병원들까지 네이버 길찾기(/api/route) 시간을 구한다. 같은 출발지·병원은 한 번만 조회한다.
  3. 기록의 중증도(LEVEL)와 증상(질병/사고부상/교통사고…)으로 규칙표(data/recommendation_rules.json)의 기관 등급을 정하고,
     MediNavi가 추천했을 1~5순위(실시간 병상 제외, 등급·거리만)를 만든다.
  4. 실제 간 병원과 비교한다. 기록은 하나도 지우지 않고, 두 가지로 나눠 보여준다.
       - 적용 범위: 전체 기록 중 실제 병원이 MediNavi 목록(50곳) 안이었던 비율
       - 일치도   : 50곳으로 간 기록 중 아래 판정 비율 ('정확도'가 아니다. 실제 간 병원이 항상 정답은 아니므로)
       - 추천 1~5순위 안   : MediNavi 추천과 같음 (몇 순위였는지도 기록)
       - 기준 충족, 6순위 밖 : 등급은 맞지만 MediNavi라면 더 가까운 곳을 먼저 보여줬을 경우
       - 의료지도 범위       : 지침 등급보다 낮은 병원 (MediNavi '의료지도 필요' 묶음에 해당)
       - 목록 밖             : 우리 병원 목록(50곳)에 없는 병원 (응급의료기관이 아닌 병원·의원, 수도권 원거리 병원 등)
  5. 실제 이송 소요시간(현장출발→병원도착)과 MediNavi 예상 시간(출발지→실제 병원)을 비교한다.

이것은 1단계 검증이다: 자료의 중증도(LEVEL)와 증상 5분류로 MediNavi의 기관 등급·거리 기준을 본다.
증상은 '사고부상·교통사고 = 외상, 나머지 = 비외상 일반'으로 근사하고, 출발지는 읍면동 대표 좌표를 쓴다.
검증하지 않는 것: 그 시각의 실시간 병상·수술실, 분류별 세부 조건(뇌졸중·흉통·소아·분만 등 → 2단계, 자료가 더 생기면).

결과 (--out 폴더, 기본 validation_out/ · GitHub에 올리지 않는다)
  report.md          보고서용 요약 표
  records.csv        기록별 판정 (원본 69,343건과 같은 순서)
  by_sgg.csv         시·군별 판정 비율
  geocode_cache.json / route_cache.json   중간 결과 (다시 실행하면 이어서 계산)

원본 자료(읍면동 포함)는 저장소에 넣지 말고 PC에만 둔다. 외부 라이브러리 없이 표준 라이브러리만 사용한다.
"""

import argparse
import csv
import json
import math
import re
import statistics
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter, defaultdict
from pathlib import Path
from xml.etree import ElementTree as ET

BASE_DIR = Path(__file__).resolve().parent.parent
RULES_PATH = BASE_DIR / "data" / "recommendation_rules.json"

GEOCODE_GAP = 3.2    # 서버 호출 제한: 주소 검색 분당 20번
ROUTE_GAP = 0.55     # 서버 호출 제한: 길찾기 분당 120번
NEAREST = 15         # 출발지마다 직선거리로 가까운 병원 몇 곳까지 길찾기를 할지 (+ 실제 간 병원, 가까운 외상센터 2곳)

# 자료의 병원 이름 → 우리 목록의 기관 ID. 이름이 달라 자동으로 못 찾는 곳만 적는다.
ALIASES = {
    "속초보광병원": "A2200046",                       # 온재병원으로 이름 변경 (같은 주소: 속초시 중앙로 11)
    "의료법인일심의료재단우리병원": "A2100036",         # 포천우리병원
    "원주의료원": "A2200015",
    "남양주 한양병원": "A2100041",
    "의정부백병원": "A2100034",
    "강릉의료원": "A2200011",
    "영월의료원": "A2200002",
    "동해병원": "A2200038",
    "성지병원": "A2200024",
}

SEVERITY = {"LEVEL 1": "severe", "LEVEL 2": "severe", "LEVEL 3": "mild", "LEVEL 4": "mild", "LEVEL 5": "mild"}
TRAUMA_TYPES = {"사고부상", "교통사고"}


# ---------------------------------------------------------------------------
# 자료 읽기 (.xlsx 또는 .csv)

def read_xlsx(path):
    """첫 번째 시트를 행 목록으로 읽는다 (openpyxl 없이)."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    with zipfile.ZipFile(path) as book:
        shared = []
        if "xl/sharedStrings.xml" in book.namelist():
            for item in ET.fromstring(book.read("xl/sharedStrings.xml")).findall("m:si", ns):
                shared.append("".join(text.text or "" for text in item.iter(f"{{{ns['m']}}}t")))
        sheet = sorted(name for name in book.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", name))[0]
        rows = []
        for row in ET.fromstring(book.read(sheet)).iter(f"{{{ns['m']}}}row"):
            values = {}
            for cell in row.findall("m:c", ns):
                column = re.match(r"[A-Z]+", cell.get("r")).group()
                index = 0
                for letter in column:
                    index = index * 26 + ord(letter) - 64
                kind, value = cell.get("t"), cell.find("m:v", ns)
                if kind == "s" and value is not None:
                    text = shared[int(value.text)]
                elif kind == "inlineStr":
                    text = "".join(t.text or "" for t in cell.iter(f"{{{ns['m']}}}t"))
                else:
                    text = value.text if value is not None else ""
                values[index - 1] = text
            if values:
                rows.append([values.get(i, "") for i in range(max(values) + 1)])
        return rows


def read_records(path):
    path = Path(path)
    if path.suffix.lower() == ".csv":
        with path.open(encoding="utf-8-sig", newline="") as file:
            rows = list(csv.reader(file))
    else:
        rows = read_xlsx(path)
    header = [str(name).strip() for name in rows[0]]

    def column(*keywords):
        for index, name in enumerate(header):
            if all(keyword in name for keyword in keywords):
                return index
        raise SystemExit(f"'{' '.join(keywords)}' 열을 찾지 못했어요. 첫 줄: {header}")

    index = {"sido": column("시도"), "sgg": column("시군"), "emd": column("읍면동"), "symptom": column("증상"),
             "level": column("중증도"), "hospital": column("의료기관"), "minutes": column("소요시간"), "retransfer": column("재이송")}
    records = []
    for row in rows[1:]:
        row = row + [""] * (len(header) - len(row))
        get = lambda key: str(row[index[key]] or "").strip()
        minutes = get("minutes")
        records.append({"sido": get("sido"), "sgg": get("sgg"), "emd": get("emd"), "symptom": get("symptom"), "level": get("level"),
                        "hospital": get("hospital"), "minutes": int(float(minutes)) if re.fullmatch(r"\d+(\.0)?", minutes) else None,
                        "retransfer": bool(get("retransfer"))})
    return records


# ---------------------------------------------------------------------------
# 서버 호출 (호출 제한에 걸리면 1분 쉬고 다시)

def get_json(server, path, params=None, gap=0.0):
    url = server.rstrip("/") + path + ("?" + urllib.parse.urlencode(params) if params else "")
    for attempt in range(3):
        time.sleep(gap)
        try:
            with urllib.request.urlopen(url, timeout=30) as response:
                return json.loads(response.read().decode("utf-8")), None
        except urllib.error.HTTPError as error:
            if error.code == 429 and attempt < 2:
                print("  · 호출 제한 → 1분 쉬었다가 다시 시도")
                time.sleep(61)
                continue
            try:
                detail = json.loads(error.read().decode("utf-8")).get("detail")
            except Exception:
                detail = None
            return None, f"HTTP {error.code} {detail or ''}".strip()
        except (urllib.error.URLError, TimeoutError) as error:
            return None, f"연결 실패 ({type(error).__name__})"
    return None, "재시도 실패"


class Cache:
    def __init__(self, path):
        self.path = path
        self.data = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
        self.dirty = 0

    def get(self, key):
        return self.data.get(key)

    def set(self, key, value):
        self.data[key] = value
        self.dirty += 1
        if self.dirty >= 50:
            self.save()

    def save(self):
        self.path.write_text(json.dumps(self.data, ensure_ascii=False), encoding="utf-8")
        self.dirty = 0


# ---------------------------------------------------------------------------
# 병원 이름 맞추기

def name_key(name):
    name = re.sub(r"\(.*?\)|\s", "", str(name))
    name = re.sub(r"^(의료법인|학교법인|재단법인|사회복지법인)", "", name)
    name = re.sub(r"^[^ ]*?(의료재단|학원|재단)(?=.+병원)", "", name)       # '…의료재단', '…학원' 등 법인 이름 떼기
    for word in ("강원특별자치도", "강원도", "충청북도", "경상북도", "부속", "근로복지공단"):
        name = name.replace(word, "")
    return name


def match_hospitals(names, hospitals):
    by_key = {name_key(item["dutyName"]): item["hpid"] for item in hospitals}
    result = {}
    for name in names:
        if name in ALIASES:
            result[name] = ALIASES[name]
            continue
        key = name_key(name)
        # 정확히 같은 이름만 맞춘다. '신태백병원'과 '태백병원', '제천성지병원'과 '성지병원'처럼 끝만 같은 다른 병원이 있어서다.
        if key in by_key:
            result[name] = by_key[key]
    return result


METRO = re.compile(r"서울|아산사회복지|삼성|분당|아주대|경희|고려대학교의과대학|이화|강남성심|한강성심|베스티안|보훈|인천성모|강동|구로|안산|국군수도|순천향|한림대학교\s*성심|중앙대")


def outside_kind(name):
    if METRO.search(name):
        return "목록 밖 · 수도권 등 원거리 병원"
    if re.search(r"의원$|요양병원", name):
        return "목록 밖 · 의원·요양병원"
    return "목록 밖 · 응급의료기관이 아닌 병원"


# ---------------------------------------------------------------------------
# 규칙표로 기관 등급 정하기 (화면의 symptom-recommend.js와 같은 규칙, 실시간 조건은 뺀다)

def load_rules():
    return json.loads(RULES_PATH.read_text(encoding="utf-8-sig"))


def level_for(record, rules):
    severity = SEVERITY.get(record["level"], "severe")     # 미기재는 중증으로 본다 (표준지침 p.61)
    category_id = "trauma" if record["symptom"] in TRAUMA_TYPES else "unclear"
    category = next(item for item in rules["categories"] if item["id"] == category_id)
    variant = next((v for v in category["variants"] if v.get("when", {}).get("severity") in (None, severity) and "flag" not in v.get("when", {})),
                   category["variants"][-1])
    level = next(item for item in rules["levels"] if item["id"] == variant["level"])
    return category_id, severity, level


def meets(hospital, level, rules):
    if level.get("trauma_center"):
        return bool(hospital.get("trauma_center"))
    if level.get("stroke_center"):
        return bool(hospital.get("stroke_center"))
    return rules["facility_ranks"].get(hospital.get("dutyEmclsName"), 0) >= level.get("min_rank", 0)


def straight_km(a_lat, a_lon, b_lat, b_lon):
    rad = math.pi / 180
    h = math.sin((b_lat - a_lat) * rad / 2) ** 2 + math.cos(a_lat * rad) * math.cos(b_lat * rad) * math.sin((b_lon - a_lon) * rad / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


# ---------------------------------------------------------------------------

def main():
    parser = argparse.ArgumentParser(description="구급 이송 기록으로 MediNavi 사후검증")
    parser.add_argument("--data", required=True, help="정보공개청구 자료 (.xlsx 또는 .csv)")
    parser.add_argument("--server", default="http://127.0.0.1:8000", help="MediNavi 서버 주소 (기본: 내 PC에서 띄운 서버)")
    parser.add_argument("--out", default=str(BASE_DIR / "validation_out"), help="결과 폴더")
    parser.add_argument("--limit", type=int, default=0, help="앞에서부터 이 건수만 검증 (시험용)")
    args = parser.parse_args()

    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    rules = load_rules()
    records = read_records(args.data)
    if args.limit:
        records = records[:args.limit]
    print(f"기록 {len(records):,}건")

    hospitals_data, error = get_json(args.server, "/api/hospitals")
    if error:
        raise SystemExit(f"서버에서 병원 목록을 받지 못했어요 ({error}). 서버가 켜져 있는지 확인하세요: {args.server}")
    hospitals = {item["hpid"]: item for item in hospitals_data["items"]}
    names = match_hospitals({r["hospital"] for r in records}, hospitals.values())
    print(f"병원 이름 {len({r['hospital'] for r in records})}개 중 {len(names)}개를 목록 병원과 맞춤")

    # 1) 출발지 좌표
    geocode = Cache(out / "geocode_cache.json")
    origins = sorted({(r["sido"] or "강원특별자치도", r["sgg"], r["emd"]) for r in records})
    print(f"출발지(읍면동) {len(origins)}곳 좌표 찾기 (약 {len(origins) * GEOCODE_GAP / 60:.0f}분, 이미 찾은 곳은 건너뜀)")
    for sido, sgg, emd in origins:
        key = f"{sido} {sgg} {emd}".strip()
        if geocode.get(key) is not None:
            continue
        found = None
        plain = re.sub(r"제?\d+동$", "동", emd)     # '태장1동' 같은 행정동 → '태장동'
        for query in dict.fromkeys([key, f"{sido} {sgg} {plain}", f"{sido} {sgg}"]):
            data, error = get_json(args.server, "/api/geocode", {"query": query.strip()}, gap=GEOCODE_GAP)
            if data and data.get("results"):
                first = data["results"][0]
                found = {"lat": first["latitude"], "lon": first["longitude"], "query": query, "approx": query != key}
                break
        geocode.set(key, found or {})
        if not found:
            print(f"  · 좌표를 못 찾음: {key}")
    geocode.save()

    # 2) 길찾기: 출발지마다 가까운 병원 NEAREST곳 + 실제 간 병원 + 가까운 외상센터 2곳
    route = Cache(out / "route_cache.json")
    needed = defaultdict(set)
    for r in records:
        key = f"{r['sido'] or '강원특별자치도'} {r['sgg']} {r['emd']}".strip()
        if names.get(r["hospital"]):
            needed[key].add(names[r["hospital"]])
    jobs = []
    for key, point in geocode.data.items():
        if not point or not any(key == f"{s} {g} {e}".strip() for s, g, e in origins):
            continue
        by_distance = sorted(hospitals.values(), key=lambda h: straight_km(point["lat"], point["lon"], float(h["wgs84Lat"]), float(h["wgs84Lon"])))
        wanted = {h["hpid"] for h in by_distance[:NEAREST]} | needed[key] | {h["hpid"] for h in [h for h in by_distance if h.get("trauma_center")][:2]}
        jobs += [(key, point, hpid) for hpid in sorted(wanted) if route.get(f"{key}|{hpid}") is None]
    print(f"길찾기 {len(jobs):,}건 (약 {len(jobs) * ROUTE_GAP / 60:.0f}분, 이미 구한 것은 건너뜀)")
    for index, (key, point, hpid) in enumerate(jobs, 1):
        data, error = get_json(args.server, "/api/route", {"hospital_id": hpid, "start_lat": point["lat"], "start_lon": point["lon"]}, gap=ROUTE_GAP)
        route.set(f"{key}|{hpid}", {"minutes": round(data["duration_ms"] / 60000, 1), "km": round(data["distance_m"] / 1000, 1)} if data else {"error": error})
        if index % 200 == 0:
            print(f"  · {index:,}/{len(jobs):,}")
    route.save()

    # 3) 판정
    rows = []
    for r in records:
        key = f"{r['sido'] or '강원특별자치도'} {r['sgg']} {r['emd']}".strip()
        category_id, severity, level = level_for(r, rules)
        hpid = names.get(r["hospital"])
        point = geocode.get(key) or {}
        times = {h: (route.get(f"{key}|{h}") or {}).get("minutes") for h in hospitals}
        times = {h: t for h, t in times.items() if t is not None}
        eligible = sorted((t, h) for h, t in times.items() if meets(hospitals[h], level, rules))
        top = [h for _, h in eligible[:5]]
        row = {"시군": r["sgg"], "읍면동": r["emd"], "증상": r["symptom"], "중증도": r["level"], "적용 분류": "외상" if category_id == "trauma" else "비외상 일반",
               "기관 등급": level["label"], "실제 병원": r["hospital"], "실제 병원 유형": hospitals[hpid]["dutyEmclsName"] if hpid else "",
               "실제 병원 시도": hospitals[hpid].get("sido", "") if hpid else "", "실제 소요(분)": r["minutes"], "재이송": "재이송" if r["retransfer"] else "",
               "출발지 근사": "시군 대표점" if point.get("approx") else ("" if point else "좌표 없음"),
               "MediNavi 1순위": hospitals[top[0]]["dutyName"] if top else "", "1순위 예상(분)": eligible[0][0] if eligible else None,
               "예상 소요(분)": times.get(hpid) if hpid else None, "추천 순위": None}
        if not point:
            verdict = "위치 확인 불가"
        elif not hpid:
            verdict = outside_kind(r["hospital"])
        elif hpid in top:
            verdict = "추천 1~5순위"
            row["추천 순위"] = top.index(hpid) + 1
        elif meets(hospitals[hpid], level, rules):
            verdict = "기준 충족 · 6순위 밖"
        else:
            verdict = "의료지도 범위 (지침 등급보다 낮음)"
        row["판정"] = verdict
        row["일치도 계산 대상"] = "예" if hpid and point else ""
        rows.append(row)

    with (out / "records.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.DictWriter(file, fieldnames=list(rows[0]))
        writer.writeheader()
        writer.writerows(rows)

    # 4) 요약: 기록은 하나도 지우지 않는다. '적용 범위'(전체 기록 중 50곳으로 간 비율)와
    #    '일치도'(50곳으로 간 기록 중 MediNavi 추천과 맞은 비율)를 나눠 보여준다.
    MATCH = ["추천 1~5순위", "기준 충족 · 6순위 밖", "의료지도 범위 (지침 등급보다 낮음)"]
    OUTSIDE = ["목록 밖 · 응급의료기관이 아닌 병원", "목록 밖 · 의원·요양병원", "목록 밖 · 수도권 등 원거리 병원"]
    in_scope = [x for x in rows if x["판정"] in MATCH]
    total = len(rows)

    def pct(part, whole):
        return f"{part / whole * 100:.1f}%" if whole else "-"

    lines = ["# MediNavi 사후검증 1단계 (강원 2025년 구급 이송 기록)", "",
             f"- 기록 {total:,}건 전체를 그대로 두고 판정했어요 (지운 기록 없음). 병원 목록 {len(hospitals)}곳 · 규칙표 {rules.get('version')}",
             "- 1단계 = 자료의 중증도(LEVEL 1~5)와 증상 5분류(질병·사고부상·교통사고·비외상성 손상·기타)로 MediNavi의 기관 등급·거리 기준을 검증. "
             "사고부상·교통사고 = 외상, 나머지 = 비외상 일반으로 본다.",
             "- 실제로 간 병원이 항상 정답은 아니므로 '정확도'가 아니라 '일치도'로 표현한다.",
             "- 실시간 병상은 반영하지 않음(자료에 없음). 출발지는 읍면동 대표 좌표.", ""]

    # 적용 범위
    counts = Counter(x["판정"] for x in rows)
    lines += ["## 1. 적용 범위: 실제 이송이 MediNavi 병원 목록(50곳) 안이었나", "",
              "| 구분 | 건수 | 비율 |", "|---|---|---|",
              f"| **50곳 안 (일치도 계산 대상)** | {len(in_scope):,} | **{pct(len(in_scope), total)}** |"]
    lines += [f"| {name} | {counts[name]:,} | {pct(counts[name], total)} |" for name in OUTSIDE + ["위치 확인 불가"]]
    lines += [f"| 합계 | {total:,} | 100% |", ""]
    by_level = defaultdict(list)
    for x in rows:
        by_level[x["중증도"] or "미기재"].append(x)
    lines += ["중증도별 적용 범위: " + " · ".join(f"{level} {pct(sum(1 for x in items if x['판정'] in MATCH), len(items))}"
                                          for level, items in sorted(by_level.items())), ""]

    # 일치도
    def match_table(title, groups):
        lines.extend([f"### {title}", "", "| 구분 | 건수 | " + " | ".join(MATCH) + " |", "|---" * (len(MATCH) + 2) + "|"])
        for name, items in groups:
            c = Counter(x["판정"] for x in items)
            lines.append(f"| {name} | {len(items):,} | " + " | ".join(pct(c[v], len(items)) for v in MATCH) + " |")
        lines.append("")

    lines += ["## 2. 일치도: 50곳으로 간 기록 중 MediNavi 추천과 얼마나 맞았나", "",
              "- 추천 1~5순위: MediNavi가 보여줬을 1~5순위 안에 실제 병원이 있음",
              "- 기준 충족 · 6순위 밖: 등급은 맞지만 MediNavi라면 더 가까운 곳을 먼저 보여줬을 경우",
              "- 의료지도 범위: 실제 병원이 지침 등급보다 낮음 (MediNavi '의료지도 필요' 묶음에 해당)", ""]
    match_table("전체", [("전체", in_scope), ("재이송 제외", [x for x in in_scope if not x["재이송"]]), ("재이송만", [x for x in in_scope if x["재이송"]])])
    match_table("중증도별", [(level, [x for x in in_scope if x["중증도"] == level]) for level in ["LEVEL 1", "LEVEL 2", "LEVEL 3", "LEVEL 4", "LEVEL 5"]])
    symptoms = [name for name, _ in Counter(x["증상"] for x in rows).most_common()]
    match_table("증상 5분류별", [(f"{name} ({'외상' if name in TRAUMA_TYPES else '비외상'})", [x for x in in_scope if x["증상"] == name]) for name in symptoms])
    match_table("중증도 × 외상/비외상", [(f"{sev} · {cat}", [x for x in in_scope if SEVERITY.get(x['중증도'], 'severe') == key and x["적용 분류"] == cat])
                                    for sev, key in [("중증(1·2)", "severe"), ("경증(3~5)", "mild")] for cat in ["외상", "비외상 일반"]])

    ranked = [x for x in in_scope if x["추천 순위"]]
    if ranked:
        lines += ["추천 1~5순위 안이었을 때 순위: " + " · ".join(f"{rank}순위 {pct(count, len(ranked))}" for rank, count in sorted(Counter(x["추천 순위"] for x in ranked).items())), ""]

    pairs = [(x["실제 소요(분)"], x["예상 소요(분)"]) for x in in_scope if x["실제 소요(분)"] and x["예상 소요(분)"] and not x["재이송"] and not x["출발지 근사"]]
    if pairs:
        diffs = [actual - expected for actual, expected in pairs]
        lines += ["## 3. 이동시간: 실제(현장출발→도착) vs MediNavi 예상(읍면동→실제 병원)", "",
                  f"- 비교 {len(pairs):,}건 (50곳 안, 재이송·좌표 근사 제외)",
                  f"- 차이(실제−예상) 중앙값 {statistics.median(diffs):+.1f}분, 절대 오차 중앙값 {statistics.median(abs(d) for d in diffs):.1f}분",
                  f"- ±10분 이내 {pct(sum(abs(d) <= 10 for d in diffs), len(diffs))}", ""]

    unmatched = Counter(r["hospital"] for r in records if not names.get(r["hospital"]))
    lines += ["## 4. 목록 밖 병원 (상위 15곳)", "", "| 병원 | 건수 | 구분 |", "|---|---|---|"]
    lines += [f"| {name} | {count:,} | {outside_kind(name).replace('목록 밖 · ', '')} |" for name, count in unmatched.most_common(15)]
    lines += ["", "## 5. 2단계 검증 (자료가 더 생기면)", "",
              "1단계는 기관 등급·거리 기준만 본다. 분류별 세부 조건(흉통 ST분절 상승 → 재관류, 뇌졸중 선별검사 양성 → 뇌졸중센터, "
              "소아 발열·분만·화상·중독 등)은 자료의 증상이 5분류뿐이라 검증하지 않았다.",
              "다음 정보공개청구에서 이송병원과 함께 아래 구급활동일지 항목을 받으면 2단계 검증이 가능하다.",
              "- 환자 증상(세부 코드), 심정지 여부, 중증외상 여부, 심뇌혈관질환 의심 여부(뇌졸중 선별검사·12유도 심전도 결과)",
              "- 환자 나이(연령대보다 세분), 임신 여부, 이송 거절·재이송 사유", ""]
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")

    with (out / "by_sgg.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["시군", "건수", "적용 범위(50곳 안)", *[f"일치도: {v}" for v in MATCH], *OUTSIDE, "타 시·도 병원 비율"])
        by_sgg = defaultdict(list)
        for x in rows:
            by_sgg[x["시군"]].append(x)
        for sgg, items in sorted(by_sgg.items(), key=lambda kv: -len(kv[1])):
            inside = [x for x in items if x["판정"] in MATCH]
            c = Counter(x["판정"] for x in items)
            outside = sum(1 for x in items if x["실제 병원 시도"] and x["실제 병원 시도"] != "강원특별자치도")
            writer.writerow([sgg, len(items), pct(len(inside), len(items)), *[pct(c[v], len(inside)) for v in MATCH],
                             *[pct(c[v], len(items)) for v in OUTSIDE], pct(outside, len(items))])
    print(f"\n완료 → {out / 'report.md'}")
    print("\n".join(lines[:22]))


if __name__ == "__main__":
    main()
