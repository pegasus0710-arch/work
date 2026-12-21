// 재고조사 반장 — 연도별 · 월 2명 · 한 달 2명은 다른 파트 · 담당별 연간 합계
// 지난 달: 배정 당시 이름·파트 그대로 보관 / 이번 달·앞으로: 현재 직원 정보로 표시, 퇴사·삭제되면 빠짐
import { S, esc, toast, rosterNow, partName, fontEmbedCSS, dayInfo, partColor } from "./app.js";
import { DELETE } from "../../shared/store.js";

const $ = (id) => document.getElementById(id);
const MIN_YEAR = 2026;
const ALLK = ["a", "b", "c", "d", "e", "f"]; // 한 달 최대 6명 · 기본 2명
const MAXN = ALLK.length;
// 그달 자리 수: 저장된 n(기본 2) 또는 실제로 채워진 마지막 자리까지
const nOf = (doc, m) => { const v = doc?.months?.[m] || {}; let last = 0; ALLK.forEach((k, i) => { if (v[k]?.id) last = i + 1; }); return Math.min(MAXN, Math.max(2, v.n || 2, last)); };
const keysOf = (doc, m) => ALLK.slice(0, nOf(doc, m));

export const INV = { year: new Date().getFullYear(), doc: {}, prev: {}, off: null, pick: null, prevCache: {}, tab: "year", all: null, allT: 0 };

const nowYM = () => { const d = new Date(); return d.getFullYear() * 12 + d.getMonth(); };
export const isPastMonth = (y, m) => y * 12 + (m - 1) < nowYM(); // m: 1~12
// 누구나 수정 가능 (보기 전용 접속만 제외)
const canEdit = () => !S.viewOnly && (S.role === "admin" || !!S.me);
const who = () => S.role === "admin" ? "관리자" : (S.members.find((m) => m.id === S.me)?.name ?? "");

// 칸에 실제로 보일 사람 (지난 달은 저장된 그대로, 앞으로는 현재 재직자만)
function resolve(doc, y, m, k) {
  const raw = doc?.months?.[m]?.[k];
  if (!raw?.id) return null;
  if (doneMonth(doc, y, m)) return raw; // 이미 끝난 재고조사(지난 달 또는 재고조사일이 지남) = 당시 그대로
  const cur = S.members.find((x) => x.id === raw.id && (x.status ?? "active") === "active");
  return cur ? { id: cur.id, name: cur.name, partId: cur.partId, partName: partName(cur.partId), store: raw.store || "", by: raw.by } : null;
}
const PIN = `<svg class="pn" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 0 0-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>`;
const CALI = `<svg class="ci" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>`;
const WDK = "일월화수목금토";
const fmtDay = (d) => { const x = new Date(d + "T00:00:00"); return isNaN(x) ? "" : `${x.getMonth() + 1}/${x.getDate()} (${WDK[x.getDay()]})`; };
const todayStr = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; };
// 이미 한 달 = 지난 달이거나 재고조사일이 지난 달
const doneMonth = (doc, y, m) => { const d = doc?.months?.[m]?.date; return isPastMonth(y, m) || (!!d && d < todayStr()); };
function countsOf(doc, y) {
  const c = {};
  for (let m = 1; m <= 12; m++) for (const k of keysOf(doc, m)) { const p = resolve(doc, y, m, k); if (p) (c[p.id] ||= { ...p, months: [] }).months.push(m); }
  return c;
}

/* ───────── 데이터 ───────── */
export function openInv(year) {
  if (year) INV.year = year;
  INV.off?.();
  const y = INV.year;
  INV.doc = {};
  INV.off = S.store.watch(`inventory/${y}`, (d) => { if (INV.year === y) { INV.doc = d || {}; renderInv(); } });
  const py = y - 1;
  if (INV.prevCache[py]) INV.prev = INV.prevCache[py];
  else { INV.prev = {}; S.store.get(`inventory/${py}`).then((d) => { INV.prevCache[py] = d || {}; if (INV.year === y) { INV.prev = INV.prevCache[py]; renderInv(); } }).catch(() => {}); }
  renderInv();
}

