// 대외영업 주간 활동 일정 — 메인
import { createStore, loadHolidays, DELETE } from "../../shared/store.js";
import { ADMIN_EMAIL } from "../../shared/firebase-config.js";
import { WD, fmt, parse, addDays, mondayOf, weekId, weekLabel, weekDays, md } from "./date.js";
import { openAdmin } from "./admin.js";
import { initCalendar, openCalendar } from "./calendar.js";
import { renderMonth, bindMonth } from "./month.js";
import { initInstall } from "./install.js";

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
const roster = () => (S.week.roster?.length ? S.week.roster : rosterNow());

export function dayInfo(d) {
  const ds = fmt(d), w = d.getDay();
  const hol = S.holidays[ds] || null;
  const comp = S.settings.companyHolidays?.[ds] || null;
  return { d, ds, w, wd: WD[w], sat: w === 6, sun: w === 0, hol, comp,
    rest: w === 6 || w === 0 || !!hol || !!comp,
    cls: hol || comp ? "hol" : w === 6 ? "sat" : w === 0 ? "sun" : "" };
}
const days = () => weekDays(S.monday).map(dayInfo);

// 남은 대체휴무 = 안 쓴 적립 − 아직 근무로 갚지 않은 선사용
export function balance(mid, exceptCreditUsedOn) {
  let n = 0;
  for (const c of S.credits) {
    if (c.memberId !== mid) continue;
    if (c.advance) { if (!c.settledBy && c.date !== exceptCreditUsedOn) n -= Number(c.amount || 1); }
    else if (!c.usedOn || c.usedOn === exceptCreditUsedOn) n += Number(c.amount || 0);
  }
  return n;
}
const advIdOf = (mid, ds) => `${mid}_adv_${ds}`;
const fmtAmt = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function entryOf(mid, ds) { return S.week.days?.[mid]?.[ds] ?? null; }

function isComplete(e, di) {
  if (!e) return di.rest;
  const s = e.slots || [];
  const filled = (idx) => idx.every((i) => (s[i] || "").trim());
  switch (e.status) {
    case "work": return filled([0, 1, 2, 3]) && (!di.rest || !!(e.event || "").trim());
    case "qtr": return filled([0, 1, 2, 3]) && !!(e.time || "").trim();
    case "am": return filled([2, 3]);
    case "pm": return filled([0, 1]);
    case "official": return !!(e.reason || "").trim();
    case "subst": return !!e.substFor;
    default: return true;
  }
}

export function noteOf(e, di) {
  if (!e) return "";
  const p = [];
  if (e.status === "subst" && e.substLabel) p.push(e.substLabel);
  if (e.status === "qtr") p.push(`반반차 ${e.time || ""}`.trim());
  if (["am", "pm", "qtr", "annual", "official", "subst"].includes(e.status) && e.reason) p.push(e.reason);
  if (di.rest && WORKLIKE.includes(e.status)) {
    const a = Number(e.credit ?? 1);
    p.push(e.event ? `${e.event}${a ? ` (대체 +${fmtAmt(a)})` : ""}` : a ? `휴일근무 → 대체 +${fmtAmt(a)}` : "휴일근무");
  }
  if (e.memo) p.push(e.memo);
  return p.join(" · ");
}

// 입력 대상: 관리자는 전원(또는 고른 사람), 사원은 본인 또는 대신 입력할 사람
const inputTarget = () => S.inputFor || (S.role === "admin" ? null : S.me);
const canEdit = (mid) => S.inputMode && !S.viewOnly && (S.role === "admin" ? (!S.inputFor || S.inputFor === mid) : (inputTarget() === mid && !S.week.locked));

