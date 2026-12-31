// Applied before first paint, so the page never flashes the wrong theme.
try { document.documentElement.dataset.theme = localStorage.getItem("ncs-theme") || "dark"; } catch { /* storage blocked: keep the default */ }
