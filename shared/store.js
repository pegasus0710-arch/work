// 업무 앱 공용 저장소 래퍼
// 데이터 경로: Firestore  apps/{앱이름}/...   (앱마다 칸이 나뉘어 서로 섞이지 않음)
// 데모 모드: 같은 API를 localStorage 로 흉내냄
import { firebaseConfig, TEAM_EMAIL, ADMIN_EMAIL, DEMO_MODE } from "./firebase-config.js";

export const DELETE = Symbol("delete");
const V = "10.12.2";
const SAVE_TIMEOUT = 15000; // 서버 응답을 이 시간 넘게 못 받으면 실패로 안내

export async function createStore(app) {
  return DEMO_MODE ? localStore(app) : await firebaseStore(app);
}

const withTimeout = (p) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error("응답이 늦습니다 · 연결되면 저장될 수 있으니 잠시 뒤 새로고침해 확인하세요"), { code: "timeout" })), SAVE_TIMEOUT))]);
const requireOnline = () => { if (!navigator.onLine) throw Object.assign(new Error("인터넷에 연결돼 있지 않습니다"), { code: "offline" }); };

/* ───────────── Firebase ───────────── */
async function firebaseStore(app) {
  const base = `https://www.gstatic.com/firebasejs/${V}`;
  const { initializeApp } = await import(`${base}/firebase-app.js`);
  const A = await import(`${base}/firebase-auth.js`);
  const F = await import(`${base}/firebase-firestore.js`);
  const fb = initializeApp(firebaseConfig);
  const auth = A.getAuth(fb);
  const db = F.getFirestore(fb);
  const ref = (p) => F.doc(db, "apps", app, ...p.split("/"));
  const col = (p) => F.collection(db, "apps", app, ...p.split("/"));
  const conv = (v) => {
    if (v === DELETE) return F.deleteField();
    if (v && typeof v === "object" && !Array.isArray(v)) { const o = {}; for (const k in v) o[k] = conv(v[k]); return o; }
    return v;
  };
  const roleOf = (u) => (!u ? null : u.email === ADMIN_EMAIL ? "admin" : u.email === TEAM_EMAIL ? "team" : null);
  // remember=false 이면 브라우저(탭)를 닫을 때 로그아웃 (공용 PC용)
  const signIn = async (email, pw, remember = true) => {
    await A.setPersistence(auth, remember ? A.browserLocalPersistence : A.browserSessionPersistence);
    return A.signInWithEmailAndPassword(auth, email, pw);
  };
  return {
    demo: false,
    onAuth: (cb) => A.onAuthStateChanged(auth, (u) => cb(roleOf(u))),
    signInTeam: (pw, remember) => signIn(TEAM_EMAIL, pw, remember),
    signInAdmin: (email, pw, remember) => signIn(email, pw, remember),
    resetAdminPassword: (email) => A.sendPasswordResetEmail(auth, email || ADMIN_EMAIL),
    signOut: () => A.signOut(auth),
    async get(p) { const s = await F.getDoc(ref(p)); return s.exists() ? s.data() : null; },
    async set(p, data, merge = true) { requireOnline(); await withTimeout(F.setDoc(ref(p), conv(data), { merge })); },
    async del(p) { requireOnline(); await withTimeout(F.deleteDoc(ref(p))); },
    // 여러 문서를 한 번에: 전부 저장되거나 전부 안 되거나
    async batch(ops) {
      if (!ops.length) return;
      requireOnline();
      const b = F.writeBatch(db);
      for (const o of ops) o.op === "del" ? b.delete(ref(o.path)) : b.set(ref(o.path), conv(o.data), { merge: o.merge !== false });
      await withTimeout(b.commit());
    },
    // 배열에 값 추가 (남이 동시에 추가한 값도 지워지지 않음)
    async addToArray(p, field, values) { requireOnline(); await withTimeout(F.setDoc(ref(p), { [field]: F.arrayUnion(...values) }, { merge: true })); },
    async list(p) { const s = await F.getDocs(col(p)); return s.docs.map((d) => ({ id: d.id, ...d.data() })); },
    watch(p, cb) { return F.onSnapshot(ref(p), (s) => cb(s.exists() ? s.data() : null)); },
    watchList(p, cb) { return F.onSnapshot(col(p), (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() })))); },
    newId: () => F.doc(col("_ids")).id,
  };
}