/* ───────── 주간 표 ───────── */
export function buildTable({ list, forExport = false, noteRow = true }) {
  const ds = days();
  const h = [];
  h.push(`<table class="ws"><colgroup><col class="w0"><col class="w1"><col class="w2">${"<col>".repeat(7)}</colgroup><thead>`);
  h.push(`<tr class="ttl"><th colspan="10">[대외영업] 담당별 주간 활동 일정</th></tr>`);
  h.push(`<tr class="sub"><th colspan="10">${weekLabel(S.monday)}</th></tr>`);
  h.push(`<tr><th rowspan="2" class="c0">파트</th><th rowspan="2" class="c1">담당</th><th class="c2">일자</th>${ds.map((x) => `<th class="${x.cls}">${x.d.getDate()}일</th>`).join("")}</tr>`);
  h.push(`<tr><th class="c2">요일</th>${ds.map((x) => `<th class="${x.cls}" title="${esc(x.hol || x.comp || "")}">${x.wd}${x.hol || x.comp ? `<small>${esc(x.hol || x.comp)}</small>` : ""}</th>`).join("")}</tr></thead><tbody>`);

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
      const e = entryOf(m.id, di.ds);
      const at = ed ? ` data-m="${m.id}" data-d="${di.ds}"` : "";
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

    const bal = balance(m.id);
    for (let r = 0; r < 4; r++) {
      let tr = r === 0 ? `<tr class="grp">` : "<tr>";
      if (r === 0) {
        if (m.partId !== lastPart) { tr += `<td class="pt c0" rowspan="${perPart[m.partId] * rows}">${esc(m.partName ?? partName(m.partId))}</td>`; lastPart = m.partId; }
        tr += `<td class="nm c1${mine ? " mine-nm" : ""}" rowspan="${rows}">${esc(m.name)}${!forExport && bal ? `<small>${bal < 0 ? `선사용 ${fmtAmt(-bal)}` : `대체 잔여 ${fmtAmt(bal)}`}</small>` : ""}</td>`;
      }
      tr += `<td class="lb c2">${SLOT_NAMES[r]}</td>${grid[r].join("")}</tr>`;
      h.push(tr);
    }
    if (noteRow) {
      h.push(`<tr class="note"><td class="lb c2">특이사항</td>${ds.map((di) => {
        const ed2 = !forExport && canEdit(m.id) ? ` ed" data-m="${m.id}" data-d="${di.ds}` : "";
        return `<td class="${di.cls}${ed2}" title="${esc(noteOf(entryOf(m.id, di.ds), di))}">${esc(noteOf(entryOf(m.id, di.ds), di))}</td>`;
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

function memberDone(mid) { return days().every((di) => isComplete(entryOf(mid, di.ds), di)); }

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
      .concat(r.map((m) => `<option value="${m.id}">${esc(m.name)}${m.id === S.me ? " (본인)" : ""} · ${esc(m.partName ?? partName(m.partId))}</option>`));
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
  $("filterChips").innerHTML = chips.map(([k, n]) => `<button data-f="${k}" class="${S.filter === k ? "on" : ""}">${esc(n)}</button>`).join("");

  $("viewWeek").hidden = S.view !== "week";
  $("viewDay").hidden = S.view !== "day";
  $("viewMonth").hidden = S.view !== "month";
  $("filterChips").hidden = false;
  [...$("segView").children].forEach((x) => x.classList.toggle("on", x.dataset.v === S.view));
  if (S.view === "week") $("weekTableWrap").innerHTML = buildTable({ list: filteredList() });
  else if (S.view === "day") renderDay();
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
  for (const m of list) {
    if (m.partId !== lastPart) { out.push(`<div class="ptitle">${esc(m.partName ?? partName(m.partId))}</div>`); lastPart = m.partId; }
    const e = entryOf(m.id, di.ds);
    const comp = isComplete(e, di);
    let body;
    if (!e && di.rest) { off++; body = `<div class="band s-off">휴무</div>`; }
    else if (!e) { empty++; body = `<div class="cs">${SLOT_NAMES.map((n) => `<div class="v e"><small>${n}</small>—</div>`).join("")}</div>`; }
    else if (ST[e.status]?.off) { off++; body = `<div class="band s-${e.status}">${ST[e.status].label}</div>`; }
    else {
      if (e.status === "work") work++; else half++;
      if (!comp) empty++;
      const s = e.slots || [];
      body = `<div class="cs">${SLOT_NAMES.map((n, i) => {
        const isHalf = (e.status === "am" && i < 2) || (e.status === "pm" && i > 1);
        const v = isHalf ? "반차" : (s[i] || "").trim();
        return `<div class="v${isHalf ? " x" : !v ? " e" : di.rest ? " hw" : ""}"><small>${n}</small>${esc(v || "—")}</div>`;
      }).join("")}</div>`;
    }
    const note = noteOf(e, di);
    const ed = canEdit(m.id) ? ` ed" data-m="${m.id}" data-d="${di.ds}` : "";
    out.push(`<div class="dl${ed}"><div class="nm"><b>${esc(m.name)}</b><small>${esc(m.partName ?? "")}</small></div>${body}${note ? `<div class="n">📝 ${esc(note)}</div>` : ""}</div>`);
  }
  $("daySum").innerHTML = `<div>근무<b>${work}</b></div><div>휴무·휴가<b>${off}</b></div><div>반차·반반차<b>${half}</b></div><div class="red">미입력<b>${empty}</b></div>`;
  $("dayList").innerHTML = out.join("") || `<p class="muted" style="text-align:center;padding:30px">구성원이 없습니다</p>`;
}

/* ───────── 데이터 불러오기 ───────── */
export async function loadBase() {
  const [settings, members, credits] = await Promise.all([S.store.get("settings/main"), S.store.list("members"), S.store.list("credits")]);
  S.settings = { parts: [], companyHolidays: {}, places: [], ...(settings || {}) };
  S.members = members;
  S.credits = credits;
}
export async function reloadCredits() { S.credits = await S.store.list("credits"); }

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

async function getWeekDoc(monday) {
  const wid = weekId(monday);
  if (wid === weekId(S.monday)) return S.week;
  if (!S.weekCache[wid]) S.weekCache[wid] = (await S.store.get(`weeks/${wid}`)) || {};
  return S.weekCache[wid];
}

/* ───────── 편집 ───────── */
let D = null; // 편집 중 초안

function openEdit(mid, ds) {
  if (!canEdit(mid)) { toast(S.viewOnly ? "보기 전용입니다" : S.week.locked ? "마감된 주차입니다 · 관리자에게 요청하세요" : "본인 일정만 편집할 수 있어요"); return; }
  const di = dayInfo(parse(ds));
  const m = roster().find((x) => x.id === mid) || S.members.find((x) => x.id === mid);
  const cur = entryOf(mid, ds);
  D = { mid, ds, di, prev: cur ? structuredClone(cur) : null,
    e: cur ? structuredClone(cur) : di.rest ? { status: "off" } : { status: "work", slots: ["", "", "", ""] } };
  if (!D.e.slots) D.e.slots = ["", "", "", ""];
  if (D.e.reason) { D.e.memo = [D.e.reason, D.e.memo].filter(Boolean).join(" · "); delete D.e.reason; } // 예전 '사유'는 메모로 합침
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
  $("eRestWork").hidden = !(workish && di.rest);
  $("eTimeBox").hidden = e.status !== "qtr";
  $("eSubstBox").hidden = e.status !== "subst";
  // 입력은 메모 하나로 통일 (공가만 필수)
  $("eMemoLbl").innerHTML = st.reasonReq ? `메모 <em>*</em> (공가 사유)` : "메모 (특이사항에 표시)";
  $("eMemo").placeholder = st.reasonReq ? st.reason : e.status === "subst" ? "예: 1/9 입주박람회 근무 예정" : "선택";
  $("eMemo").value = e.memo || "";
  $("eTime").value = e.time || "";
  $("eEvent").value = e.event || "";
  const a = String(e.credit ?? 1);
  [...$("eCredit").children].forEach((b) => b.classList.toggle("on", b.dataset.a === a));
  if (workish) {
    $("eSlots").innerHTML = SLOT_NAMES.map((n, i) => {
      const half = (e.status === "am" && i < 2) || (e.status === "pm" && i > 1);
      return `<div class="slot"><span>${n}</span><input data-i="${i}" list="placeList" ${half ? `disabled value="반차"` : `value="${esc(e.slots[i] || "")}" placeholder="${i === 0 ? "예: 사무실" : ""}"`}></div>`;
    }).join("") + `<datalist id="placeList">${(S.settings.places || []).map((p) => `<option value="${esc(p)}">`).join("")}</datalist>`;
  }
  if (e.status === "subst") {
    const advId = advIdOf(D.mid, D.ds);
    const adv = S.credits.find((c) => c.id === advId);
    const list = S.credits.filter((c) => !c.advance && c.memberId === D.mid && (!c.usedOn || c.usedOn === D.ds)).sort((x, y) => x.date.localeCompare(y.date));
    const isAdv = e.substFor === advId;
    const picked = isAdv ? -1 : e.substFor ? Number(S.credits.find((c) => c.id === e.substFor)?.amount || 0) : 0;
    const left = balance(D.mid, D.ds) - (isAdv ? 1 : picked);
    $("eCredits").innerHTML =
      list.map((c) => { const d = parse(c.date); return `<button class="cr ${e.substFor === c.id ? "on" : ""}" data-c="${c.id}"><span class="rd"></span><span><b>${d.getMonth() + 1}/${d.getDate()} (${WD[d.getDay()]})</b> ${esc(c.event || "휴일근무")}</span><small>${fmtAmt(Number(c.amount))}일</small></button>`; }).join("")
      + `<button class="cr adv ${isAdv ? "on" : ""}" data-c="${advId}"><span class="rd"></span><span><b>⏳ 먼저 쉬고 나중에 근무</b><br><span class="muted">${adv?.settledBy ? `✅ ${esc(adv.settledDate || "")} 휴일근무로 정산됨` : "휴일근무를 입력하면 자동으로 연결됩니다"}</span></span></button>`
      + `<p class="muted" style="margin-top:6px">${list.length ? "" : "적립된 대체휴무가 없어도 ⏳ 선사용으로 쉴 수 있어요. "}저장 후 남는 대체휴무: <b class="${left < 0 ? "neg" : ""}">${fmtAmt(left)}일</b>${left < 0 ? " (나중에 휴일근무로 채워야 함)" : ""}</p>`;
  }
  pvNote();
}

function editDirty() { if (!D) return false; readForm(); return JSON.stringify(cleanEntry(D.e, D.di)) !== D.snap; }

function readForm() {
  const e = D.e;
  if (WORKLIKE.includes(e.status)) [...$("eSlots").querySelectorAll("input")].forEach((inp) => { if (!inp.disabled) e.slots[+inp.dataset.i] = inp.value.trim(); });
  if (e.status === "am") { e.slots[0] = ""; e.slots[1] = ""; }
  if (e.status === "pm") { e.slots[2] = ""; e.slots[3] = ""; }
  e.memo = $("eMemo").value.trim();
  e.time = $("eTime").value.trim();
  e.event = $("eEvent").value.trim();
}
function pvNote() { readForm(); $("eNotePv").textContent = noteOf(cleanEntry(D.e, D.di), D.di) || "—"; }

function cleanEntry(e, di) {
  const o = { status: e.status };
  const workish = WORKLIKE.includes(e.status);
  if (workish) o.slots = [...e.slots];
  if (e.memo) o.memo = e.memo;
  if (e.status === "qtr" && e.time) o.time = e.time;
  if (e.status === "subst" && e.substFor) {
    o.substFor = e.substFor;
    const c = S.credits.find((x) => x.id === e.substFor);
    if (e.substFor === advIdOf(D.mid, D.ds)) {
      const w = c?.settledBy && S.credits.find((x) => x.id === c.settledBy);
      o.substLabel = w ? `${parse(w.date).getDate()}일 ${w.event || "휴일근무"}` : "선사용";
    } else if (c) o.substLabel = `${parse(c.date).getDate()}일 ${c.event || "휴일근무"}`;
    else if (e.substLabel) o.substLabel = e.substLabel;
  }
  if (workish && di.rest) { o.event = e.event; o.credit = Number(e.credit ?? 1); }
  return o;
}

function validate(o, di) {
  if (WORKLIKE.includes(o.status)) {
    const need = o.status === "am" ? [2, 3] : o.status === "pm" ? [0, 1] : [0, 1, 2, 3];
    const miss = need.filter((i) => !(o.slots[i] || "").trim()).map((i) => SLOT_NAMES[i]);
    if (miss.length) return `${miss.join("·")} 칸을 입력하세요`;
    if (o.status === "qtr" && !o.time) return "반반차 시간을 입력하세요";
    if (di.rest && !o.event) return "휴일 근무 내용을 입력하세요 (예: 웨딩박람회)";
  }
  if (o.status === "official" && !o.memo) return "공가 사유를 메모에 입력하세요";
  if (o.status === "subst" && !o.substFor) return "대체할 근무일을 선택하세요";
  return "";
}

function fullPatch(o) { const p = {}; FIELDS.forEach((f) => (p[f] = o && f in o ? o[f] : DELETE)); return p; }

async function saveEntry(o) {
  const { mid, ds, di, prev } = D;
  const wid = weekId(S.monday);
  const creditId = `${mid}_${ds}`;
  const myCredit = S.credits.find((c) => c.id === creditId);
  // 1) 휴일근무 적립
  if (o && di.rest && WORKLIKE.includes(o.status) && o.credit > 0) {
    await S.store.set(`credits/${creditId}`, { memberId: mid, date: ds, event: o.event, amount: o.credit });
    // 먼저 쉰 대체휴무(선사용)가 있으면 이 휴일근무로 자동 정산
    if (!myCredit) {
      const adv = S.credits.filter((c) => c.advance && c.memberId === mid && !c.settledBy).sort((a, b) => a.date.localeCompare(b.date))[0];
      if (adv) {
        await S.store.set(`credits/${creditId}`, { usedOn: adv.date, usedBy: mid });
        await S.store.set(`credits/${adv.id}`, { settledBy: creditId, settledDate: ds });
        const label = `${parse(ds).getDate()}일 ${o.event || "휴일근무"}`;
        try { await S.store.set(`weeks/${weekId(mondayOf(parse(adv.date)))}`, { days: { [mid]: { [adv.date]: { substLabel: label } } } }); } catch {}
        S.saveMsg = `저장 · ${adv.date.slice(5).replace("-", "/")}에 먼저 쉰 대체휴무와 연결했습니다`;
      }
    }
  } else if (myCredit) {
    if (myCredit.usedOn) toast(`이 날 적립분은 ${myCredit.usedOn}에 이미 사용됨 · 관리자 확인 필요`, 3500);
    else await S.store.del(`credits/${creditId}`);
  }
  // 2) 대체휴무 사용 연결
  const advId = advIdOf(mid, ds);
  if (prev?.status === "subst" && prev.substFor && (o?.status !== "subst" || o.substFor !== prev.substFor)) {
    if (prev.substFor === advId) {
      // 선사용 취소: 연결됐던 휴일근무 적립은 다시 미사용으로
      const adv = S.credits.find((c) => c.id === advId);
      if (adv?.settledBy) await S.store.set(`credits/${adv.settledBy}`, { usedOn: DELETE, usedBy: DELETE });
      if (adv) await S.store.del(`credits/${advId}`);
    } else await S.store.set(`credits/${prev.substFor}`, { usedOn: DELETE, usedBy: DELETE });
  }
  if (o?.status === "subst") {
    if (o.substFor === advId) await S.store.set(`credits/${advId}`, { memberId: mid, date: ds, advance: true, amount: 1, event: o.memo || "" });
    else await S.store.set(`credits/${o.substFor}`, { usedOn: ds, usedBy: mid });
  }
  // 대신 입력이면 입력자 이름을 남김
  if (o && S.role !== "admin" && mid !== S.me) o.by = S.members.find((m) => m.id === S.me)?.name ?? "";
  // 3) 주간 문서 저장 (처음 저장할 때 그 주 명단을 고정)
  const patch = { days: { [mid]: { [ds]: o ? fullPatch(o) : DELETE } }, updatedAt: new Date().toISOString(), updatedBy: S.role === "admin" ? "관리자" : (S.members.find((m) => m.id === S.me)?.name ?? "") };
  if (!S.week.roster?.length) patch.roster = rosterNow();
  await S.store.set(`weeks/${wid}`, patch);
  // 4) 장소 자동완성 학습
  if (o?.slots) {
    const places = new Set(S.settings.places || []);
    const before = places.size;
    o.slots.forEach((v) => v && v !== "반차" && places.add(v));
    if (places.size !== before) {
      S.settings.places = [...places].slice(-400);
      S.store.set("settings/main", { places: S.settings.places }).catch(() => {});
    }
  }
  await reloadCredits();
}

async function onSave() {
  readForm();
  const o = cleanEntry(D.e, D.di);
  const err = validate(o, D.di);
  if (err) { $("eErr").textContent = err; return; }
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
    const wk = await getWeekDoc(mondayOf(pd));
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
  const lw = await getWeekDoc(addDays(S.monday, -7));
  const ds = days();
  const add = {};
  let n = 0;
  for (const mid of targets) for (let i = 0; i < 7; i++) {
    const di = ds[i];
    if (di.rest || entryOf(mid, di.ds)) continue;
    const src = lw.days?.[mid]?.[fmt(addDays(di.d, -7))];
    if (src?.status !== "work") continue;
    (add[mid] ||= {})[di.ds] = { status: "work", slots: [...src.slots] };
    n++;
  }
  if (!n) return toast("복사할 근무 일정이 없습니다 (빈 평일만 채웁니다)");
  if (!confirm(`지난주 근무 일정 ${n}일을 이번 주 빈 평일에 복사할까요?\n(휴가·대체휴무는 복사하지 않습니다)`)) return;
  const patch = { days: add, updatedAt: new Date().toISOString() };
  if (!S.week.roster?.length) patch.roster = rosterNow();
  await S.store.set(`weeks/${weekId(S.monday)}`, patch);
  toast(`${n}일 복사했습니다`);
}

/* ───────── 이미지 출력 ───────── */
let xBlob = null, xNote = true;
async function openExport() {
  const list = roster();
  $("xSub").textContent = weekLabel(S.monday);
  $("xCount").textContent = `전체 ${list.length}명`;
  const miss = [];
  list.forEach((m) => days().forEach((di) => { if (!isComplete(entryOf(m.id, di.ds), di)) miss.push(`${m.name} ${di.d.getDate()}일(${di.wd})`); }));
  $("xWarn").hidden = !miss.length;
  $("xWarn").textContent = `⚠ 미입력 ${miss.length}건: ${miss.slice(0, 6).join(", ")}${miss.length > 6 ? " 외" : ""} — 그래도 출력하면 빈칸으로 나갑니다`;
  $("mExport").hidden = false;
  await makeImage();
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
    xBlob = await window.htmlToImage.toBlob(stage, { pixelRatio: 2, backgroundColor: "#ffffff", cacheBust: true, width: stage.offsetWidth, height: stage.offsetHeight, style: { position: "static", left: "0", top: "0" } });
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
    return t + `<button data-id="${m.id}" class="${W.sel === m.id ? "on" : ""}">${esc(m.name)}<small>${esc(partName(m.partId))}</small></button>`;
  }).join("") || `<p class="muted" style="grid-column:1/-1">등록된 구성원이 없습니다. 관리자가 먼저 구성원을 등록해야 합니다.</p>`;
  $("pinPad").innerHTML = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"].map((k) => `<button data-k="${k}">${k}</button>`).join("");
  drawPin();
}
function drawPin() {
  [...$("pinDots").children].forEach((d, i) => d.classList.toggle("f", i < W.pin.length));
  const m = S.members.find((x) => x.id === W.sel);
  $("pinName").textContent = m ? `${m.name} · ${partName(m.partId)}` : "";
  $("whoTitle").textContent = W.step === "enter" ? "PIN 입력" : W.step === "new1" ? "새 PIN 설정" : "새 PIN 한 번 더";
  $("whoSub").textContent = W.step === "enter" ? "PIN 4자리 (처음이면 0000)" : "앞으로 쓸 PIN 4자리를 입력하세요";
}
async function pinKey(k) {
  if (k === "⌫") W.pin = W.pin.slice(0, -1);
  else if (k && W.pin.length < 4) W.pin += k;
  drawPin();
  if (W.pin.length < 4) return;
  const m = S.members.find((x) => x.id === W.sel);
  if (!m) { $("pinErr").textContent = "이름을 먼저 고르세요"; W.pin = ""; return drawPin(); }
  const pin = W.pin; W.pin = "";
  try {
    if (W.step === "enter") {
      if ((m.failCount || 0) >= 5) { $("pinErr").textContent = "5회 틀려서 잠겼습니다 · 관리자에게 PIN 초기화를 요청하세요"; return drawPin(); }
      const ok = m.pinHash ? (await pinHash(m.id, pin)) === m.pinHash : pin === "0000";
      if (!ok) {
        const fc = (m.failCount || 0) + 1; m.failCount = fc;
        await S.store.set(`members/${m.id}`, { failCount: fc });
        $("pinErr").textContent = `PIN이 틀렸습니다 (${fc}/5)`; return drawPin();
      }
      if (!m.pinHash || m.pinTemp) { W.step = "new1"; $("pinErr").textContent = "임시 PIN입니다 · 새 PIN을 정해주세요"; return drawPin(); }
      if (m.failCount) await S.store.set(`members/${m.id}`, { failCount: 0 });
      return enterAs(m.id);
    }
    if (W.step === "new1") {
      if (pin === "0000") { $("pinErr").textContent = "0000 말고 다른 번호로 정해주세요"; return drawPin(); }
      W.first = pin; W.step = "new2"; $("pinErr").textContent = ""; return drawPin();
    }
    if (W.step === "new2") {
      if (pin !== W.first) { W.step = "new1"; $("pinErr").textContent = "두 번 입력이 달라요 · 다시 정해주세요"; return drawPin(); }
      const h = await pinHash(m.id, pin);
      await S.store.set(`members/${m.id}`, { pinHash: h, pinTemp: false, failCount: 0 });
      Object.assign(m, { pinHash: h, pinTemp: false, failCount: 0 });
      toast("PIN을 설정했습니다");
      return enterAs(m.id);
    }
  } catch (e) { console.error(e); $("pinErr").textContent = "오류: " + (e.code || e.message); drawPin(); }
}
function enterAs(mid, viewOnly = false) {
  S.me = mid; S.viewOnly = viewOnly;
  ssSet("weekly:me", mid); ssSet("weekly:view", viewOnly ? "1" : null);
  $("pinErr").textContent = "";
  S.filter = "all"; S.inputMode = false; // 평소엔 전원 보기 · [일정 입력]을 눌러야 본인 것만 편집
  S.monthWho = null;
  show("scrMain"); goWeek(S.monday);
}

async function afterAuth(role) {
  S.role = role;
  if (!role) { show("scrLogin"); return; }
  try { await loadBase(); } catch (e) { console.error(e); show("scrLogin"); $("loginErr").textContent = /permission/.test(e.code || "") ? "로그인은 됐지만 데이터 권한이 없습니다 · Firestore 규칙 게시를 확인하세요" : "데이터를 불러오지 못했습니다: " + (e.code || e.message); S.store.signOut(); return; }
  if (S.store.demo) await seedDemo();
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
  await S.store.set(`credits/m2_${sun}`, { memberId: "m2", date: sun, event: "웨딩박람회", amount: 1, usedOn: d(4), usedBy: "m2" });
  await S.store.set(`credits/m3_${sun}`, { memberId: "m3", date: sun, event: "율량근무", amount: 1, usedOn: d(1), usedBy: "m3" });
  const W4 = (a, b, c, e) => ({ status: "work", slots: [a, b, c, e] });
  const days = {
    m1: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: W4("사무실", "사업장", "사업장", "사무실"), [d(2)]: W4("사무실", "세종점", "세종전기", "사무실"), [d(3)]: W4("사무실", "서청주점", "제천점", "제천점"), [d(4)]: W4("충주점", "충주점", "도안점", "도안점") },
    m2: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: W4("사무실", "사무실", "사무실", "사무실"), [d(2)]: W4("사무실", "사무실", "사무실", "사무실"), [d(3)]: W4("사무실", "사무실", "사무실", "사무실"), [d(4)]: { status: "subst", substFor: `m2_${sun}`, substLabel: `${addDays(mon, -1).getDate()}일 웨딩박람회` } },
    m3: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: { status: "subst", substFor: `m3_${sun}`, substLabel: `${addDays(mon, -1).getDate()}일 율량근무` }, [d(2)]: W4("청주", "청주", "청주", "청주"), [d(3)]: W4("사무실", "사무실", "청주", "청주"), [d(4)]: W4("율량점", "율량점", "율량점", "율량점") },
    m4: { [d(0)]: W4("사무실", "주간미팅", "사무실", "사무실"), [d(1)]: { status: "official", reason: "예비군" }, [d(2)]: { status: "am", slots: ["", "", "세종점", "사무실"], reason: "병원 방문" }, [d(3)]: { status: "annual", reason: "개인 일정" }, [d(5)]: { status: "work", slots: ["오송점", "입주박람회", "입주박람회", "오송점"], event: "입주박람회", credit: 1 } },
  };
  await S.store.set(`credits/m4_${d(5)}`, { memberId: "m4", date: d(5), event: "입주박람회", amount: 1 });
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
/* ───────── 이벤트 연결 ───────── */
function bind() {
  $("fTeam").onsubmit = async (ev) => {
    ev.preventDefault(); $("loginErr").textContent = "";
    try { await S.store.signInTeam($("teamPw").value); $("teamPw").value = ""; if (S.store.demo) ssSet("weekly:me", null); }
    catch (e) { console.error(e); $("loginErr").textContent = "팀 " + authMsg(e); }
  };
  $("fAdmin").onsubmit = async (ev) => {
    ev.preventDefault(); $("loginErr").textContent = "";
    try { await S.store.signInAdmin($("admEmail").value.trim(), $("admPw").value); $("admPw").value = ""; }
    catch (e) { console.error(e); $("loginErr").textContent = "관리자 " + authMsg(e); }
  };
  $("btnAdmReset").onclick = async () => {
    try { await S.store.resetAdminPassword($("admEmail").value.trim()); toast("재설정 메일을 보냈습니다"); } catch (e) { toast("실패: " + (e.code || e.message)); }
  };
  $("whoList").onclick = (ev) => { const b = ev.target.closest("button[data-id]"); if (!b) return; W.sel = b.dataset.id; W.pin = ""; W.step = "enter"; $("pinErr").textContent = ""; [...$("whoList").querySelectorAll("button")].forEach((x) => x.classList.toggle("on", x === b)); drawPin(); $("pinSheet").hidden = false; };
  const closePin = () => { $("pinSheet").hidden = true; W.sel = null; W.pin = ""; W.step = "enter"; $("pinErr").textContent = ""; [...$("whoList").querySelectorAll("button")].forEach((x) => x.classList.remove("on")); };
  $("pinCancel").onclick = closePin;
  $("pinSheet").onclick = (ev) => { if (ev.target === $("pinSheet")) closePin(); };
  $("pinPad").onclick = (ev) => { const b = ev.target.closest("button[data-k]"); if (b) pinKey(b.dataset.k); };
  document.addEventListener("keydown", (ev) => { if (!$("scrWho").hidden && !$("pinSheet").hidden && /^[0-9]$|^Backspace$/.test(ev.key)) pinKey(ev.key === "Backspace" ? "⌫" : ev.key); });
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
    ({ export: () => $("btnExport").click(), copy: () => $("btnCopyLast").click(), admin: () => $("btnAdmin").click(), user: () => $("btnUser").click() })[b.dataset.act]();
  });
  $("btnInputDone").onclick = () => { S.inputMode = false; render(); toast("입력 모드를 끝냈습니다"); };
  $("segView").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; if (b.dataset.v === "month" && S.view !== "month") S.month = null; S.view = b.dataset.v; render(); };
  $("filterChips").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; S.filter = b.dataset.f; S.monthWho = null; render(); };
  $("dayStrip").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; S.dayIdx = +b.dataset.i; renderDay(); };
  $("weekTableWrap").onclick = (ev) => { const td = ev.target.closest("[data-m]"); if (td) openEdit(td.dataset.m, td.dataset.d); };
  $("dayList").onclick = (ev) => { const el = ev.target.closest("[data-m]"); if (el) openEdit(el.dataset.m, el.dataset.d); };
  $("btnCopyLast").onclick = copyLastWeek;
  $("btnExport").onclick = openExport;
  $("btnAdmin").onclick = () => openAdmin();

  // 편집창
  $("eStatus").onclick = (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    readForm(); if (D.e.status !== b.dataset.s) { D.e.reason = ""; } D.e.status = b.dataset.s; $("eErr").textContent = ""; drawEdit();
  };
  $("eCredit").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; D.e.credit = Number(b.dataset.a); drawEdit(); };
  $("eCredits").onclick = (ev) => { const b = ev.target.closest("[data-c]"); if (!b) return; readForm(); D.e.substFor = b.dataset.c; drawEdit(); };
  $("eSame").onclick = () => { readForm(); const v = D.e.slots[0] || D.e.slots[2]; if (!v) return toast("첫 칸을 먼저 입력하세요"); D.e.slots = D.e.slots.map(() => v); drawEdit(); };
  $("mEdit").addEventListener("input", pvNote);
  $("eSave").onclick = onSave;
  $("eClear").onclick = onClear;
  $("ePrev").onclick = onPrevDay;

  // 출력창
  $("xNote").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; xNote = b.dataset.v === "1"; [...$("xNote").children].forEach((x) => x.classList.toggle("on", x === b)); makeImage(); };
  $("xSave").onclick = xSave; $("xCopy").onclick = xCopy; $("xShare").onclick = xShare;

  // 바깥(어두운 영역) 클릭으로는 닫히지 않음 · ✕ 버튼으로만 닫기
  const LOCKED = ["mEdit", "mAdmin"];
  document.querySelectorAll(".modal").forEach((m) => m.addEventListener("click", (ev) => {
    if (ev.target.closest("[data-close]")) {
      if (m.id === "mEdit" && editDirty() && !confirm("저장하지 않은 입력이 있습니다. 닫을까요?")) return;
      m.hidden = true; return;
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
  for (const id of ["mEdit", "mExport", "mMore", "mAdmin"]) {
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
  S.store = await createStore("weekly");
  S.holidays = await loadHolidays("..");
  $("demoNote").hidden = !S.store.demo;
  if (!S.store.demo) $("admEmail").value = ADMIN_EMAIL;
  $("demoBadge").hidden = !S.store.demo;
  const hash = location.hash.slice(1);
  if (/^\d{4}-\d{2}-\d{2}$/.test(hash)) { const d = parse(hash); S.monday = mondayOf(d); S.dayIdx = (d.getDay() + 6) % 7; }
  else S.dayIdx = (new Date().getDay() + 6) % 7;
  S.store.onAuth(afterAuth);
})();
