(() => {
  const root = document.documentElement;
  let theme = null;
  try { theme = localStorage.getItem('oq-site-theme'); } catch {}
  if (theme !== 'light' && theme !== 'dark') theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  root.dataset.theme = theme;
  root.dataset.scripts = '';
})();