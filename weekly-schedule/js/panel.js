// 「내 일정 입력」 — 한 주를 한 칸에서 · 칸에서 나가면 그날 한 줄만 자동 저장
// PC: 오른쪽 600px 칸(표는 왼쪽에 그대로) · 휴대폰: 전체 화면
import {
  S, ST, esc, toast, days, entryOf, activeOn, canEdit, rosterOf, partName,
  WORKLIKE, SLOT_NAMES, todayStr, saveDay, saveDays, migrateEntry, prevWorkDay, copyLastWeek, render,
} from "./app.js";
import { WD } from "./date.js";

const $ = (id) => document.getElementById(id);
export const P = { open: false, mid: null, failed: {} };
const OFF = (s) => !!ST[s]?.off;
const HALF = (s, i) => (s === "am" && i < 2) || (s === "pm" && i > 1);

/* ───────── 열기 · 닫기 ───────── */
export function openPanel(mid, focusDs) {
  if (S.viewOnly || !(S.role === "admin" || S.me)) { toast("보기 전용입니다 · 이름을 골라 들어오면 입력할 수 있어요"); return; }
  const list = rosterOf();
  if (!mid) mid = S.role === "admin" ? list[0]?.id : S.me;
  if (S.role !== "admin" && mid !== S.me && !list.some((m) => m.id === mid)) mid = S.me;
  if (!mid) { toast("등록된 구성원이 없습니다"); return; }
  P.mid = mid; P.open = true; P.failed = {};
  document.body.classList.add("panel-open");
  $("wPanel").hidden = false;
  drawAll();
  setSaved("");
  render();
  const row = focusDs && $("pRows").querySelector(`[data-ds="${focusDs}"]`);
  if (row) {
    row.scrollIntoView({ block: "nearest" });
    row.classList.add("flash"); setTimeout(() => row.classList.remove("flash"), 900);
    (row.querySelector("input:not([disabled])") || row.querySelector("select"))?.focus({ preventScroll: true });
  } else $("pRows").scrollTop = 0;
}
export function closePanel(silent = false) {
  if (!P.open) return;
  if (document.activeElement && $("wPanel").contains(document.activeElement)) document.activeElement.blur(); // 마지막 칸 저장
  P.open = false;
  document.body.classList.remove("panel-open");
  $("wPanel").hidden = true;
  if (!silent) render();
}
// 다른 사람이 바꿨거나 주가 바뀌면 다시 그림 (입력 중인 칸이 있으면 건드리지 않음)
let lastKey = "";
export function refreshPanel(force = false) {
  if (!P.open) return;
  const key = `${S.monday.getTime()}|${P.mid}`;
  if (!force && key === lastKey && $("wPanel").contains(document.activeElement)) return;
  drawAll();
}

/* ───────── 그리기 ───────── */
function drawAll() {
  lastKey = `${S.monday.getTime()}|${P.mid}`;
  const list = rosterOf();
  const opts = list.map((m) => {
    const tag = m.id === S.me ? " (나)" : S.role === "admin" ? "" : " · 대신 입력";
    return `<option value="${esc(m.id)}">${esc(m.name)}${tag} ${"\u00b7"} ${esc(m.partName ?? partName(m.partId))}</option>`;
  });
  $("pWho").innerHTML = opts.join("");
  $("pWho").value = P.mid;
  const proxy = S.role !== "admin" && P.mid !== S.me;
  const locked = S.week.locked && S.role !== "admin";
  const note = locked ? "마감된 주차입니다 · 관리자만 수정할 수 있어요" : proxy ? "대신 입력 중 · 저장하면 입력자 이름이 남습니다" : "";
  $("pNote").hidden = !note; $("pNote").textContent = note; $("pNote").classList.toggle("proxy", proxy && !locked);
  $("pLast").disabled = $("pMon").disabled = locked;
  $("plList").innerHTML = (S.settings.places || []).map((p) => `<option value="${esc(p)}">`).join("");
  $("pRows").innerHTML = days().map((di) => rowHtml(di, locked)).join("");
  $("pRows").querySelectorAll(".dr").forEach((row) => { if (entryOf(P.mid, row.dataset.ds)) markRow(row); }); // 이미 쓴 날의 빈칸 표시
}

