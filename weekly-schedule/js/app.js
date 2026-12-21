// 대외영업 주간 활동 일정 — 메인
import { createStore, loadHolidays, DELETE } from "../../shared/store.js";
import { ADMIN_EMAIL } from "../../shared/firebase-config.js";
import { WD, fmt, parse, addDays, mondayOf, weekId, weekLabel, weekDays, md } from "./date.js";
import { openAdmin } from "./admin.js";
import { initCalendar, openCalendar } from "./calendar.js";
import { renderMonth, bindMonth } from "./month.js";
import { initInstall } from "./install.js";
import { openInv, renderInv, bindInv, INV } from "./inventory.js";
import { openPanel, closePanel, refreshPanel, bindPanel, P } from "./panel.js";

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
export const WORKLIKE = ["work", "am", "pm", "qtr"];
export const SLOT_NAMES = ["출근", "오전", "오후", "퇴근"];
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
export const days = () => weekDays(S.monday).map(dayInfo);
export const todayStr = () => fmt(new Date());
export const myName = () => S.role === "admin" ? "관리자" : (S.members.find((m) => m.id === S.me)?.name ?? "");

const fmtAmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

// 재직 기간 밖의 날짜는 입력이 있어도 보이지 않음(지우지는 않음)
export function entryOf(mid, ds) { const e = S.week.days?.[mid]?.[ds] ?? null; return e && activeOn(mid, ds) ? e : null; }

export function isComplete(e, di) {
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
  if (e.substPlan && !e.memo) p.push(e.substPlan); // 예전 선사용 '나중에 근무할 날'
  if (e.memo) p.push(e.memo);
  return p.join(" · ");
}

// 편집 권한: 관리자는 누구나 · 사원은 본인과 대신 입력(입력자 이름이 남음) · 마감된 주는 관리자만 · 보기 전용은 불가
export const canEdit = (mid) => !S.viewOnly && (S.role === "admin" || (!!S.me && !S.week.locked && !!mid));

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
  if (S.filter === "mine") return all.filter((m) => m.id === S.me);
  if (S.filter.startsWith("part:")) return all.filter((m) => m.partId === S.filter.slice(5));
  return all;
}

export function memberDone(mid) { return days().every((di) => !activeOn(mid, di.ds) || isComplete(entryOf(mid, di.ds), di)); }

/* ───────── 화면 그리기 ───────── */
// 파트 색: 주간 표·재고조사 반장이 같은 색을 씀
const PCOL = ["#4c5fd0", "#c2641a", "#1d8a62", "#ab3f8a", "#16799f", "#87661c", "#6a55c4", "#bb4646"];
export const partColor = (pid) => { const i = S.settings.parts.findIndex((p) => p.id === pid); return PCOL[(i < 0 ? 7 : i) % PCOL.length]; };
export const isMobile = () => window.matchMedia("(max-width: 760px)").matches;
const PART_SEP = "\u00b7";

