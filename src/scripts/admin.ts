import { imageRefIssues, validateProfile, type FieldIssue } from '../lib/admin-validate';
import type { Profile } from '../lib/schema';

type TabId = 'profile' | 'now' | 'about' | 'projects' | 'experience' | 'writing' | 'resume';

const TAB_IDS: TabId[] = ['profile', 'now', 'about', 'projects', 'experience', 'writing', 'resume'];

let state: Profile | null = null;
let fileSha = '';
let mode: 'loading' | 'live' | 'preview' = 'loading';
let dirty = false;
let busy = false;
let currentIssues: FieldIssue[] = [];

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const dot = $<HTMLElement>('[data-mode-dot]');
const chip = $<HTMLElement>('[data-chip]');
const saveBtn = $<HTMLButtonElement>('[data-save]');
const banner = $<HTMLElement>('#banner');
const themeBtn = $<HTMLButtonElement>('[data-theme-toggle]');

// ---- theme toggle (mirrors src/scripts/theme-toggle.ts, kept self-contained for /admin/)
function syncThemeBtn() {
  const dark = document.documentElement.dataset.theme === 'dark';
  themeBtn.setAttribute('aria-pressed', String(dark));
  themeBtn.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
}
syncThemeBtn();
themeBtn.addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try {
    localStorage.setItem('theme', next);
  } catch {
    // storage blocked
  }
  syncThemeBtn();
});

// ---- tabs (ARIA tablist + keyboard navigation)
const tabButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-tab]'));
const panels = new Map(
  Array.from(document.querySelectorAll<HTMLElement>('[data-panel]')).map((el) => [el.dataset.panel as TabId, el]),
);

function selectTab(id: TabId, focus = false) {
  for (const btn of tabButtons) {
    const active = btn.dataset.tab === id;
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
    if (active && focus) btn.focus();
  }
  for (const [pid, panel] of panels) {
    panel.hidden = pid !== id;
  }
}

tabButtons.forEach((btn, idx) => {
  btn.addEventListener('click', () => selectTab(btn.dataset.tab as TabId));
  btn.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      selectTab(TAB_IDS[(idx + 1) % TAB_IDS.length]!, true);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      selectTab(TAB_IDS[(idx - 1 + TAB_IDS.length) % TAB_IDS.length]!, true);
    } else if (e.key === 'Home') {
      e.preventDefault();
      selectTab(TAB_IDS[0]!, true);
    } else if (e.key === 'End') {
      e.preventDefault();
      selectTab(TAB_IDS[TAB_IDS.length - 1]!, true);
    }
  });
});

// ---- status & helpers
function setBanner(tone: 'info' | 'ok' | 'error', text: string, items: string[] = []) {
  banner.dataset.tone = tone;
  banner.textContent = '';
  if (!text && !items.length) return;
  const p = document.createElement('span');
  p.textContent = text;
  banner.appendChild(p);
  if (items.length) {
    const ul = document.createElement('ul');
    for (const item of items) {
      const li = document.createElement('li');
      li.textContent = item;
      ul.appendChild(li);
    }
    banner.appendChild(ul);
  }
}

function updateChrome() {
  dot.dataset.mode = mode;
  if (dirty) {
    chip.textContent = mode === 'live' ? 'Unsaved changes' : 'Preview · unsaved';
    chip.dataset.state = 'dirty';
  } else {
    chip.textContent = mode === 'live' ? 'Live · GitHub' : mode === 'preview' ? 'Preview mode' : 'Loading…';
    delete chip.dataset.state;
  }
  saveBtn.disabled = busy || !state;
  saveBtn.textContent = busy ? 'Saving…' : 'Save & Publish';
}

function markDirty() {
  dirty = true;
  updateChrome();
}

function tabForPath(path: string): TabId {
  if (path.startsWith('profile')) return 'profile';
  if (path.startsWith('now')) return 'now';
  if (path.startsWith('about')) return 'about';
  if (path.startsWith('projects')) return 'projects';
  if (path.startsWith('experience') || path.startsWith('education')) return 'experience';
  if (path.startsWith('writing')) return 'writing';
  return 'profile';
}

