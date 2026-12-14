// 관리자 화면 — 구성원 · 파트 · 휴일 · 대체휴무 · 주차 관리
import { S, esc, toast, partName, sortMembers, rosterNow, render, loadBase, reloadCredits, balance } from "./app.js";
import { DELETE } from "../../shared/store.js";
import { WD, parse, weekId, weekLabel } from "./date.js";

const $ = (id) => document.getElementById(id);
let tab = "members";
const STATUS = { active: "재직", leave: "휴직", out: "전출·퇴사" };
const fmtAmt = (n) => (Number.isInteger(n) ? String(n) : Number(n).toFixed(1));

export function openAdmin() {
  $("mAdmin").hidden = false;
  $("aTabs").onclick = (ev) => { const b = ev.target.closest("button"); if (!b) return; tab = b.dataset.t; draw(); };
  draw();
}

async function refresh() { await loadBase(); draw(); render(); }
const saveParts = (parts) => S.store.set("settings/main", { parts });

function draw() {
  [...$("aTabs").children].forEach((b) => b.classList.toggle("on", b.dataset.t === tab));
  ({ members, parts, holidays, credits, week })[tab]();
}

/* ── 구성원 ── */
function members() {
  const list = sortMembers(S.members);
  const partOpts = (sel) => S.settings.parts.map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  $("aBody").innerHTML = `
  <table class="atbl"><thead><tr><th>순서</th><th>이름</th><th>파트</th><th>상태</th><th>PIN</th><th></th></tr></thead><tbody>
  ${list.map((m) => {
    const pin = (m.failCount || 0) >= 5 ? `<span class="tag red">잠김</span>` : !m.pinHash || m.pinTemp ? `<span class="tag">임시 0000</span>` : `<span class="tag blue">설정됨</span>`;
    return `<tr data-id="${m.id}">
      <td><input class="num" type="number" data-f="order" value="${m.order ?? 0}"></td>
      <td><input data-f="name" value="${esc(m.name)}"></td>
      <td><select data-f="partId">${partOpts(m.partId)}</select></td>
      <td><select data-f="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${(m.status ?? "active") === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
      <td>${pin}</td>
      <td style="white-space:nowrap"><button class="btn sm" data-a="pin">PIN 초기화</button> <button class="btn sm danger" data-a="del">삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="6" class="muted" style="padding:16px">아직 없습니다. 아래에서 추가하세요.</td></tr>`}
  </tbody></table>
  <div class="arow"><input id="nName" placeholder="이름"><select id="nPart">${partOpts()}</select><button class="btn pri" id="nAdd">＋ 추가</button></div>
  <div class="lbl">붙여넣기로 한꺼번에 등록 (한 줄에 "파트, 이름" · 없는 파트는 자동 생성)</div>
  <textarea id="bulk" rows="4" placeholder="파트장, 홍길동&#10;혼수, 김철수&#10;혼수, 이영희"></textarea>
  <div class="arow"><button class="btn" id="bulkAdd">일괄 등록</button></div>
  <div class="hint">· 순서·이름·파트·상태는 바꾸면 바로 저장됩니다. 상태를 휴직/전출로 바꾸면 명단에서 빠지고 지난 기록은 남습니다.<br>
  · 이미 입력이 시작된 주차는 그 주 명단이 고정됩니다. 이번 주에 바로 반영하려면 [주차 관리] 탭의 "명단 다시 반영"을 누르세요.<br>
  · PIN 초기화 → 임시 PIN 0000 으로 바뀌고, 본인이 처음 들어올 때 새 PIN을 정하게 됩니다.</div>`;

  $("aBody").onchange = async (ev) => {
    const el = ev.target.closest("[data-f]"); const tr = ev.target.closest("tr[data-id]");
    if (!el || !tr) return;
    const v = el.dataset.f === "order" ? Number(el.value) : el.value.trim();
    if (el.dataset.f === "name" && !v) return toast("이름을 비울 수 없어요");
    await S.store.set(`members/${tr.dataset.id}`, { [el.dataset.f]: v });
    toast("저장했습니다"); refresh();
  };
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    const tr = b.closest("tr[data-id]");
    if (b.dataset.a === "pin") {
      const m = S.members.find((x) => x.id === tr.dataset.id);
      if (!confirm(`${m.name} 님의 PIN을 0000으로 초기화할까요?`)) return;
      await S.store.set(`members/${m.id}`, { pinHash: DELETE, pinTemp: true, failCount: 0 });
      toast("초기화했습니다 · 임시 PIN 0000"); refresh();
    }
    if (b.dataset.a === "del") {
      const m = S.members.find((x) => x.id === tr.dataset.id);
      if (!confirm(`${m.name} 님을 삭제할까요?\n(보통은 상태를 '전출·퇴사'로 바꾸는 걸 권장합니다. 지난 주차 기록은 남습니다)`)) return;
      await S.store.del(`members/${m.id}`); refresh();
    }
    if (b.id === "nAdd") {
      const name = $("nName").value.trim(); if (!name) return toast("이름을 입력하세요");
      if (!S.settings.parts.length) return toast("파트를 먼저 만드세요");
      const partId = $("nPart").value;
      const order = Math.max(0, ...S.members.filter((m) => m.partId === partId).map((m) => m.order || 0)) + 1;
      await S.store.set(`members/${S.store.newId()}`, { name, partId, order, status: "active", pinTemp: true, failCount: 0 });
      toast(`${name} 추가`); refresh();
    }
    if (b.id === "bulkAdd") {
      const lines = $("bulk").value.split(/\n/).map((l) => l.split(/[,\t]/).map((x) => x.trim())).filter((x) => x[0] && x[1]);
      if (!lines.length) return toast("\"파트, 이름\" 형식으로 입력하세요");
      const parts = [...S.settings.parts];
      for (const [pn] of lines) if (!parts.some((p) => p.name === pn)) parts.push({ id: S.store.newId(), name: pn, order: parts.length + 1 });
      await saveParts(parts);
      const cnt = {};
      for (const [pn, name] of lines) {
        const pid = parts.find((p) => p.name === pn).id;
        cnt[pid] = (cnt[pid] ?? Math.max(0, ...S.members.filter((m) => m.partId === pid).map((m) => m.order || 0))) + 1;
        await S.store.set(`members/${S.store.newId()}`, { name, partId: pid, order: cnt[pid], status: "active", pinTemp: true, failCount: 0 });
      }
      toast(`${lines.length}명 등록`); refresh();
    }
  };
}