export function render() {
  const ds = days();
  $("wkLabel").textContent = weekLabel(S.monday, true).replace(/ \(W\d+\)/, "");
  $("wkRange").textContent = `${ds[0].d.getFullYear()}년 ${ds[0].d.getMonth() + 1}/${ds[0].d.getDate()} – ${ds[6].d.getMonth() + 1}/${ds[6].d.getDate()}`;
  const r = roster();
  const done = r.filter((m) => memberDone(m.id)).length;
  const miss = r.length - done;
  $("progTxt").innerHTML = `입력 완료 <b>${done}/${r.length}</b>명${miss ? ` ${PART_SEP} <em>미입력 ${miss}명</em>` : ""}`;
  $("progTxt").dataset.m = miss ? `미입력 ${miss}` : "입력 완료";
  $("progBar").style.width = `${r.length ? Math.round((done / r.length) * 100) : 0}%`;
  const inv = S.view === "inv";
  $("scrMain").classList.toggle("is-inv", inv); // 재고조사 반장에서는 주간 전용 버튼을 숨김
  $("lockMsg").hidden = !S.week.locked || inv;
  $("btnAdmin").hidden = S.role !== "admin";
  const canInput = !S.viewOnly && (S.role === "admin" || !!S.me);
  $("btnMine").hidden = !canInput;
  $("btnMine").textContent = S.role === "admin" ? "일정 입력" : "내 일정 입력";
  // 모바일 하단 탭
  [...$("mNav").children].forEach((b) => b.classList.toggle("on", (b.dataset.mv === "week" && !inv && !P.open) || (b.dataset.mv === "inv" && inv && !P.open) || (b.dataset.mv === "mine" && P.open)));
  $("mNav").querySelector('[data-mv="mine"]').hidden = !canInput;
  $("moreAdmin").hidden = S.role !== "admin";
  $("moreWho").textContent = S.role === "admin" ? "관리자" : S.viewOnly ? "보기 전용" : (S.members.find((m) => m.id === S.me)?.name ?? "");
  $("moreProg").textContent = `${weekLabel(S.monday)} ${PART_SEP} 입력 완료 ${done}/${r.length}명`;
  $("btnUser").textContent = S.role === "admin" ? "관리자" : S.viewOnly ? "보기 전용" : (S.members.find((m) => m.id === S.me)?.name ?? "");

  // 파트 거르기 (인원 수 표시)
  const parts = [...new Map(r.map((m) => [m.partId, m.partName ?? partName(m.partId)])).entries()];
  const cnt = (pid) => r.filter((m) => m.partId === pid).length;
  const chips = [["all", `전체 ${r.length}`], ...parts.map(([id, n]) => [`part:${id}`, `${n} ${cnt(id)}`])];
  if (!chips.some(([k]) => k === S.filter)) S.filter = "all";
  $("filterChips").innerHTML = chips.map(([k, n]) => `<button data-f="${esc(k)}" class="${S.filter === k ? "on" : ""}">${k === "all" ? "" : `<i style="background:${partColor(k.slice(5))}"></i>`}${esc(n)}</button>`).join("");

  $("viewWeek").hidden = S.view !== "week";
  $("viewDay").hidden = S.view !== "day";
  $("viewMonth").hidden = S.view !== "month";
  $("viewInv").hidden = S.view !== "inv";
  $("bar2").hidden = S.view === "inv";
  for (const [id, on] of [["btnWeek", !inv], ["btnInv", inv]]) { $(id).classList.toggle("on", on); $(id).setAttribute("aria-current", on ? "page" : "false"); }
  [...$("segView").children].forEach((x) => x.classList.toggle("on", x.dataset.v === S.view));
  if (S.view === "week") $("weekTableWrap").innerHTML = isMobile() ? buildCards(filteredList()) : buildWeek(filteredList());
  else if (S.view === "day") renderDay();
  else if (S.view === "inv") renderInv();
  else renderMonth();
  if (P.open) refreshPanel();
}

/* ───────── D2 주간 표 (PC) : 한 줄 20px · 같은 값 세로 합침 ───────── */
const ST_CLS = { annual: "s-annual", official: "s-official", subst: "s-subst", off: "s-rest" };
function dayCells(m, di, mine, ed) {
  // 한 사람·하루의 4칸 → [{r, span, html}] (r=시작 줄)
  const out = [];
  const td = di.ds === todayStr() ? " tdy" : "";
  const at = ed ? ` data-m="${esc(m.id)}" data-d="${di.ds}" tabindex="0"` : "";
  const edc = ed ? " ed" : "";
  if (!activeOn(m.id, di.ds)) { out.push({ r: 0, span: 4, html: `<td class="na${td}" rowspan="4">—</td>` }); return out; }
  const e = entryOf(m.id, di.ds);
  if (!e && di.rest) { out.push({ r: 0, span: 4, html: `<td class="rest${td}${edc}" rowspan="4"${at}>휴무</td>` }); return out; }
  if (!e) {
    const past = di.ds <= todayStr();
    out.push({ r: 0, span: 4, html: `<td class="${past ? "empty" : "blank"}${td}${edc}" rowspan="4"${at}>${past ? "미입력" : mine && ed ? "＋ 입력" : ""}</td>` });
    return out;
  }
  if (ST[e.status]?.off) { out.push({ r: 0, span: 4, html: `<td class="band ${ST_CLS[e.status] || ""}${td}${edc}" rowspan="4"${at}>${ST[e.status].label}</td>` }); return out; }
  const s = e.slots || ["", "", "", ""];
  const hw = di.rest ? " hw" : "";
  const vals = [0, 1, 2, 3].map((i) => (e.status === "am" && i < 2) || (e.status === "pm" && i > 1) ? "\u0000half" : (s[i] || "").trim());
  for (let i = 0; i < 4;) {
    let j = i + 1;
    while (j < 4 && vals[j] === vals[i] && vals[i] !== "") j++; // 이어진 같은 값만 합침 (빈칸은 합치지 않음)
    const span = j - i, v = vals[i];
    const sp = span > 1 ? ` rowspan="${span}"` : "";
    if (v === "\u0000half") out.push({ r: i, span, html: `<td class="half mg${td}${edc}"${sp}${at}>${e.status === "am" ? "오전반차" : "오후반차"}</td>` });
    else out.push({ r: i, span, html: `<td class="${!v ? "miss" : v === "사무실" ? "in" : "out"}${hw}${span > 1 ? " mg" : ""}${td}${edc}"${sp}${at} title="${esc(v)}">${esc(v)}</td>` });
    i = j;
  }
  return out;
}