function updateBadges(issues: FieldIssue[]) {
  currentIssues = issues;
  const counts = new Map<TabId, number>();
  for (const iss of issues) {
    const t = tabForPath(iss.path);
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  for (const id of TAB_IDS) {
    const badge = document.querySelector<HTMLElement>(`[data-badge="${id}"]`);
    if (!badge) continue;
    const n = counts.get(id) ?? 0;
    badge.hidden = n === 0;
    badge.textContent = n ? String(n) : '';
  }
}

// ---- DOM builders (zero innerHTML / zero inline styles for strict CSP)
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  opts: { className?: string; text?: string; attrs?: Record<string, string> } = {},
  children: (Node | string | null | false | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (opts.className) node.className = opts.className;
  if (opts.text !== undefined) node.textContent = opts.text;
  if (opts.attrs) for (const [k, v] of Object.entries(opts.attrs)) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}

let uid = 0;
const nextId = (prefix: string) => `${prefix}-${++uid}`;

function textField(opts: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  type?: 'text' | 'email';
  multiline?: boolean;
  rows?: number;
  hint?: string;
  maxLength?: number;
  wide?: boolean;
  path?: string;
}) {
  const id = nextId('f');
  const errMsg = opts.path ? currentIssues.find((i) => i.path === opts.path)?.message ?? '' : '';
  const input = opts.multiline
    ? el('textarea', { attrs: { id, rows: String(opts.rows ?? 3) } })
    : el('input', { attrs: { id, type: opts.type ?? 'text' } });
  input.value = opts.value;
  if (opts.maxLength) input.maxLength = opts.maxLength;
  if (errMsg) input.setAttribute('aria-invalid', 'true');
  input.addEventListener('input', () => {
    opts.onChange(input.value);
    markDirty();
  });
  return el('div', { className: `fld${opts.wide ? ' wide' : ''}` }, [
    el('label', { text: opts.label, attrs: { for: id } }),
    input,
    opts.hint ? el('p', { className: 'hint', text: opts.hint }) : null,
    errMsg ? el('p', { className: 'err', text: errMsg }) : null,
  ]);
}

function selectField<T extends string>(opts: {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onChange: (v: T) => void;
}) {
  const id = nextId('s');
  const select = el('select', { attrs: { id } });
  for (const [val, text] of opts.options) {
    const opt = el('option', { text, attrs: { value: val } });
    if (val === opts.value) opt.selected = true;
    select.appendChild(opt);
  }
  select.addEventListener('change', () => {
    opts.onChange(select.value as T);
    markDirty();
  });
  return el('div', { className: 'fld' }, [el('label', { text: opts.label, attrs: { for: id } }), select]);
}

function checkboxField(opts: { label: string; checked: boolean; onChange: (v: boolean) => void; wide?: boolean }) {
  const id = nextId('c');
  const input = el('input', { attrs: { id, type: 'checkbox' } });
  input.checked = opts.checked;
  input.addEventListener('change', () => {
    opts.onChange(input.checked);
    markDirty();
  });
  return el('label', { className: `chk${opts.wide ? ' wide' : ''}`, attrs: { for: id } }, [input, document.createTextNode(opts.label)]);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result ?? '');
      const comma = s.indexOf(',');
      resolve(comma >= 0 ? s.slice(comma + 1) : s);
    };
    reader.onerror = () => reject(new Error('Could not read file'));
    reader.readAsDataURL(file);
  });
}

async function uploadAsset(targetPath: string, file: File): Promise<{ ok: boolean; ref: string | null; message: string | undefined }> {
  const contentBase64 = await fileToBase64(file);
  const res = await fetch('/api/admin', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch' },
    body: JSON.stringify({ action: 'upload_asset', path: targetPath, contentBase64 }),
  });
  const data = (await res.json()) as { ok?: boolean; ref?: string | null; message?: string };
  return { ok: Boolean(res.ok && data.ok), ref: data.ref ?? null, message: data.message };
}