function rowHtml(di, locked, override) {
  const mid = P.mid;
  const today = todayStr();
  const dcls = di.sun || di.hol || di.comp ? "sun" : di.sat ? "sat" : "";
  const sub = [di.wd, di.hol || di.comp ? "휴일" : "", di.ds === today ? "오늘" : ""].filter(Boolean).join(" ");
  const dl = `<div class="dlb ${dcls}">${di.d.getDate()}일<small>${sub}</small></div>`;
  const base = `dr${di.rest ? " rest" : ""}${di.ds === today ? " tdy" : ""}`;
  if (!activeOn(mid, di.ds)) return `<div class="${base} na" data-ds="${di.ds}">${dl}<div class="band s-na">등록 전이거나 빠진 뒤의 날짜입니다</div></div>`;
  const e = override || migrateEntry(entryOf(mid, di.ds)) || (di.rest ? { status: "off" } : { status: "work", slots: ["", "", "", ""] });
  const st = e.status;
  const dis = locked ? " disabled" : "";
  const sel = `<select data-k="status" aria-label="${di.d.getDate()}일 상태"${dis}>${Object.entries(ST).map(([k, v]) => `<option value="${k}"${k === st ? " selected" : ""}>${v.label}</option>`).join("")}</select>`;
  let mid4 = "";
  if (WORKLIKE.includes(st)) {
    const s = e.slots || ["", "", "", ""];
    mid4 = SLOT_NAMES.map((n, i) => HALF(st, i)
      ? `<label class="f"><span>${n}</span><input class="half" value="반차" disabled></label>`
      : `<label class="f"><span>${n}</span><input data-k="s${i}" list="plList" value="${esc(s[i] || "")}" aria-label="${di.d.getDate()}일 ${n}" autocomplete="off"${dis}></label>`).join("");
  } else if (st === "off" && di.rest) mid4 = `<div class="band s-rest">휴무 ${"\u00b7"} 근무하면 상태를 바꾸세요</div>`;
  else mid4 = `<div class="band s-${st}">${ST[st].label}</div>`;
  const time = st === "qtr" ? `<input data-k="time" class="time" value="${esc(e.time || "")}" placeholder="반반차 시간 (필수)"${dis}>` : "";
  const memoPh = st === "official" ? "공가 사유 (필수) · 예: 예비군" : st === "subst" ? "예: 13일 웨딩박람회 대체" : "비고 (선택)";
  const showMemo = !(st === "off" && di.rest && !e.memo);
  const btns = WORKLIKE.includes(st) && !locked ? `<button type="button" data-a="prev" tabindex="-1">어제와 같게</button><button type="button" data-a="same" tabindex="-1">4칸 같게</button>` : "";
  const memo = showMemo ? `<div class="memo">${time}<input data-k="memo" class="mm" value="${esc(e.memo || "")}" placeholder="${memoPh}"${dis}>${btns}</div>` : "";
  return `<div class="${base}" data-ds="${di.ds}">${dl}${sel}${mid4}${memo}<div class="warn"></div></div>`;
}