function buildWeek(list) {
  const ds = days();
  const today = todayStr();
  const h = [`<table class="d2"><colgroup><col class="cp"><col class="cn"><col class="cl">${"<col>".repeat(7)}</colgroup><thead><tr><th colspan="2" class="hl">담당</th><th></th>`];
  for (const di of ds) {
    const nm = di.hol || di.comp;
    const cls = [di.sun || nm ? "sun" : di.sat ? "sat" : "", di.ds === today ? "tdy" : ""].join(" ");
    h.push(`<th class="${cls}" title="${esc(nm || "")}">${di.d.getDate()}일 ${di.wd}${nm ? ` ${PART_SEP} ${esc(nm)}` : ""}${di.ds === today ? ` ${PART_SEP} 오늘` : ""}</th>`);
  }
  h.push(`</tr></thead><tbody>`);
  // 공통사항
  const cm = S.week.common || {};
  const ce = canCommon();
  h.push(`<tr class="cm"><td colspan="3" class="hl">공통사항</td>${ds.map((di) => {
    const v = (cm[di.ds] || "").trim();
    return `<td class="${di.ds === today ? "tdy" : ""}${ce ? " ed" : ""}${v ? "" : " none"}"${ce ? ` data-c="${di.ds}" tabindex="0"` : ""} title="${esc(v)}">${esc(v.replace(/\n/g, " · ")) || (ce ? "＋" : "")}</td>`;
  }).join("")}</tr>`);

  const perPart = {};
  list.forEach((m) => (perPart[m.partId] = (perPart[m.partId] || 0) + 1));
  const seen = {};
  let lastPart = null;
  for (const m of list) {
    const mine = S.me === m.id;
    const ed = canEdit(m.id) && (mine || S.role === "admin");
    const cells = ds.map((di) => dayCells(m, di, mine, ed));
    seen[m.partId] = (seen[m.partId] || 0) + 1;
    const lastInPart = seen[m.partId] === perPart[m.partId];
    for (let r = 0; r < 4; r++) {
      let tr = `<tr class="${mine ? "me" : ""}${r === 0 ? " p0" : ""}" style="--pc:${partColor(m.partId)}">`;
      if (r === 0) {
        if (m.partId !== lastPart) { tr += `<td class="pt" rowspan="${perPart[m.partId] * 5}">${esc(m.partName ?? partName(m.partId))}</td>`; lastPart = m.partId; }
        tr += `<td class="nm${ed ? " ed" : ""}" rowspan="5"${ed ? ` data-m="${esc(m.id)}" tabindex="0"` : ""}>${esc(m.name)}${mine ? `<small>눌러서 입력</small>` : ""}</td>`;
      }
      tr += `<td class="lb">${SLOT_NAMES[r]}</td>`;
      for (const c of cells) for (const x of c) if (x.r === r) tr += x.html;
      h.push(tr + "</tr>");
    }
    h.push(`<tr class="nt${mine ? " me" : ""}${lastInPart ? " pend" : ""}"><td class="lb">비고</td>${ds.map((di) => {
      const v = activeOn(m.id, di.ds) ? noteOf(entryOf(m.id, di.ds), di, m.id) : "";
      return `<td class="${di.ds === today ? "tdy" : ""}${v ? " has" : ""}" title="${esc(v)}">${esc(v.replace(/\n/g, " · "))}</td>`;
    }).join("")}</tr>`);
  }
  if (!list.length) h.push(`<tr><td colspan="10" class="nobody">등록된 구성원이 없습니다${S.role === "admin" ? " · 관리 > 구성원에서 등록하세요" : ""}</td></tr>`);
  h.push("</tbody></table>");
  return h.join("");
}

