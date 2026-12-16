// 월간 보기 — 전체: 날짜별 근무/휴무 인원 수 · 개인: 근무/휴무 상태만
import { S, esc, dayInfo, rosterNow, partName, sortMembers, goToDay, render, rosterOf, activeOn } from "./app.js";
import { WD, fmt, addDays, mondayOf, weekId, isoWeek } from "./date.js";

const $ = (id) => document.getElementById(id);
const cache = {}; // weekId → { t, data }
const TTL = 30000;
let token = 0;

// PC 월간 전체: 직원별 짧은 상태
const SHORT = {
  work: ["근무", "w"], am: ["오전반차", "h"], pm: ["오후반차", "h"], qtr: ["반반차", "h"],
  annual: ["연차", "a"], official: ["공가", "g"], subst: ["대체휴무", "s"], off: ["휴무", "o"],
};
// 개인 상태 → 표시 이름·색
const LABEL = {
  work: ["근무", "w"], am: ["오전반차", "h"], pm: ["오후반차", "h"], qtr: ["반반차", "h"],
  annual: ["연차", "a"], official: ["공가", "g"], subst: ["대체휴무", "s"], off: ["휴무", "o"],
};

async function weekData(monday) {
  const wid = weekId(monday);
  if (wid === weekId(S.monday)) return S.week || {};
  const c = cache[wid];
  if (c && Date.now() - c.t < TTL) return c.data;
  const data = (await S.store.get(`weeks/${wid}`)) || {};
  cache[wid] = { t: Date.now(), data };
  return data;
}

function monthOf() {
  if (!S.month) { const thu = addDays(S.monday, 3); S.month = new Date(thu.getFullYear(), thu.getMonth(), 1); }
  return S.month;
}

// 대상 사원 목록 (그 주 명단 기준)
function people(wk, mon) {
  const list = rosterOf(wk, mon);
  if (S.monthWho && S.monthWho !== "all") return list.filter((m) => m.id === S.monthWho);
  if (S.filter === "mine") return list.filter((m) => m.id === S.me);
  if (S.filter.startsWith("part:")) return list.filter((m) => m.partId === S.filter.slice(5));
  return list;
}

function classify(e, di) {
  if (!e) return di.rest ? "rest" : "none";
  if (["work", "am", "pm", "qtr"].includes(e.status)) return "work";
  return "off";
}