async function save(patch) {
  if (!navigator.onLine) { toast("오프라인입니다 · 연결 후 다시 시도하세요"); return false; }
  try { await S.store.set(`inventory/${INV.year}`, { months: patch, updatedAt: new Date().toISOString(), updatedBy: who() }); return true; }
  catch (e) { console.error(e); toast("저장 실패: " + (e.code || e.message)); return false; }
}

// 직원 삭제·퇴사 시: 이번 달 이후 배정만 지움 (지난 기록은 유지)
export async function pruneFutureInv(mid) {
  try {
    const cy = new Date().getFullYear();
    for (const d of await S.store.list("inventory")) {
      const y = Number(d.id); if (!(y >= cy)) continue;
      const patch = {};
      for (const [m, v] of Object.entries(d.months || {})) for (const k of ALLK) if (v?.[k]?.id === mid && !doneMonth(d, y, Number(m))) (patch[m] ||= {})[k] = DELETE; // 끝난 재고조사는 보관
      if (Object.keys(patch).length) await S.store.set(`inventory/${y}`, { months: patch });
    }
  } catch (e) { console.warn("inventory prune", e); }
}

/* ───────── 화면 ───────── */
function body(forExport = false) {
  const y = INV.year, doc = INV.doc, adm = canEdit() && !forExport;
  const cnt = countsOf(doc, y), pcnt = countsOf(INV.prev, y - 1);
  const cy = new Date().getFullYear();

  // 대상 인원: 올해·미래 = 현재 재직자 + 기록된 사람 / 지난 해 = 기록된 사람
  const rows = [];
  const seen = new Set();
  if (y >= cy) rosterNow().forEach((m) => { rows.push(m); seen.add(m.id); });
  Object.values(cnt).forEach((p) => { if (!seen.has(p.id)) { rows.push(p); seen.add(p.id); } });
  const n = rows.length || 1;
  let total = 0; for (let m = 1; m <= 12; m++) total += nOf(doc, m);
  const filled = Object.values(cnt).reduce((s, p) => s + p.months.length, 0);
  const base = Math.floor(total / n), extra = total % n;
  const goal = extra ? `${n - extra}명 ${base}회, ${extra}명 ${base + 1}회` : `${n}명 각 ${base}회`;
  const tgtMin = base, tgtMax = base + (extra ? 1 : 0);

  const cards = [];
  for (let m = 1; m <= 12; m++) {
    const ks = keysOf(doc, m);
    const p = ks.map((k) => resolve(doc, y, m, k));
    const pc = {}; p.forEach((x) => { if (x) pc[x.partId] = (pc[x.partId] || 0) + 1; });
    const same = Object.values(pc).some((v) => v > 1);
    const date = doc.months?.[m]?.date || "";
    const past = isPastMonth(y, m);
    const curM = y * 12 + (m - 1) === nowYM();
    const slot = (k, i) => {
      const x = p[i];
      const at = adm ? ` data-pick="${m}:${k}"` : "";
      if (!x) return `<div class="ivs empty${adm ? " ed" : ""}"${at}>${adm ? "＋ 반장 선택" : "—"}</div>`;
      let w = "";
      if (pc[x.partId] > 1) w = `<i class="w r">같은 파트</i>`;
      else if ((cnt[x.id]?.months || []).some((mm) => Math.abs(mm - m) === 1)) w = `<i class="w o">연속</i>`;
      const st = x.store ? `<em class="ivst">${PIN}${esc(x.store)}</em>` : adm ? `<em class="ivst none">${PIN}매장 미정</em>` : "";
      const byT = doc.months?.[m]?.[k]?.by ? ` title="입력: ${esc(doc.months[m][k].by)}"` : "";
      return `<div class="ivs${adm ? " ed" : ""}" style="--pc:${partColor(x.partId)}"${at}${byT}><b>${esc(x.name)}</b><span>${esc(x.partName)}</span>${w}${st}</div>`;
    };
    const dTxt = date ? fmtDay(date) : "";
    const dt = adm
      ? `<button class="ivdate${date ? "" : " none"}" data-dpick="${m}">${CALI}${dTxt || "재고조사일"}</button>`
      : `<small class="ivdtxt">${dTxt}</small>`;
    const lastEmpty = ks.length > 2 && !p[ks.length - 1];
    const tools = adm ? `<div class="ivtools">${ks.length < MAXN ? `<button data-n="${m}:1">＋ 반장 추가</button>` : ""}${lastEmpty ? `<button data-n="${m}:-1">－ 빈 자리 빼기</button>` : ""}</div>` : "";
    cards.push(`<div class="ivm${same ? " bad" : ""}${curM && !forExport ? " cur" : ""}${past && !forExport ? " past" : ""}"><div class="ivmh"><b>${m}월</b>${ks.length > 2 ? `<em>${ks.length}명</em>` : ""}${dt}</div>${ks.map(slot).join("")}${tools}</div>`);
  }

  const tr = rows.map((r) => {
    const ms = cnt[r.id]?.months || [];
    const c = ms.length, done = ms.filter((m) => doneMonth(doc, y, m)).length, plan = c - done, pc = pcnt[r.id]?.months.length;
    const st = c < tgtMin ? "lo" : c > tgtMax ? "hi" : "";
    const dots = Array.from({ length: Math.max(3, c) }, (_, i) => `<i class="${i < done ? "on" : i < c ? "pl" : ""}"></i>`).join("");
    return `<tr class="${st}"><td><span class="pd" style="background:${partColor(r.partId)}"></span>${esc(r.name)}</td><td>${esc(r.partName ?? partName(r.partId))}</td>`
      + `<td class="nn">${done}</td><td class="nn pl">${plan}</td><td class="cn"><b>${c}</b>회<span class="dots">${dots}</span></td>`
      + `<td class="ms">${ms.map((x) => `<span class="${doneMonth(doc, y, x) ? "" : "fut"}">${x}월</span>`).join(", ") || "—"}</td><td class="pv">${pc == null ? "—" : `${pc}회`}</td></tr>`;
  }).join("");
  const under = rows.filter((r) => (cnt[r.id]?.months.length || 0) < tgtMin).length;
  const maxC = Math.max(0, ...rows.map((r) => cnt[r.id]?.months.length || 0));

  const parts = [...new Map(rows.map((r) => [r.partId, r.partName ?? partName(r.partId)])).entries()];
  return `${forExport ? "" : tabs()}<div class="ivbar">
    ${forExport ? `<div class="ivyr">${y}년 재고조사 반장</div>` : `<div class="ivyr"><button data-y="-1" ${y <= MIN_YEAR ? "disabled" : ""}>◀</button>${y}년 재고조사 반장<button data-y="1" ${y >= cy + 2 ? "disabled" : ""}>▶</button></div>`}
    <span class="ivprog">배정 <b>${filled}</b> / ${total}</span>
    <div class="ivrule">${n}명 · ${total}자리 → <b>${goal}</b> · 한 달 기본 2명, <b>되도록 다른 파트</b></div>
    ${forExport ? "" : `<button class="btn ivx" id="ivExport">이미지 저장</button>`}
  </div>
  <div class="ivlg">${parts.map(([id, nm]) => `<span><span class="pd" style="background:${partColor(id)}"></span>${esc(nm)}</span>`).join("")}
    <span><i class="w r">같은 파트</i> 한 달에 같은 파트</span><span><i class="w o">연속</i> 앞뒤 달에도 참여</span><span>${PIN}담당 매장</span>
    ${forExport ? "" : `<span class="r">${adm ? "누구나 수정 가능 · 칸을 눌러 사람·매장 지정" : "보기 전용 접속 · 이름을 골라 들어오면 수정할 수 있어요"}${doc.updatedBy ? ` · 마지막 수정 ${esc(doc.updatedBy)}` : ""}</span>`}</div>
  <div class="ivwrap"><div class="ivgrid">${cards.join("")}</div>
    <div class="ivside"><h3>담당별 연간 참여 합계</h3><p>${y}년 입력 기준 · 합계 = 참여(지난 달) + 예정 · 목표 ${tgtMin === tgtMax ? `${tgtMin}회` : `${tgtMin}~${tgtMax}회`} · 빨간 줄 = 목표 미만</p>
      <table><tr><th>담당</th><th>파트</th><th>참여</th><th>예정</th><th>${y}년 합계</th><th class="ms">월</th><th class="pv">전년도</th></tr>${tr || `<tr><td colspan="7" class="muted">구성원이 없습니다</td></tr>`}</table>
      <div class="ivsum"><div>목표 미만<b style="color:${under ? "#c03030" : "inherit"}">${under}명</b></div><div>최다<b>${maxC}회</b></div><div>남은 자리<b>${total - filled}</b></div></div></div></div>`;
}

