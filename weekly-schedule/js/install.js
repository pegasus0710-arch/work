// 휴대폰 홈 화면에 설치 (PWA)
// - 안드로이드(크롬·삼성인터넷): 설치 창 바로 띄움
// - 아이폰(사파리): 설치 창이 없어서 "공유 → 홈 화면에 추가" 안내
const isStandalone = () => window.matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
let deferred = null;

export function initInstall() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("./sw.js").catch(() => {});
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; refresh(); });
  window.addEventListener("appinstalled", () => { deferred = null; refresh(); });
  document.addEventListener("click", (ev) => { if (ev.target.closest("[data-install]")) install(); });
  document.getElementById("iosGuide")?.addEventListener("click", (ev) => { if (ev.target.id === "iosGuide" || ev.target.closest("[data-close]")) ev.currentTarget.hidden = true; });
  refresh();
}

// 이미 설치돼 앱으로 열렸으면 설치 버튼 숨김
function refresh() {
  const show = !isStandalone() && (!!deferred || isIOS() || window.matchMedia("(max-width:760px)").matches);
  document.querySelectorAll("[data-install]").forEach((b) => (b.hidden = !show));
}

async function install() {
  const more = document.getElementById("mMore"); if (more) more.hidden = true;
  if (deferred) {
    deferred.prompt();
    await deferred.userChoice.catch(() => {});
    deferred = null; refresh(); return;
  }
  const g = document.getElementById("iosGuide");
  g.querySelector("#iosSteps").innerHTML = isIOS()
    ? `<li>아래쪽(또는 위쪽) <b>공유 버튼 <span class="ios-share">⬆︎</span></b>을 누르세요</li><li>목록에서 <b>홈 화면에 추가</b>를 누르세요</li><li>오른쪽 위 <b>추가</b>를 누르면 끝</li>`
    : `<li>브라우저 오른쪽 위 <b>⋮ 메뉴</b>를 누르세요</li><li><b>앱 설치</b> 또는 <b>홈 화면에 추가</b>를 누르세요</li><li>삼성 인터넷은 아래쪽 <b>≡ 메뉴 → 현재 페이지 추가 → 홈 화면</b></li>`;
  g.hidden = false;
}
