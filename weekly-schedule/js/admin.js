// 관리자 화면 — 구성원 · 파트 · 휴일 · 대체휴무 · 주차 관리
import { S, esc, toast, partName, sortMembers, rosterNow, render, loadBase, pinHash } from "./app.js";
import { DELETE } from "../../shared/store.js";
import { pruneFutureInv } from "./inventory.js";
import { WD, parse, weekId, weekLabel, fmt, addDays } from "./date.js";
const today = () => fmt(new Date());
// leftAt = 빠지는 날(그날부터 안 보임) = 마지막 근무일 다음 날
const nextDay = (ds) => fmt(addDays(parse(ds), 1));
const prevDay = (ds) => fmt(addDays(parse(ds), -1));

// 1회용 임시 PIN: 0000 같은 공용 번호 대신 사람마다 무작위 4자리 (관리자만 한 번 보고 본인에게 전달)
async function issuePin(id) {
  let pin;
  do { pin = String(1000 + Math.floor(Math.random() * 9000)); } while (/^(\d)\1{3}$/.test(pin));
  return { pin, data: { pinHash: await pinHash(id, pin), pinTemp: true, failCount: 0, lockUntil: DELETE } };
}
const showPins = (rows) => alert(`임시 PIN (이 창을 닫으면 다시 볼 수 없습니다)\n\n${rows.map(([n, p]) => `${n} : ${p}`).join("\n")}\n\n본인에게 알려주세요. 처음 들어올 때 새 PIN으로 바꾸게 됩니다.`);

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
  ({ members, parts, holidays, week })[tab]();
}

