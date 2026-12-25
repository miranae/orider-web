// 첫 화면 영상을 멈추고 다시 재생하는 단추. 스크립트가 없는 곳(앱 안 소개 화면)에서는 단추가 숨은 채로 남는다.
(function () {
  var film = document.querySelector(".hero-film video");
  var button = document.querySelector(".hero-toggle");
  if (!film || !button || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  function sync() {
    button.textContent = film.paused ? "영상 재생" : "영상 멈춤";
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