function imageUploader(opts: {
  label: string;
  currentRef: string;
  baseName: string;
  widePreview?: boolean;
  onUploaded: (newRef: string) => void;
}) {
  const id = nextId('u');
  const input = el('input', { attrs: { id, type: 'file', accept: '.png,.jpg,.jpeg,.webp' } });
  const refCode = el('code', { text: opts.currentRef });
  const statusHint = el('p', { className: 'hint', text: 'PNG, JPEG, or WebP (max 4MB). Location and camera data are removed. Uploads directly to GitHub.' });

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const extMatch = /\.(png|jpe?g|webp)$/i.exec(file.name);
    if (!extMatch) {
      setBanner('error', 'Unsupported image format. Choose PNG, JPG, or WebP.');
      return;
    }
    const ext = extMatch[1]!.toLowerCase();
    const targetPath = `src/assets/images/${opts.baseName}.${ext}`;
    statusHint.textContent = 'Uploading…';
    try {
      const r = await uploadAsset(targetPath, file);
      if (!r.ok) {
        statusHint.textContent = r.message ?? 'Upload failed.';
        setBanner('error', r.message ?? 'Image upload failed.');
        return;
      }
      if (r.ref) {
        opts.onUploaded(r.ref);
        refCode.textContent = r.ref;
        markDirty();
      }
      statusHint.textContent = r.message ?? 'Uploaded.';
      setBanner('ok', r.message ?? `Uploaded ${targetPath}. Click Save & Publish to update profile.yaml.`);
    } catch {
      statusHint.textContent = 'Network error while uploading.';
      setBanner('error', 'Network error while uploading image.');
    } finally {
      input.value = '';
    }
  });

  const fileLabel = el('label', { className: 'file', attrs: { for: id } }, [document.createTextNode('Choose image…'), input]);
  return el('div', { className: 'fld wide' }, [
    el('span', { className: 'lbl', text: opts.label }),
    el('div', { className: 'upl' }, [el('div', { className: 'meta' }, [refCode, fileLabel, statusHint])]),
  ]);
}

// ---- section renderers
type Opening = NonNullable<Profile['profile']['hero']>;

/** The sentences at the top of the page. They share one draft, so clearing one field does not lose the others. */
function openingFields(d: Profile) {
  const now = d.profile.hero;
  const draft = { role: now?.role ?? '', line: now?.line ?? '', sub: now?.sub ?? '', before: now?.before ?? '' };
  const field = (key: keyof Opening, opts: { label: string; hint?: string; maxLength?: number; wide?: boolean }) =>
    textField({
      ...opts,
      value: draft[key],
      onChange: (v) => {
        draft[key] = v.trim();
        const { role, line, sub, before } = draft;
        // Without a big line the page shows the headline, and without a role the location.
        if (line) d.profile.hero = { role: role || d.profile.location, line, ...(sub && { sub }), ...(before && { before }) };
        else delete d.profile.hero;
      },
      path: `profile.hero.${key}`,
    });
  return [
    field('role', { label: 'Role, next to your name' }),
    field('line', { label: 'Big line (max 90 chars)', maxLength: 90, hint: 'One or two short sentences; each one starts on its own line.' }),
    field('sub', { label: 'Under the ring', wide: true }),
    field('before', { label: 'Where you work now, and before', wide: true }),
  ];
}

function renderProfilePanel(panel: HTMLElement, d: Profile) {
  panel.textContent = '';
  panel.append(
    el('h2', { text: 'Profile & Photos' }),
    el('p', { className: 'a-lead', text: 'The words at the top of the page, your photos, links, and Cal.com booking handle.' }),
    el('div', { className: 'a-section' }, [
      el('h3', { text: 'Identity' }),
      el('div', { className: 'a-grid two' }, [
        textField({ label: 'Full Name', value: d.profile.name, onChange: (v) => (d.profile.name = v), path: 'profile.name' }),
        textField({ label: 'Location', value: d.profile.location, onChange: (v) => (d.profile.location = v), path: 'profile.location' }),
        textField({
          label: 'Headline (max 90 chars)',
          value: d.profile.headline,
          maxLength: 90,
          hint: 'What Google and LinkedIn show under your name.',
          wide: true,
          onChange: (v) => (d.profile.headline = v),
          path: 'profile.headline',
        }),
        textField({
          label: 'Public Email Alias',
          type: 'email',
          value: d.profile.emailAlias,
          hint: 'Assembled client-side on click; never exposed raw in HTML.',
          onChange: (v) => (d.profile.emailAlias = v),
          path: 'profile.emailAlias',
        }),
        textField({
          label: 'Avatar Alt Text',
          value: d.profile.avatarAlt,
          onChange: (v) => (d.profile.avatarAlt = v),
          path: 'profile.avatarAlt',
        }),
      ]),
    ]),
    el('div', { className: 'a-section' }, [
      el('h3', { text: 'Top of the page' }),
      el('div', { className: 'a-grid two' }, openingFields(d)),
    ]),
    el('div', { className: 'a-section' }, [
      el('h3', { text: 'Photos' }),
      el('div', { className: 'a-grid' }, [
        imageUploader({
          label: 'Profile photo (bottom of every page)',
          currentRef: d.profile.avatar,
          baseName: 'avatar',
          onUploaded: (ref) => (d.profile.avatar = ref),
        }),
        imageUploader({
          label: 'Wide photo (page not found)',
          currentRef: d.profile.cover,
          baseName: 'cover',
          widePreview: true,
          onUploaded: (ref) => (d.profile.cover = ref),
        }),
      ]),
    ]),
    el('div', { className: 'a-section' }, [
      el('h3', { text: 'Links & Booking' }),
      el('div', { className: 'a-grid two' }, [
        textField({
          label: 'LinkedIn URL',
          value: d.profile.links.linkedin.url,
          onChange: (v) => (d.profile.links.linkedin.url = v),
          path: 'profile.links.linkedin.url',
        }),
        textField({
          label: 'GitHub URL',
          value: d.profile.links.github.url,
          onChange: (v) => (d.profile.links.github.url = v),
          path: 'profile.links.github.url',
        }),
        textField({
          label: 'Cal.com Handle',
          value: d.profile.booking.calHandle,
          hint: 'e.g. siddhartha (creates cal.com/siddhartha/15min & 30min)',
          wide: true,
          onChange: (v) => (d.profile.booking.calHandle = v),
          path: 'profile.booking.calHandle',
        }),
        textField({
          label: '15-min Call Note',
          value: d.profile.booking.note15,
          onChange: (v) => (d.profile.booking.note15 = v),
          path: 'profile.booking.note15',
        }),
        textField({
          label: '30-min Call Note',
          value: d.profile.booking.note30,
          onChange: (v) => (d.profile.booking.note30 = v),
          path: 'profile.booking.note30',
        }),
      ]),
    ]),
  );
}

