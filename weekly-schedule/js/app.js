// 대외영업 주간 활동 일정 — 메인
import { createStore, loadHolidays, DELETE } from "../../shared/store.js";
import { ADMIN_EMAIL } from "../../shared/firebase-config.js";
import { WD, fmt, parse, addDays, mondayOf, weekId, weekLabel, weekDays, md } from "./date.js";
import { openAdmin } from "./admin.js";
import { initCalendar, openCalendar } from "./calendar.js";
import { renderMonth, bindMonth } from "./month.js";
import { initInstall } from "./install.js";
import { openInv, renderInv, bindInv, INV } from "./inventory.js";

/* ───────── 상태 정의 ───────── */
export const ST = {
  work:     { label: "근무" },
  am:       { label: "오전반차", reason: "사유 (선택)" },
  pm:       { label: "오후반차", reason: "사유 (선택)" },
  qtr:      { label: "반반차",   reason: "사유 (선택)" },
  annual:   { label: "연차", off: true, reason: "사유 (선택)" },
  official: { label: "공가", off: true, reason: "공가 사유 · 예: 예비군, 건강검진", reasonReq: true },
  subst:    { label: "대체휴무", off: true, reason: "사유 (선택)" },
  off:      { label: "휴무", off: true },
};
const WORKLIKE = ["work", "am", "pm", "qtr"];
const SLOT_NAMES = ["출근", "오전", "오후", "퇴근"];
const FIELDS = ["status", "slots", "reason", "memo", "time", "substFor", "substLabel", "substPlan", "event", "credit", "by"];

/* ───────── 전역 상태 ───────── */
export const S = {
  store: null, holidays: {}, settings: { parts: [], companyHolidays: {}, places: [] },
  members: [], credits: [], week: {}, monday: mondayOf(new Date()),
  view: "week", dayIdx: 0, filter: "all", role: null, me: null, viewOnly: false,
  unwatch: null, weekCache: {},
};

const $ = (id) => document.getElementById(id);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function toast(msg, ms = 2200) {
  const t = $("toast"); t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), ms);
}
const show = (id) => ["scrLogin", "scrWho", "scrMain"].forEach((s) => ($(s).hidden = s !== id));
const ssGet = (k) => { try { return sessionStorage.getItem(k); } catch { return null; } };
const ssSet = (k, v) => { try { v == null ? sessionStorage.removeItem(k) : sessionStorage.setItem(k, v); } catch {} };

/* ───────── 데이터 도우미 ───────── */
export const partName = (pid) => S.settings.parts.find((p) => p.id === pid)?.name ?? "미지정";
const partOrder = (pid) => S.settings.parts.find((p) => p.id === pid)?.order ?? 999;
export function sortMembers(list) {
  return [...list].sort((a, b) => partOrder(a.partId) - partOrder(b.partId) || (a.order ?? 0) - (b.order ?? 0) || a.name.localeCompare(b.name, "ko"));
}
export function rosterNow() {
  return sortMembers(S.members.filter((m) => (m.status ?? "active") === "active"))
    .map((m) => ({ id: m.id, name: m.name, partId: m.partId, partName: partName(m.partId) }));
}
// 재직 기간: 등록일(joinedAt)부터 빠진 날(leftAt) 전날까지 · 기록이 없으면 항상 (기존 직원)
export function spanOf(mid) {
  const m = S.members.find((x) => x.id === mid);
  const from = m?.joinedAt || null;
  const to = m ? ((m.status ?? "active") !== "active" ? m.leftAt || null : null) : S.settings.left?.[mid]?.leftAt || null;
  return { from, to };
}
export function activeOn(mid, ds) { const { from, to } = spanOf(mid); return (!from || ds >= from) && (!to || ds < to); }

// 그 주 명단: 그 주에 재직한 날이 하루라도 있는 사람
//  지난 주차 = 그 주에 고정된 명단 / 이번 주·미래 = 현재 명단 + (그 주 중간에 빠졌고 빠지기 전 입력이 있는 사람)
export function rosterOf(wk = S.week, monday = S.monday) {
  const mon = fmt(monday), sun = fmt(addDays(monday, 6));
  const overlaps = (id) => { const { from, to } = spanOf(id); return (!from || from <= sun) && (!to || to > mon); };
  const frozen = wk.roster || [];
  if (frozen.length && monday < mondayOf(new Date())) return frozen.filter((m) => overlaps(m.id));
  const now = rosterNow().filter((m) => overlaps(m.id));
  const ids = new Set(now.map((m) => m.id));
  const cand = [
    ...frozen,
    ...S.members.filter((x) => (x.status ?? "active") !== "active").map((x) => ({ id: x.id, name: x.name, partId: x.partId, partName: partName(x.partId) })),
    ...Object.entries(S.settings.left || {}).map(([id, v]) => ({ id, name: v.name, partId: v.partId, partName: partName(v.partId) })),
  ];
  const extra = [];
  for (const m of cand) {
    if (ids.has(m.id) || !overlaps(m.id)) continue;
    const d = wk.days?.[m.id] || {};
    if (Object.keys(d).some((ds) => d[ds] && activeOn(m.id, ds))) { extra.push(m); ids.add(m.id); }
  }
  return extra.length ? sortMembers([...now, ...extra]) : now;
}
const roster = rosterOf;

export function dayInfo(d) {
  const ds = fmt(d), w = d.getDay();
  const hol = S.holidays[ds] || null;
  const comp = S.settings.companyHolidays?.[ds] || null;
  return { d, ds, w, wd: WD[w], sat: w === 6, sun: w === 0, hol, comp,
    rest: w === 6 || w === 0 || !!hol || !!comp,
    cls: hol || comp ? "hol" : w === 6 ? "sat" : w === 0 ? "sun" : "" };
}
const days = () => weekDays(S.monday).map(dayInfo);

const fmtAmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// 재직 기간 밖의 날짜는 입력이 있어도 보이지 않음(지우지는 않음)
function entryOf(mid, ds) { const e = S.week.days?.[mid]?.[ds] ?? null; return e && activeOn(mid, ds) ? e : null; }

function isComplete(e, di) {
  if (!e) return di.rest;
  const s = e.slots || [];
  const filled = (idx) => idx.every((i) => (s[i] || "").trim());
  switch (e.status) {
    case "work": return filled([0, 1, 2, 3]);
    case "qtr": return filled([0, 1, 2, 3]) && !!(e.time || "").trim();
    case "am": return filled([2, 3]);
    case "pm": return filled([0, 1]);
    case "official": return !!(e.memo || e.reason || "").trim();
    case "subst": return true;
    default: return true;
  }
}

export function noteOf(e, di, mid) {
  if (!e) return "";
  const p = [];
  if (e.status === "subst" && e.substLabel && !e.memo) p.push(e.substLabel); // 예전 기록
  if (e.status === "qtr") p.push(`반반차 ${e.time || ""}`.trim());
  if (["am", "pm", "qtr", "annual", "official", "subst"].includes(e.status) && e.reason) p.push(e.reason);
  if (di.rest && WORKLIKE.includes(e.status) && e.event && !e.memo) p.push(e.event); // 예전 기록
  if (e.memo) p.push(e.memo);
  return p.join(" · ");
}

// 입력 대상: 관리자는 전원(또는 고른 사람), 사원은 본인 또는 대신 입력할 사람
const inputTarget = () => S.inputFor || (S.role === "admin" ? null : S.me);
const canEdit = (mid) => S.inputMode && !S.viewOnly && (S.role === "admin" ? (!S.inputFor || S.inputFor === mid) : (inputTarget() === mid && !S.week.locked));

const canCommon = () => !S.viewOnly && (S.role === "admin" || (!!S.me && !S.week.locked));