/* ── 파트 ── */
function parts() {
  const ps = [...S.settings.parts].sort((a, b) => a.order - b.order);
  $("aBody").innerHTML = `
  <table class="atbl"><thead><tr><th>순서</th><th>파트명</th><th>인원</th><th></th></tr></thead><tbody>
  ${ps.map((p, i) => `<tr data-id="${p.id}"><td style="white-space:nowrap"><button class="btn sm" data-a="up" ${i ? "" : "disabled"}>▲</button> <button class="btn sm" data-a="down" ${i < ps.length - 1 ? "" : "disabled"}>▼</button></td>
    <td><input data-f="name" value="${esc(p.name)}"></td><td>${S.members.filter((m) => m.partId === p.id && (m.status ?? "active") === "active").length}명</td>
    <td><button class="btn sm danger" data-a="del">삭제</button></td></tr>`).join("")}
  </tbody></table>
  <div class="arow"><input id="pName" placeholder="새 파트명"><button class="btn pri" id="pAdd">＋ 파트 추가</button></div>
  <div class="hint">표와 출력 이미지에 나오는 순서가 이 순서입니다. 사원이 남아 있는 파트는 삭제할 수 없습니다.</div>`;
  $("aBody").onchange = async (ev) => {
    const tr = ev.target.closest("tr[data-id]"); if (!tr) return;
    const v = ev.target.value.trim(); if (!v) return;
    await saveParts(ps.map((p) => (p.id === tr.dataset.id ? { ...p, name: v } : p))); refresh();
  };
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    const tr = b.closest("tr[data-id]");
    if (b.id === "pAdd") {
      const name = $("pName").value.trim(); if (!name) return;
      await saveParts([...ps, { id: S.store.newId(), name, order: ps.length + 1 }]); return refresh();
    }
    const i = ps.findIndex((p) => p.id === tr?.dataset.id); if (i < 0) return;
    if (b.dataset.a === "del") {
      if (S.members.some((m) => m.partId === ps[i].id)) return toast("이 파트에 사원이 있습니다 · 먼저 옮기세요");
      ps.splice(i, 1);
    } else {
      const j = b.dataset.a === "up" ? i - 1 : i + 1;
      [ps[i], ps[j]] = [ps[j], ps[i]];
    }
    await saveParts(ps.map((p, k) => ({ ...p, order: k + 1 }))); refresh();
  };
}