const tabs = () => `<div class="ivtabs"><button data-tab="year" class="${INV.tab === "year" ? "on" : ""}">연간 배정</button><button data-tab="hist" class="${INV.tab === "hist" ? "on" : ""}">지난 기록</button></div>`;

// 지난 기록: 모든 연도, 지난 달(또는 재고조사일이 지난 달), 최신순
async function loadAll(force = false) {
  if (!force && INV.all && Date.now() - INV.allT < 30000) return;
  try { INV.all = await S.store.list("inventory"); INV.allT = Date.now(); }
  catch (e) { console.error(e); INV.all = INV.all || []; toast("기록을 불러오지 못했습니다"); }
}
function history() {
  if (!INV.all) return `${tabs()}<div class="ivhist"><p class="muted" style="padding:30px;text-align:center">불러오는 중…</p></div>`;
  const today = new Date(); const ts = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  const docs = INV.all.map((d) => (Number(d.id) === INV.year ? { ...INV.doc, id: d.id } : d));
  if (!docs.some((d) => Number(d.id) === INV.year) && INV.doc.months) docs.push({ ...INV.doc, id: String(INV.year) });
  const rows = [];
  docs.sort((a, b) => Number(b.id) - Number(a.id)).forEach((d) => {
    const y = Number(d.id);
    for (let m = 12; m >= 1; m--) {
      const date = d.months?.[m]?.date || "";
      if (!(isPastMonth(y, m) || (date && date < ts))) continue;
      const ps = keysOf(d, m).map((k) => resolve(d, y, m, k)).filter(Boolean);
      if (!ps.length && !date) continue;
      rows.push({ y, m, date, ps });
    }
  });
  const fmtD = (d) => { if (!d) return `<span class="muted">날짜 미입력</span>`; const x = new Date(d + "T00:00:00"); return `${x.getMonth() + 1}/${x.getDate()} (${"일월화수목금토"[x.getDay()]})`; };
  let lastY = null;
  const body = rows.map((r) => {
    const yh = r.y !== lastY ? `<tr class="yh"><td colspan="3">${r.y}년</td></tr>` : ""; lastY = r.y;
    return `${yh}<tr><td class="hm"><b>${r.m}월</b></td><td class="hd">${fmtD(r.date)}</td><td><div class="hp">${r.ps.map((p) => `<span class="hc" style="--pc:${partColor(p.partId)}"><b>${esc(p.name)}</b><small>${esc(p.partName)}</small>${p.store ? `<em>${PIN}${esc(p.store)}</em>` : `<em class="none">매장 미입력</em>`}</span>`).join("") || `<span class="muted">반장 미입력</span>`}</div></td></tr>`;
  }).join("");
  return `${tabs()}<div class="ivhist"><div class="ivhh"><h3>지난 재고조사 기록</h3><span class="muted">재고조사일 · 반장 · 담당 매장 · 최신순</span><button class="btn" data-reload>↻ 새로고침</button></div>
    <table><tr><th>월</th><th>재고조사일</th><th>반장 · 담당 매장</th></tr>${body || `<tr><td colspan="3" class="muted" style="text-align:center;padding:30px">아직 지난 기록이 없습니다</td></tr>`}</table></div>`;
}