/* ───────── 주간 표 ───────── */
export function buildTable({ list, forExport = false, noteRow = true }) {
  const ds = days();
  const h = [];
  h.push(`<table class="ws"><colgroup><col class="w0"><col class="w1"><col class="w2">${"<col>".repeat(7)}</colgroup><thead>`);
  h.push(`<tr class="ttl"><th colspan="10">[대외영업] 담당별 주간 활동 일정</th></tr>`);
  h.push(`<tr class="sub"><th colspan="10">${weekLabel(S.monday)}</th></tr>`);
  h.push(`<tr><th rowspan="2" class="c0">파트</th><th rowspan="2" class="c1">담당</th><th class="c2">일자</th>${ds.map((x) => `<th class="${x.cls}">${x.d.getDate()}일</th>`).join("")}</tr>`);
  h.push(`<tr><th class="c2">요일</th>${ds.map((x) => `<th class="${x.cls}" title="${esc(x.hol || x.comp || "")}">${x.wd}${x.hol || x.comp ? `<small>${esc(x.hol || x.comp)}</small>` : ""}</th>`).join("")}</tr></thead><tbody>`);

  // 공통사항(그날 행사·이벤트) · 누구나 눌러서 입력
  const cm = S.week.common || {};
  if (!forExport || ds.some((di) => (cm[di.ds] || "").trim())) {
    const ce = !forExport && canCommon();
    h.push(`<tr class="cmn"><td class="lb c0 cmnl" colspan="3">📌 공통사항</td>${ds.map((di) => {
      const v = (cm[di.ds] || "").trim();
      return `<td class="${di.cls}${v ? "" : " none"}${ce ? ` ed" data-c="${di.ds}` : ""}" title="${esc(v)}">${esc(v) || (ce ? "＋" : "")}</td>`;
    }).join("")}</tr>`);
  }

  const perPart = {};
  list.forEach((m) => (perPart[m.partId] = (perPart[m.partId] || 0) + 1));
  const rows = noteRow ? 5 : 4;
  let lastPart = null;

  for (const m of list) {
    const mine = !forExport && S.me === m.id;
    const ed = !forExport && canEdit(m.id);
    // 각 날짜 → 4칸 계산
    const grid = [[], [], [], []];
    ds.forEach((di) => {
      if (!activeOn(m.id, di.ds)) { grid[0].push(`<td class="na ${di.cls}" rowspan="4">—</td>`); return; } // 등록 전 · 빠진 후
      const e = entryOf(m.id, di.ds);
      const at = ed ? ` data-m="${esc(m.id)}" data-d="${di.ds}"` : "";
      const edc = ed ? " ed" : "";
      if (!e && di.rest) { grid[0].push(`<td class="off s-off ${di.cls}${edc}" rowspan="4"${at}>${esc(di.hol || di.comp ? "휴무" : "휴무")}</td>`); return; }
      if (!e) { for (let r = 0; r < 4; r++) grid[r].push(`<td class="${di.cls} empty${edc}"${at}></td>`); return; }
      if (ST[e.status]?.off) { grid[0].push(`<td class="off s-${e.status} ${di.cls}${edc}" rowspan="4"${at}>${ST[e.status].label}</td>`); return; }
      const s = e.slots || ["", "", "", ""];
      const hw = di.rest ? " hw" : "";
      const slot = (r) => {
        const v = (s[r] || "").trim();
        grid[r].push(`<td class="${di.cls}${hw}${v ? "" : " empty"}${edc}"${at}>${esc(v)}</td>`);
      };
      if (e.status === "am") { grid[0].push(`<td class="half${edc}" rowspan="2"${at}>오전반차</td>`); slot(2); slot(3); }
      else if (e.status === "pm") { slot(0); slot(1); grid[2].push(`<td class="half${edc}" rowspan="2"${at}>오후반차</td>`); }
      else { for (let r = 0; r < 4; r++) slot(r); }
    });

    for (let r = 0; r < 4; r++) {
      let tr = r === 0 ? `<tr class="grp">` : "<tr>";
      if (r === 0) {
        if (m.partId !== lastPart) { tr += `<td class="pt c0" rowspan="${perPart[m.partId] * rows}">${esc(m.partName ?? partName(m.partId))}</td>`; lastPart = m.partId; }
        tr += `<td class="nm c1${mine ? " mine-nm" : ""}" rowspan="${rows}">${esc(m.name)}</td>`;
      }
      tr += `<td class="lb c2">${SLOT_NAMES[r]}</td>${grid[r].join("")}</tr>`;
      h.push(tr);
    }
    if (noteRow) {
      h.push(`<tr class="note"><td class="lb c2">특이사항</td>${ds.map((di) => {
        const ed2 = !forExport && canEdit(m.id) && activeOn(m.id, di.ds) ? ` ed" data-m="${esc(m.id)}" data-d="${di.ds}` : "";
        return `<td class="${di.cls}${ed2}" title="${esc(noteOf(entryOf(m.id, di.ds), di, m.id))}">${esc(noteOf(entryOf(m.id, di.ds), di, m.id))}</td>`;
      }).join("")}</tr>`);
    }
  }
  if (!list.length) h.push(`<tr><td colspan="10" style="height:80px;color:#889">등록된 구성원이 없습니다${S.role === "admin" ? " · ⚙ 관리 > 구성원에서 등록하세요" : ""}</td></tr>`);
  h.push("</tbody></table>");
  return h.join("");
}

function filteredList() {
  const all = roster();
  if (S.inputMode && inputTarget()) return all.filter((m) => m.id === inputTarget()); // 입력 모드: 고른 사람 것만
  if (S.filter === "mine") return all.filter((m) => m.id === S.me);
  if (S.filter.startsWith("part:")) return all.filter((m) => m.partId === S.filter.slice(5));
  return all;
}

function memberDone(mid) { return days().every((di) => !activeOn(mid, di.ds) || isComplete(entryOf(mid, di.ds), di)); }