export async function renderMonth() {
  const my = ++token;
  const m0 = monthOf();
  const y = m0.getFullYear(), mo = m0.getMonth();
  const personal = (S.monthWho && S.monthWho !== "all") || S.filter === "mine";
  const whoId = S.monthWho && S.monthWho !== "all" ? S.monthWho : S.me;
  const selWho = personal ? whoId : "all";

  // 상단: 달 이동 + 사람 선택
  const mem = sortMembers(S.members.filter((m) => (m.status ?? "active") === "active"));
  $("monthHead").innerHTML = `
    <button class="mnav" data-mn="-1">‹</button><b>${y}년 ${mo + 1}월</b><button class="mnav" data-mn="1">›</button>
    <select id="monthWho"><option value="all">전체 보기</option>${mem.map((m) => `<option value="${esc(m.id)}" ${selWho === m.id ? "selected" : ""}>${esc(m.name)} · ${esc(partName(m.partId))}</option>`).join("")}</select>
    <span class="mhint">${personal ? "개인 일정 · 날짜를 누르면 그 주 표로" : "날짜를 누르면 그날 세부 일정"}</span>`;

  const first = mondayOf(new Date(y, mo, 1));
  const last = new Date(y, mo + 1, 0);
  const mondays = [];
  for (let d = first; d <= last; d = addDays(d, 7)) mondays.push(d);
  $("monthGrid").innerHTML = `<div class="mloading">불러오는 중…</div>`;
  let weeks;
  try { weeks = await Promise.all(mondays.map(weekData)); } catch (e) { $("monthGrid").innerHTML = `<div class="mloading">불러오기 실패: ${esc(e.code || e.message)}</div>`; return; }
  if (my !== token) return; // 더 최근 요청이 있음

  const today = fmt(new Date());
  const h = [`<div class="mrow mhd"><span></span>${["월", "화", "수", "목", "금", "토", "일"].map((w, i) => `<span class="${i === 5 ? "sat" : i === 6 ? "sun" : ""}">${w}</span>`).join("")}</div>`];
  mondays.forEach((mon, wi) => {
    const wk = weeks[wi];
    const started = !!wk.days; // 그 주에 입력이 시작됐는지
    const ppl = people(wk, mon);
    h.push(`<div class="mrow"><span class="mwk">W${isoWeek(mon).week}</span>`);
    for (let i = 0; i < 7; i++) {
      const d = addDays(mon, i), di = dayInfo(d), ds = di.ds;
      const out = d.getMonth() !== mo;
      const name = di.hol || di.comp || "";
      let body = "";
      if (personal) {
        const p = ppl.find((x) => x.id === whoId);
        if (p && activeOn(p.id, ds)) {
          const e = wk.days?.[p.id]?.[ds];
          if (e) {
            const [lb, c] = LABEL[e.status] || ["?", "o"];
            const hw = di.rest && e.status === "work";
            body = `<span class="mchip c-${hw ? "hw" : c}">${hw ? "휴일근무" : lb}</span>`;
          } else body = di.rest ? `<span class="mchip c-o">휴무</span>` : started ? `<span class="mchip c-e">미입력</span>` : "";
        }
      } else {
        let w = 0, o = 0, n = 0;
        const lines = []; // PC용: 직원별 한 줄
        for (const p of ppl) {
          if (!activeOn(p.id, ds)) continue; // 등록 전 · 빠진 후는 세지 않음
          const e = wk.days?.[p.id]?.[ds];
          const k = classify(e, di);
          if (k === "work") w++; else if (k === "off" || k === "rest") o++; else n++;
          if (di.rest && k !== "work") continue; // 휴일엔 근무자만 이름 표시
          let lb, c;
          if (e) { [lb, c] = SHORT[e.status] || ["?", "o"]; if (di.rest && e.status === "work") { lb = "휴일근무"; c = "hw"; } }
          else if (started) { lb = "미입력"; c = "e"; }
          else continue;
          lines.push(`<span class="mp"><b>${esc(p.name)}</b><i class="c-${c}">${lb}</i></span>`);
        }
        if (di.rest && ppl.length) lines.push(`<span class="mprest">${w ? `나머지 ${o}명 휴무` : "전원 휴무"}</span>`);
        if (started || w || (di.rest && ppl.length)) {
          body = `<span class="mcnts"><span class="mcnt w">근무 <b>${w}</b></span><span class="mcnt o">휴무 <b>${o}</b></span>${n && started ? `<span class="mcnt e">미입력 ${n}</span>` : ""}</span>`
            + `<span class="mlist">${lines.join("")}</span>`;
        }
      }
      const cls = ["mcell", out ? "out" : "", name ? "hol" : i === 5 ? "sat" : i === 6 ? "sun" : "", ds === today ? "today" : ""].filter(Boolean).join(" ");
      h.push(`<button class="${cls}" data-md="${ds}"><span class="md"><span class="n">${d.getDate()}</span>${name ? `<small>${esc(name.replace(/^대체공휴일\(.+\)$/, "대체휴일"))}</small>` : ""}</span><span class="mb">${body}</span></button>`);
    }
    h.push("</div>");
  });
  $("monthGrid").innerHTML = h.join("");
}

export function bindMonth() {
  $("monthHead").addEventListener("click", (ev) => {
    const b = ev.target.closest("[data-mn]"); if (!b) return;
    const m = monthOf(); S.month = new Date(m.getFullYear(), m.getMonth() + Number(b.dataset.mn), 1); renderMonth();
  });
  $("monthHead").addEventListener("change", (ev) => {
    if (ev.target.id !== "monthWho") return;
    const v = ev.target.value;
    if (v === "all") { S.monthWho = null; if (S.filter === "mine") S.filter = "all"; render(); }
    else { S.monthWho = v; renderMonth(); }
  });
  $("monthGrid").addEventListener("click", (ev) => {
    const c = ev.target.closest("[data-md]"); if (!c) return;
    const personal = (S.monthWho && S.monthWho !== "all") || S.filter === "mine";
    goToDay(c.dataset.md, personal ? "week" : "day");
  });
}
export const clearMonthCache = () => { for (const k in cache) delete cache[k]; };