function renderNowPanel(panel: HTMLElement, d: Profile) {
  panel.textContent = '';
  const linesWrap = el('div', { className: 'a-grid' });
  d.now.lines.forEach((line, idx) => {
    linesWrap.appendChild(
      textField({
        label: `Line ${idx + 1}`,
        value: line,
        onChange: (v) => (d.now.lines[idx] = v),
        path: `now.lines.${idx}`,
      }),
    );
  });
  panel.append(
    el('h2', { text: 'Now (Monthly Strip)' }),
    el('p', { className: 'a-lead', text: 'Up to 3 short lines of what you are focused on right now.' }),
    el('div', { className: 'a-section' }, [
      el('div', { className: 'a-grid' }, [
        textField({
          label: 'Updated Date (YYYY-MM-DD)',
          value: d.now.date,
          onChange: (v) => (d.now.date = v),
          path: 'now.date',
        }),
        linesWrap,
      ]),
    ]),
  );
}

function renderAboutPanel(panel: HTMLElement, d: Profile) {
  panel.textContent = '';
  const paras = el('div', { className: 'a-grid' });
  d.about.paragraphs.forEach((p, i) => {
    paras.appendChild(
      textField({
        label: `Paragraph ${i + 1}`,
        value: p,
        multiline: true,
        rows: 3,
        onChange: (v) => (d.about.paragraphs[i] = v),
        path: `about.paragraphs.${i}`,
      }),
    );
  });
  const principles = el('div', { className: 'a-grid' });
  d.about.principles.forEach((pr, i) => {
    principles.appendChild(
      el('div', { className: 'a-grid two' }, [
        textField({
          label: `Principle 0${i + 1} Title`,
          value: pr.title,
          onChange: (v) => (pr.title = v),
          path: `about.principles.${i}.title`,
        }),
        textField({
          label: `Principle 0${i + 1} Body`,
          value: pr.body,
          onChange: (v) => (pr.body = v),
          path: `about.principles.${i}.body`,
        }),
      ]),
    );
  });
  panel.append(
    el('h2', { text: 'About & Principles' }),
    el('p', { className: 'a-lead', text: '3 short bio paragraphs, skills chips, and 3 AI-building principles.' }),
    el('div', { className: 'a-section' }, [
      el('h3', { text: 'Sentence above the projects' }),
      textField({
        label: 'One sentence (max 90 chars)',
        value: d.about.claim ?? '',
        maxLength: 90,
        hint: 'Empty: the heading is "Projects".',
        onChange: (v) => {
          if (v.trim()) d.about.claim = v.trim();
          else delete d.about.claim;
        },
        path: 'about.claim',
      }),
    ]),
    el('div', { className: 'a-section' }, [el('h3', { text: 'Bio Paragraphs' }), paras]),
    el('div', { className: 'a-section' }, [
      el('h3', { text: 'Skills Chips' }),
      textField({
        label: 'Comma-separated skills',
        value: d.about.skills.join(', '),
        onChange: (v) => {
          d.about.skills = v
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
        },
      }),
    ]),
    el('div', { className: 'a-section' }, [el('h3', { text: 'Principles' }), principles]),
  );
}