/* ───────── 화면 그리기 ───────── */
export function render() {
  const ds = days();
  $("wkLabel").textContent = weekLabel(S.monday, true);
  $("wkRange").textContent = `${md(ds[0].d)} – ${md(ds[6].d)}`;
  const r = roster();
  const done = r.filter((m) => memberDone(m.id)).length;
  $("progTxt").textContent = `입력현황 ${done}/${r.length}`;
  $("progBar").style.width = r.length ? `${(done / r.length) * 100}%` : "0";
  $("lockMsg").hidden = !S.week.locked;
  $("btnAdmin").hidden = S.role !== "admin";
  const canInput = !S.viewOnly && (S.role === "admin" || !!S.me);
  $("btnInput").hidden = !canInput || S.inputMode;
  $("btnCopyLast").hidden = !S.inputMode;
  $("inputBar").hidden = !S.inputMode;
  $("bar2").hidden = S.inputMode;
  // 모바일 하단 탭 상태
  [...$("mNav").children].forEach((b) => b.classList.toggle("on", !S.inputMode && b.dataset.mv === S.view));
  const mi = $("mNav").querySelector(".minp");
  mi.hidden = !canInput;
  mi.classList.toggle("active", !!S.inputMode);
  mi.querySelector("span").textContent = S.inputMode ? "입력 끝" : "입력";
  $("moreCopy").hidden = !S.inputMode;
  $("moreAdmin").hidden = S.role !== "admin";
  $("moreWho").textContent = S.role === "admin" ? "관리자" : S.viewOnly ? "보기 전용" : (S.members.find((m) => m.id === S.me)?.name ?? "");
  $("moreProg").textContent = `${weekLabel(S.monday)} · ${$("progTxt").textContent}`;
  if (S.inputMode) {
    const opts = (S.role === "admin" ? [`<option value="">전원 (관리자)</option>`] : [])
      .concat(r.map((m) => `<option value="${esc(m.id)}">${esc(m.name)}${m.id === S.me ? " (본인)" : ""} · ${esc(m.partName ?? partName(m.partId))}</option>`));
    $("inputFor").innerHTML = opts.join("");
    $("inputFor").value = S.inputFor || (S.role === "admin" ? "" : S.me || "");
    const proxy = S.role !== "admin" && S.inputFor && S.inputFor !== S.me;
    $("inputHint").textContent = proxy ? "대신 입력 중 · 저장하면 입력자 이름이 남습니다" : "일정 입력 중 · 칸을 눌러 입력하세요";
    $("inputBar").classList.toggle("proxy", !!proxy);
  }
  $("btnUser").textContent = S.role === "admin" ? "👤 관리자" : S.viewOnly ? "👁 보기 전용" : `👤 ${S.members.find((m) => m.id === S.me)?.name ?? ""}`;
  $("legendRight").textContent = S.inputMode ? "✏ 입력 모드 · 칸을 눌러 편집" : S.viewOnly ? "보기 전용" : "보기 모드 · 편집은 [일정 입력]";

  // 필터 칩
  const parts = [...new Map(r.map((m) => [m.partId, m.partName ?? partName(m.partId)])).entries()];
  const chips = [["all", "전체 보기"], ...parts.map(([id, n]) => [`part:${id}`, n])];
  if (!chips.some(([k]) => k === S.filter)) S.filter = "all";
  $("filterChips").innerHTML = chips.map(([k, n]) => `<button data-f="${esc(k)}" class="${S.filter === k ? "on" : ""}">${esc(n)}</button>`).join("");

  $("viewWeek").hidden = S.view !== "week";
  $("viewDay").hidden = S.view !== "day";
  $("viewMonth").hidden = S.view !== "month";
  $("viewInv").hidden = S.view !== "inv";
  $("filterChips").hidden = S.view === "inv";
  [...$("segView").children].forEach((x) => x.classList.toggle("on", x.dataset.v === S.view));
  if (S.view === "week") $("weekTableWrap").innerHTML = buildTable({ list: filteredList() });
  else if (S.view === "day") renderDay();
  else if (S.view === "inv") renderInv();
  else renderMonth();
}

function renderDay() {
  const ds = days();
  $("dayStrip").innerHTML = ds.map((x, i) => `<button data-i="${i}" class="${x.cls} ${i === S.dayIdx ? "on" : ""}">${x.wd}<b>${x.d.getDate()}</b>${x.hol || x.comp ? `<small>${esc(x.hol || x.comp)}</small>` : ""}</button>`).join("");
  const di = ds[S.dayIdx];
  const list = filteredList();
  let work = 0, off = 0, half = 0, empty = 0;
  let lastPart = null;
  const out = [];
  for (const m of list.filter((x) => activeOn(x.id, di.ds))) {
    if (m.partId !== lastPart) { out.push(`<div class="ptitle">${esc(m.partName ?? partName(m.partId))}</div>`); lastPart = m.partId; }
    const e = entryOf(m.id, di.ds);
    const comp = isComplete(e, di);
    let body;
    if (!e && di.rest) { off++; body = `<div class="band s-off">휴무</div>`; }
    else if (!e) { empty++; body = `<div class="cs">${SLOT_NAMES.map((n) => `<div class="v e"><small>${n}</small>—</div>`).join("")}</div>`; }
    else if (ST[e.status]?.off) { off++; body = `<div class="band s-${e.status}">${ST[e.status].label}</div>`; }
    else {
      work++; if (e.status !== "work") half++;
      if (!comp) empty++;
      const s = e.slots || [];
      body = `<div class="cs">${SLOT_NAMES.map((n, i) => {
        const isHalf = (e.status === "am" && i < 2) || (e.status === "pm" && i > 1);
        const v = isHalf ? "반차" : (s[i] || "").trim();
        return `<div class="v${isHalf ? " x" : !v ? " e" : di.rest ? " hw" : ""}"><small>${n}</small>${esc(v || "—")}</div>`;
      }).join("")}</div>`;
    }
    const note = noteOf(e, di, m.id);
    const ed = canEdit(m.id) ? ` ed" data-m="${esc(m.id)}" data-d="${di.ds}` : "";
    out.push(`<div class="dl${ed}"><div class="nm"><b>${esc(m.name)}</b><small>${esc(m.partName ?? "")}</small></div>${body}${note ? `<div class="n">📝 ${esc(note)}</div>` : ""}</div>`);
  }
  $("daySum").innerHTML = `<div>근무<b>${work}</b>${half ? `<small>반차 ${half} 포함</small>` : ""}</div><div>휴무·휴가<b>${off}</b></div><div class="red">미입력<b>${empty}</b></div>`;
  const cv = (S.week.common?.[di.ds] || "").trim();
  const ce = canCommon() ? ` ed" data-c="${di.ds}` : "";
  if (cv || ce) out.unshift(`<div class="dcmn${cv ? "" : " none"}${ce}">📌 <b>공통사항</b> ${cv ? esc(cv) : "＋ 눌러서 입력"}</div>`);
  $("dayList").innerHTML = out.join("") || `<p class="muted" style="text-align:center;padding:30px">구성원이 없습니다</p>`;
}

/* ───────── 데이터 불러오기 ───────── */
export async function loadBase() {
  const [settings, members] = await Promise.all([S.store.get("settings/main"), S.store.list("members")]);
  S.settings = { parts: [], companyHolidays: {}, places: [], ...(settings || {}) };
  S.members = members;
}
// 다른 사람이 바꾼 구성원·적립·휴일·장소도 새로고침 없이 반영
let liveOff = [];
export function startLive() {
  stopLive();
  liveOff = [
    S.store.watch("settings/main", (d) => { if (d) { S.settings = { parts: [], companyHolidays: {}, places: [], ...d }; render(); } }),
    S.store.watchList("members", (l) => { S.members = l; render(); }),
  ];
}
function stopLive() { liveOff.forEach((f) => { try { f?.(); } catch {} }); liveOff = []; }

function watchWeek() {
  S.unwatch?.();
  const wid = weekId(S.monday);
  S.unwatch = S.store.watch(`weeks/${wid}`, (data) => { S.week = data || {}; S.weekCache[wid] = S.week; render(); });
}
export function goToDay(ds, view = "day") {
  const d = parse(ds);
  S.dayIdx = (d.getDay() + 6) % 7;
  S.view = view;
  goWeek(d);
  window.scrollTo({ top: 0 });
}
function goWeek(monday) { S.monday = mondayOf(monday); S.week = S.weekCache[weekId(S.monday)] || {}; render(); watchWeek(); }

async function getWeekDoc(monday, fresh = false) {
  const wid = weekId(monday);
  if (wid === weekId(S.monday)) return S.week;
  const c = S.weekCache[wid];
  if (!fresh && c && c._t && Date.now() - c._t < 30000) return c;
  const data = (await S.store.get(`weeks/${wid}`)) || {};
  Object.defineProperty(data, "_t", { value: Date.now(), enumerable: false });
  S.weekCache[wid] = data;
  return data;
}

/* ───────── 편집 ───────── */
let D = null; // 편집 중 초안

