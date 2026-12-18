// Shared by the admin Pages Function and the admin UI so both report the same inline errors.
import { plainProfileSchema } from './schema';

export interface FieldIssue {
  /** Dotted path, arrays as indices: projects.0.problem */
  path: string;
  message: string;
}

const COMPLIANCE_TEXT: Record<string, string> = {
  'no-phone': 'Phone numbers are never published on this site. Remove it.',
  length: 'This is longer than allowed.',
  'artha-financial': 'Artha AI must stay flagged as a financial project (it carries the disclaimer).',
  'artha-denylist': 'Avoid guarantees, "risk-free", return percentages or profit claims for Artha AI.',
  'covalen-denylist': 'CovalenBridge copy cannot claim incorporation, certifications, compliance standards, clinical validation or patents.',
};

const dotted = (p: string) => p.replace(/\[(\d+)\]/g, '.$1');

/** Validate with the real site schema (structure + compliance). Never echoes offending values back. */
export function validateProfile(input: unknown): { ok: true; data: ReturnType<typeof plainProfileSchema.parse> } | { ok: false; issues: FieldIssue[] } {
  const r = plainProfileSchema.safeParse(input);
  if (r.success) return { ok: true, data: r.data };
  const issues: FieldIssue[] = r.error.issues.map((i) => {
    const m = /^\[compliance:([\w-]+)\] (.+?): /.exec(i.message);
    if (m) return { path: dotted(m[2]!), message: COMPLIANCE_TEXT[m[1]!] ?? 'Not allowed by the site rules.' };
    const path = i.path.map(String).join('.');
    if (i.code === 'too_small' && i.origin === 'string') return { path, message: 'Required' };
    if (i.code === 'too_big' && i.origin === 'string') return { path, message: `At most ${String(i.maximum)} characters` };
    if (i.code === 'invalid_format' && i.format === 'regex') return { path, message: 'Wrong format' };
    if (i.code === 'invalid_format' && i.format === 'email') return { path, message: 'Enter a valid email address' };
    if (i.code === 'invalid_type') return { path, message: 'Required' };
    return { path, message: i.message };
  });
  return { ok: false, issues };
}

/** Where uploaded images may be referenced from (profile.yaml is two levels under src/content). */
export const IMAGE_REF = /^\.\.\/assets\/images\/(?:projects\/)?[a-z0-9]+(?:-[a-z0-9]+)*\.(?:png|jpe?g|webp|svg)$/;

export function imageRefIssues(profile: {
  profile: { avatar: string; cover: string };
  projects: Array<{ previewImage: string }>;
}): FieldIssue[] {
  const out: FieldIssue[] = [];
  const check = (path: string, v: string) => {
    if (!IMAGE_REF.test(v)) out.push({ path, message: 'Use the image uploader (expected ../assets/images/<name>.png|jpg|webp|svg)' });
  };
  check('profile.avatar', profile.profile.avatar);
  check('profile.cover', profile.profile.cover);
  profile.projects.forEach((p, i) => check(`projects.${i}.previewImage`, p.previewImage));
  return out;
}
