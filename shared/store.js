// 업무 앱 공용 저장소 래퍼
// 데이터 경로: Firestore  apps/{앱이름}/...   (앱마다 칸이 나뉘어 서로 섞이지 않음)
// 데모 모드: 같은 API를 localStorage 로 흉내냄
import { firebaseConfig, TEAM_EMAIL, ADMIN_EMAIL, DEMO_MODE } from "./firebase-config.js";

export const DELETE = Symbol("delete");
const V = "10.12.2";

export async function createStore(app) {
  return DEMO_MODE ? localStore(app) : await firebaseStore(app);
}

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
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const o = {};
      for (const k in v) o[k] = conv(v[k]);
      return o;
    }
    return v;
  };
  const roleOf = (u) => (!u ? null : u.email === ADMIN_EMAIL ? "admin" : u.email === TEAM_EMAIL ? "team" : null);
  return {
    demo: false,
    onAuth: (cb) => A.onAuthStateChanged(auth, (u) => cb(roleOf(u))),
    signInTeam: (pw) => A.signInWithEmailAndPassword(auth, TEAM_EMAIL, pw),
    signInAdmin: (email, pw) => A.signInWithEmailAndPassword(auth, email, pw),
    resetAdminPassword: (email) => A.sendPasswordResetEmail(auth, email || ADMIN_EMAIL),
    signOut: () => A.signOut(auth),
    async get(p) { const s = await F.getDoc(ref(p)); return s.exists() ? s.data() : null; },
    async set(p, data, merge = true) { await F.setDoc(ref(p), conv(data), { merge }); },
    async del(p) { await F.deleteDoc(ref(p)); },
    async list(p) { const s = await F.getDocs(col(p)); return s.docs.map((d) => ({ id: d.id, ...d.data() })); },
    watch(p, cb) { return F.onSnapshot(ref(p), (s) => cb(s.exists() ? s.data() : null)); },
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
  const fire = (p) => (watchers[p] || []).forEach((cb) => cb(tree[p] ? structuredClone(tree[p]) : null));
  return {
    demo: true,
    onAuth: (cb) => { authCbs.push(cb); setTimeout(() => cb(role), 0); },
    async signInTeam(pw) { if (pw !== "demo") throw new Error("auth/wrong-password"); setRole("team"); },
    async signInAdmin(email, pw) { if (pw !== "admin") throw new Error("auth/wrong-password"); setRole("admin"); },
    async resetAdminPassword() {},
    async signOut() { setRole(null); },
    async get(p) { return tree[p] ? structuredClone(tree[p]) : null; },
    async set(p, data, m = true) { tree[p] = m ? merge(tree[p], data) : strip(data); save(tree); fire(p); },
    async del(p) { delete tree[p]; save(tree); fire(p); },
    async list(p) {
      const pre = p + "/";
      return Object.keys(tree).filter((k) => k.startsWith(pre) && !k.slice(pre.length).includes("/"))
        .map((k) => ({ id: k.slice(pre.length), ...structuredClone(tree[k]) }));
    },
    watch(p, cb) { (watchers[p] ||= []).push(cb); setTimeout(() => cb(tree[p] ? structuredClone(tree[p]) : null), 0); return () => { watchers[p] = watchers[p].filter((x) => x !== cb); }; },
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