/* ── 휴일 ── */
function holidays() {
  const y = S.monday.getFullYear();
  const pub = Object.entries(S.holidays).filter(([d]) => d.startsWith(`${y}-`) || d.startsWith(`${y + 1}-`));
  const comp = Object.entries(S.settings.companyHolidays || {}).sort();
  const row = (d, n) => { const x = parse(d); return `${d.slice(0, 4)}.${d.slice(5, 7)}.${d.slice(8)} (${WD[x.getDay()]}) · ${esc(n)}`; };
  $("aBody").innerHTML = `
  <div class="lbl">회사 휴무일 (직접 추가)</div>
  ${comp.map(([d, n]) => `<div class="arow"><span style="flex:1">${row(d, n)}</span><button class="btn sm danger" data-del="${d}">삭제</button></div>`).join("") || `<p class="muted">없음</p>`}
  <div class="arow"><input type="date" id="hDate"><input id="hName" placeholder="이름 (예: 창립기념일)"><button class="btn pri" id="hAdd">＋ 추가</button></div>
  <div class="lbl">대한민국 공휴일 (${y}–${y + 1}, 자동)</div>
  <div class="hint">공휴일은 GitHub가 매월 1일 공공데이터포털에서 자동으로 받아옵니다. 임시공휴일이 갑자기 지정되면 GitHub 저장소 → Actions → "공휴일 자동 갱신" → Run workflow 를 누르면 바로 반영됩니다.</div>
  <div style="columns:2;font-size:13px;line-height:1.9">${pub.map(([d, n]) => `<div>${row(d, n)}</div>`).join("")}</div>`;
  $("aBody").onchange = null;
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.id === "hAdd") {
      const d = $("hDate").value, n = $("hName").value.trim() || "회사 휴무";
      if (!d) return toast("날짜를 고르세요");
      await S.store.set("settings/main", { companyHolidays: { [d]: n } }); return refresh();
    }
    if (b.dataset.del) { await S.store.set("settings/main", { companyHolidays: { [b.dataset.del]: DELETE } }); refresh(); }
  };
}