export function renderInv() {
  const el = $("viewInv");
  if (!el || el.hidden) return;
  if (INV.tab === "hist") { el.innerHTML = history(); if (!INV.all) loadAll().then(() => INV.tab === "hist" && renderInv()); return; }
  el.innerHTML = body(false);
  if (INV.pick) drawPick();
}

/* ───────── 사람 고르기 ───────── */
function openPick(m, k) {
  INV.pick = { m, k };
  $("ivStoreIn").value = resolve(INV.doc, INV.year, m, k)?.store || "";
  // 추천: 재고조사 기록에 실제로 남아 있는 매장 + "○○점" 장소 (오타는 고치면 추천에서도 사라짐)
  const used = new Set();
  for (const d of [INV.doc, INV.prev]) for (const v of Object.values(d?.months || {})) for (const kk of ALLK) if (v?.[kk]?.store) used.add(v[kk].store);
  (S.settings.places || []).filter((p) => /점$/.test(p)).forEach((p) => used.add(p));
  $("ivPlaces").innerHTML = [...used].sort((a, b) => a.localeCompare(b, "ko")).map((p) => `<option value="${esc(p)}">`).join("");
  $("ivStoreX").hidden = !$("ivStoreIn").value;
  drawPick();
  $("mInv").hidden = false;
}
// 고를 수 있는 사람: 이번 달 이후 = 재직자 / 지난 달 = 재직자 + 휴직·퇴사자 + 기록에만 있는 사람 + 직접 입력
function candidates(m) {
  const y = INV.year;
  const list = rosterNow().map((x) => ({ ...x, tag: "" }));
  if (!doneMonth(INV.doc, y, m)) return list;
  const ids = new Set(list.map((x) => x.id));
  S.members.filter((x) => (x.status ?? "active") !== "active" && !ids.has(x.id)).forEach((x) => { list.push({ id: x.id, name: x.name, partId: x.partId, partName: partName(x.partId), tag: x.status === "leave" ? "휴직" : "퇴사" }); ids.add(x.id); });
  for (const d of [INV.doc, INV.prev]) for (const v of Object.values(d?.months || {})) for (const k of ALLK) {
    const r = v?.[k]; if (r?.id && !ids.has(r.id)) { list.push({ id: r.id, name: r.name, partId: r.partId, partName: r.partName, tag: "기록" }); ids.add(r.id); }
  }
  return list;
}
function drawPick() {
  const { m, k } = INV.pick, y = INV.year;
  const past = doneMonth(INV.doc, y, m);
  const others = keysOf(INV.doc, m).filter((kk) => kk !== k).map((kk) => resolve(INV.doc, y, m, kk)).filter(Boolean);
  const cur = resolve(INV.doc, y, m, k);
  const cnt = countsOf(INV.doc, y);
  const list = candidates(m);
  INV.cands = new Map(list.map((x) => [x.id, x]));
  const oIds = new Set(others.map((x) => x.id)), oParts = new Set(others.map((x) => x.partId));
  // 같은 파트도 고를 수 있음(경고만) · 같은 달에 같은 사람만 막음
  const blocked = (x) => oIds.has(x.id);
  const ok = list.filter((x) => !blocked(x) && !x.tag && !oParts.has(x.partId));
  const minC = Math.min(...ok.map((x) => cnt[x.id]?.months.length || 0));
  const idx = ALLK.indexOf(k) + 1;
  $("ivTitle").textContent = `${y}년 ${m}월 반장 · ${idx}번째 자리`;
  $("ivSub").textContent = others.length
    ? `이미 지정: ${others.map((x) => `${x.name}(${x.partName})`).join(", ")} · 같은 파트도 고를 수 있지만 경고가 표시돼요`
    : "같은 달 반장은 되도록 다른 파트로 정합니다 (같은 파트도 선택 가능)";
  const lastBy = INV.doc.months?.[m]?.[k]?.by;
  if (lastBy) $("ivSub").textContent += ` · 마지막 입력: ${lastBy}`;
  const btn = (x) => {
    const c = cnt[x.id]?.months.length || 0;
    const dis = blocked(x);
    const adj = (cnt[x.id]?.months || []).some((mm) => Math.abs(mm - m) === 1);
    const on = cur?.id === x.id;
    const samePart = oParts.has(x.partId) && !oIds.has(x.id);
    let note = `${c}회`;
    if (dis) note = "이미 지정됨";
    else if (samePart) note = `${c}회 · 같은 파트`;
    else if (adj) note = `${c}회 · 연속`;
    else if (c === minC && !x.tag) note = `${c}회 · 추천`;
    const cls = [dis ? "dis" : "", on ? "on" : "", !dis && !on && c === minC && !adj && !samePart && !x.tag ? "rec" : "", !dis && (adj || samePart) ? "adj" : ""].join(" ");
    return `<button class="pi ${cls}" data-id="${esc(x.id)}" ${dis ? "disabled" : ""}><span class="pd" style="background:${partColor(x.partId)}"></span>${esc(x.name)}${x.tag ? `<i class="tg">${x.tag}</i>` : ""}<small>${note}</small></button>`;
  };
  const act = list.filter((x) => !x.tag), etc = list.filter((x) => x.tag);
  const groups = [...new Map(act.map((x) => [x.partId, x.partName])).entries()];
  let html = groups.map(([pid, pn]) => `<div class="pg"><span class="pd" style="background:${partColor(pid)}"></span>${esc(pn)}</div><div class="pl">${act.filter((x) => x.partId === pid).map(btn).join("")}</div>`).join("");
  if (past) {
    if (etc.length) html += `<div class="pg">🗂 휴직·퇴사·기록에만 있는 사람</div><div class="pl">${etc.map(btn).join("")}</div>`;
    html += `<div class="pg">✍ 목록에 없는 사람 직접 입력 <span class="muted" style="font-weight:500;margin-left:6px">지난 달만</span></div>
      <div class="ivext"><input id="ivExtName" maxlength="12" placeholder="이름"><select id="ivExtPart">${S.settings.parts.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join("")}<option value="etc">기타</option></select><button class="btn pri" id="ivExtAdd">넣기</button></div>`;
  }
  $("ivList").innerHTML = html || `<p class="muted">고를 수 있는 사람이 없습니다</p>`;
}

