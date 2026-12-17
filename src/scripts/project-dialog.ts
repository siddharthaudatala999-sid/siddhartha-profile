// Upgrades `a[data-open]` card links to open the pre-rendered <dialog>. Without JS the links
// simply navigate to /projects/<slug>/. URL is `#<slug>` while open; Back closes it.
type Dlg = HTMLDialogElement;
const dialogs = new Map<string, Dlg>();
document.querySelectorAll<Dlg>('dialog[data-project]').forEach((d) => dialogs.set(d.dataset.project!, d));

if (dialogs.size && typeof HTMLDialogElement === 'function' && 'showModal' in HTMLDialogElement.prototype) {
  let current: Dlg | null = null;
  let opener: HTMLElement | null = null;
  let after: string | null = null; // in-page hash to visit once the dialog is gone

  const slugOf = (d: Dlg) => d.dataset.project!;
  const trigger = (slug: string) => document.querySelector<HTMLElement>(`[data-open="${slug}"]`);

  function open(slug: string, from: HTMLElement | null, push: boolean) {
    const d = dialogs.get(slug);
    if (!d || d === current) return;
    if (current) {
      current.close(); // switching dialogs: the old one's history/focus work is superseded
      current = null;
    }
    opener = from ?? trigger(slug);
    current = d;
    d.showModal();
    d.querySelector<HTMLElement>('[tabindex="-1"]')?.focus({ preventScroll: true });
    if (push) history.pushState({ project: slug }, '', `#${slug}`);
  }

  // Idempotent. Runs from the `close` event (Escape, button, backdrop) or synchronously from popstate.
  function finish(d: Dlg) {
    if (current !== d) return;
    current = null;
    (opener ?? trigger(slugOf(d)))?.focus();
    opener = null;
    if (after) {
      // In-page link clicked inside the dialog: replace the dialog's history entry, then go there.
      const target = after;
      after = null;
      history.replaceState(null, '', target);
      document.querySelector(target)?.scrollIntoView();
    } else if (history.state?.project === slugOf(d)) {
      history.back(); // pop the entry we pushed; popstate then finds nothing to do
    } else if (location.hash === `#${slugOf(d)}`) {
      history.replaceState(null, '', location.pathname + location.search);
    }
  }

  dialogs.forEach((d) => {
    // `close` is dispatched as a queued task: after Back then a quick Forward it can arrive once the dialog
    // is open again, and must not tear down the reopened one.
    d.addEventListener('close', () => {
      if (!d.open) finish(d);
    });
    d.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-close]')) return d.close();
      const a = t.closest<HTMLAnchorElement>('a[href^="#"]');
      if (a) {
        e.preventDefault();
        after = a.getAttribute('href');
        return d.close();
      }
      if (t === d) {
        const r = d.getBoundingClientRect(); // ignore scrollbar clicks inside the dialog
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
      }
    });
  });

  document.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-open]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(a.dataset.open!, a, true);
  });

  window.addEventListener('popstate', () => {
    const slug = location.hash.slice(1);
    if (dialogs.has(slug)) open(slug, null, false);
    else if (current) {
      const d = current;
      d.close();
      finish(d); // synchronous, so a quick Forward still sees a clean state
    }
  });

  const initial = location.hash.slice(1);
  if (dialogs.has(initial)) open(initial, null, false);
}
