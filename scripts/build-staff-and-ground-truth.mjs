import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const XLSX_PATH = '/home/klass/bdu_hackhatone/organizer_data/Şəxslərin şöbələri.xlsx';
const ERIZELER_DIR = '/home/klass/bdu_hackhatone/organizer_data/76-165-ƏRİZƏLƏR';
const OUT_JSON = path.join(process.cwd(), 'src', 'data', 'bdu-staff-directory.json');

const pyScript = `
import glob, json, os, re, sys, zipfile
import xml.etree.ElementTree as ET
from collections import Counter

xlsx_path = sys.argv[1]
erizeler_dir = sys.argv[2]

def norm_az(s):
    if not s:
        return ""
    s = s.replace("İ", "i").replace("I", "ı").lower()
    s = s.replace("\\u0307", "")
    s = re.sub(r"\\s+", " ", s).strip()
    return s

def map_dept_to_unit_id(raw_dept):
    d = norm_az(raw_dept)

    # Exact / high-priority administrative units
    if "insan resursları" in d:
        return "unit-hr"
    if "psixoloji yardım" in d:
        return "unit-psixoloji"
    if "sabah mərkəzi" in d:
        return "unit-sabah"
    if "xarici tələbələrlə iş" in d:
        return "unit-xarici-telebe"
    if "beynəlxalq əlaqələr" in d:
        return "unit-beynelxalq"
    if "ictimaiyyətlə əlaqələr" in d:
        return "unit-pr"
    if "idman-sağlamlıq" in d:
        return "unit-idman"
    if "humanitar məsələlər" in d or "tələbə şəhərciyi" in d:
        return "unit-humanitar"
    if "karyera" in d or "məzunlarla iş" in d:
        return "unit-karyera"
    if "kitabxana" in d and "kafedra" not in d and "fakültə" not in d:
        return "unit-kitabxana"
    if "keyfiyyət təminatı" in d or "monitorinq, təhlil və akkreditasiya" in d:
        return "unit-ktm"
    if "magistratura" in d or "doktorantura" in d or "dissertasiya şurası" in d or "antiplagiat" in d:
        return "unit-magistratura"
    if "rəqəmsallaşma" in d or "informasiya texnologiyaları mərkəzi" in d or "informasiya texnologiyaları və proqramlaşdırma" in d:
        return "unit-itm"
    if (
        "maliyyə şöbəsi" in d
        or "mühasibat" in d
        or "maddi-texniki təchizat" in d
        or "təmir-tikinti" in d
        or "təsərrüfat" in d
        or "abadlıq" in d
        or "kommunal" in d
        or "nəqliyyat xidmətləri" in d
        or "əməliyyat sektoru" in d
        or "mətbəə" in d
    ):
        return "unit-maliyye"
    if (
        "sənədlər və müraciətlərlə iş" in d
        or "dəftərxana" in d
        or "müraciətlərlə iş" in d
        or "arxiv (sektor" in d
    ):
        return "unit-smis"
    if (
        "tədris prosesinin" in d
        or "tədrisin idarə" in d
        or "tədrisin təşkili" in d
        or "qiyabi və əlavə təhsil" in d
        or "təhsil sənədləri" in d
        or "təlim, metodik dəstək" in d
    ):
        return "unit-ttiom"
    if (
        "rəhbərlik" in d
        or "hüquq sektoru" in d
        or "xüsusi şöbə" in d
        or "hərbi səfərbərlik" in d
        or "mülki müdafiə" in d
        or "əməyin mühafizəsi" in d
        or "inkişaf və inzibati" in d
    ):
        return "unit-rektorluq"
    if "mədəni irsi" in d or "tarixi muzeyi" in d or "yaradıcılıq istedadı" in d:
        return "unit-medeniyyet"

    # Faculties & their chairs / faculty-specific labs
    if "hüquq fakültə" in d or "hüquq klinikası" in d:
        return "fac-huquq"
    if "jurnalistika" in d or "multimedia və elektron kommunikasiya" in d:
        return "fac-jurnalistika"
    if "ekologiya və torpaqşünaslıq" in d or "coğrafi ekologiya" in d:
        return "fac-ekologiya"
    if (
        "informasiya və sənəd menecmenti" in d
        or "kitabxanaşünaslıq" in d
        or "kitabxana-informasiya resurslarının" in d
        or "sənəd menecmenti" in d
        or "redaksiya - nəşriyyat" in d
    ):
        return "fac-ism"
    if (
        "beynəlxalq münasibətlər" in d
        or "dünya iqtisadiyyatı" in d
        or "diplomatiya" in d
        or "maliyyə və menecment kafedrası" in d
        or "iqtisadiyyat kafedrası" in d
        or "politologiya" in d
    ):
        return "fac-bmi"
    if (
        "sosial elmlər və psixologiya" in d
        or "psixologiya" in d
        or "fəlsəfə" in d
        or "pedaqogika" in d
        or "sosiologiya" in d
        or "sosial iş" in d
        or "süni intellekt etikası" in d
    ):
        return "fac-sep"
    if (
        "şərqşünaslıq" in d
        or "ərəb filologiyası" in d
        or "iran filologiyası" in d
        or "türk filologiyası" in d
        or "uzaq şərq" in d
        or "islamşünaslıq" in d
    ):
        return "fac-serqsunasliq"
    if (
        "filologiya" in d
        or "dilçilik" in d
        or "dilçiliyi" in d
        or "ədəbiyyat" in d
        or "rus dili" in d
        or "ingilis dili" in d
        or "alman və fransız" in d
        or "türkologiya" in d
        or "türkoloji" in d
        or "dədə qorqud" in d
        or "nitq mədəniyyəti" in d
    ):
        return "fac-filologiya"
    if (
        "tarix fakültə" in d
        or "tarixi kafedrası" in d
        or "arxeologiya" in d
        or "qərbi azərbaycan araşdırmaları" in d
    ):
        return "fac-tarix"
    if (
        "biologiya" in d
        or "mikrobiologiya" in d
        or "hüceyrə kulturası" in d
        or "biotibbi" in d
    ):
        return "fac-biologiya"
    if (
        "kimya" in d
        or "alkenilfenollar" in d
        or "zərif üzvi sintez" in d
        or "yüksək molekullu" in d
        or "nanomaterialların kimyəvi" in d
    ):
        return "fac-kimya"
    if (
        "fizika" in d
        or "astrofizika" in d
        or "optika" in d
        or "yarımkeçirici" in d
        or "maddə quruluşu" in d
        or "nanoaraşdırmalar" in d
    ):
        return "fac-fizika"
    if (
        "geologiya" in d
        or "geoloji" in d
        or "faydalı qazıntılar" in d
        or "kristalloqrafiya" in d
        or "seysmologiya" in d
    ):
        return "fac-geologiya"
    if (
        "coğrafiya" in d
        or "geodeziya" in d
        or "hidrometeorologiya" in d
    ):
        return "fac-cografiya"
    if (
        "tətbiqi riyaziyyat" in d
        or "kibernetika" in d
        or "informatika kafedrası" in d
        or "əməliyyatlar tədqiqi" in d
        or "tətbiqi analizin" in d
        or "riyazi iqtisadiyyat" in d
        or "azərbaycan-koreya kompüter" in d
        or "riyazi modelləşdirmə" in d
        or "tərs məsələlər" in d
    ):
        return "fac-trk"
    if "hesablama riyaziyyatı" in d or "riyazi fizika tənlikləri" in d or "mexanika-riyaziyyat" in d:
        return "fac-mr"

    # General research / innovation centers
    if (
        "elmi" in d
        or "tədqiqat" in d
        or "innovasiya" in d
        or "rəqəmsal texnologiyalar" in d
        or "rəqəmsal araşdırmalar" in d
    ):
        return "unit-elm-innovasiya"

    return "unit-smis"

# 1. Parse Excel
with zipfile.ZipFile(xlsx_path) as z:
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    shared = [
        "".join(t.text or "" for t in si.iter(f"{ns}t"))
        for si in ET.fromstring(z.read("xl/sharedStrings.xml")).findall(f"{ns}si")
    ]
    sroot = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
    staff = []
    subdept_map = {}
    for idx, row in enumerate(sroot.iter(f"{ns}row")):
        if idx == 0:
            continue
        vals = []
        for c in row.findall(f"{ns}c"):
            v = c.find(f"{ns}v")
            if c.attrib.get("t") == "s" and v is not None:
                vals.append(shared[int(v.text)].strip())
            elif v is not None:
                vals.append((v.text or "").strip())
            else:
                vals.append("")
        if len(vals) < 3 or not vals[0] or not vals[2]:
            continue
        ad, soyad, sobe = vals[0], vals[1], vals[2]
        full_name = f"{ad} {soyad}".strip()
        rev_name = f"{soyad} {ad}".strip()
        unit_id = map_dept_to_unit_id(sobe)
        staff.append({
            "full_name": full_name,
            "norm_name": norm_az(full_name),
            "norm_rev_name": norm_az(rev_name),
            "raw_dept_az": sobe,
            "unit_id": unit_id,
        })
        nd = norm_az(sobe)
        if nd not in subdept_map:
            subdept_map[nd] = {
                "raw_dept_az": sobe,
                "norm_dept": nd,
                "unit_id": unit_id,
            }

# Build lookup index by normalized first+last and last+first (handling ü/u, ə/e minor spelling drift in QNV)
def fuzzy_key(s):
    s = norm_az(s)
    for a, b in [("ü", "u"), ("ö", "o"), ("ə", "e"), ("ı", "i"), ("ğ", "g"), ("ş", "s"), ("ç", "c")]:
        s = s.replace(a, b)
    parts = [p for p in re.split(r"[^a-z]+", s) if p]
    return " ".join(sorted(parts[:2])) if len(parts) >= 2 else " ".join(parts)

staff_by_key = {}
for s in staff:
    k = fuzzy_key(s["full_name"])
    staff_by_key.setdefault(k, []).append(s)

# 2. Parse paired qnv.docx files and join "İcra üçün" executor -> staff -> unit_id
def read_docx_tables_and_text(docx_path):
    with zipfile.ZipFile(docx_path) as z:
        xml = z.read("word/document.xml")
    root = ET.fromstring(xml)
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    rows_out = []
    for tr in root.iter(f"{w}tr"):
        cells = []
        for tc in tr.findall(f"{w}tc"):
            txt = " ".join(
                "".join(t.text or "" for t in p.iter(f"{w}t")).strip()
                for p in tc.findall(f"{w}p")
            ).strip()
            cells.append(re.sub(r"\\s+", " ", txt))
        if any(cells):
            rows_out.append(cells)
    return rows_out

qnv_files = sorted(glob.glob(os.path.join(erizeler_dir, "ərizə-qnv-*", "qnv.docx")))
joined_total = 0
matched_executors = 0
unit_dist = Counter()
precedents_seen = set()
qnv_precedents = []

for qf in qnv_files:
    try:
        trows = read_docx_tables_and_text(qf)
    except Exception:
        continue
    topic = ""
    short_desc = ""
    exec_recipients = []
    for r in trows:
        # Registration key/value pairs
        for i in range(len(r) - 1):
            k = norm_az(r[i])
            if k == "mövzu" and r[i + 1]:
                topic = r[i + 1]
            elif k == "sənədin qısa məzmunu" and r[i + 1]:
                short_desc = r[i + 1]
        # Operation history rows: [Kimdən, Kimə, Əməliyyatın növü, ...]
        if len(r) >= 3 and "icra üçün" in norm_az(r[2]):
            recipient = r[1].strip()
            if recipient:
                exec_recipients.append(recipient)

    resolved_units = []
    for rec in exec_recipients:
        matches = staff_by_key.get(fuzzy_key(rec), [])
        for m in matches:
            # Skip Rectorate/Chancellery relays if a specific execution department exists later
            resolved_units.append(m["unit_id"])
            break

    joined_total += 1
    if resolved_units:
        matched_executors += 1
        # Prefer first non-rektorluq, non-smis execution target if present, else first resolved
        primary_u = next(
            (u for u in resolved_units if u not in ("unit-rektorluq", "unit-smis")),
            resolved_units[0],
        )
        unit_dist[primary_u] += 1
        summary_clean = (short_desc or topic or "").strip()
        if summary_clean and len(summary_clean) >= 10:
            dedup_key = f"{norm_az(summary_clean)[:60]}::{primary_u}"
            if dedup_key not in precedents_seen and len(qnv_precedents) < 25:
                precedents_seen.add(dedup_key)
                qnv_precedents.append({
                    "summary_az": summary_clean[:120],
                    "topic_az": topic[:80],
                    "unit_id": primary_u,
                    "sla_tier": "STANDARD_STATUTORY",
                })

result = {
    "meta": {
        "source_xlsx": "Şəxslərin şöbələri.xlsx",
        "staff_count": len(staff),
        "subdept_count": len(subdept_map),
        "qnv_files_scanned": joined_total,
        "qnv_joined_to_department": matched_executors,
        "qnv_unit_distribution": dict(unit_dist.most_common()),
    },
    "staff": staff,
    "subdept_aliases": sorted(subdept_map.values(), key=lambda x: len(x["norm_dept"]), reverse=True),
    "qnv_precedents": qnv_precedents,
}

print(json.dumps(result, ensure_ascii=False))
`;

function main() {
  const raw = execFileSync('/usr/bin/python3', ['-c', pyScript, XLSX_PATH, ERIZELER_DIR], {
    encoding: 'utf8',
    maxBuffer: 10 * 1024 * 1024,
  });
  const parsed = JSON.parse(raw);
  fs.mkdirSync(path.dirname(OUT_JSON), { recursive: true });
  fs.writeFileSync(OUT_JSON, JSON.stringify(parsed, null, 2), 'utf8');
  console.log('Generated BDU Staff Directory & QNV Ground Truth:', OUT_JSON);
  console.log('Meta:', JSON.stringify(parsed.meta, null, 2));
  console.log('Sample QNV Precedents:', parsed.qnv_precedents.slice(0, 8));
}

main();
