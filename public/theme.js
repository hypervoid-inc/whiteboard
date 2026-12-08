(function () {
  var dark = window.matchMedia("(prefers-color-scheme: dark)");
  function set() {
    document.documentElement.dataset.theme = dark.matches ? "jelly-dark" : "jelly-light";
  }
  set();
  dark.addEventListener("change", set);
})();