function renderProjectsPanel(panel: HTMLElement, d: Profile) {
  panel.textContent = '';
  panel.append(
    el('h2', { text: 'Projects' }),
    el('p', { className: 'a-lead', text: 'Add new projects, edit case studies, or temporarily hide any card without deleting it.' }),
  );
  d.projects.forEach((proj, idx) => {
    const summaryTitle = el('span', { className: 'sum', text: proj.name || `Project ${idx + 1}` });
    const stagePill = el('span', { className: 'pill', text: proj.stage });
    const hiddenPill = proj.hidden ? el('span', { className: 'pill', text: 'Hidden', attrs: { 'data-kind': 'bad' } }) : null;

    const removeBtn = el('button', { className: 'btn btn-sm btn-danger', text: 'Remove project', attrs: { type: 'button' } });
    removeBtn.addEventListener('click', () => {
      if (d.projects.length <= 1) return;
      d.projects.splice(idx, 1);
      markDirty();
      renderProjectsPanel(panel, d);
    });

    const card = el('details', { className: 'card', attrs: idx === 0 ? { open: '' } : {} }, [
      el('summary', {}, [summaryTitle, stagePill, hiddenPill]),
      el('div', { className: 'card-body' }, [
        el('div', { className: 'a-grid two' }, [
          textField({
            label: 'Project Name',
            value: proj.name,
            onChange: (v) => {
              proj.name = v;
              summaryTitle.textContent = v || `Project ${idx + 1}`;
            },
            path: `projects.${idx}.name`,
          }),
          textField({
            label: 'URL Slug',
            value: proj.slug,
            hint: 'Lowercase letters, numbers, hyphens (used for /projects/<slug>/)',
            onChange: (v) => (proj.slug = v),
            path: `projects.${idx}.slug`,
          }),
          selectField({
            label: 'Stage',
            value: proj.stage,
            options: [
              ['POC', 'POC'],
              ['Beta', 'Beta'],
              ['Live', 'Live'],
            ],
            onChange: (v) => {
              proj.stage = v;
              stagePill.textContent = v;
            },
          }),
          selectField({
            label: 'Action Type',
            value: proj.ctaType,
            options: [
              ['talk', 'Talk to me about this'],
              ['follow', 'Follow along'],
            ],
            onChange: (v) => (proj.ctaType = v),
          }),
          checkboxField({
            label: 'Temporarily hide from public site',
            checked: Boolean(proj.hidden),
            onChange: (v) => {
              proj.hidden = v;
              renderProjectsPanel(panel, d);
            },
          }),
          checkboxField({
            label: 'Financial project (displays Not financial advice disclaimer)',
            checked: Boolean(proj.financial),
            onChange: (v) => (proj.financial = v),
          }),
          textField({
            label: 'What it refuses (max 90 chars)',
            value: proj.refuses ?? '',
            maxLength: 90,
            hint: 'The big sentence on the card and on its LinkedIn picture. Empty: the problem is shown instead.',
            wide: true,
            onChange: (v) => {
              if (v.trim()) proj.refuses = v.trim();
              else delete proj.refuses;
            },
            path: `projects.${idx}.refuses`,
          }),
          textField({ label: 'Problem', value: proj.problem, multiline: true, rows: 2, wide: true, onChange: (v) => (proj.problem = v), path: `projects.${idx}.problem` }),
          textField({ label: 'Built', value: proj.built, multiline: true, rows: 2, wide: true, onChange: (v) => (proj.built = v), path: `projects.${idx}.built` }),
          textField({ label: 'Result', value: proj.result, multiline: true, rows: 2, wide: true, onChange: (v) => (proj.result = v), path: `projects.${idx}.result` }),
          textField({
            label: 'Optional Metric Highlight',
            value: proj.metric ?? '',
            onChange: (v) => (proj.metric = v.trim() ? v : null),
            path: `projects.${idx}.metric`,
          }),
          textField({
            label: 'Tech Stack (comma-separated)',
            value: proj.stack.join(', '),
            onChange: (v) => {
              proj.stack = v
                .split(',')
                .map((s) => s.trim())
                .filter(Boolean);
            },
          }),
          imageUploader({
            label: 'Preview Image (16:9)',
            currentRef: proj.previewImage,
            baseName: `project-${proj.slug || idx}`,
            onUploaded: (ref) => (proj.previewImage = ref),
          }),
        ]),
        el('p', { className: 'subhead', text: 'Case Study Modal / Page' }),
        el('div', { className: 'a-grid' }, [
          textField({ label: 'Problem', value: proj.caseStudy.problem, multiline: true, rows: 2, onChange: (v) => (proj.caseStudy.problem = v), path: `projects.${idx}.caseStudy.problem` }),
          textField({ label: 'Approach', value: proj.caseStudy.approach, multiline: true, rows: 2, onChange: (v) => (proj.caseStudy.approach = v), path: `projects.${idx}.caseStudy.approach` }),
          textField({ label: 'What I Learned', value: proj.caseStudy.learned, multiline: true, rows: 2, onChange: (v) => (proj.caseStudy.learned = v), path: `projects.${idx}.caseStudy.learned` }),
          textField({ label: "What's Next", value: proj.caseStudy.next, multiline: true, rows: 2, onChange: (v) => (proj.caseStudy.next = v), path: `projects.${idx}.caseStudy.next` }),
        ]),
        d.projects.length > 1 ? el('div', { className: 'card-actions' }, [removeBtn]) : null,
      ]),
    ]);
    panel.appendChild(card);
  });

  const addBtn = el('button', { className: 'btn add', text: '+ Add project', attrs: { type: 'button' } });
  addBtn.addEventListener('click', () => {
    const n = d.projects.length + 1;
    d.projects.push({
      slug: `project-${n}`,
      name: `New Project ${n}`,
      hidden: false,
      financial: false,
      problem: 'Describe the problem.',
      built: 'Describe what you built.',
      result: 'Describe the outcome.',
      stage: 'POC',
      stack: ['TypeScript'],
      metric: null,
      previewImage: d.projects[0]?.previewImage ?? '../assets/images/projects/nirman.svg',
      ctaLabel: 'Talk to me about this',
      ctaType: 'talk',
      caseStudy: {
        problem: 'Problem details.',
        approach: 'Approach details.',
        learned: 'What you learned.',
        next: 'What comes next.',
      },
    });
    markDirty();
    renderProjectsPanel(panel, d);
  });
  panel.appendChild(addBtn);
}

