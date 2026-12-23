// Writes public/resume.pdf from src/content/profile.yaml, so the resume never says more than the site does.
//   pnpm resume        (needs the Chromium that Playwright installs; run it by hand and commit the PDF)
// One column, real text and standard section names, so applicant systems can read it. No phone number and no e-mail
// (site rule): the way to reach me is the contact form. A resume of your own can replace it in /admin at any time.
import { readFileSync, writeFileSync } from 'node:fs';
import { parse } from 'yaml';
import { chromium } from '@playwright/test';

const root = new URL('../', import.meta.url);
const file = (p) => new URL(p, root);
const d = parse(readFileSync(file('src/content/profile.yaml'), 'utf8'));
const font = (f) => `data:font/ttf;base64,${readFileSync(file(`src/og/fonts/${f}`)).toString('base64')}`;
const esc = (t) => String(t).trim().replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const month = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleString('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' }).replace('.', '');
const plain = (url) => url.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, '');
const link = (url) => `<a href="${esc(url)}">${esc(plain(url))}</a>`;
const shown = (list) => list.filter((x) => !x.hidden);

const job = (e) => `
  <article>
    <h3>${esc(e.role)}</h3>
    <p class="where"><b>${esc(e.org)}</b>${e.client ? `, for ${esc(e.client)}` : ''}<span>${month(e.start)} to ${e.end ? month(e.end) : 'now'}</span></p>
    <ul>${e.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
  </article>`;
const project = (p) => `
  <article>
    <h3>${esc(p.name)} <small>${esc(p.stage)}</small></h3>
    <p>${esc(p.built)} ${esc(p.result)}${p.financial ? ' Not financial advice.' : ''}</p>
  </article>`;
const school = (s) => `<article><p class="where"><b>${esc(s.school)}</b><span>${esc(s.period)}</span></p><p>${esc(s.credential)}</p></article>`;

const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(d.profile.name)}, resume</title><style>
@font-face { font-family: Radio; font-weight: 400; src: url(${font('radio-canada-400.ttf')}); }
@font-face { font-family: Radio; font-weight: 700; src: url(${font('radio-canada-700.ttf')}); }
@font-face { font-family: Narrow; font-weight: 700; src: url(${font('radio-canada-condensed-700.ttf')}); }
@page { size: letter; margin: 0.65in 0.75in; }
* { margin: 0; box-sizing: border-box; }
body { font: 9.6pt/1.42 Radio; color: #14131d; }
h1 { font: 700 27pt/1 Narrow; }
h2 { margin: 15pt 0 5pt; font: 700 14.5pt/1.1 Narrow; color: #1f5a9e; break-after: avoid; }
h3 { font-size: 10.6pt; line-height: 1.3; break-after: avoid; }
h3 small { font-size: 9pt; font-weight: 400; color: #525466; }
a { color: #1f5a9e; text-decoration: none; }
.role { margin-top: 3pt; font-size: 11.5pt; }
.links { margin-top: 3pt; }
.links a + a { margin-left: 14pt; }
.about { margin-top: 9pt; max-width: 6.4in; }
article + article { margin-top: 8pt; }
.where { display: flex; justify-content: space-between; break-after: avoid; }
.where > b { font-weight: 700; }
.where > span { margin-left: auto; color: #525466; }
ul { padding-left: 11pt; }
li { margin-top: 1.5pt; break-inside: avoid; }
li::marker { color: #1f5a9e; }
.tight article + article { margin-top: 5pt; }
.tight article { break-inside: avoid; }
.next { margin-top: 0; break-before: page; }
</style></head><body>
<h1>${esc(d.profile.name)}</h1>
<p class="role">${esc(d.profile.hero?.role ?? d.profile.location)}</p>
<p class="links">${link('https://siddharthaudatala.com/')}${link(d.profile.links.linkedin.url)}${link(d.profile.links.github.url)}</p>
<p class="about">${esc(d.about.paragraphs[0])}</p>
<h2>Experience</h2>${shown(d.experience).map(job).join('')}
<h2 class="next">Projects</h2><div class="tight">${shown(d.projects).map(project).join('')}</div>
<h2>Skills</h2><p>${d.about.skills.map(esc).join(', ')}</p>
<h2>Education</h2><div class="tight">${shown(d.education).map(school).join('')}</div>
</body></html>`;

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
await page.evaluate(() => document.fonts.ready);
const pdf = await page.pdf({ preferCSSPageSize: true, tagged: true, outline: true, printBackground: true });
await browser.close();
writeFileSync(file('public/resume.pdf'), pdf);
console.log(`resume: wrote public/resume.pdf (${Math.round(pdf.length / 1024)} KB)`);
