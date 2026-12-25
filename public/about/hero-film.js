// 첫 화면 영상을 멈추고 다시 재생하는 단추. 스크립트가 없는 곳(앱 안 소개 화면)에서는 단추가 숨은 채로 남는다.
(function () {
  var film = document.querySelector(".hero-film video");
  var button = document.querySelector(".hero-toggle");
  if (!film || !button || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  function sync() {
    // 한국어가 아닌 화면은 단추의 data-play-label · data-pause-label 로 문구를 넘긴다.
    var label = film.paused ? button.getAttribute("data-play-label") || "영상 재생" : button.getAttribute("data-pause-label") || "영상 멈춤";
    // data-icon 단추는 모양을 CSS 가 그리고 문구는 aria-label 로만 둔다.
    if (button.hasAttribute("data-icon")) {
      button.setAttribute("aria-label", label);
      button.setAttribute("data-state", film.paused ? "paused" : "playing");
    } else {
      button.textContent = label;
    }
  }
  button.addEventListener("click", function () {
    if (!film.paused) {
      film.pause();
      return;
    }
    film.play().catch(function (err) {
      console.warn("orider: could not play the hero film", err);
    });
  });
  film.addEventListener("play", sync);
  film.addEventListener("pause", sync);
  button.hidden = false;
  sync();
})();