/* ───────── 입력값 읽기 · 빈칸 표시 ───────── */
function collect(row) {
  const st = row.querySelector('[data-k="status"]').value;
  const o = { status: st };
  if (WORKLIKE.includes(st)) o.slots = [0, 1, 2, 3].map((i) => (HALF(st, i) ? "" : (row.querySelector(`[data-k="s${i}"]`)?.value || "").trim()));
  const memo = (row.querySelector('[data-k="memo"]')?.value || "").trim();
  if (memo) o.memo = memo;
  const time = (row.querySelector('[data-k="time"]')?.value || "").trim();
  if (st === "qtr" && time) o.time = time;
  return o;
}
function markRow(row) {
  const di = days().find((d) => d.ds === row.dataset.ds);
  if (!di || row.classList.contains("na")) return;
  const o = collect(row);
  const needs = [];
  // 평일만 빨간 표시 · 주말 근무도 칸이 비면 표시
  if (WORKLIKE.includes(o.status)) {
    const need = o.status === "am" ? [2, 3] : o.status === "pm" ? [0, 1] : [0, 1, 2, 3];
    need.forEach((i) => { if (!o.slots[i]) needs.push(SLOT_NAMES[i]); });
  }
  row.querySelectorAll("input[data-k^='s']").forEach((inp) => inp.classList.toggle("bad", WORKLIKE.includes(o.status) && !inp.value.trim()));
  const t = row.querySelector('[data-k="time"]'); if (t) t.classList.toggle("bad", !t.value.trim());
  const mm = row.querySelector('[data-k="memo"]'); if (mm) mm.classList.toggle("bad", o.status === "official" && !o.memo);
  let msg = needs.length ? `${needs.join("·")} 칸이 비었어요` : "";
  if (o.status === "qtr" && !o.time) msg = [msg, "반반차 시간을 넣어 주세요"].filter(Boolean).join(" · ");
  if (o.status === "official" && !o.memo) msg = "공가 사유를 비고에 넣어 주세요";
  row.querySelector(".warn").textContent = msg;
}

/* ───────── 저장 ───────── */
function setSaved(state, retry) {
  const el = $("pSaved");
  el.className = `saved ${state}`;
  el.innerHTML = state === "ing" ? "저장 중…" : state === "ok" ? "✓ 자동 저장됨" : state === "err" ? `인터넷이 끊겨 저장하지 못했어요 <button type="button" id="pRetry">다시 저장</button>` : "";
  if (state === "err") $("pRetry").onclick = retry;
}
let chain = Promise.resolve();
function saveRow(row) {
  const ds = row.dataset.ds, mid = P.mid;
  const di = days().find((d) => d.ds === ds);
  if (!di || !canEdit(mid)) return;
  let o = collect(row);
  const cur = entryOf(mid, ds);
  // 쉬는 날 기본 '휴무'에 비고도 없으면 = 입력 없음
  if (o.status === "off" && di.rest && !o.memo) o = null;
  // 아직 아무것도 안 쓴 평일 근무 줄은 저장하지 않음
  if (o && o.status === "work" && !cur && !o.memo && o.slots.every((v) => !v)) return;
  // 바뀐 게 없으면 저장 안 함
  const same = JSON.stringify(o) === JSON.stringify(cur ? (({ by, ...x }) => x)(migrateEntry(cur)) : null);
  if (same) return;
  markRow(row);
  doSave(mid, ds, o);
}
function doSave(mid, ds, o) {
  if (!navigator.onLine) { P.failed[ds] = { mid, o }; setSaved("err", retryAll); return; }
  setSaved("ing");
  chain = chain.then(async () => {
    try { await saveDay(mid, ds, o ? structuredClone(o) : null); delete P.failed[ds]; if (!Object.keys(P.failed).length) setSaved("ok"); }
    catch (e) { console.error(e); P.failed[ds] = { mid, o }; setSaved("err", retryAll); }
  });
}
function retryAll() { for (const [ds, { mid, o }] of Object.entries(P.failed)) doSave(mid, ds, o); }

