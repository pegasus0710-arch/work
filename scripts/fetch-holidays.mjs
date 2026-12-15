// 공공데이터포털 '한국천문연구원 특일 정보' API로 올해·내년 공휴일을 받아 shared/holidays/kr.json 갱신
// GitHub 저장소 Settings > Secrets > Actions 에 DATA_GO_KR_KEY (일반 인증키, Decoding) 등록 필요
import { readFile, writeFile } from "node:fs/promises";

const KEY = process.env.DATA_GO_KR_KEY;
const FILE = new URL("../shared/holidays/kr.json", import.meta.url);
if (!KEY) { console.error("DATA_GO_KR_KEY 가 없습니다."); process.exit(1); }

const now = new Date();
const years = [now.getFullYear(), now.getFullYear() + 1];
const cur = JSON.parse(await readFile(FILE, "utf8"));
let got = 0;
const failed = [];

for (const y of years) {
  const url = "https://apis.data.go.kr/B090041/openapi/service/SpcdeInfoService/getRestDeInfo"
    + `?solYear=${y}&numOfRows=100&_type=json&ServiceKey=${encodeURIComponent(KEY)}`;
  const res = await fetch(url);
  const txt = await res.text();
  let items;
  try {
    const j = JSON.parse(txt);
    const code = j.response?.header?.resultCode;
    if (!res.ok || (code && code !== "00")) throw new Error(`HTTP ${res.status} / resultCode ${code}`);
    items = j.response?.body?.items?.item ?? [];
    if (!Array.isArray(items)) items = [items];
  } catch { console.error(`${y}: 응답 해석 실패 (인증키 만료·API 오류 가능)`, txt.slice(0, 200)); failed.push(y); continue; }
  if (!items.length) { console.log(`${y}: 아직 데이터 없음 — 기존 값 유지`); continue; }
  // 해당 연도 기존 항목을 API 결과로 교체
  for (const k of Object.keys(cur)) if (k.startsWith(`${y}-`)) delete cur[k];
  for (const it of items) {
    if (it.isHoliday !== "Y") continue;
    const s = String(it.locdate);
    cur[`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`] = it.dateName;
    got++;
  }
}

// 실패를 숨기지 않음: 한 해라도 실패하면 파일을 쓰지 않고 Actions를 실패(빨간 X)로 표시
if (failed.length) { console.error(`실패한 연도: ${failed.join(", ")} → 파일을 바꾸지 않습니다`); process.exit(1); }
if (!got) { console.log("받은 공휴일이 0건 → 파일을 바꾸지 않습니다"); process.exit(0); }

const out = { _source: `공공데이터포털 특일정보 · 갱신 ${now.toISOString().slice(0, 10)}` };
for (const k of Object.keys(cur).filter((k) => k !== "_source").sort()) out[k] = cur[k];
await writeFile(FILE, JSON.stringify(out, null, 2) + "\n");
console.log(`공휴일 ${got}건 반영`);