function openEdit(mid, ds) {
  if (!activeOn(mid, ds)) { toast("등록 전이거나 빠진 뒤의 날짜입니다"); return; }
  if (!canEdit(mid)) { toast(S.viewOnly ? "보기 전용입니다" : S.week.locked ? "마감된 주차입니다 · 관리자에게 요청하세요" : "본인 일정만 편집할 수 있어요"); return; }
  const di = dayInfo(parse(ds));
  const m = roster().find((x) => x.id === mid) || S.members.find((x) => x.id === mid);
  const cur = entryOf(mid, ds);
  D = { mid, ds, di, prev: cur ? structuredClone(cur) : null,
    e: cur ? structuredClone(cur) : di.rest ? { status: "off" } : { status: "work", slots: ["", "", "", ""] } };
  if (!D.e.slots) D.e.slots = ["", "", "", ""];
  if (D.e.reason) { D.e.memo = [D.e.reason, D.e.memo].filter(Boolean).join(" · "); delete D.e.reason; } // 예전 '사유'는 메모로 합침
  if (D.e.status === "subst" && D.e.substLabel && !D.e.memo) D.e.memo = D.e.substLabel; // 예전 대체 근무일 표시는 메모로
  if (D.e.event && !D.e.memo) D.e.memo = D.e.event; // 예전 휴일근무 내용은 메모로
  $("eTitle").textContent = `${m?.name ?? ""} · ${di.d.getMonth() + 1}월 ${di.d.getDate()}일 (${di.wd})`;
  const proxyNote = S.role !== "admin" && mid !== S.me ? ` · ✋ ${S.members.find((x) => x.id === S.me)?.name ?? ""} 님이 대신 입력` : "";
  $("eSub").textContent = `${m?.partName ?? partName(m?.partId)} · ${di.hol || di.comp ? `${di.hol || di.comp} · 휴일` : di.rest ? "주말 · 기본 휴무" : "평일 · 기본 근무"}${proxyNote}${cur?.by ? ` · (지난번 ${cur.by} 님이 대신 입력)` : ""}`;
  $("eStatus").innerHTML = Object.entries(ST).map(([k, v]) => `<button data-s="${k}" class="k-${k}">${v.label}</button>`).join("");
  $("eErr").textContent = "";
  drawEdit();
  D.snap = JSON.stringify(cleanEntry(D.e, D.di));
  $("mEdit").hidden = false;
}

function drawEdit() {
  const { e, di } = D;
  const st = ST[e.status];
  [...$("eStatus").children].forEach((b) => b.classList.toggle("on", b.dataset.s === e.status));
  const workish = WORKLIKE.includes(e.status);
  $("eSlotsBox").hidden = !workish;
  $("eTimeBox").hidden = e.status !== "qtr";
  // 입력은 메모 하나로 통일 (공가만 필수)
  $("eMemoLbl").innerHTML = st.reasonReq ? `메모 <em>*</em> (공가 사유)` : "메모 (특이사항에 표시)";
  $("eMemo").placeholder = st.reasonReq ? st.reason : e.status === "subst" ? "예: 13일 웨딩박람회 대체" : "선택";
  $("eMemo").value = e.memo || "";
  $("eTime").value = e.time || "";
  if (workish) {
    $("eSlots").innerHTML = SLOT_NAMES.map((n, i) => {
      const half = (e.status === "am" && i < 2) || (e.status === "pm" && i > 1);
      return `<div class="slot"><span>${n}</span><input data-i="${i}" list="placeList" ${half ? `disabled value="반차"` : `value="${esc(e.slots[i] || "")}" placeholder="${i === 0 ? "예: 사무실" : ""}"`}></div>`;
    }).join("") + `<datalist id="placeList">${(S.settings.places || []).map((p) => `<option value="${esc(p)}">`).join("")}</datalist>`;
  }
  pvNote();
}

function editDirty() { if (!D) return false; readForm(); return JSON.stringify(cleanEntry(D.e, D.di)) !== D.snap; }

function readForm() {
  const e = D.e;
  if (WORKLIKE.includes(e.status)) [...$("eSlots").querySelectorAll("input")].forEach((inp) => { if (!inp.disabled) e.slots[+inp.dataset.i] = inp.value.trim(); });
  if (e.status === "am") { e.slots[0] = ""; e.slots[1] = ""; }
  if (e.status === "pm") { e.slots[2] = ""; e.slots[3] = ""; }
  e.memo = $("eMemo").value.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  e.time = $("eTime").value.trim();
}
function pvNote() { readForm(); $("eNotePv").textContent = noteOf(cleanEntry(D.e, D.di), D.di, D.mid) || "—"; }

function cleanEntry(e, di) {
  const o = { status: e.status };
  const workish = WORKLIKE.includes(e.status);
  if (workish) o.slots = [...e.slots];
  if (e.memo) o.memo = e.memo;
  if (e.status === "qtr" && e.time) o.time = e.time;
  return o;
}

function validate(o, di) {
  if (WORKLIKE.includes(o.status)) {
    const need = o.status === "am" ? [2, 3] : o.status === "pm" ? [0, 1] : [0, 1, 2, 3];
    const miss = need.filter((i) => !(o.slots[i] || "").trim()).map((i) => SLOT_NAMES[i]);
    if (miss.length) return `${miss.join("·")} 칸을 입력하세요`;
    if (o.status === "qtr" && !o.time) return "반반차 시간을 입력하세요";
  }
  if (o.status === "official" && !o.memo) return "공가 사유를 메모에 입력하세요";
  return "";
}

function fullPatch(o) { const p = {}; FIELDS.forEach((f) => (p[f] = o && f in o ? o[f] : DELETE)); return p; }

/* ───────── 공통사항 ───────── */
let C = null;
function openCommon(ds) {
  if (!canCommon()) { toast(S.viewOnly ? "보기 전용입니다" : S.week.locked ? "마감된 주차입니다 · 관리자에게 요청하세요" : "이름을 먼저 선택하세요"); return; }
  const di = dayInfo(parse(ds));
  C = { ds, wid: weekId(S.monday) };
  $("cTitle").textContent = `📌 공통사항 · ${di.d.getMonth() + 1}월 ${di.d.getDate()}일 (${di.wd})`;
  $("cText").value = S.week.common?.[ds] || "";
  $("mCommon").hidden = false;
  setTimeout(() => $("cText").focus(), 50);
}
async function saveCommon(clear = false) {
  if (!C) return;
  if (!navigator.onLine) { toast("오프라인입니다 · 연결 후 다시 저장하세요"); return; }
  const v = clear ? "" : $("cText").value.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim().slice(0, 120);
  const who = S.role === "admin" ? "관리자" : (S.members.find((m) => m.id === S.me)?.name ?? "");
  try {
    await S.store.set(`weeks/${C.wid}`, { common: { [C.ds]: v || DELETE }, updatedAt: new Date().toISOString(), updatedBy: who });
    $("mCommon").hidden = true; C = null;
    toast(v ? "공통사항을 저장했습니다" : "공통사항을 지웠습니다");
  } catch (e) { console.error(e); toast("저장 실패: " + (e.code || e.message)); }
}

async function saveEntry(o) {
  const { mid, ds } = D;
  const wid = weekId(S.monday);
  // 대신 입력이면 입력자 이름을 남김
  if (o && S.role !== "admin" && mid !== S.me) o.by = S.members.find((m) => m.id === S.me)?.name ?? "";
  // 명단은 저장할 때마다 그 시점 명단으로 갱신 → 주가 지나면 그대로 고정
  const patch = { days: { [mid]: { [ds]: o ? fullPatch(o) : DELETE } }, updatedAt: new Date().toISOString(), updatedBy: S.role === "admin" ? "관리자" : (S.members.find((m) => m.id === S.me)?.name ?? "") };
  if (S.monday >= mondayOf(new Date()) || !S.week.roster?.length) patch.roster = roster();
  await S.store.set(`weeks/${wid}`, patch);
  // 장소 자동완성 학습 (남이 추가한 장소를 지우지 않도록 '추가'만)
  if (o?.slots) {
    const known = new Set(S.settings.places || []);
    const add = [...new Set(o.slots.filter((v) => v && v !== "반차" && !known.has(v)))];
    if (add.length) S.store.addToArray("settings/main", "places", add).catch(() => {});
  }
}

