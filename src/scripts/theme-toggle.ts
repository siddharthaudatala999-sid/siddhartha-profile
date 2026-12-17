const root = document.documentElement;
const button = document.querySelector<HTMLButtonElement>('[data-theme-toggle]');

function sync() {
  button?.setAttribute('aria-pressed', String(root.getAttribute('data-theme') === 'dark'));
}

button?.addEventListener('click', () => {
  const next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  root.setAttribute('data-theme', next);
  try {
    localStorage.setItem('theme', next);
  } catch {
    /* storage unavailable: theme still applies for this page view */
  }
  sync();
});
sync();
