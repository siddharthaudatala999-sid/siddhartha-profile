import { z } from 'zod';
import { checkProfile } from './compliance';

export const PROJECT_SLUGS = ['covalenbridge', 'nirman', 'artha-ai', 'niyat'] as const;

const text = z.string().min(1);

const slugText = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase letters, numbers, and hyphens');

/**
 * `image` is Astro's `image()` helper at build time (so assets are validated and
 * optimised) and a plain string schema when validated outside Astro (scripts/tests).
 */
export function createProfileSchema<I extends z.ZodType>(image: () => I) {
  const project = z
    .object({
      slug: slugText,
      name: text,
      hidden: z.boolean().optional().default(false),
      financial: z.boolean(),
      problem: text,
      built: text,
      result: text,
      stage: z.enum(['POC', 'Beta', 'Live']),
      stack: z.array(text).min(1),
      metric: text.nullable(),
      // One sentence: what this project will not do. Optional; shown large on the card, next to its small demo.
      refuses: text.max(90).optional(),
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
          // Words at the top of the homepage. Optional: without them the headline and location are shown.
          hero: z.object({ role: text, line: text.max(90), sub: text.optional(), before: text.optional() }).strict().optional(),
          avatar: image(),
          avatarAlt: text,
          cover: image(),
          currentlyBuilding: z
            .array(z.object({ label: text, slug: slugText }).strict())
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
          // Heading above the projects. Optional: without it the section is called "Projects".
          claim: text.max(90).optional(),
          skills: z.array(text).min(1),
          principles: z.array(z.object({ title: text, body: text }).strict()).length(3),
        })
        .strict(),
      projects: z.array(project).min(1),
      howIBuild: z
        .object({
          intro: text,
          loop: z.array(z.object({ label: text, note: text }).strict()).length(5),
          nodes: z.array(z.object({ id: text, label: text, role: text }).strict()).min(2),
          flow: z.array(z.object({ from: text, to: text }).strict()).min(1),
          note: text.optional(),
        })
        .strict(),
      experience: z
        .array(
          z
            .object({
              role: text,
              org: text,
              client: text.optional(),
              hidden: z.boolean().optional().default(false),
              start: z.string().regex(/^\d{4}-\d{2}$/),
              end: z.string().regex(/^\d{4}-\d{2}$/).nullable(),
              bullets: z.array(text).min(1),
            })
            .strict(),
        )
        .min(1),
      education: z
        .array(z.object({ school: text, credential: text, period: text, hidden: z.boolean().optional().default(false) }).strict())
        .min(1),
      writing: z
        .array(
          z
            .object({
              title: text,
              url: text,
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              kind: z.enum(['linkedin', 'build-note']),
              hidden: z.boolean().optional().default(false),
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
      if (slugs.size !== data.projects.length) {
        ctx.addIssue({ code: 'custom', message: 'projects must have unique slugs', path: ['projects'] });
      }
      data.profile.currentlyBuilding.forEach((c, i) => {
        if (!slugs.has(c.slug)) {
          ctx.addIssue({ code: 'custom', message: 'currentlyBuilding references unknown project slug', path: ['profile', 'currentlyBuilding', i, 'slug'] });
        }
      });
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