async function onSave() {
  readForm();
  const o = cleanEntry(D.e, D.di);
  const err = validate(o, D.di);
  if (err) { $("eErr").textContent = err; return; }
  if (!navigator.onLine) { $("eErr").textContent = "인터넷에 연결돼 있지 않아 저장할 수 없습니다"; return; }
  $("eSave").disabled = true;
  S.saveMsg = ""; try { await saveEntry(o); $("mEdit").hidden = true; toast(S.saveMsg || "저장했습니다", S.saveMsg ? 3500 : 2200); render(); }
  catch (e) { console.error(e); $("eErr").textContent = "저장 실패: " + (e.code || e.message); }
  finally { $("eSave").disabled = false; }
}
async function onClear() {
  if (!D.prev) { $("mEdit").hidden = true; return; }
  if (!confirm("이 날 입력을 비울까요?")) return;
  try { await saveEntry(null); $("mEdit").hidden = true; toast("비웠습니다"); render(); }
  catch (e) { $("eErr").textContent = "실패: " + (e.code || e.message); }
}
async function onPrevDay() {
  // 직전 근무일(최대 7일 전까지)의 장소 4칸 + 메모(특이사항)를 복사 · 월요일이면 지난 금요일 등
  readForm();
  for (let back = 1; back <= 7; back++) {
    const pd = addDays(parse(D.ds), -back);
    const wk = await getWeekDoc(mondayOf(pd), true);
    const src = wk.days?.[D.mid]?.[fmt(pd)];
    if (!src || !WORKLIKE.includes(src.status)) continue;
    D.e.status = "work";
    D.e.slots = [...(src.slots || ["", "", "", ""])].map((v) => (v === "반차" ? "" : v));
    D.e.memo = [src.reason, src.memo].filter(Boolean).join(" · ");
    drawEdit();
    toast(`${pd.getMonth() + 1}/${pd.getDate()}(${WD[pd.getDay()]}) 일정을 복사했습니다`);
    return;
  }
  toast("최근 7일 안에 복사할 근무 일정이 없습니다");
}

/* ───────── 지난주 복사 ───────── */
async function copyLastWeek() {
  const targets = inputTarget() ? [inputTarget()] : roster().map((m) => m.id);
  if (S.week.locked && S.role !== "admin") return toast("마감된 주차입니다");
  const lw = await getWeekDoc(addDays(S.monday, -7), true);
  const ds = days();
  const add = {};
  let n = 0;
  for (const mid of targets) for (let i = 0; i < 7; i++) {
    const di = ds[i];
    if (di.rest || !activeOn(mid, di.ds) || entryOf(mid, di.ds)) continue;
    const src = lw.days?.[mid]?.[fmt(addDays(di.d, -7))];
    if (src?.status !== "work") continue;
    (add[mid] ||= {})[di.ds] = { status: "work", slots: [...src.slots] };
    n++;
  }
  if (!n) return toast("복사할 근무 일정이 없습니다 (빈 평일만 채웁니다)");
  if (!confirm(`지난주 근무 일정 ${n}일을 이번 주 빈 평일에 복사할까요?\n(휴가·대체휴무는 복사하지 않습니다)`)) return;
  const patch = { days: add, updatedAt: new Date().toISOString() };
  patch.roster = roster();
  try { await S.store.set(`weeks/${weekId(S.monday)}`, patch); toast(`${n}일 복사했습니다`); }
  catch (e) { toast("복사 실패: " + (e.message || e.code), 3500); }
}

/* ───────── 이미지 출력 ───────── */
let xBlob = null, xNote = true;
async function openExport() {
  const list = roster();
  $("xSub").textContent = weekLabel(S.monday);
  $("xCount").textContent = `전체 ${list.length}명`;
  const miss = [];
  list.forEach((m) => days().forEach((di) => { if (activeOn(m.id, di.ds) && !isComplete(entryOf(m.id, di.ds), di)) miss.push(`${m.name} ${di.d.getDate()}일(${di.wd})`); }));
  $("xWarn").hidden = !miss.length;
  $("xWarn").textContent = `⚠ 미입력 ${miss.length}건: ${miss.slice(0, 6).join(", ")}${miss.length > 6 ? " 외" : ""} — 그래도 출력하면 빈칸으로 나갑니다`;
  $("mExport").hidden = false;
  await makeImage();
}
// 출력용 글꼴: 표에 실제로 쓰인 굵기만 한 번 받아 두고 계속 재사용 (예전엔 매번 9종 전부 새로 받음)
const fontCache = {};
export async function fontEmbedCSS(stage) {
  const used = new Set([getComputedStyle(stage).fontWeight]);
  stage.querySelectorAll("*").forEach((el) => used.add(getComputedStyle(el).fontWeight));
  const key = [...used].sort().join(",");
  if (fontCache[key]) return fontCache[key];
  const jobs = [];
  for (const sh of document.styleSheets) {
    let rules; try { rules = sh.cssRules; } catch { continue; }
    for (const r of rules) {
      if (!(r instanceof CSSFontFaceRule) || !/pretendard/i.test(r.style.getPropertyValue("font-family"))) continue;
      const w = r.style.getPropertyValue("font-weight").trim();
      if (!used.has(w)) continue;
      const m = r.style.getPropertyValue("src").match(/url\(["']?([^"')]+\.woff2)["']?\)/);
      if (m) jobs.push({ w, url: new URL(m[1], sh.href || location.href).href });
    }
  }
  if (!jobs.length) return null;
  const css = await Promise.all(jobs.map(async ({ w, url }) => {
    if (!fontCache[url]) fontCache[url] = fetch(url).then((r) => r.blob()).then((b) => new Promise((ok, no) => { const f = new FileReader(); f.onload = () => ok(f.result); f.onerror = no; f.readAsDataURL(b); }));
    return `@font-face{font-family:Pretendard;font-weight:${w};font-display:block;src:url(${await fontCache[url]}) format("woff2")}`;
  }));
  return (fontCache[key] = css.join(""));
}

