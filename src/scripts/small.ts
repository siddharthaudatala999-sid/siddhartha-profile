// Two small things at the end of the page: the time where I am, and the magnifier on the last photo.
const clock = document.querySelector<HTMLElement>('[data-clock]');
if (clock) {
  const time = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Toronto', weekday: 'long', hour: 'numeric', minute: '2-digit' });
  const show = () => (clock.textContent = `It is ${time.format(new Date())} in Toronto.`);
  show();
  setInterval(show, 20_000);
}

const last = document.querySelector<HTMLElement>('[data-last]');
if (last) {
  const button = last.querySelector<HTMLButtonElement>('[data-near-btn]')!;
  const loupe = last.querySelector<HTMLElement>('[data-loupe]')!;
  button.hidden = false;
  button.addEventListener('click', () => {
    const on = last.toggleAttribute('data-near');
    if (on && !loupe.firstChild) {
      const img = new Image(480, 480);
      img.alt = 'Two steel ranch gates in a fence, far behind the herd.';
      img.src = loupe.dataset.src!;
      loupe.append(img);
    }
    button.setAttribute('aria-expanded', String(on));
    button.textContent = on ? 'There, by the fence' : 'Show me';
  });
}
