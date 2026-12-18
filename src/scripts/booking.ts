// Cal.com booking facade (D8). Nothing third-party exists until a card is clicked; clicking mounts a
// plain <iframe> (never Cal's embed script). Never mounted on intersection/hover/focus.
const cards = document.querySelectorAll<HTMLButtonElement>('[data-book]');
const panelOf = (b: HTMLButtonElement) => document.getElementById(b.getAttribute('aria-controls')!)!;

function setOpen(b: HTMLButtonElement, open: boolean) {
  const panel = panelOf(b);
  b.setAttribute('aria-expanded', String(open));
  panel.hidden = !open;
  const src = panel.dataset.calSrc;
  const slot = panel.querySelector<HTMLElement>('[data-slot]');
  if (open && src && slot && !slot.querySelector('iframe')) {
    const frame = document.createElement('iframe');
    frame.title = panel.dataset.frameTitle ?? 'Book a call on Cal.com';
    frame.src = `${src}&theme=${document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light'}`;
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    const loader = slot.querySelector<HTMLElement>('[data-book-loading]');
    frame.addEventListener('load', () => {
      if (loader) loader.hidden = true;
    });
    slot.append(frame);
  }
}

cards.forEach((b) =>
  b.addEventListener('click', () => {
    const next = b.getAttribute('aria-expanded') !== 'true';
    cards.forEach((o) => o !== b && setOpen(o, false));
    setOpen(b, next);
    if (next) panelOf(b).scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }),
);
