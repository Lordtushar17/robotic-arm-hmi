/* Runs in <head> before first paint, so the theme never flashes. */
(function () {
  var theme = "dark";
  try {
    var saved = localStorage.getItem("robotic-arm-theme");
    if (saved === "light" || saved === "dark") theme = saved;
  } catch (e) {}
  document.documentElement.dataset.theme = theme;
})();