async function makeImage() {
  const list = roster();
  const done = list.filter((m) => memberDone(m.id)).length;
  const now = new Date();
  const stage = $("exportStage");
  stage.innerHTML = buildTable({ list, forExport: true, noteRow: xNote }) +
    `<div class="xfoot"><span><i style="background:#f6d04d"></i>대체휴무</span><span><i style="background:#f6a35b"></i>연차</span><span><i style="background:#7ccf9c"></i>공가</span><span><i style="background:repeating-linear-gradient(135deg,#ffe3c4 0 4px,#ffd6ab 4px 8px)"></i>반차</span><span><i style="background:#e2f0ff;border:1px solid #9cc2f0"></i>휴일근무</span><span class="r">출력 ${fmt(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")} · 전체 ${list.length}명 · 입력완료 ${done}/${list.length}</span></div>`;
  $("xImg").removeAttribute("src");
  xBlob = null;
  if (!window.htmlToImage) { toast("이미지 도구를 불러오는 중입니다. 잠시 후 다시 시도하세요"); return; }
  try {
    let fe = null; try { fe = await fontEmbedCSS(stage); } catch (e) { console.warn("font", e); }
    xBlob = await window.htmlToImage.toBlob(stage, { pixelRatio: 2, backgroundColor: "#ffffff", ...(fe ? { fontEmbedCSS: fe } : {}), width: stage.offsetWidth, height: stage.offsetHeight, style: { position: "static", left: "0", top: "0" } });
    $("xImg").src = URL.createObjectURL(xBlob);
  } catch (e) { console.error(e); toast("이미지 생성 실패: " + e.message); }
}
const xName = () => `주간활동일정_${weekId(S.monday)}.png`;
function xSave() { if (!xBlob) return; const a = document.createElement("a"); a.href = URL.createObjectURL(xBlob); a.download = xName(); a.click(); }
async function xCopy() {
  if (!xBlob) return;
  try { await navigator.clipboard.write([new ClipboardItem({ "image/png": xBlob })]); toast("복사했습니다 · 메일 본문에 붙여넣기 하세요"); }
  catch { toast("이 브라우저는 이미지 복사를 지원하지 않아요 · PNG 저장을 쓰세요"); }
}
async function xShare() {
  if (!xBlob) return;
  const file = new File([xBlob], xName(), { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) { try { await navigator.share({ files: [file], title: weekLabel(S.monday) }); } catch {} }
  else xSave();
}

/* ───────── 로그인 · PIN ───────── */
async function sha(s) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
export const pinHash = (mid, pin) => sha(`weekly:${mid}:${pin}`);

let W = { sel: null, pin: "", step: "enter", first: "" }; // step: enter | new1 | new2
function showWho() {
  show("scrWho");
  W = { sel: null, pin: "", step: "enter", first: "" };
  $("pinSheet").hidden = true;
  const list = sortMembers(S.members.filter((m) => (m.status ?? "active") === "active"));
  let lastPart = null;
  $("whoList").innerHTML = list.map((m) => {
    let t = "";
    if (m.partId !== lastPart) { t = `<div class="ptitle">${esc(partName(m.partId))}</div>`; lastPart = m.partId; }
    return t + `<button data-id="${esc(m.id)}" class="${W.sel === m.id ? "on" : ""}">${esc(m.name)}<small>${esc(partName(m.partId))}</small></button>`;
  }).join("") || `<p class="muted" style="grid-column:1/-1">등록된 구성원이 없습니다. 관리자가 먼저 구성원을 등록해야 합니다.</p>`;
  $("pinPad").innerHTML = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((k) => `<button data-k="${k}">${k}</button>`).join("");
  drawPin();
}
function drawPin() {
  [...$("pinDots").children].forEach((d, i) => d.classList.toggle("f", i < W.pin.length));
  const m = S.members.find((x) => x.id === W.sel);
  $("pinName").textContent = m ? `${m.name} · ${partName(m.partId)}` : "";
  $("whoTitle").textContent = W.step === "enter" ? "PIN 입력" : W.step === "new1" ? "새 PIN 설정" : "새 PIN 한 번 더";
  $("whoSub").textContent = W.step === "enter" ? "PIN 4자리 (처음이면 관리자에게 받은 임시 PIN)" : "앞으로 쓸 PIN 4자리를 입력하세요";
}
// PIN 점 상태: 채워질 때 톡 · 확인 중 깜빡 · 맞으면 초록 · 틀리면 빨강 흔들림
function pinFx(state) {
  const el = $("pinDots");
  el.classList.remove("busy", "ok", "bad");
  if (state) { void el.offsetWidth; el.classList.add(state); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function pinFail(msg) {
  W.pin = "4444"; drawPin(); pinFx("bad"); $("pinErr").textContent = msg;
  await sleep(450); W.pin = ""; pinFx(null); drawPin();
}
async function pinKey(k) {
  if (W.busy) return;
  if (k === "⌫") W.pin = W.pin.slice(0, -1);
  else if (k && W.pin.length < 4) { W.pin += k; $("pinErr").textContent = ""; }
  drawPin();
  if (W.pin.length < 4) return;
  const m = S.members.find((x) => x.id === W.sel);
  if (!m) { $("pinErr").textContent = "이름을 먼저 고르세요"; W.pin = ""; return drawPin(); }
  const pin = W.pin;
  W.busy = true; pinFx("busy"); $("pinErr").textContent = "";
  try { await pinStep(m, pin); }
  catch (e) { console.error(e); W.pin = ""; pinFx(null); drawPin(); $("pinErr").textContent = "오류: " + (e.code || e.message); }
  finally { W.busy = false; }
}
async function pinStep(m, pin) {
  W.pin = "";
  {
    if (W.step === "enter") {
      const wait = Math.ceil(((m.lockUntil || 0) - Date.now()) / 60000);
      if (wait > 0) return pinFail(`여러 번 틀려서 ${wait}분 뒤 다시 시도할 수 있어요 · 급하면 관리자에게 PIN 재발급 요청`);
      const ok = m.pinHash ? (await pinHash(m.id, pin)) === m.pinHash : pin === "0000";
      if (!ok) {
        const fc = (m.failCount || 0) + 1;
        if (fc >= 5) {
          m.failCount = 0; m.lockUntil = Date.now() + 5 * 60000;
          S.store.set(`members/${m.id}`, { failCount: 0, lockUntil: m.lockUntil }).catch(console.error); // 저장은 뒤에서
          return pinFail("5번 틀려서 5분 동안 잠겼습니다");
        }
        m.failCount = fc;
        S.store.set(`members/${m.id}`, { failCount: fc }).catch(console.error);
        return pinFail(`PIN이 틀렸습니다 (${fc}/5)`);
      }
      if (!m.pinHash || m.pinTemp) { pinFx("ok"); await sleep(250); pinFx(null); W.step = "new1"; drawPin(); $("pinErr").textContent = "관리자가 준 임시 PIN입니다 · 본인만 아는 새 PIN을 정해주세요"; return; }
      if (m.failCount) S.store.set(`members/${m.id}`, { failCount: 0 }).catch(console.error);
      W.pin = "4444"; drawPin(); pinFx("ok"); await sleep(260);
      W.pin = ""; pinFx(null);
      return enterAs(m.id);
    }
    if (W.step === "new1") {
      if (pin === "0000") return pinFail("0000 말고 다른 번호로 정해주세요");
      pinFx(null); W.first = pin; W.step = "new2"; $("pinErr").textContent = ""; return drawPin();
    }
    if (W.step === "new2") {
      if (pin !== W.first) { W.step = "new1"; return pinFail("두 번 입력이 달라요 · 다시 정해주세요"); }
      const h = await pinHash(m.id, pin);
      await S.store.set(`members/${m.id}`, { pinHash: h, pinTemp: false, failCount: 0 });
      Object.assign(m, { pinHash: h, pinTemp: false, failCount: 0 });
      W.pin = "4444"; drawPin(); pinFx("ok"); await sleep(260); W.pin = ""; pinFx(null);
      toast("PIN을 설정했습니다");
      return enterAs(m.id);
    }
  }
}
function enterAs(mid, viewOnly = false) {
  S.me = mid; S.viewOnly = viewOnly;
  $("pinSheet").hidden = true; W.pin = ""; // PIN 창 닫기 (열린 채 남으면 숫자 키를 계속 가로챔)
  ssSet("weekly:me", mid); ssSet("weekly:view", viewOnly ? "1" : null);
  $("pinErr").textContent = "";
  S.filter = "all"; S.inputMode = false; // 평소엔 전원 보기 · [일정 입력]을 눌러야 본인 것만 편집
  S.monthWho = null;
  show("scrMain"); goWeek(S.monday);
}

async function afterAuth(role) {
  S.role = role;
  if (!role) { stopLive(); clearBusy(); show("scrLogin"); return; }
  document.querySelectorAll("#scrLogin button.busy").forEach((b) => busyBtn(b, true, "명단 불러오는 중…"));
  try { await loadBase(); } catch (e) { console.error(e); show("scrLogin"); $("loginErr").textContent = /permission/.test(e.code || "") ? "로그인은 됐지만 데이터 권한이 없습니다 · Firestore 규칙 게시를 확인하세요" : "데이터를 불러오지 못했습니다: " + (e.code || e.message); S.store.signOut(); return; }
  if (S.store.demo) await seedDemo();
  startLive();
  clearBusy();
  if (role === "admin") { S.me = null; S.viewOnly = false; show("scrMain"); goWeek(S.monday); return; }
  const me = ssGet("weekly:me");
  if (ssGet("weekly:view")) return enterAs(null, true);
  if (me && S.members.some((m) => m.id === me)) return enterAs(me);
  showWho();
}

/* ───────── 데모 데이터 ───────── */
async function seedDemo() {
  if (S.settings.parts.length) return;
  const parts = [{ id: "p1", name: "파트장", order: 1 }, { id: "p2", name: "혼수", order: 2 }, { id: "p3", name: "B2B", order: 3 }];
  await S.store.set("settings/main", { parts, companyHolidays: {}, places: ["사무실", "주간미팅", "사업장", "세종점", "세종전기", "충주점", "도안점", "율량점", "청주", "오송점", "입주박람회"] });
  const mem = [["m1", "사원A", "p1"], ["m2", "사원B", "p2"], ["m3", "사원C", "p2"], ["m4", "사원D", "p3"]];
  for (const [i, [id, name, partId]] of mem.entries()) await S.store.set(`members/${id}`, { name, partId, order: i + 1, status: "active", pinTemp: true, failCount: 0 });
  const mon = mondayOf(new Date());
  const d = (i) => fmt(addDays(mon, i));
  const sun = fmt(addDays(mon, -1));
  const W4 = (a, b, c, e) => ({ status: "work", slots: [a, b, c, e] });
  const days = {
    m1: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: W4("사무실", "사업장", "사업장", "사무실"), [d(2)]: W4("사무실", "세종점", "세종전기", "사무실"), [d(3)]: W4("사무실", "서청주점", "제천점", "제천점"), [d(4)]: W4("충주점", "충주점", "도안점", "도안점") },
    m2: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: W4("사무실", "사무실", "사무실", "사무실"), [d(2)]: W4("사무실", "사무실", "사무실", "사무실"), [d(3)]: W4("사무실", "사무실", "사무실", "사무실"), [d(4)]: { status: "subst", memo: `${addDays(mon, -1).getDate()}일 웨딩박람회 대체` } },
    m3: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: { status: "subst", memo: `${addDays(mon, -1).getDate()}일 율량근무 대체` }, [d(2)]: W4("청주", "청주", "청주", "청주"), [d(3)]: W4("사무실", "사무실", "청주", "청주"), [d(4)]: W4("율량점", "율량점", "율량점", "율량점") },
    m4: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: { status: "official", reason: "예비군" }, [d(2)]: { status: "am", slots: ["", "", "세종점", "사무실"], reason: "병원 방문" }, [d(3)]: { status: "annual", reason: "개인 일정" }, [d(5)]: { status: "work", slots: ["오송점", "입주박람회", "입주박람회", "오송점"], memo: "입주박람회" } },
  };
  await S.store.set(`weeks/${weekId(mon)}`, { days });
  await loadBase();
}

