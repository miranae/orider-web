// 코스 광고 페이지(public/<lang>/indoor/<course>/)의 "앱에서 바로 시작하기" 처리.
// 자바스크립트가 없어도 HTML 의 스토어 링크는 동작하고, 여기서는 앱 열기와 utm 전달만 더한다.
(function () {
  var open = document.querySelector("[data-app-open]");
  if (!open) return;
  // 이동 주소에는 여기 적힌 값만 쓴다.
  var PLAY_STORE = "https://play.google.com/store/apps/details?id=com.miranae.orider";
  var course = ["otgeori"].find(function (slug) { return slug === open.getAttribute("data-app-open"); });
  if (!course) return;

  // utm 값은 허용 문자·길이를 벗어나면 버린다.
  var params = new URLSearchParams(window.location.search);
  var referrer = "indoor=" + course;
  ["utm_source", "utm_medium", "utm_campaign"].forEach(function (key) {
    var value = params.get(key);
    if (value && /^[A-Za-z0-9._-]{1,64}$/.test(value)) referrer += "&" + key + "=" + value;
  });

  var store = new URL(PLAY_STORE);
  store.searchParams.set("referrer", referrer);
  var playUrl = store.href;
  document.querySelectorAll("[data-play-store]").forEach(function (link) {
    link.setAttribute("href", playUrl);
  });

  var agent = window.navigator.userAgent;
  // iPadOS 는 데스크톱 Safari 의 UA 로 오므로 터치 지원으로 구분한다.
  var isIos = /iphone|ipad|ipod/i.test(agent) || (/macintosh/i.test(agent) && window.navigator.maxTouchPoints > 1);

  // 안드로이드 태블릿은 데스크톱 사이트가 기본이라 UA 에 Android 가 없을 수 있다.
  var isAndroid = /android/i.test(agent) || (/linux/i.test(agent) && window.navigator.maxTouchPoints > 1);

  if (isAndroid) {
    // 앱과 맞춘 형식: 앱이 없으면 browser_fallback_url(Play)로 간다.
    open.setAttribute("href", "intent://indoor/" + course + "#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=" + encodeURIComponent(playUrl) + ";end");
  } else if (isIos) {
    open.setAttribute("href", "orider://indoor/" + course);
    open.addEventListener("click", function () {
      document.querySelector("[data-ios-hint]").hidden = false;
    });
  } else {
    document.querySelector("[data-desktop-hint]").hidden = false;
    return;
  }
  open.hidden = false;
})();
