const nav = document.querySelector<HTMLElement>('[data-spy]');
const scroller = nav?.querySelector<HTMLElement>('[data-spy-scroller]');
const links = new Map<string, HTMLAnchorElement>();
nav?.querySelectorAll<HTMLAnchorElement>('[data-spy-link]').forEach((a) => links.set(a.dataset.spyLink!, a));
const sections = [...links.keys()].map((id) => document.getElementById(id)).filter((el): el is HTMLElement => !!el);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const visible = new Set<string>();

function activate(id: string | null) {
  links.forEach((a, key) => (key === id ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  const a = id ? links.get(id) : null;
  if (a && scroller && scroller.contains(a)) {
    const left = a.offsetLeft - (scroller.clientWidth - a.offsetWidth) / 2;
    scroller.scrollTo({ left: Math.max(0, left), behavior: reduced.matches ? 'auto' : 'smooth' });
  }
}

if (nav && sections.length) {
  // Active band: a thin strip ~20-40% down the viewport. Last section in document order that crosses it wins.
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target.id);
        else visible.delete(e.target.id);
      }
      const active = [...sections].reverse().find((s) => visible.has(s.id));
      // Keep the previous highlight in the gaps between sections (e.g. Now above About).
      if (active) activate(active.id);
      else if (!visible.size && window.scrollY < 80) activate(null);
    },
    { rootMargin: '-20% 0px -60% 0px' },
  );
  sections.forEach((s) => io.observe(s));
}
