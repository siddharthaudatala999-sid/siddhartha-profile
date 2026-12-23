// The four small demos in "Projects". Each one shows its project refusing something. No network, no storage.
import { LIMIT, money, RAISED, scoreY, slip, stripes, USUAL } from '../lib/demo-math';

/** Runs `wire` with a finder for the demo's parts, and only if that demo is on the page. */
function demo(slug: string, wire: (part: <T extends Element = HTMLElement>(name: string) => T, root: HTMLElement) => void) {
  const root = document.querySelector<HTMLElement>(`[data-demo="${slug}"]`);
  if (root) wire(<T extends Element>(name: string) => root.querySelector<T>(`[data-${name}]`)!, root);
}
type Part = <T extends Element = HTMLElement>(name: string) => T;
const tell = (part: Part, word: string, say: string, ask: string) => {
  part('word').textContent = word;
  part('say').textContent = say;
  part('ask').textContent = ask;
};
const press = (part: Part, name: string, fn: () => void) => {
  const b = part<HTMLButtonElement>(name);
  b.disabled = false;
  b.addEventListener('click', fn);
};

// CovalenBridge: a check that does not answer is "incomplete", never "clear".
demo('covalenbridge', (part, root) => {
  const plugs = [...root.querySelectorAll<HTMLInputElement>('[data-plug]')];
  const show = () => {
    const out = plugs.filter((p) => !p.checked).length;
    root.toggleAttribute('data-shut', out > 0);
    if (out) tell(part, 'Incomplete', `${out} of 4 did not answer. A person is told.`, out > 1 ? 'Plug them back in.' : 'Plug the last one back in.');
    else tell(part, 'Clear', 'All four answered. A person still approves it.', 'Now unplug any of them.');
  };
  for (const p of plugs) {
    p.disabled = false;
    p.addEventListener('change', show);
  }
  show(); // the browser may bring switches back in another position after a reload
});

// Nirman: an approval is tied to the SHA-256 of exactly what was approved.
demo('nirman', (part, root) => {
  if (!globalThis.crypto?.subtle) return;
  let usd = 51;
  const show = async () => {
    const at = usd;
    const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(slip(at))));
    if (at !== usd) return; // a later press has overtaken this one
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
    const same = hex === root.dataset.ok;
    part('amount').textContent = `$${at}`;
    part('code').textContent = hex.slice(0, 8);
    part('now').setAttribute('d', stripes(hex));
    root.toggleAttribute('data-shut', !same);
    if (same) tell(part, 'It matches', 'Nothing has changed since I approved it.', 'Now change it by a dollar.');
    else tell(part, 'Refused', 'The fingerprint no longer matches my approval.', 'Put the amount back to 50.');
  };
  press(part, 'less', () => usd > 0 && (usd--, void show()));
  press(part, 'more', () => usd < 999 && (usd++, void show()));
});

// Artha AI: fourteen random ideas. About half of the draws have a "winner" at the usual bar, by luck alone.
demo('artha-ai', (part, root) => {
  const ideas = root.querySelectorAll<SVGRectElement>('.idea');
  let draws = 0;
  let hits = 0;
  press(part, 'draw', () => {
    let lucky = 0;
    let through = 0;
    ideas.forEach((bar) => {
      const z = Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
      if (z > RAISED) through++;
      else if (z > USUAL) lucky++;
      bar.classList.toggle('lucky', z > USUAL && z <= RAISED);
      bar.classList.toggle('through', z > RAISED);
      bar.setAttribute('y', String(scoreY(z)));
      bar.setAttribute('height', String(150 - scoreY(z)));
    });
    draws++;
    if (lucky + through) hits++;
    tell(
      part,
      through ? 'One got through' : lucky ? `${lucky} lucky, none pass` : 'None pass',
      through ? 'Luck fools even the raised bar in 1 of 20 draws.' : `Luck beat the usual bar in ${hits} of ${draws} draws.`,
      draws < 5 ? 'Draw a few more.' : 'About half get lucky.',
    );
  });
});

// Niyat: the limit is read before every call. The call that crosses it may finish; the next one is never sent.
demo('niyat', (part) => {
  const calls = part<SVGGElement>('calls');
  const button = part<HTMLButtonElement>('call');
  let spent = LIMIT;
  let over = true;
  const block = (usd: number, kind: string) => {
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('class', kind);
    for (const [k, v] of Object.entries({ x: spent * 10, y: 3, width: usd * 10 - 0.6, height: 20 })) r.setAttribute(k, v.toFixed(1));
    calls.append(r);
  };
  press(part, 'call', () => {
    if (over) {
      calls.replaceChildren();
      spent = 0;
      over = false;
      tell(part, 'Ready', 'The limit is read before every call.', 'Call until it gets a no.');
    } else if (spent >= LIMIT) {
      block(1.3, 'call never');
      over = true;
      tell(part, 'Refused', 'The limit is reached, so this call is never sent.', 'Start a new month.');
    } else {
      const usd = Math.round(9 + Math.random() * 13) / 10;
      block(usd, 'call');
      spent += usd;
      if (spent >= LIMIT) tell(part, 'Over the line', 'The call that crosses it may finish. Call once more.', 'Now try one more call.');
      else tell(part, `${money(LIMIT - spent)} left`, 'The limit is read before every call.', 'Call until it gets a no.');
    }
    part('spent').textContent = money(spent);
    button.textContent = over ? 'New month' : 'Make a call';
  });
});

// The first time one comes into view it moves once (the styles do that), so nobody takes it for a picture.
const first = new IntersectionObserver(
  (seen) => {
    for (const { target, isIntersecting } of seen) {
      if (!isIntersecting) continue;
      first.unobserve(target);
      target.toggleAttribute('data-seen', true);
      setTimeout(() => target.removeAttribute('data-seen'), 2000);
    }
  },
  { threshold: 0.6 },
);
document.querySelectorAll('[data-demo], .flow').forEach((el) => first.observe(el));
