// 날짜 선택 달력 팝업 — 공휴일·회사휴무 빨간색, 주차(W) 표시, 주 단위 선택
import { WD, fmt, addDays, mondayOf, isoWeek, weekLabel } from "./date.js";

let cur = null;      // 보고 있는 달 (1일)
let opts = null;     // { getMonday, getHolidays, getCompany, onPick }
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

export function initCalendar(o) {
  opts = o;
  const pop = document.createElement("div");
  pop.id = "calPop";
  pop.className = "calpop";
  pop.hidden = true;
  pop.innerHTML = `<div class="calbox" role="dialog" aria-label="날짜 선택">
    <div class="calhd">
      <button class="calnav" data-nav="-12" title="작년">«</button>
      <button class="calnav" data-nav="-1" title="이전 달">‹</button>
      <b id="calTitle"></b>
      <button class="calnav" data-nav="1" title="다음 달">›</button>
      <button class="calnav" data-nav="12" title="내년">»</button>
    </div>
    <div class="calgrid" id="calGrid"></div>
    <div class="calft">
      <span class="calhint">줄을 누르면 그 주로 이동</span>
      <button class="calbtn" id="calToday">오늘</button>
      <button class="calbtn ghost" id="calClose">닫기</button>
    </div>
  </div>`;
  document.body.appendChild(pop);

  pop.addEventListener("click", (ev) => {
    if (ev.target === pop || ev.target.closest("#calClose")) return close();
    const nav = ev.target.closest("[data-nav]");
    if (nav) { cur = new Date(cur.getFullYear(), cur.getMonth() + Number(nav.dataset.nav), 1); return draw(); }
    if (ev.target.closest("#calToday")) { pick(new Date()); return; }
    const cell = ev.target.closest("[data-d]");
    if (cell) { const [y, m, d] = cell.dataset.d.split("-").map(Number); pick(new Date(y, m - 1, d)); }
  });
  document.addEventListener("keydown", (ev) => {
    if (pop.hidden) return;
    if (ev.key === "Escape") close();
    if (ev.key === "ArrowLeft") { cur = new Date(cur.getFullYear(), cur.getMonth() - 1, 1); draw(); }
    if (ev.key === "ArrowRight") { cur = new Date(cur.getFullYear(), cur.getMonth() + 1, 1); draw(); }
  });
}

export function openCalendar() {
  const mon = opts.getMonday();
  const thu = addDays(mon, 3);
  cur = new Date(thu.getFullYear(), thu.getMonth(), 1);
  draw();
  $("calPop").hidden = false;
}
function close() { $("calPop").hidden = true; }
function pick(d) { close(); opts.onPick(d); }

function draw() {
  const hol = opts.getHolidays() || {};
  const comp = opts.getCompany() || {};
  const selMon = fmt(opts.getMonday());
  const today = fmt(new Date());
  const y = cur.getFullYear(), m = cur.getMonth();
  $("calTitle").textContent = `${y}년 ${m + 1}월`;

  const first = mondayOf(new Date(y, m, 1));
  const last = new Date(y, m + 1, 0);
  const h = [`<div class="calrow calhead"><span class="calwk"></span>${["월", "화", "수", "목", "금", "토", "일"].map((w, i) => `<span class="${i === 5 ? "sat" : i === 6 ? "sun" : ""}">${w}</span>`).join("")}</div>`];
  for (let mon = first; mon <= last; mon = addDays(mon, 7)) {
    const ms = fmt(mon);
    const { week } = isoWeek(mon);
    const wl = weekLabel(mon, true).replace(/ \(W\d+\)/, "");
    h.push(`<div class="calrow${ms === selMon ? " sel" : ""}"><span class="calwk" data-d="${ms}" title="${wl}"><b>W${week}</b><small>${wl.replace(/^\d+월 /, "")}</small></span>`);
    for (let i = 0; i < 7; i++) {
      const d = addDays(mon, i), ds = fmt(d);
      const name = hol[ds] || comp[ds] || "";
      const cls = ["cd", d.getMonth() !== m ? "out" : "", name ? "hol" : i === 5 ? "sat" : i === 6 ? "sun" : "", ds === today ? "today" : ""].filter(Boolean).join(" ");
      h.push(`<button class="${cls}" data-d="${ds}" title="${esc(name || `${d.getMonth() + 1}/${d.getDate()} (${WD[d.getDay()]})`)}"><span class="n">${d.getDate()}</span>${name ? `<small>${esc(name.replace(/^대체공휴일\(.+\)$/, "대체휴일"))}</small>` : ""}</button>`);
    }
    h.push("</div>");
  }
  $("calGrid").innerHTML = h.join("");
}