/* ───────── 휴대폰: 사람별 한 주 카드 ───────── */
function buildCards(list) {
  const ds = days();
  const today = todayStr();
  const mine = list.filter((m) => m.id === S.me), rest = list.filter((m) => m.id !== S.me);
  const cards = [...mine, ...rest].map((m) => {
    const isMe = m.id === S.me;
    const rows = [], offDays = [];
    let missN = 0;
    for (const di of ds) {
      if (!activeOn(m.id, di.ds)) continue;
      const e = entryOf(m.id, di.ds);
      const dcls = `${di.sun || di.hol || di.comp ? "sun" : di.sat ? "sat" : ""}${di.ds === today ? " tdy" : ""}`;
      const dl = `<td class="d ${dcls}">${di.d.getDate()} ${di.wd}</td>`;
      if (!e && di.rest) { offDays.push(`${di.d.getDate()}${di.wd}`); continue; }
      if (!e) { const past = di.ds <= today; if (past) missN++; rows.push(`<tr>${dl}<td colspan="4" class="${past ? "empty" : "blank"}">${past ? "미입력" : "—"}</td></tr>`); continue; }
      const note = noteOf(e, di, m.id);
      if (ST[e.status]?.off) { rows.push(`<tr>${dl}<td colspan="4" class="band ${ST_CLS[e.status] || ""}">${ST[e.status].label}${note ? ` ${PART_SEP} ${esc(note)}` : ""}</td></tr>`); continue; }
      const s = e.slots || [];
      const hw = di.rest ? " hw" : "";
      let tds;
      if (e.status === "am") tds = `<td colspan="2" class="half">오전반차</td><td class="${hw}">${esc(s[2] || "")}</td><td class="${hw}">${esc(s[3] || "")}</td>`;
      else if (e.status === "pm") tds = `<td class="${hw}">${esc(s[0] || "")}</td><td class="${hw}">${esc(s[1] || "")}</td><td colspan="2" class="half">오후반차</td>`;
      else tds = [0, 1, 2, 3].map((i) => `<td class="${!(s[i] || "").trim() ? "miss" : s[i].trim() === "사무실" ? "in" : "out"}${hw}">${esc(s[i] || "")}</td>`).join("");
      if (!isComplete(e, di) && di.ds <= today) missN++;
      rows.push(`<tr>${dl}${tds}</tr>`);
      if (note) rows.push(`<tr class="nt"><td></td><td colspan="4">비고 ${PART_SEP} ${esc(note)}</td></tr>`);
    }
    if (offDays.length) rows.push(`<tr class="restrow"><td colspan="5">${offDays.join(PART_SEP)} 휴무</td></tr>`);
    const head = isMe && canEdit(m.id)
      ? `<button class="go" data-mine="1">내 일정 입력</button>`
      : missN ? `<span class="mis">미입력 ${missN}일</span>` : "";
    return `<section class="pc${isMe ? " me" : ""}" style="--pc:${partColor(m.partId)}"><div class="ph"><b>${esc(m.name)}</b><small>${esc(m.partName ?? partName(m.partId))}</small>${head}</div>
      <table class="pt2"><colgroup><col class="cd"><col><col><col><col></colgroup><thead><tr><th>날짜</th><th>출근</th><th>오전</th><th>오후</th><th>퇴근</th></tr></thead><tbody>${rows.join("")}</tbody></table></section>`;
  });
  // 공통사항 한 줄 (있는 날만)
  const cm = S.week.common || {};
  const cms = ds.filter((di) => (cm[di.ds] || "").trim()).map((di) => `<div><b>${di.d.getDate()} ${di.wd}</b> ${esc(cm[di.ds].replace(/\n/g, " · "))}</div>`);
  const cmBox = cms.length ? `<section class="pcm"><h4>공통사항</h4>${cms.join("")}</section>` : "";
  return cmBox + (cards.join("") || `<p class="muted" style="text-align:center;padding:30px">구성원이 없습니다</p>`);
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
    const ed = canEdit(m.id) && (m.id === S.me || S.role === "admin") ? ` ed" data-m="${esc(m.id)}" data-d="${di.ds}` : "";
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

export async function getWeekDoc(monday, fresh = false) {
  const wid = weekId(monday);
  if (wid === weekId(S.monday)) return S.week;
  const c = S.weekCache[wid];
  if (!fresh && c && c._t && Date.now() - c._t < 30000) return c;
  const data = (await S.store.get(`weeks/${wid}`)) || {};
  Object.defineProperty(data, "_t", { value: Date.now(), enumerable: false });
  S.weekCache[wid] = data;
  return data;
}

/* ───────── 저장 도우미 (주간 입력 칸에서 사용) ───────── */
// 예전 기록 정리: 사유·대체 표시·휴일근무 내용·선사용 '나중에 근무할 날'을 메모 하나로 (있는 메모는 지우지 않고 합침)
export function migrateEntry(e) {
  if (!e) return e;
  const o = structuredClone(e);
  const add = (v) => { v = (v || "").trim(); if (v && !(o.memo || "").includes(v)) o.memo = [o.memo, v].filter(Boolean).join(" · "); };
  add(o.reason); add(o.status === "subst" ? o.substLabel : ""); add(o.event); add(o.substPlan);
  delete o.reason; delete o.substLabel; delete o.event; delete o.substPlan;
  return o;
}
export function fullPatch(o) { const p = {}; FIELDS.forEach((f) => (p[f] = o && f in o ? o[f] : DELETE)); return p; }

// 「어제와 같게」: 직전 근무일(주말·휴일 건너뜀, 최대 7일 전) 찾기
export async function prevWorkDay(mid, ds) {
  for (let back = 1; back <= 7; back++) {
    const pd = addDays(parse(ds), -back);
    if (dayInfo(pd).rest) continue; // N2: 월요일이면 토·일 휴일근무 말고 금요일
    const wk = await getWeekDoc(mondayOf(pd), true);
    const src = wk.days?.[mid]?.[fmt(pd)];
    if (src && WORKLIKE.includes(src.status)) return { pd, src };
  }
  return null;
}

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

// 하루 저장 (o = null 이면 그날 입력 지움)
export async function saveDay(mid, ds, o) {
  const wid = weekId(S.monday);
  if (o && S.role !== "admin" && mid !== S.me) o.by = myName(); // 대신 입력이면 입력자 이름
  // 명단은 저장할 때마다 그 시점 명단으로 갱신 → 주가 지나면 그대로 고정
  const patch = { days: { [mid]: { [ds]: o ? fullPatch(o) : DELETE } }, updatedAt: new Date().toISOString(), updatedBy: myName() };
  if (S.monday >= mondayOf(new Date()) || !S.week.roster?.length) patch.roster = roster();
  await S.store.set(`weeks/${wid}`, patch);
  // 장소 자동완성 학습 (남이 추가한 장소를 지우지 않도록 '추가'만)
  if (o?.slots) {
    const known = new Set(S.settings.places || []);
    const add = [...new Set(o.slots.filter((v) => v && v !== "반차" && !known.has(v)))];
    if (add.length) S.store.addToArray("settings/main", "places", add).catch(() => {});
  }
}
// 여러 날 한 번에 저장 (지난주 그대로 · 월요일 값 복사)
export async function saveDays(mid, map) {
  const by = S.role !== "admin" && mid !== S.me ? myName() : null;
  const d = {};
  for (const [ds, o] of Object.entries(map)) d[ds] = fullPatch(by ? { ...o, by } : o);
  const patch = { days: { [mid]: d }, updatedAt: new Date().toISOString(), updatedBy: myName() };
  if (S.monday >= mondayOf(new Date()) || !S.week.roster?.length) patch.roster = roster();
  await S.store.set(`weeks/${weekId(S.monday)}`, patch);
}

/* ───────── 지난주 복사 ───────── */
// 지난주 근무 일정을 이번 주 빈 평일에 (한 사람)
export async function copyLastWeek(mid) {
  if (S.week.locked && S.role !== "admin") { toast("마감된 주차입니다"); return 0; }
  const lw = await getWeekDoc(addDays(S.monday, -7), true);
  const add = {};
  for (const di of days()) {
    if (di.rest || !activeOn(mid, di.ds) || entryOf(mid, di.ds)) continue;
    const src = lw.days?.[mid]?.[fmt(addDays(di.d, -7))];
    if (src?.status !== "work") continue;
    add[di.ds] = { status: "work", slots: [...src.slots] };
  }
  const n = Object.keys(add).length;
  if (!n) { toast("복사할 근무 일정이 없습니다 (지난주 근무 → 이번 주 빈 평일만)"); return 0; }
  if (!confirm(`지난주 근무 일정 ${n}일을 이번 주 빈 평일에 복사할까요?\n(휴가·대체휴무는 복사하지 않습니다)`)) return 0;
  await saveDays(mid, add);
  return n;
}

/* ───────── 이미지 출력 ───────── */
let xBlob = null, xNote = true, xFmt = "p";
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

/* 세로형 보고 이미지: 날짜별 묶음 · 1080px 폭 · 카톡/메일용 */
function buildPortrait(list, noteOn) {
  const ds = days(), now = new Date();
  const cm = S.week.common || {};
  const P2 = (n) => String(n).padStart(2, "0");
  const lg = `<div class="lgx"><span><i class="s-subst"></i>대체휴무</span><span><i class="s-annual"></i>연차</span><span><i class="s-official"></i>공가</span><span><i class="s-half"></i>반차</span><span><i class="s-hw"></i>휴일근무</span></div>`;
  const out = [`<div class="eh"><h1>[대외영업] 담당별 주간 활동 일정</h1><p>${ds[3].d.getFullYear()}년 ${weekLabel(S.monday, true).replace(/ \(W\d+\)/, "")} ${PART_SEP} ${fmt(ds[0].d).slice(5)}(${ds[0].wd}) – ${fmt(ds[6].d).slice(5)}(${ds[6].wd}) ${PART_SEP} ${list.length}명</p></div>`, lg];
  for (const di of ds) {
    const people = list.filter((m) => activeOn(m.id, di.ds) && (!di.rest || entryOf(m.id, di.ds)));
    if (di.rest && !people.length) continue; // 주말·휴일에 아무도 없으면 날짜째 뺌
    const workN = people.filter((m) => WORKLIKE.includes(entryOf(m.id, di.ds)?.status)).length;
    const nm = di.hol || di.comp;
    const cls = di.sun || nm ? "sun" : di.sat ? "sat" : "";
    const sum = di.rest ? `휴일 근무 ${workN}명 ${PART_SEP} 나머지 휴무` : `근무 ${workN}명`;
    const c = (cm[di.ds] || "").trim();
    const rows = people.map((m) => {
      const e = entryOf(m.id, di.ds);
      const note = noteOn ? `<td class="nt">${esc(noteOf(e, di, m.id).replace(/\n/g, " · "))}</td>` : "";
      let mid;
      if (!e) mid = `<td colspan="4" class="miss">미입력</td>`;
      else if (ST[e.status]?.off) mid = `<td colspan="4" class="band ${ST_CLS[e.status] || ""}">${ST[e.status].label}</td>`;
      else {
        const s = e.slots || [], hw = di.rest ? ' class="hw"' : "";
        const v = (i) => `<td${hw}>${esc(s[i] || "")}</td>`;
        if (e.status === "am") mid = `<td colspan="2" class="half">오전반차</td>${v(2)}${v(3)}`;
        else if (e.status === "pm") mid = `${v(0)}${v(1)}<td colspan="2" class="half">오후반차</td>`;
        else mid = [0, 1, 2, 3].map((i) => (s[i] || "").trim() ? v(i) : `<td class="miss">미입력</td>`).join("");
      }
      return `<tr><td class="nm">${esc(m.name)}</td>${mid}${note}</tr>`;
    }).join("");
    out.push(`<div class="dh"><b class="${cls}">${di.d.getMonth() + 1}월 ${di.d.getDate()}일 (${di.wd})${nm ? ` ${esc(nm)}` : ""}</b><span>${sum}</span>${c ? `<span class="cm">공통: ${esc(c.replace(/\n/g, " · "))}</span>` : ""}</div>
      <table><colgroup><col class="cnm"><col><col><col><col>${noteOn ? '<col class="cnt">' : ""}</colgroup><thead><tr><th class="nm">담당</th><th>출근</th><th>오전</th><th>오후</th><th>퇴근</th>${noteOn ? '<th class="nt">비고</th>' : ""}</tr></thead><tbody>${rows}</tbody></table>`);
  }
  out.push(`<div class="ft">${fmt(now)}(${WD[now.getDay()]}) ${P2(now.getHours())}:${P2(now.getMinutes())} 출력 ${PART_SEP} 주말·휴일은 근무한 사람만</div>`);
  return `<div class="ex">${out.join("")}</div>`;
}

async function makeImage() {
  const list = roster();
  const done = list.filter((m) => memberDone(m.id)).length;
  const now = new Date();
  const stage = $("exportStage");
  stage.classList.toggle("portrait", xFmt === "p");
  if (xFmt === "p") stage.innerHTML = buildPortrait(list, xNote);
  else stage.innerHTML = buildTable({ list, forExport: true, noteRow: xNote }) +
    `<div class="xfoot"><span><i style="background:#f6d04d"></i>대체휴무</span><span><i style="background:#f6a35b"></i>연차</span><span><i style="background:#7ccf9c"></i>공가</span><span><i style="background:repeating-linear-gradient(135deg,#ffe3c4 0 4px,#ffd6ab 4px 8px)"></i>반차</span><span><i style="background:#e2f0ff;border:1px solid #9cc2f0"></i>휴일근무</span><span class="r">출력 ${fmt(now)} ${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")} · 전체 ${list.length}명 · 입력완료 ${done}/${list.length}</span></div>`;
  $("xImg").removeAttribute("src");
  xBlob = null;
  if (!window.htmlToImage) { toast("이미지 도구를 불러오는 중입니다. 잠시 후 다시 시도하세요"); return; }
  try {
    let fe = null; try { fe = await fontEmbedCSS(stage); } catch (e) { console.warn("font", e); }
    xBlob = await window.htmlToImage.toBlob(stage, { pixelRatio: xFmt === "p" ? 1 : 2, backgroundColor: "#ffffff", ...(fe ? { fontEmbedCSS: fe } : {}), width: stage.offsetWidth, height: stage.offsetHeight, style: { position: "static", left: "0", top: "0" } });
    $("xImg").src = URL.createObjectURL(xBlob);
  } catch (e) { console.error(e); toast("이미지 생성 실패: " + e.message); }
}
const xName = () => `주간활동일정_${weekId(S.monday)}${xFmt === "p" ? "_세로" : ""}.png`;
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
    return t + `<button data-id="${esc(m.id)}" style="--pc:${partColor(m.partId)}" class="${W.sel === m.id ? "on" : ""}">${esc(m.name)}<small>${esc(partName(m.partId))}</small></button>`;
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
  S.filter = "all"; closePanel(true);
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
  const parts = [{ id: "p1", name: "파트장", order: 1 }, { id: "p2", name: "입주이사", order: 2 }, { id: "p3", name: "혼수", order: 3 }, { id: "p4", name: "SAC", order: 4 }, { id: "p5", name: "B2B", order: 5 }];
  await S.store.set("settings/main", { parts, companyHolidays: {}, places: ["사무실", "주간미팅", "사업장", "세종점", "세종전기", "충주점", "도안점", "율량점", "청주", "오송점", "입주박람회"] });
  const mem = [["m1", "사원A", "p1"], ["m2", "사원B", "p2"], ["m3", "사원C", "p2"], ["m5", "사원E", "p3"], ["m6", "사원F", "p4"], ["m7", "사원G", "p4"], ["m4", "사원D", "p4"], ["m8", "사원H", "p5"], ["m9", "사원I", "p5"], ["m10", "사원J", "p5"]];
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
  // 나머지 6명: 평일 근무 (몇 칸은 일부러 비워 둠)
  const pl = ["사무실", "세종점", "율량점", "오송점", "도안점", "충주점"];
  ["m5", "m6", "m7", "m8", "m9", "m10"].forEach((id, k) => {
    days[id] = {};
    for (let i = 0; i < 5; i++) {
      if (id === "m7" && i === 3) continue; // 미입력 예시
      days[id][d(i)] = i === 0 ? W4("사무실", "주간미팅", "사무실", "사무실") : W4("사무실", pl[(k + i) % 6], pl[(k + i) % 6], "사무실");
    }
  });
  days.m6[d(2)] = { status: "pm", slots: ["도안점", "도안점", "", ""], memo: "병원" };
  days.m5[d(3)] = { status: "annual", memo: "개인 일정" };
  await S.store.set(`weeks/${weekId(mon)}`, { days, common: { [d(0)]: "오후 4시 팀 회의", [d(3)]: "오송 입주박람회 준비" } });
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
  $("btnMine").onclick = () => openPanel(S.role === "admin" ? null : S.me);
  const goMain = (v) => { closePanel(true); const was = S.view; S.view = v; render(); if (v === "inv" && was !== "inv") openInv(new Date().getFullYear()); window.scrollTo({ top: 0 }); };
  $("btnWeek").onclick = () => goMain("week");
  $("btnInv").onclick = () => goMain("inv");
  $("mNav").onclick = (ev) => {
    const b = ev.target.closest("[data-mv]"); if (!b) return;
    const v = b.dataset.mv;
    if (v === "more") { $("mMore").hidden = false; return; }
    if (v === "mine") { openPanel(S.role === "admin" ? null : S.me); return; }
    if (v === "export") { openExport(); return; }
    goMain(v);
  };
  $("mMore").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-act]"); if (!b) return;
    $("mMore").hidden = true; closePanel(true);
    ({ day: () => { S.view = "day"; render(); }, month: () => { S.month = null; S.view = "month"; render(); },
       admin: () => $("btnAdmin").click(), user: () => $("btnUser").click() })[b.dataset.act]();
    window.scrollTo({ top: 0 });
  });
  $("segView").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; if (b.dataset.v === "month" && S.view !== "month") S.month = null; S.view = b.dataset.v; render(); };
  $("filterChips").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; S.filter = b.dataset.f; S.monthWho = null; render(); };
  $("dayStrip").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; S.dayIdx = +b.dataset.i; renderDay(); };
  // 표 칸 · 카드 · 일자별: 내 칸(관리자는 누구 칸이든) 누르면 그 날짜로 「내 일정 입력」
  const tableAct = (ev) => {
    const c = ev.target.closest("[data-c]"); if (c) return openCommon(c.dataset.c);
    if (ev.target.closest("[data-mine]")) return openPanel(S.me);
    const td = ev.target.closest("[data-m]"); if (td) openPanel(td.dataset.m, td.dataset.d);
  };
  $("weekTableWrap").onclick = tableAct;
  $("weekTableWrap").addEventListener("keydown", (ev) => { if (ev.key === "Enter" && ev.target.matches("[tabindex]")) { ev.preventDefault(); tableAct(ev); } });
  $("dayList").onclick = tableAct;
  let wasMobile = isMobile();
  window.addEventListener("resize", () => { if (isMobile() !== wasMobile) { wasMobile = isMobile(); if (!$("scrMain").hidden) render(); } });
  bindPanel();
  $("cSave").onclick = () => saveCommon(false);
  $("cClear").onclick = () => saveCommon(true);
  $("btnExport").onclick = openExport;
  $("btnAdmin").onclick = () => openAdmin();

  // 출력창
  $("xFmt").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; xFmt = b.dataset.v; [...$("xFmt").children].forEach((x) => x.classList.toggle("on", x === b)); makeImage(); };
  $("xNote").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; xNote = b.dataset.v === "1"; [...$("xNote").children].forEach((x) => x.classList.toggle("on", x === b)); makeImage(); };
  $("xSave").onclick = xSave; $("xCopy").onclick = xCopy; $("xShare").onclick = xShare;

  // 바깥(어두운 영역) 클릭으로는 닫히지 않음 · ✕ 버튼으로만 닫기
  const LOCKED = ["mCommon", "mInv", "mAdmin"];
  document.querySelectorAll(".modal").forEach((m) => m.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-close]")) {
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
  for (const id of ["mCommon", "mInv", "mInvDate", "mExport", "mMore", "mAdmin"]) {
    if (vis(id)) { $(id).querySelector("[data-close]").click(); if (vis(id)) { /* 저장 안 한 입력 취소 → 그대로 둠 */ } return true; }
  }
  if (vis("scrMain")) {
    if (P.open) { closePanel(); return true; }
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