const authMsg = (e) => {
  const c = e?.code || e?.message || "";
  if (/invalid-credential|wrong-password|user-not-found|invalid-login/.test(c)) return "비밀번호가 틀렸습니다";
  if (/too-many-requests/.test(c)) return "여러 번 틀려서 잠시 막혔습니다 · 몇 분 뒤 다시 시도하세요";
  if (/network/.test(c)) return "인터넷 연결을 확인하세요";
  if (/unauthorized-domain|api-key|referer/.test(c)) return "Firebase 승인된 도메인/키 설정 문제 (" + c + ")";
  return "로그인 실패 (" + c + ")";
};
// 버튼 로딩 표시 (로그인 확인·데이터 불러오는 동안)
function busyBtn(b, on, label = "확인 중…") {
  if (!b) return;
  if (on) { if (!b.dataset.t) b.dataset.t = b.textContent; b.disabled = true; b.classList.add("busy"); b.innerHTML = `<span class="spin"></span>${label}`; }
  else { b.disabled = false; b.classList.remove("busy"); if (b.dataset.t) b.textContent = b.dataset.t; }
}
function clearBusy() { document.querySelectorAll("#scrLogin button.busy").forEach((b) => busyBtn(b, false)); }

/* ───────── 이벤트 연결 ───────── */
function bind() {
  $("fTeam").onsubmit = async (ev) => {
    ev.preventDefault(); $("loginErr").textContent = "";
    if (!S.store) { $("loginErr").textContent = "서버 연결 준비 중입니다 · 잠시 후 다시 눌러 주세요"; return; }
    busyBtn($("fTeam").querySelector("button"), true);
    try { await S.store.signInTeam($("teamPw").value, $("remember").checked); $("teamPw").value = ""; if (S.store.demo) ssSet("weekly:me", null); }
    catch (e) { console.error(e); $("loginErr").textContent = "팀 " + authMsg(e); busyBtn($("fTeam").querySelector("button"), false); }
  };
  $("fAdmin").onsubmit = async (ev) => {
    ev.preventDefault(); $("loginErr").textContent = "";
    const email = $("admEmail").value.trim();
    if (!S.store.demo && email.toLowerCase() !== ADMIN_EMAIL.toLowerCase()) { $("loginErr").textContent = "관리자 계정이 아닙니다 · 팀 비밀번호는 위 칸에 입력하세요"; return; }
    const ab = $("fAdmin").querySelector("button:not([type=button])");
    busyBtn(ab, true);
    try { await S.store.signInAdmin(email, $("admPw").value, $("remember").checked); $("admPw").value = ""; }
    catch (e) { console.error(e); $("loginErr").textContent = "관리자 " + authMsg(e); busyBtn(ab, false); }
  };
  $("btnAdmReset").onclick = async () => {
    try { await S.store.resetAdminPassword($("admEmail").value.trim()); toast("재설정 메일을 보냈습니다"); } catch (e) { toast("실패: " + (e.code || e.message)); }
  };
  $("whoList").onclick = (ev) => { const b = ev.target.closest("button[data-id]"); if (!b) return; W.sel = b.dataset.id; W.pin = ""; W.step = "enter"; $("pinErr").textContent = ""; [...$("whoList").querySelectorAll("button")].forEach((x) => x.classList.toggle("on", x === b)); drawPin(); $("pinSheet").hidden = false; };
  const closePin = () => { $("pinSheet").hidden = true; W.sel = null; W.pin = ""; W.step = "enter"; $("pinErr").textContent = ""; [...$("whoList").querySelectorAll("button")].forEach((x) => x.classList.remove("on")); };
  $("pinCancel").onclick = closePin;
  // PC: 키보드 숫자·백스페이스로 PIN 입력
  document.addEventListener("keydown", (ev) => {
    // 이름 고르기 화면에서 PIN 창이 열려 있을 때만 · 글자 입력칸에서는 절대 가로채지 않음
    if ($("scrWho").hidden || $("pinSheet").hidden || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (ev.target.closest?.("input, textarea, select, [contenteditable]")) return;
    let k = null;
    if (/^[0-9]$/.test(ev.key)) k = ev.key; else if (ev.key === "Backspace") k = "⌫";
    if (!k) return;
    ev.preventDefault();
    const b = $("pinPad").querySelector(`button[data-k="${k}"]`);
    if (b) { b.classList.add("hit"); setTimeout(() => b.classList.remove("hit"), 140); }
    pinKey(k);
  });
  $("pinSheet").onclick = (ev) => { if (ev.target === $("pinSheet")) closePin(); };
  $("pinPad").onclick = (ev) => { const b = ev.target.closest("button[data-k]"); if (b) pinKey(b.dataset.k); };
  $("btnViewOnly").onclick = () => enterAs(null, true);
  const logout = async () => { ssSet("weekly:me", null); ssSet("weekly:view", null); S.unwatch?.(); await S.store.signOut(); };
  $("btnLogout1").onclick = logout;
  $("btnUser").onclick = () => {
    if (S.role === "admin") { if (confirm("관리자에서 로그아웃할까요?")) logout(); return; }
    ssSet("weekly:me", null); ssSet("weekly:view", null); S.me = null; showWho();
  };

  $("prevW").onclick = () => goWeek(addDays(S.monday, -7));
  $("nextW").onclick = () => goWeek(addDays(S.monday, 7));
  $("btnToday").onclick = () => { S.dayIdx = (new Date().getDay() + 6) % 7; goWeek(new Date()); };
  initCalendar({
    getMonday: () => S.monday,
    getHolidays: () => S.holidays,
    getCompany: () => S.settings.companyHolidays,
    onPick: (d) => { S.dayIdx = (d.getDay() + 6) % 7; goWeek(d); },
  });
  $("btnCal").onclick = openCalendar;
  bindMonth();
  bindInv();
  $("btnInput").onclick = () => { S.inputMode = true; S.inputFor = null; S.view = "week"; render(); window.scrollTo({ top: 0 }); };
  $("inputFor").onchange = (ev) => { S.inputFor = ev.target.value || null; render(); };
  $("mNav").onclick = (ev) => {
    const b = ev.target.closest("[data-mv]"); if (!b) return;
    const v = b.dataset.mv;
    if (v === "more") { $("mMore").hidden = false; return; }
    if (v === "input") { if (S.inputMode) $("btnInputDone").click(); else $("btnInput").click(); return; }
    if (S.inputMode && v !== "week") S.inputMode = false;
    if (v === "month" && S.view !== "month") S.month = null;
    S.view = v; render(); window.scrollTo({ top: 0 });
  };
  $("mMore").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]"); if (!b) return;
    $("mMore").hidden = true;
    ({ inv: () => { S.inputMode = false; S.view = "inv"; render(); openInv(new Date().getFullYear()); window.scrollTo({ top: 0 }); }, export: () => $("btnExport").click(), copy: () => $("btnCopyLast").click(), admin: () => $("btnAdmin").click(), user: () => $("btnUser").click() })[b.dataset.act]();
  });
  $("btnInputDone").onclick = () => { S.inputMode = false; render(); toast("입력 모드를 끝냈습니다"); };
  $("segView").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; if (b.dataset.v === "month" && S.view !== "month") S.month = null; const toInv = b.dataset.v === "inv" && S.view !== "inv"; S.view = b.dataset.v; render(); if (toInv) openInv(new Date().getFullYear()); };
  $("filterChips").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; S.filter = b.dataset.f; S.monthWho = null; render(); };
  $("dayStrip").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; S.dayIdx = +b.dataset.i; renderDay(); };
  $("weekTableWrap").onclick = (ev) => { const c = ev.target.closest("[data-c]"); if (c) return openCommon(c.dataset.c); const td = ev.target.closest("[data-m]"); if (td) openEdit(td.dataset.m, td.dataset.d); };
  $("dayList").onclick = (ev) => { const c = ev.target.closest("[data-c]"); if (c) return openCommon(c.dataset.c); const el = ev.target.closest("[data-m]"); if (el) openEdit(el.dataset.m, el.dataset.d); };
  $("cSave").onclick = () => saveCommon(false);
  $("cClear").onclick = () => saveCommon(true);
  $("btnCopyLast").onclick = copyLastWeek;
  $("btnExport").onclick = openExport;
  $("btnAdmin").onclick = () => openAdmin();

  // 편집창
  $("eStatus").onclick = (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    readForm(); if (D.e.status !== b.dataset.s) { D.e.reason = ""; } D.e.status = b.dataset.s; $("eErr").textContent = ""; drawEdit();
  };
  $("eSame").onclick = () => { readForm(); const v = D.e.slots[0] || D.e.slots[2]; if (!v) return toast("첫 칸을 먼저 입력하세요"); D.e.slots = D.e.slots.map(() => v); drawEdit(); };
  $("mEdit").addEventListener("input", pvNote);
  $("eSave").onclick = onSave;
  $("eClear").onclick = onClear;
  $("ePrev").onclick = onPrevDay;

  // 출력창
  $("xNote").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; xNote = b.dataset.v === "1"; [...$("xNote").children].forEach((x) => x.classList.toggle("on", x === b)); makeImage(); };
  $("xSave").onclick = xSave; $("xCopy").onclick = xCopy; $("xShare").onclick = xShare;

  // 바깥(어두운 영역) 클릭으로는 닫히지 않음 · ✕ 버튼으로만 닫기
  const LOCKED = ["mEdit", "mCommon", "mInv", "mAdmin"];
  document.querySelectorAll(".modal").forEach((m) => m.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-close]")) {
      if (m.id === "mEdit" && editDirty() && !confirm("저장하지 않은 입력이 있습니다. 닫을까요?")) return;
      if (m.id === "mCommon" && C && $("cText").value.trim() !== (S.week.common?.[C.ds] || "").trim() && !confirm("저장하지 않은 공통사항이 있습니다. 닫을까요?")) return;
      m.hidden = true; if (m.id === "mInv") INV.pick = null; return;
    }
    if (ev.target === m) {
      if (LOCKED.includes(m.id)) { const sh = m.querySelector(".sheet"); sh.classList.remove("nudge"); void sh.offsetWidth; sh.classList.add("nudge"); return; }
      m.hidden = true;
    }
  }));
}