function renderExperiencePanel(panel: HTMLElement, d: Profile) {
  panel.textContent = '';
  panel.append(
    el('h2', { text: 'Experience & Education' }),
    el('p', { className: 'a-lead', text: 'Update roles, add new entries, or temporarily hide any item.' }),
    el('p', { className: 'subhead', text: 'Experience' }),
  );

  d.experience.forEach((exp, idx) => {
    const sum = el('span', { className: 'sum', text: `${exp.role} · ${exp.org}` });
    const hiddenPill = exp.hidden ? el('span', { className: 'pill', text: 'Hidden', attrs: { 'data-kind': 'bad' } }) : null;
    const removeBtn = el('button', { className: 'btn btn-sm btn-danger', text: 'Remove role', attrs: { type: 'button' } });
    removeBtn.addEventListener('click', () => {
      if (d.experience.length <= 1) return;
      d.experience.splice(idx, 1);
      markDirty();
      renderExperiencePanel(panel, d);
    });

    panel.appendChild(
      el('details', { className: 'card', attrs: idx === 0 ? { open: '' } : {} }, [
        el('summary', {}, [sum, hiddenPill]),
        el('div', { className: 'card-body' }, [
          el('div', { className: 'a-grid two' }, [
            textField({
              label: 'Role',
              value: exp.role,
              onChange: (v) => {
                exp.role = v;
                sum.textContent = `${exp.role} · ${exp.org}`;
              },
            }),
            textField({
              label: 'Company / Organization',
              value: exp.org,
              onChange: (v) => {
                exp.org = v;
                sum.textContent = `${exp.role} · ${exp.org}`;
              },
            }),
            textField({
              label: 'Client (optional)',
              value: exp.client ?? '',
              onChange: (v) => (exp.client = v.trim() || undefined),
            }),
            checkboxField({
              label: 'Temporarily hide',
              checked: Boolean(exp.hidden),
              onChange: (v) => {
                exp.hidden = v;
                renderExperiencePanel(panel, d);
              },
            }),
            textField({ label: 'Start (YYYY-MM)', value: exp.start, onChange: (v) => (exp.start = v) }),
            textField({
              label: 'End (YYYY-MM or blank for Present)',
              value: exp.end ?? '',
              onChange: (v) => (exp.end = v.trim() || null),
            }),
            textField({
              label: 'Outcome Bullets (one per line)',
              value: exp.bullets.join('\n'),
              multiline: true,
              rows: 4,
              wide: true,
              onChange: (v) => {
                exp.bullets = v
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean);
              },
            }),
          ]),
          d.experience.length > 1 ? el('div', { className: 'card-actions' }, [removeBtn]) : null,
        ]),
      ]),
    );
  });

  const addExp = el('button', { className: 'btn add', text: '+ Add experience', attrs: { type: 'button' } });
  addExp.addEventListener('click', () => {
    d.experience.push({
      role: 'New Role',
      org: 'Company',
      hidden: false,
      start: '2026-01',
      end: null,
      bullets: ['Key outcome bullet.'],
    });
    markDirty();
    renderExperiencePanel(panel, d);
  });
  panel.appendChild(addExp);

  panel.appendChild(el('p', { className: 'subhead', text: 'Education' }));
  d.education.forEach((ed, idx) => {
    const sum = el('span', { className: 'sum', text: ed.school || `Education ${idx + 1}` });
    const hiddenPill = ed.hidden ? el('span', { className: 'pill', text: 'Hidden', attrs: { 'data-kind': 'bad' } }) : null;
    panel.appendChild(
      el('details', { className: 'card' }, [
        el('summary', {}, [sum, hiddenPill]),
        el('div', { className: 'card-body' }, [
          el('div', { className: 'a-grid two' }, [
            textField({
              label: 'School',
              value: ed.school,
              onChange: (v) => {
                ed.school = v;
                sum.textContent = v;
              },
            }),
            textField({ label: 'Degree / Credential', value: ed.credential, onChange: (v) => (ed.credential = v) }),
            textField({ label: 'Period', value: ed.period, onChange: (v) => (ed.period = v) }),
            checkboxField({
              label: 'Temporarily hide',
              checked: Boolean(ed.hidden),
              onChange: (v) => {
                ed.hidden = v;
                renderExperiencePanel(panel, d);
              },
            }),
          ]),
        ]),
      ]),
    );
  });
}

