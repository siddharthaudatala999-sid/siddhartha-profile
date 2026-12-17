// Pre-selects the Contact topic from `a[data-topic]` links (project cards, dialogs, /projects/<slug>/ pages).
// On pages without the form the choice is carried across the navigation in sessionStorage, read once.
const KEY = 'contact-topic';
const select = document.querySelector<HTMLSelectElement>('[data-topic-select]');

function apply(value: string | null | undefined) {
  if (select && value && [...select.options].some((o) => o.value === value)) select.value = value;
}

document.addEventListener('click', (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>('a[data-topic]');
  // Deliberately ignores defaultPrevented: the case-study dialog intercepts its own in-page links.
  if (!a || !/#contact$/.test(a.getAttribute('href') ?? '')) return;
  if (select) apply(a.dataset.topic);
  else
    try {
      sessionStorage.setItem(KEY, a.dataset.topic!);
    } catch {
      /* storage blocked: the visitor just picks the topic themselves */
    }
});

if (select) {
  try {
    apply(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