/* ───────── 뒤로가기: 앱을 바로 나가지 않고 한 단계씩 ───────── */
// 열린 창 → 입력 모드 → 일자별·월간 → 주간 표 순서로 닫고, 맨 처음 화면에서는 두 번 눌러야 나감
let lastBackAt = 0;
function backStep() {
  const vis = (id) => { const el = document.getElementById(id); return el && !el.hidden; };
  if (vis("calPop")) { $("calPop").hidden = true; return true; }
  if (vis("pinSheet")) { $("pinCancel").click(); return true; }
  for (const id of ["mEdit", "mCommon", "mInv", "mInvDate", "mExport", "mMore", "mAdmin"]) {
    if (vis(id)) { $(id).querySelector("[data-close]").click(); if (vis(id)) { /* 저장 안 한 입력 취소 → 그대로 둠 */ } return true; }
  }
  if (vis("scrMain")) {
    if (S.inputMode) { $("btnInputDone").click(); return true; }
    if (S.view !== "week") { S.view = "week"; render(); window.scrollTo({ top: 0 }); return true; }
  }
  return false;
}
function armBack() { history.pushState({ wsGuard: Date.now() }, ""); }
window.addEventListener("popstate", () => {
  if (backStep()) { armBack(); return; }
  if (Date.now() - lastBackAt < 2000) { history.back(); return; } // 2초 안에 한 번 더 → 나가기
  lastBackAt = Date.now();
  toast("뒤로 버튼을 한 번 더 누르면 나갑니다", 2000);
  armBack();
});
armBack();

/* ───────── 시작 ───────── */
(async function main() {
  bind();
  initInstall();
  const net = () => ($("offlineBar").hidden = navigator.onLine);
  window.addEventListener("online", net); window.addEventListener("offline", net); net();
  const holP = loadHolidays("..").catch(() => ({})); // 서버 연결과 동시에 받기
  try { S.store = await createStore("weekly"); }
  catch (e) { console.error(e); show("scrLogin"); $("loginErr").textContent = "서버에 연결하지 못했습니다 · 인터넷 연결을 확인한 뒤 새로고침하세요"; return; }
  S.holidays = await holP;
  $("demoNote").hidden = !S.store.demo;
  if (!S.store.demo) $("admEmail").value = ADMIN_EMAIL;
  $("demoBadge").hidden = !S.store.demo;
  const hash = location.hash.slice(1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(hash)) { const d = parse(hash); S.monday = mondayOf(d); S.dayIdx = (d.getDay() + 6) % 7; }
  else S.dayIdx = (new Date().getDay() + 6) % 7;
  S.store.onAuth(afterAuth);
})();