function renderWritingPanel(panel: HTMLElement, d: Profile) {
  panel.textContent = '';
  panel.append(
    el('h2', { text: 'Writing' }),
    el('p', { className: 'a-lead', text: 'LinkedIn posts and build notes (listed newest-first).' }),
  );
  d.writing.forEach((w, idx) => {
    const sum = el('span', { className: 'sum', text: w.title || `Post ${idx + 1}` });
    const hiddenPill = w.hidden ? el('span', { className: 'pill', text: 'Hidden', attrs: { 'data-kind': 'bad' } }) : null;
    const removeBtn = el('button', { className: 'btn btn-sm btn-danger', text: 'Remove post', attrs: { type: 'button' } });
    removeBtn.addEventListener('click', () => {
      if (d.writing.length <= 1) return;
      d.writing.splice(idx, 1);
      markDirty();
      renderWritingPanel(panel, d);
    });

    panel.appendChild(
      el('details', { className: 'card', attrs: idx === 0 ? { open: '' } : {} }, [
        el('summary', {}, [sum, hiddenPill]),
        el('div', { className: 'card-body' }, [
          el('div', { className: 'a-grid two' }, [
            textField({
              label: 'Title',
              value: w.title,
              wide: true,
              onChange: (v) => {
                w.title = v;
                sum.textContent = v;
              },
            }),
            textField({ label: 'LinkedIn / Article URL', value: w.url, wide: true, onChange: (v) => (w.url = v) }),
            textField({ label: 'Date (YYYY-MM-DD)', value: w.date, onChange: (v) => (w.date = v) }),
            selectField({
              label: 'Type',
              value: w.kind,
              options: [
                ['linkedin', 'LinkedIn post'],
                ['build-note', 'Build note'],
              ],
              onChange: (v) => (w.kind = v),
            }),
            checkboxField({
              label: 'Temporarily hide',
              checked: Boolean(w.hidden),
              onChange: (v) => {
                w.hidden = v;
                renderWritingPanel(panel, d);
              },
            }),
          ]),
          d.writing.length > 1 ? el('div', { className: 'card-actions' }, [removeBtn]) : null,
        ]),
      ]),
    );
  });

  const addPost = el('button', { className: 'btn add', text: '+ Add writing post', attrs: { type: 'button' } });
  addPost.addEventListener('click', () => {
    const today = new Date().toISOString().slice(0, 10);
    d.writing.unshift({
      title: 'New LinkedIn Post',
      url: 'https://www.linkedin.com/in/',
      date: today,
      kind: 'linkedin',
      hidden: false,
    });
    markDirty();
    renderWritingPanel(panel, d);
  });
  panel.appendChild(addPost);
}