/* ── 구성원 ── */
function members() {
  const list = sortMembers(S.members);
  const partOpts = (sel) => S.settings.parts.map((p) => `<option value="${p.id}" ${p.id === sel ? "selected" : ""}>${esc(p.name)}</option>`).join("");
  $("aBody").innerHTML = `
  <table class="atbl"><thead><tr><th>순서</th><th>이름</th><th>파트</th><th>상태</th><th>입사일</th><th>마지막 근무일</th><th>PIN</th><th></th></tr></thead><tbody>
  ${list.map((m) => {
    const pin = (m.lockUntil || 0) > Date.now() ? `<span class="tag red">잠김(5분)</span>` : !m.pinHash ? `<span class="tag red">0000 · 재발급 권장</span>` : m.pinTemp ? `<span class="tag">임시 PIN 발급됨</span>` : `<span class="tag blue">설정됨</span>`;
    return `<tr data-id="${m.id}">
      <td><input class="num" type="number" data-f="order" value="${m.order ?? 0}"></td>
      <td><input data-f="name" value="${esc(m.name)}"></td>
      <td><select data-f="partId">${partOpts(m.partId)}</select></td>
      <td><select data-f="status">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}" ${(m.status ?? "active") === k ? "selected" : ""}>${v}</option>`).join("")}</select></td>
      <td><input type="date" class="dt" data-f="joinedAt" value="${m.joinedAt || ""}" title="이 날부터 주간 일정에 나옵니다 (비우면 처음부터)"></td>
      <td>${(m.status ?? "active") === "active" ? `<span class="muted">재직</span>` : `<input type="date" class="dt" data-f="lastDay" value="${m.leftAt ? prevDay(m.leftAt) : ""}" title="이 날까지 주간 일정에 보이고 다음 날부터 빠집니다">`}</td>
      <td>${pin}</td>
      <td style="white-space:nowrap"><button class="btn sm" data-a="pin">PIN 재발급</button> <button class="btn sm danger" data-a="del">삭제</button></td></tr>`;
  }).join("") || `<tr><td colspan="8" class="muted" style="padding:16px">아직 없습니다. 아래에서 추가하세요.</td></tr>`}
  </tbody></table>
  <div class="arow"><input id="nName" placeholder="이름"><select id="nPart">${partOpts()}</select><button class="btn pri" id="nAdd">＋ 추가</button></div>
  <div class="lbl">붙여넣기로 한꺼번에 등록 (한 줄에 "파트, 이름" · 없는 파트는 자동 생성)</div>
  <textarea id="bulk" rows="4" placeholder="파트장, 홍길동&#10;혼수, 김철수&#10;혼수, 이영희"></textarea>
  <div class="arow"><button class="btn" id="bulkAdd">일괄 등록</button></div>
  <div class="hint">· 순서·이름·파트·상태는 바꾸면 바로 저장됩니다.<br>
  · <b>입사일</b>: 이 날부터 주간 일정에 나옵니다. 추가한 날로 자동 기록되며, 지난 날짜로 바꾸면 소급 입력할 수 있습니다.<br>
  · <b>마지막 근무일</b>: 상태를 휴직·전출로 바꾸면 오늘로 기록됩니다. 그날까지는 표에 보이고 다음 날부터 빠집니다. 날짜가 다르면 바로 고치세요. 지난 기록은 지워지지 않습니다.<br>
  · 이미 입력이 시작된 주차는 그 주 명단이 고정됩니다. 이번 주에 바로 반영하려면 [주차 관리] 탭의 "명단 다시 반영"을 누르세요.<br>
  · PIN 재발급 → 사람마다 다른 임시 PIN(4자리)이 한 번 표시됩니다. 본인에게 알려주면 처음 들어올 때 새 PIN으로 바꿉니다.<br>
  · PIN은 다른 사람 이름으로 잘못 들어가는 실수를 막는 장치이며, 보안 장치는 아닙니다. "0000 · 재발급 권장"인 사람은 재발급해 주세요.</div>`;

  $("aBody").onchange = async (ev) => {
    const el = ev.target.closest("[data-f]"); const tr = ev.target.closest("tr[data-id]");
    if (!el || !tr) return;
    const f = el.dataset.f;
    const v = f === "order" ? Number(el.value) : el.value.trim();
    if (f === "name" && !v) return toast("이름을 비울 수 없어요");
    let patch = { [f]: v };
    const cur = S.members.find((m) => m.id === tr.dataset.id);
    if (f === "joinedAt") patch = { joinedAt: v || DELETE };
    if (f === "lastDay") { if (!v) return toast("마지막 근무일을 비울 수 없어요"); patch = { leftAt: nextDay(v) }; }
    // 휴직·전출로 바꾸면 마지막 근무일 = 오늘(그날까지 보임) · 복귀하면 기록 지움
    if (f === "status") {
      if (v !== "active" && (cur?.status ?? "active") === "active") patch.leftAt = nextDay(today());
      if (v === "active") patch.leftAt = DELETE;
    }
    await S.store.set(`members/${tr.dataset.id}`, patch);
    if ((f === "status" && v !== "active") || f === "lastDay") await pruneFutureInv(tr.dataset.id); // 재고조사 반장: 아직 안 한 달만 정리
    toast(f === "status" && v !== "active" ? "저장했습니다 · 마지막 근무일이 오늘로 기록됐어요 (다르면 고치세요)" : "저장했습니다"); refresh();
  };
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    const tr = b.closest("tr[data-id]");
    if (b.dataset.a === "pin") {
      const m = S.members.find((x) => x.id === tr.dataset.id);
      if (!confirm(`${m.name} 님의 PIN을 새로 발급할까요?\n(지금 PIN은 더 이상 쓸 수 없습니다)`)) return;
      const { pin, data } = await issuePin(m.id);
      await S.store.set(`members/${m.id}`, data);
      showPins([[m.name, pin]]); refresh();
    }
    if (b.dataset.a === "del") {
      const m = S.members.find((x) => x.id === tr.dataset.id);
      if (!confirm(`${m.name} 님을 삭제할까요?\n(보통은 상태를 '전출·퇴사'로 바꾸는 걸 권장합니다. 지난 주차 기록은 남습니다)`)) return;
      // 삭제해도 지난 일정은 남도록 이름·파트·빠진 날을 남겨 둠
      const leftAt = (m.status ?? "active") === "active" ? nextDay(today()) : m.leftAt || nextDay(today()); // 마지막 근무일 = 오늘
      await S.store.set("settings/main", { left: { [m.id]: { name: m.name, partId: m.partId, leftAt } } });
      await S.store.del(`members/${m.id}`); await pruneFutureInv(m.id); refresh();
    }
    if (b.id === "nAdd") {
      const name = $("nName").value.trim(); if (!name) return toast("이름을 입력하세요");
      if (!S.settings.parts.length) return toast("파트를 먼저 만드세요");
      const partId = $("nPart").value;
      const order = Math.max(0, ...S.members.filter((m) => m.partId === partId).map((m) => m.order || 0)) + 1;
      const id = S.store.newId();
      const { pin, data } = await issuePin(id);
      await S.store.set(`members/${id}`, { name, partId, order, status: "active", joinedAt: today(), ...data });
      showPins([[name, pin]]); refresh();
    }
    if (b.id === "bulkAdd") {
      const lines = $("bulk").value.split(/\n/).map((l) => l.split(/[,\t]/).map((x) => x.trim())).filter((x) => x[0] && x[1]);
      if (!lines.length) return toast("\"파트, 이름\" 형식으로 입력하세요");
      const parts = [...S.settings.parts];
      for (const [pn] of lines) if (!parts.some((p) => p.name === pn)) parts.push({ id: S.store.newId(), name: pn, order: parts.length + 1 });
      await saveParts(parts);
      const cnt = {}, pins = [];
      for (const [pn, name] of lines) {
        const pid = parts.find((p) => p.name === pn).id;
        cnt[pid] = (cnt[pid] ?? Math.max(0, ...S.members.filter((m) => m.partId === pid).map((m) => m.order || 0))) + 1;
        const id = S.store.newId();
        const { pin, data } = await issuePin(id);
        await S.store.set(`members/${id}`, { name, partId: pid, order: cnt[pid], status: "active", joinedAt: today(), ...data });
        pins.push([name, pin]);
      }
      showPins(pins); refresh();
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
  <div class="hint">표와 출력 이미지에 나오는 순서가 이 순서입니다. 사원이 남아 있는 파트는 삭제할 수 없습니다.</div>
  <h4 class="asub">📍 장소 자동완성 목록 <span class="muted">${(S.settings.places || []).length}개</span></h4>
  <div class="hint" style="margin-top:0">일정을 입력할 때 추천으로 뜨는 장소입니다. 잘못 입력돼 쌓인 장소는 ✕로 지우세요. (이미 입력된 일정은 그대로)</div>
  <div class="plchips">${(S.settings.places || []).map((p) => `<span class="plc">${esc(p)}<button data-pl="${esc(p)}" title="목록에서 지우기">✕</button></span>`).join("") || `<span class="muted">비어 있습니다</span>`}</div>`;
  $("aBody").onchange = async (ev) => {
    const tr = ev.target.closest("tr[data-id]"); if (!tr) return;
    const v = ev.target.value.trim(); if (!v) return;
    await saveParts(ps.map((p) => (p.id === tr.dataset.id ? { ...p, name: v } : p))); refresh();
  };
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.dataset.pl != null) {
      const v = b.dataset.pl;
      await S.store.set("settings/main", { places: (S.settings.places || []).filter((x) => x !== v) });
      S.settings.places = (S.settings.places || []).filter((x) => x !== v);
      toast(`"${v}" 을(를) 목록에서 지웠습니다`); return refresh();
    }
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

// 전체 데이터를 JSON 파일로 내려받기 (PIN 정보는 제외)
async function backup() {
  const [settings, members, credits, weeks, inventory] = await Promise.all([S.store.get("settings/main"), S.store.list("members"), S.store.list("credits"), S.store.list("weeks"), S.store.list("inventory")]);
  const clean = members.map(({ pinHash: _h, ...m }) => m);
  const blob = new Blob([JSON.stringify({ exportedAt: new Date().toISOString(), settings, members: clean, credits, weeks, inventory }, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `주간일정_백업_${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
}

// 옛 대체휴무 장부(기능 삭제 전 기록) · 읽기 전용 요약
async function oldCredits() {
  const list = await S.store.list("credits").catch(() => []);
  if (!list.length) return "";
  const by = {};
  for (const c of list) {
    const r = (by[c.memberId] ||= { earn: 0, used: 0, adv: 0, last: "" });
    if (c.advance) { if (!c.settledBy) r.adv += Number(c.amount || 1); }
    else { r.earn += Number(c.amount || 0); if (c.usedOn) r.used += Number(c.amount || 0); }
    if ((c.date || "") > r.last) r.last = c.date;
  }
  const name = (id) => S.members.find((m) => m.id === id)?.name || S.settings.left?.[id]?.name || "(삭제된 사원)";
  const n = (x) => (Number.isInteger(x) ? x : x.toFixed(1));
  const rows = Object.entries(by).map(([id, r]) => ({ id, ...r, bal: r.earn - r.used - r.adv })).sort((a, b) => b.bal - a.bal);
  return `<h4 class="asub">🗂 옛 대체휴무 장부 <span class="muted">읽기 전용 · 기능 삭제 전 기록</span></h4>
  <table class="atbl"><thead><tr><th>이름</th><th>적립</th><th>사용</th><th>먼저 쉼(미정산)</th><th>남은 일수</th><th>마지막 기록</th></tr></thead><tbody>
  ${rows.map((r) => `<tr><td>${esc(name(r.id))}</td><td>${n(r.earn)}</td><td>${n(r.used)}</td><td>${n(r.adv)}</td><td><b style="color:${r.bal < 0 ? "#c03030" : r.bal > 0 ? "#1f5fa8" : "inherit"}">${n(r.bal)}</b></td><td>${esc(r.last || "")}</td></tr>`).join("")}
  </tbody></table>
  <div class="hint">대체휴무 자동 계산은 없어졌습니다. 이 표는 그 전에 쌓인 기록을 보여 주기만 합니다. 남은 일수를 다른 곳에 옮겨 적은 뒤 정리하세요.</div>`;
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
  <div class="hint">· 이번 주와 앞으로의 주차는 항상 현재 구성원 기준으로 보입니다 (새로 등록한 사원도 바로 입력 가능).<br>
  · 지난 주차는 그 주의 명단 그대로 남습니다. 지난 주차 명단을 지금 구성원으로 바꾸려면 "명단 다시 반영"을 누르세요.</div>
  <div class="lbl">백업</div>
  <div class="arow"><button class="btn" id="wBackup">⬇ 전체 백업 (JSON)</button><span class="muted">구성원·모든 주차 일정·재고조사 반장·옛 대체휴무 기록 · 한 달에 한 번 정도 받아두세요</span></div>
  <div class="lbl">비밀번호 관리</div>
  <div class="hint">· <b>팀 비번 변경</b>: Firebase 콘솔 → Authentication → 사용자 → 팀 계정 → 비밀번호 재설정<br>
  · <b>관리자 비번 분실</b>: 로그인 화면 → 관리자 로그인 → "비밀번호를 잊었어요"<br>
  · <b>사원 PIN 분실·잠김</b>: [구성원] 탭 → PIN 재발급 (5번 틀리면 5분 뒤 자동으로 풀림)</div>`;
  $("aBody").onchange = null;
  // 옛 대체휴무 장부가 남아 있으면 맨 아래에 읽기 전용으로
  oldCredits().then((h) => { if (h && tab === "week") $("aBody").insertAdjacentHTML("beforeend", h); }).catch(() => {});
  $("aBody").onclick = async (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    const wid = weekId(S.monday);
    if (b.id === "wBackup") { try { await backup(); toast("백업 파일을 내려받았습니다"); } catch (e) { toast("백업 실패: " + (e.code || e.message)); } return; }
    if (b.id === "wLock") { await S.store.set(`weeks/${wid}`, { locked: !w.locked }); toast(w.locked ? "마감 해제" : "마감했습니다"); setTimeout(draw, 300); }
    if (b.id === "wRoster") {
      if (!confirm("이번 주 명단을 현재 구성원으로 다시 반영할까요?")) return;
      await S.store.set(`weeks/${wid}`, { roster: rosterNow() }); toast("반영했습니다"); setTimeout(draw, 300);
    }
  };
}
