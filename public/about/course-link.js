// 코스 광고 페이지(public/<lang>/indoor/<course>/)의 기기별 화면과 "앱에서 이 코스 열기" 처리.
// 자바스크립트가 없으면 HTML 그대로 두 스토어 링크가 모두 보이고 동작한다.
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

  // 카카오톡에서 외부 브라우저로 넘길 주소. 고정된 페이지 주소에 검증한 utm 만 붙인다.
  var lang = document.documentElement.getAttribute("lang") === "en" ? "en" : "ko";
  var query = referrer.slice(("indoor=" + course).length + 1);
  var pageUrl = "https://orider.co.kr/" + lang + "/indoor/" + course + "/" + (query ? "?" + query : "");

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
  var isAndroid = !isIos && (/android/i.test(agent) || (/linux/i.test(agent) && window.navigator.maxTouchPoints > 1));
  var device = isAndroid ? "android" : isIos ? "ios" : "desktop";

  if (isAndroid) {
    // 앱과 맞춘 형식: 앱이 없으면 browser_fallback_url(Play)로 간다.
    open.setAttribute("href", "intent://indoor/" + course + "#Intent;scheme=orider;package=com.miranae.orider;S.browser_fallback_url=" + encodeURIComponent(playUrl) + ";end");
  } else if (isIos) {
    open.setAttribute("href", "orider://indoor/" + course);
  }

  var isKakao = /kakaotalk/i.test(agent);
  if (isKakao) {
    document.querySelector('[data-show="kakao"]').setAttribute("href", "kakaotalk://web/openExternal?url=" + encodeURIComponent(pageUrl));
  }

  // data-show 에 적힌 상태 중 하나가 맞는 요소만 남긴다. 휴대폰은 인앱 브라우저인지도 나눈다.
  var states = [device];
  if (device !== "desktop") {
    states.push(isKakao ? "kakao" : /naver\(inapp|instagram|fban|fbav|fb_iab|line\/|daumapps|everytimeapp|; wv\)/i.test(agent) ? "inapp" : "browser");
  }
  document.querySelectorAll("[data-show]").forEach(function (element) {
    element.hidden = !element.getAttribute("data-show").split(" ").some(function (name) { return states.indexOf(name) >= 0; });
  });
})();
