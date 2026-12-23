// The ring in the header. The light runs by itself once (under 5 s) and then waits for a person; every later run
// starts with a press. Run 2 meets a check that cannot finish, so the button stays shut. Run 3 is sent back once.
const fig = document.querySelector<HTMLElement>('[data-ring]');

if (fig?.dataset.ring) {
  const say = JSON.parse(fig.dataset.ring) as Record<string, string>;
  const line = fig.querySelector<HTMLElement>('[data-say]')!;
  const go = fig.querySelector<HTMLButtonElement>('[data-go]')!;
  const again = fig.querySelector<HTMLButtonElement>('[data-new]')!;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const stops = [0, 18.9, 35.4, 64.8, 83.5, 100];
  type State = 'run' | 'wait' | 'live' | 'shut';
  let run = 0;
  let state: State = 'run';
  let timer = 0;

  const set = (s: State) => {
    state = s;
    fig.dataset.state = s;
    go.setAttribute('aria-disabled', String(s !== 'wait'));
    go.textContent = s === 'live' ? 'Live' : 'Go live';
    again.hidden = s === 'run' || s === 'wait';
  };
  const tell = (key: string) => (line.textContent = say[key]!);

  // A step is [stop, sentence, end state?]. The light travels at one speed; captions change when it arrives.
  type Step = [at: number, key: string, end?: State];
  const straight: Step[] = [[1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, 'wait', 'wait']];
  const plans: Step[][] = [
    straight,
    [[1, '1'], [2, '2'], [3, '3'], [4, 'stuck'], [4, 'shut', 'shut']],
    [[1, '1'], [2, '2'], [3, '3'], [4, 'back'], [2, 'fix'], [4, 'again'], [5, 'wait', 'wait']],
  ];

  function start(byHand: boolean) {
    const plan = plans[run++ % plans.length]!;
    const rest = byHand ? 750 : 0;
    const pace = byHand ? 41 : 34; // ms for each hundredth of the way; the first run ends well inside 5 s
    clearTimeout(timer);
    set('run');
    fig!.style.setProperty('--leg', '0ms');
    fig!.dataset.at = '0';
    let from = 0;
    const next = (i: number) => {
      const [at, key, end] = plan[i]!;
      const leg = still.matches ? 0 : Math.abs(stops[at]! - stops[from]!) * pace;
      fig!.style.setProperty('--leg', `${leg}ms`);
      fig!.dataset.at = String(at);
      from = at;
      timer = window.setTimeout(() => {
        tell(key);
        if (end) set(end);
        else timer = window.setTimeout(() => next(i + 1), still.matches ? 1400 : key === 'stuck' || key === 'back' ? 1500 : rest);
      }, leg);
    };
    timer = window.setTimeout(() => next(0), byHand ? 60 : 500);
  }

  go.addEventListener('click', () => {
    line.setAttribute('aria-live', 'polite');
    if (state === 'wait') {
      set('live');
      tell('live');
    } else if (state === 'run') tell('early');
    else if (state === 'shut') tell('shut');
  });
  again.addEventListener('click', () => {
    line.setAttribute('aria-live', 'polite');
    go.focus({ preventScroll: true });
    start(true);
  });

  go.hidden = false;
  if (still.matches) {
    run = 1;
    fig.dataset.at = '5';
    set('wait');
  } else start(false);
}
