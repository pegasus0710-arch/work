// 주간 일정 앱 서비스워커
// - 같은 사이트 파일: 항상 최신을 먼저 받아오고(network-first), 인터넷이 끊겼을 때만 저장본 사용
// - Firebase·외부 CDN 요청은 건드리지 않음
const CACHE = "weekly-v11";
const SHELL = ["./", "./index.html", "./style.css", "./js/app.js", "./js/admin.js", "./js/date.js", "./js/calendar.js", "./js/month.js", "./js/install.js", "./js/inventory.js", "./js/panel.js", "./d2.css", "./manifest.webmanifest",
  "../shared/store.js", "../shared/firebase-config.js", "../shared/holidays/kr.json", "../shared/icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return; // Firebase·CDN은 그대로
  e.respondWith(
    fetch(req, { cache: "no-cache" })
      .then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); } return res; })
      .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("./index.html")))
  );
});