/* ───────────── 데모(localStorage) ───────────── */
function localStore(app) {
  const KEY = `work-demo:${app}`;
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  const save = (t) => { try { localStorage.setItem(KEY, JSON.stringify(t)); } catch {} };
  let tree = load();
  let role = null;
  try { role = sessionStorage.getItem(KEY + ":role"); } catch {}
  const authCbs = [];
  const watchers = {};
  const listWatchers = {};
  const setRole = (r) => {
    role = r;
    try { r ? sessionStorage.setItem(KEY + ":role", r) : sessionStorage.removeItem(KEY + ":role"); } catch {}
    authCbs.forEach((cb) => cb(role));
  };
  const merge = (a, b) => {
    const o = { ...(a || {}) };
    for (const k in b) {
      const v = b[k];
      if (v === DELETE) delete o[k];
      else if (v && typeof v === "object" && !Array.isArray(v)) o[k] = merge(o[k], v);
      else o[k] = v;
    }
    return o;
  };
  const strip = (v) => merge({}, v);
  const listOf = (p) => {
    const pre = p + "/";
    return Object.keys(tree).filter((k) => k.startsWith(pre) && !k.slice(pre.length).includes("/"))
      .map((k) => ({ id: k.slice(pre.length), ...structuredClone(tree[k]) }));
  };
  const fire = (p) => {
    (watchers[p] || []).forEach((cb) => cb(tree[p] ? structuredClone(tree[p]) : null));
    const parent = p.slice(0, p.lastIndexOf("/"));
    (listWatchers[parent] || []).forEach((cb) => cb(listOf(parent)));
  };
  const apply = (o) => {
    if (o.op === "del") delete tree[o.path];
    else tree[o.path] = o.merge === false ? strip(o.data) : merge(tree[o.path], o.data);
  };
  return {
    demo: true,
    onAuth: (cb) => { authCbs.push(cb); setTimeout(() => cb(role), 0); },
    async signInTeam(pw) { if (pw !== "demo") throw new Error("auth/wrong-password"); setRole("team"); },
    async signInAdmin(email, pw) { if (pw !== "admin") throw new Error("auth/wrong-password"); setRole("admin"); },
    async resetAdminPassword() {},
    async signOut() { setRole(null); },
    async get(p) { return tree[p] ? structuredClone(tree[p]) : null; },
    async set(p, data, m = true) { apply({ op: "set", path: p, data, merge: m }); save(tree); fire(p); },
    async del(p) { delete tree[p]; save(tree); fire(p); },
    async batch(ops) { ops.forEach(apply); save(tree); ops.forEach((o) => fire(o.path)); },
    async addToArray(p, field, values) {
      const cur = tree[p]?.[field] || [];
      tree[p] = { ...(tree[p] || {}), [field]: [...cur, ...values.filter((v) => !cur.includes(v))] };
      save(tree); fire(p);
    },
    async list(p) { return listOf(p); },
    watch(p, cb) { (watchers[p] ||= []).push(cb); setTimeout(() => cb(tree[p] ? structuredClone(tree[p]) : null), 0); return () => { watchers[p] = watchers[p].filter((x) => x !== cb); }; },
    watchList(p, cb) { (listWatchers[p] ||= []).push(cb); setTimeout(() => cb(listOf(p)), 0); return () => { listWatchers[p] = listWatchers[p].filter((x) => x !== cb); }; },
    newId: () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4),
  };
}

/* ───────────── 공휴일 ───────────── */
export async function loadHolidays(rootPrefix = "..") {
  try {
    const r = await fetch(`${rootPrefix}/shared/holidays/kr.json`, { cache: "no-cache" });
    const j = await r.json();
    delete j._source;
    return j;
  } catch { return {}; }
}
