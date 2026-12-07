(function () {
  try {
    var t = localStorage.getItem('gantt_theme');
    var resolved =
      t === 'light' || t === 'dark'
        ? t
        : t === 'system'
          ? window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : 'dark';
    var root = document.documentElement;
    root.classList.remove('light', 'dark');
    root.classList.add(resolved);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#f7f8fa' : '#08090a');
  } catch {
    // Storage unavailable (e.g. private browsing) — keep default dark theme
  }
})();