async function exportInv() {
  if (!window.htmlToImage) return toast("이미지 도구를 불러오는 중입니다. 잠시 후 다시 시도하세요");
  const st = $("ivStage");
  st.innerHTML = `<div class="invview">${body(true)}</div>`;
  toast("이미지를 만드는 중…");
  try {
    let fe = null; try { fe = await fontEmbedCSS(st); } catch {}
    const blob = await window.htmlToImage.toBlob(st, { pixelRatio: 2, backgroundColor: "#eef1f6", width: st.offsetWidth, height: st.offsetHeight, style: { position: "static", left: "0", top: "0" }, ...(fe ? { fontEmbedCSS: fe } : {}) });
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `재고조사반장_${INV.year}.png`; a.click();
    toast("이미지를 저장했습니다");
  } catch (e) { console.error(e); toast("이미지 생성 실패: " + e.message); }
  finally { st.innerHTML = ""; }
}

/* ───────── 재고조사일 고르기: 항상 그 달 달력으로 열림 ───────── */
function openDatePick(m) {
  INV.dpick = m;
  const y = INV.year, cur = INV.doc.months?.[m]?.date || "";
  $("ivdTitle").textContent = `${y}년 ${m}월 재고조사일`;
  const first = new Date(y, m - 1, 1), lastD = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // 월요일 시작
  const cells = [];
  for (let i = 0; i < lead; i++) cells.push(`<span></span>`);
  for (let d = 1; d <= lastD; d++) {
    const di = dayInfo(new Date(y, m - 1, d));
    const name = di.hol || di.comp || "";
    cells.push(`<button class="cd ${di.cls}${di.ds === cur ? " on" : ""}" data-ds="${di.ds}" title="${esc(name)}"><b class="n">${d}</b>${name ? `<small>${esc(name)}</small>` : ""}</button>`);
  }
  $("ivdGrid").innerHTML = `<div class="ivdh">${"월화수목금토일".split("").map((w, i) => `<span class="${i === 5 ? "sat" : i === 6 ? "sun" : ""}">${w}</span>`).join("")}</div><div class="ivdg">${cells.join("")}</div>`;
  $("ivdClear").hidden = !cur;
  $("mInvDate").hidden = false;
}
async function saveDate(v) {
  const m = INV.dpick; if (!m) return;
  if (await save({ [m]: { date: v || DELETE } })) { $("mInvDate").hidden = true; INV.dpick = null; toast(v ? `${m}월 재고조사일: ${fmtDay(v)}` : "날짜를 지웠습니다"); }
}

