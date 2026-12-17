import { z } from 'zod';
import { checkProfile } from './compliance';

export const PROJECT_SLUGS = ['covalenbridge', 'nirman', 'artha-ai', 'niyat'] as const;

const text = z.string().min(1);

/**
 * `image` is Astro's `image()` helper at build time (so assets are validated and
 * optimised) and a plain string schema when validated outside Astro (scripts/tests).
 */
export function createProfileSchema<I extends z.ZodType>(image: () => I) {
  const project = z
    .object({
      slug: z.enum(PROJECT_SLUGS),
      name: text,
      financial: z.boolean(),
      problem: text,
      built: text,
      result: text,
      stage: z.enum(['POC', 'Beta', 'Live']),
      stack: z.array(text).min(1),
      metric: text.nullable(),
      previewImage: image(),
      ctaLabel: text,
      ctaType: z.enum(['talk', 'follow']),
      caseStudy: z
        .object({ problem: text, approach: text, learned: text, next: text })
        .strict(),
    })
    .strict();

  const link = z.object({ label: text, url: text }).strict();

  return z
    .object({
      profile: z
        .object({
          name: text,
          location: text,
          headline: text.max(90),
          avatar: image(),
          avatarAlt: text,
          cover: image(),
          currentlyBuilding: z
            .array(z.object({ label: text, slug: z.enum(PROJECT_SLUGS) }).strict())
            .min(1),
          links: z.object({ linkedin: link, github: link }).strict(),
          booking: z
            .object({ calHandle: text, label15: text, note15: text, label30: text, note30: text })
            .strict(),
          // Never rendered raw into HTML. Assembled client-side in PR 5.
          emailAlias: z.email(),
        })
        .strict(),
      now: z
        .object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), lines: z.array(text).min(1).max(3) })
        .strict(),
      about: z
        .object({
          paragraphs: z.array(text).length(3),
          skills: z.array(text).min(1),
          principles: z.array(z.object({ title: text, body: text }).strict()).length(3),
        })
        .strict(),
      projects: z.array(project).length(4),
      howIBuild: z
        .object({
          intro: text,
          loop: z.array(z.object({ label: text, note: text }).strict()).length(5),
          nodes: z.array(z.object({ id: text, label: text, role: text }).strict()).min(2),
          flow: z.array(z.object({ from: text, to: text }).strict()).min(1),
        })
        .strict(),
      experience: z
        .array(
          z
            .object({
              role: text,
              org: text,
              client: text,
              start: z.string().regex(/^\d{4}-\d{2}$/),
              end: z.string().regex(/^\d{4}-\d{2}$/).nullable(),
              bullets: z.array(text).length(3),
            })
            .strict(),
        )
        .min(1),
      education: z
        .array(z.object({ school: text, credential: text, period: text }).strict())
        .min(1),
      writing: z
        .array(
          z
            .object({
              title: text,
              url: text,
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              kind: z.enum(['linkedin', 'build-note']),
            })
            .strict(),
        )
        .min(1),
    })
    .strict()
    .superRefine((data, ctx) => {
      for (const v of checkProfile(data)) {
        ctx.addIssue({ code: 'custom', message: `[compliance:${v.rule}] ${v.path}: ${v.detail}`, path: [] });
      }
      const slugs = new Set(data.projects.map((p) => p.slug));
      if (slugs.size !== PROJECT_SLUGS.length) {
        ctx.addIssue({ code: 'custom', message: 'projects must contain each slug exactly once', path: ['projects'] });
      }
      const ids = new Set(data.howIBuild.nodes.map((n) => n.id));
      data.howIBuild.flow.forEach((f, i) => {
        if (!ids.has(f.from) || !ids.has(f.to)) {
          ctx.addIssue({ code: 'custom', message: 'flow references unknown node', path: ['howIBuild', 'flow', i] });
        }
      });
      for (let i = 1; i < data.writing.length; i++) {
        if (data.writing[i]!.date > data.writing[i - 1]!.date) {
          ctx.addIssue({ code: 'custom', message: 'writing must be newest-first', path: ['writing', i, 'date'] });
        }
      }
    });
}

export const plainProfileSchema = createProfileSchema(() => z.string().min(1));
export type Profile = z.infer<typeof plainProfileSchema>;