/* ── 대체휴무 ── */
function credits() {
  const mem = sortMembers(S.members);
  const name = (id) => S.members.find((m) => m.id === id)?.name ?? "(삭제됨)";
  const list = [...S.credits].sort((a, b) => b.date.localeCompare(a.date));
  $("aBody").innerHTML = `
  <div class="lbl">사원별 남은 대체휴무</div>
  <div style="display:flex;flex-wrap:wrap;gap:6px">${mem.map((m) => `<span class="tag ${balance(m.id) ? "blue" : ""}">${esc(m.name)} ${fmtAmt(balance(m.id))}일</span>`).join("")}</div>
  <div class="lbl">적립 내역 (휴일근무 입력 시 자동 적립)</div>
  <table class="atbl"><thead><tr><th>사원</th><th>근무일</th><th>내용</th><th>일수</th><th>사용</th><th></th></tr></thead><tbody>
  ${list.map((c) => `<tr data-id="${c.id}"><td>${esc(name(c.memberId))}</td><td>${c.date}${c.advance ? " (쉰 날)" : ""}</td><td>${esc(c.event || (c.advance ? "나중에 근무 예정" : ""))}</td><td>${fmtAmt(Number(c.amount))}</td>
    <td>${c.advance ? (c.settledBy ? `<span class="tag">선사용 · ${c.settledDate} 근무로 정산</span>` : `<span class="tag red">선사용 · 근무 대기</span>`) : c.usedOn ? `<span class="tag">${c.usedOn} 사용</span>` : `<span class="tag blue">미사용</span>`}</td>
    <td><button class="btn sm danger" data-a="del">삭제</button></td></tr>`).join("") || `<tr><td colspan="6" class="muted" style="padding:12px">없음</td></tr>`}
  </tbody></table>
  <div class="lbl">수동 적립 (앱 쓰기 전 이미 쌓인 대체휴무 등)</div>
  <div class="arow"><select id="cMem">${mem.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join("")}</select>
    <input type="date" id="cDate"><input id="cEvent" placeholder="내용 (예: 13일 웨딩박람회)"><select id="cAmt" style="max-width:90px"><option value="1">1일</option><option value="0.5">0.5일</option></select>
    <button class="btn pri" id="cAdd">＋ 적립</button></div>`;
  $("aBody").onchange = null;
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.id === "cAdd") {
      const memberId = $("cMem").value, date = $("cDate").value;
      if (!memberId || !date) return toast("사원과 날짜를 고르세요");
      await S.store.set(`credits/${memberId}_${date}`, { memberId, date, event: $("cEvent").value.trim() || "수동 적립", amount: Number($("cAmt").value), manual: true });
      await reloadCredits(); draw(); render(); return;
    }
    if (b.dataset.a === "del") {
      const c = S.credits.find((x) => x.id === b.closest("tr").dataset.id);
      if (!confirm(`${name(c.memberId)} ${c.date} 적립을 삭제할까요?${c.usedOn ? "\n(이미 사용된 적립입니다. 사용한 날의 대체휴무는 그대로 남습니다)" : ""}`)) return;
      await S.store.del(`credits/${c.id}`); await reloadCredits(); draw(); render();
    }
  };
}

/* ── 주차 관리 ── */
function week() {
  const w = S.week;
  const r = w.roster?.length ? w.roster : null;
  $("aBody").innerHTML = `
  <div class="lbl">${weekLabel(S.monday)} · ${weekId(S.monday)}</div>
  <div class="arow"><span style="flex:1">마감 상태: <b>${w.locked ? "🔒 마감됨 (사원 수정 불가)" : "열림"}</b></span>
    <button class="btn ${w.locked ? "" : "pri"}" id="wLock">${w.locked ? "마감 해제" : "이번 주 마감"}</button></div>
  <div class="arow"><span style="flex:1">이 주 명단: ${r ? `${r.length}명 고정됨 (${r.map((m) => esc(m.name)).join(", ")})` : "아직 고정 전 (현재 명단 사용 중)"}</span>
    <button class="btn" id="wRoster">명단 다시 반영</button></div>
  <div class="hint">· 명단은 그 주에 처음 입력할 때 자동으로 고정됩니다. 그래서 나중에 파트를 옮기거나 사원이 바뀌어도 지난 주 표는 그대로 남습니다.<br>
  · 이번 주에 구성원 변경을 바로 반영하려면 "명단 다시 반영"을 누르세요. 입력한 일정은 지워지지 않습니다.</div>
  <div class="lbl">비밀번호 관리</div>
  <div class="hint">· <b>팀 비번 변경</b>: Firebase 콘솔 → Authentication → 사용자 → 팀 계정 → 비밀번호 재설정<br>
  · <b>관리자 비번 분실</b>: 로그인 화면 → 관리자 로그인 → "비밀번호를 잊었어요"<br>
  · <b>사원 PIN 분실·잠김</b>: [구성원] 탭 → PIN 초기화</div>`;
  $("aBody").onchange = null;
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    const wid = weekId(S.monday);
    if (b.id === "wLock") { await S.store.set(`weeks/${wid}`, { locked: !w.locked }); toast(w.locked ? "마감 해제" : "마감했습니다"); setTimeout(draw, 300); }
    if (b.id === "wRoster") {
      if (!confirm("이번 주 명단을 현재 구성원으로 다시 반영할까요?")) return;
      await S.store.set(`weeks/${wid}`, { roster: rosterNow() }); toast("반영했습니다"); setTimeout(draw, 300);
    }
  };
}