function renderResumePanel(panel: HTMLElement) {
  panel.textContent = '';
  const id = nextId('pdf');
  const input = el('input', { attrs: { id, type: 'file', accept: '.pdf,application/pdf' } });
  const statusHint = el('p', {
    className: 'hint',
    text: 'PDF only (max 5MB). Automatically scanned to make sure no phone number is published.',
  });

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    statusHint.textContent = 'Scanning and uploading…';
    try {
      const r = await uploadAsset('public/resume.pdf', file);
      if (!r.ok) {
        statusHint.textContent = r.message ?? 'Upload rejected.';
        setBanner('error', r.message ?? 'Resume upload rejected.');
        return;
      }
      statusHint.textContent = r.message ?? 'Uploaded public/resume.pdf.';
      setBanner('ok', r.message ?? 'Uploaded public/resume.pdf.');
    } catch {
      statusHint.textContent = 'Network error while uploading PDF.';
      setBanner('error', 'Network error while uploading PDF.');
    } finally {
      input.value = '';
    }
  });

  panel.append(
    el('h2', { text: 'Resume PDF' }),
    el('p', { className: 'a-lead', text: 'Replaces public/resume.pdf linked from your site footer.' }),
    el('div', { className: 'a-section' }, [
      el('div', { className: 'upl' }, [
        el('div', { className: 'meta' }, [
          el('code', { text: 'public/resume.pdf' }),
          el('label', { className: 'file', attrs: { for: id } }, [document.createTextNode('Upload Resume PDF…'), input]),
          statusHint,
          el('a', { text: 'Open current /resume.pdf', attrs: { href: '/resume.pdf', target: '_blank', rel: 'noopener noreferrer' } }),
        ]),
      ]),
    ]),
  );
}

function renderAll() {
  if (!state) return;
  renderProfilePanel(panels.get('profile')!, state);
  renderNowPanel(panels.get('now')!, state);
  renderAboutPanel(panels.get('about')!, state);
  renderProjectsPanel(panels.get('projects')!, state);
  renderExperiencePanel(panels.get('experience')!, state);
  renderWritingPanel(panels.get('writing')!, state);
  renderResumePanel(panels.get('resume')!);
}

// ---- save handler
saveBtn.addEventListener('click', async () => {
  if (!state || busy) return;
  const v = validateProfile(state);
  const issues = v.ok ? imageRefIssues(v.data) : v.issues;
  updateBadges(issues);
  if (!v.ok || issues.length) {
    setBanner(
      'error',
      `Fix ${issues.length} validation issue${issues.length === 1 ? '' : 's'} before saving:`,
      issues.slice(0, 6).map((i) => `${i.path}: ${i.message}`),
    );
    renderAll();
    selectTab(tabForPath(issues[0]!.path));
    return;
  }

  busy = true;
  updateChrome();
  setBanner('info', 'Saving to GitHub…');
  try {
    const res = await fetch('/api/admin', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'fetch' },
      body: JSON.stringify({ action: 'save_profile', profile: v.data, sha: fileSha }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      mode?: 'live' | 'preview';
      message?: string;
      sha?: string;
      errors?: FieldIssue[];
    };
    if (!res.ok || !data.ok) {
      if (Array.isArray(data.errors)) {
        updateBadges(data.errors);
        setBanner(
          'error',
          'Server rejected the profile:',
          data.errors.map((e) => `${e.path}: ${e.message}`),
        );
      } else {
        setBanner('error', data.message ?? 'Save failed.');
      }
      return;
    }
    if (data.sha) fileSha = data.sha;
    dirty = false;
    updateBadges([]);
    setBanner('ok', data.message ?? 'Saved.');
  } catch {
    setBanner('error', 'Network error while saving.');
  } finally {
    busy = false;
    updateChrome();
  }
});

// ---- boot
async function boot() {
  try {
    const res = await fetch('/api/admin', { headers: { accept: 'application/json' } });
    const data = (await res.json()) as { mode?: 'live' | 'preview'; profile?: Profile; sha?: string; message?: string };
    if (!res.ok || !data.profile) {
      mode = 'preview';
      setBanner('error', data.message ?? 'Could not load profile.');
      updateChrome();
      return;
    }
    mode = data.mode ?? 'preview';
    state = data.profile;
    fileSha = data.sha ?? '';
    renderAll();
    setBanner(mode === 'live' ? 'ok' : 'info', mode === 'live' ? 'Connected to GitHub. Edits publish automatically in ~40s.' : data.message ?? 'Preview mode.');
  } catch {
    setBanner('error', 'Could not reach /api/admin.');
  } finally {
    updateChrome();
  }
}

void boot();
