// Runs before the page paints, so the right theme shows from the first frame.
(function () {
  var t = "system";
  try { t = localStorage.getItem("ms-theme") || "system"; } catch (e) {}
  t = window.__msInitialTheme || t;
  if (t !== "light" && t !== "dark") t = "system";
  var dark = t === "dark" || (t === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