/* ───────── 이벤트 ───────── */
export function bindPanel() {
  const rows = $("pRows");
  rows.addEventListener("change", (ev) => {
    const row = ev.target.closest(".dr"); if (!row) return;
    if (ev.target.dataset.k === "status") {
      // 상태가 바뀌면 줄 모양이 바뀜 → 장소·비고는 살리고 다시 그림
      const prev = collect(row);
      const di = days().find((d) => d.ds === row.dataset.ds);
      const e = { status: ev.target.value, slots: prev.slots || ["", "", "", ""], memo: prev.memo };
      const tmp = document.createElement("div");
      tmp.innerHTML = rowHtml(di, S.week.locked && S.role !== "admin", e);
      const nrow = tmp.firstElementChild;
      row.replaceWith(nrow);
      markRow(nrow);
      saveRow(nrow);
      (nrow.querySelector("input[data-k^='s']:not([disabled])") || nrow.querySelector('[data-k="memo"]') || nrow.querySelector("select"))?.focus();
      return;
    }
    markRow(row);
    saveRow(row);
  });
  rows.addEventListener("input", (ev) => { const row = ev.target.closest(".dr"); if (row && ev.target.classList.contains("bad")) markRow(row); });
  rows.addEventListener("click", async (ev) => {
    const b = ev.target.closest("button[data-a]"); if (!b) return;
    const row = b.closest(".dr");
    if (b.dataset.a === "same") {
      const ins = [...row.querySelectorAll("input[data-k^='s']:not([disabled])")];
      const v = ins.map((i) => i.value.trim()).find(Boolean);
      if (!v) return toast("첫 칸을 먼저 입력하세요");
      ins.forEach((i) => (i.value = v));
      markRow(row); saveRow(row); return;
    }
    if (b.dataset.a === "prev") {
      const found = await prevWorkDay(P.mid, row.dataset.ds);
      if (!found) return toast("최근 7일 안에 복사할 근무 일정이 없습니다");
      const { pd, src } = found;
      const sel = row.querySelector('[data-k="status"]');
      if (sel.value !== "work") { sel.value = "work"; sel.dispatchEvent(new Event("change", { bubbles: true })); }
      const r2 = $("pRows").querySelector(`[data-ds="${row.dataset.ds}"]`);
      (src.slots || []).forEach((v, i) => { const inp = r2.querySelector(`[data-k="s${i}"]`); if (inp) inp.value = v === "반차" ? "" : v || ""; });
      // N3: 비고는 비어 있을 때만 · 근무일 비고만 (반차 사유는 가져오지 않음)
      const mm = r2.querySelector('[data-k="memo"]');
      if (mm && !mm.value.trim() && src.status === "work" && src.memo) mm.value = src.memo;
      markRow(r2); saveRow(r2);
      toast(`${pd.getMonth() + 1}/${pd.getDate()}(${WD[pd.getDay()]}) 일정을 가져왔습니다`);
    }
  });
  $("pWho").onchange = (ev) => { if (document.activeElement) document.activeElement.blur(); P.mid = ev.target.value; drawAll(); };
  $("wPanel").addEventListener("click", (ev) => { if (ev.target.closest("[data-pclose]")) closePanel(); });
  document.addEventListener("keydown", (ev) => { if (ev.key === "Escape" && P.open && !document.querySelector(".modal:not([hidden])")) { ev.preventDefault(); closePanel(); } });
  $("pLast").onclick = async () => { const n = await copyLastWeek(P.mid); if (n) { toast(`${n}일 복사했습니다`); setSaved("ok"); setTimeout(() => refreshPanel(true), 150); } };
  $("pMon").onclick = async () => {
    const ds = days();
    const mon = migrateEntry(entryOf(P.mid, ds[0].ds));
    if (!mon || !WORKLIKE.includes(mon.status) || !(mon.slots || []).some(Boolean)) return toast("월요일 근무 일정을 먼저 입력하세요");
    const add = {};
    for (const di of ds.slice(1, 5)) {
      if (di.rest || !activeOn(P.mid, di.ds) || entryOf(P.mid, di.ds)) continue;
      add[di.ds] = { status: "work", slots: mon.slots.map((v, i) => (HALF(mon.status, i) ? "" : v)) };
    }
    const n = Object.keys(add).length;
    if (!n) return toast("채울 빈 평일이 없습니다 (이미 입력된 날은 그대로 둡니다)");
    if (!confirm(`월요일 장소 4칸을 빈 평일 ${n}일에 넣을까요?`)) return;
    try { setSaved("ing"); await saveDays(P.mid, add); setSaved("ok"); toast(`${n}일 채웠습니다`); setTimeout(() => refreshPanel(true), 150); }
    catch (e) { console.error(e); setSaved("err", () => $("pMon").click()); }
  };
}
