(function () {
  var stored = null;
  try {
    stored = window.localStorage.getItem("krikbuzz-theme");
  } catch (error) {
    stored = null;
  }
  var theme = "light";
  if (stored === "dark" || stored === "light") {
    theme = stored;
  } else {
    try {
      if (window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches) {
        theme = "dark";
      }
    } catch (error) {
      theme = "light";
    }
  }
  document.documentElement.dataset.theme = theme;
})();
