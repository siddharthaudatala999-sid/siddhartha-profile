// One-tap anti-scrape email (D7). The address exists nowhere in dist/: the server renders three
// fragments (data-u / data-d / data-t) and this script joins them on the first tap.
const AT = String.fromCharCode(64);
// The scheme's first half comes from the DOM (data-p): the minifier folds any constant concat back into a literal.

interface Pop {
  trigger: HTMLAnchorElement;
  pop: HTMLElement;
}
const pops: Pop[] = [];
let openPop: Pop | null = null;
let timer = 0;

const address = (pop: HTMLElement) => `${pop.dataset.u}${AT}${pop.dataset.d}.${pop.dataset.t}`;

function close(p: Pop, restoreFocus: boolean) {
  p.pop.hidden = true;
  p.trigger.setAttribute('aria-expanded', 'false');
  if (openPop === p) openPop = null;
  if (restoreFocus) p.trigger.focus();
}

function open(p: Pop) {
  if (openPop) close(openPop, false);
  const addr = address(p.pop);
  p.pop.querySelector('[data-mail-addr]')!.textContent = addr;
  p.pop.querySelector<HTMLAnchorElement>('[data-mail-open]')!.href = `${p.pop.dataset.p}to:${addr}`;
  p.pop.querySelector('[data-mail-status]')!.textContent = '';
  p.pop.hidden = false;
  p.trigger.setAttribute('aria-expanded', 'true');
  openPop = p;
  p.pop.querySelector<HTMLElement>('[data-mail-open]')!.focus();
}

document.querySelectorAll<HTMLAnchorElement>('[data-mail-trigger]').forEach((trigger) => {
  const pop = document.getElementById(trigger.dataset.mailTrigger!);
  if (!pop) return;
  const p = { trigger, pop };
  pops.push(p);
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-controls', pop.id);
  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    if (pop.hidden) open(p);
    else close(p, true);
  });
  pop.querySelector('[data-mail-copy]')!.addEventListener('click', async () => {
    const status = pop.querySelector('[data-mail-status]')!;
    try {
      await navigator.clipboard.writeText(address(pop));
      status.textContent = 'Copied';
    } catch {
      const r = document.createRange();
      r.selectNodeContents(pop.querySelector('[data-mail-addr]')!);
      getSelection()?.removeAllRanges();
      getSelection()?.addRange(r);
      status.textContent = 'Press copy to finish';
    }
    clearTimeout(timer);
    timer = window.setTimeout(() => (status.textContent = ''), 2500);
  });
});

if (pops.length) {
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && openPop) close(openPop, true);
  });
  document.addEventListener('click', (e) => {
    if (openPop && !openPop.pop.contains(e.target as Node) && !openPop.trigger.contains(e.target as Node)) close(openPop, false);
  });
  document.addEventListener('focusin', (e) => {
    if (openPop && !openPop.pop.contains(e.target as Node) && !openPop.trigger.contains(e.target as Node)) close(openPop, false);
  });
}