export function bindInv() {
  $("viewInv").addEventListener("click", (ev) => {
    const tb = ev.target.closest("[data-tab]");
    if (tb) { INV.tab = tb.dataset.tab; if (INV.tab === "hist") { INV.all = null; } renderInv(); return; }
    if (ev.target.closest("[data-reload]")) { INV.all = null; renderInv(); return; }
    const yb = ev.target.closest("[data-y]");
    if (yb) { openInv(INV.year + Number(yb.dataset.y)); return; }
    if (ev.target.closest("#ivExport")) { exportInv(); return; }
    const db = ev.target.closest("[data-dpick]");
    if (db && canEdit()) { openDatePick(Number(db.dataset.dpick)); return; }
    const nb = ev.target.closest("[data-n]");
    if (nb && canEdit()) {
      const [m, d] = nb.dataset.n.split(":").map(Number);
      // 추가: 빈 자리가 있으면 그 자리, 없으면 새 자리로 바로 사람 고르기 (고르지 않고 닫으면 자리도 늘지 않음)
      if (d > 0) { const k = keysOf(INV.doc, m).find((kk) => !resolve(INV.doc, INV.year, m, kk)) || ALLK[nOf(INV.doc, m)]; if (k) openPick(m, k); return; }
      const cur = nOf(INV.doc, m), nn = Math.max(2, Math.min(MAXN, cur + d));
      save({ [m]: { n: nn === 2 ? DELETE : nn } });
      return;
    }
    const s = ev.target.closest("[data-pick]");
    if (s && canEdit()) { const [m, k] = s.dataset.pick.split(":"); openPick(Number(m), k); }
  });
  $("ivdGrid").addEventListener("click", (ev) => { const b = ev.target.closest("[data-ds]"); if (b) saveDate(b.dataset.ds); });
  $("ivdClear").onclick = () => saveDate("");
  $("ivList").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button[data-id]"); if (!b || b.disabled || !INV.pick) return;
    const x = INV.cands?.get(b.dataset.id); if (!x) return;
    await pickSave(x);
  });
  $("ivList").addEventListener("click", async (ev) => {
    if (!ev.target.closest("#ivExtAdd") || !INV.pick) return;
    const name = $("ivExtName").value.trim(); if (!name) return toast("이름을 입력하세요");
    const pid = $("ivExtPart").value;
    const same = [...(INV.cands?.values() || [])].find((c) => c.name === name && c.partId === pid);
    await pickSave(same || { id: `ext:${name}:${pid}`, name, partId: pid, partName: pid === "etc" ? "기타" : partName(pid) });
  });
  async function pickSave(x) {
    const { m, k } = INV.pick;
    const others = keysOf(INV.doc, m).filter((kk) => kk !== k).map((kk) => resolve(INV.doc, INV.year, m, kk)).filter(Boolean);
    if (others.some((o) => o.id === x.id)) return toast("이미 이 달에 지정된 사람입니다");
    const store = $("ivStoreIn").value.trim();
    if (await save({ [m]: { [k]: { id: x.id, name: x.name, partId: x.partId, partName: x.partName, store: store || DELETE, by: who() } } })) {
      $("mInv").hidden = true; INV.pick = null; toast(`${m}월 반장: ${x.name}${store ? ` · ${store}` : ""}`);
    }
  }
  $("ivStoreSave").onclick = async () => {
    if (!INV.pick) return;
    const { m, k } = INV.pick;
    if (!resolve(INV.doc, INV.year, m, k)) return toast("담당을 먼저 고르세요");
    const store = $("ivStoreIn").value.trim();
    if (await save({ [m]: { [k]: { store: store || DELETE, by: who() } } })) { $("mInv").hidden = true; INV.pick = null; toast(store ? `매장 저장: ${store}` : "매장을 지웠습니다"); }
  };
  // ✕: 입력칸 비우기 + 이미 저장된 매장이 있으면 바로 지움
  $("ivStoreX").onclick = async () => {
    $("ivStoreIn").value = ""; $("ivStoreX").hidden = true; $("ivStoreIn").focus();
    if (!INV.pick) return;
    const { m, k } = INV.pick;
    const cur = resolve(INV.doc, INV.year, m, k);
    if (cur?.store && await save({ [m]: { [k]: { store: DELETE } } })) toast("매장을 지웠습니다");
  };
  $("ivStoreIn").addEventListener("input", () => { $("ivStoreX").hidden = !$("ivStoreIn").value; });
  $("ivClear").onclick = async () => {
    if (!INV.pick) return;
    const { m, k } = INV.pick;
    if (await save({ [m]: { [k]: DELETE } })) { $("mInv").hidden = true; INV.pick = null; toast("비웠습니다"); }
  };
}
