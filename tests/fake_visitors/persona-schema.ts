import { z } from 'zod';

export const CONFIDENTIAL_BANK_DENYLIST = /\bRBC\b|RBISWEB|Royal Bank/i;

const viewportSchema = z
  .object({
    width: z.number().int().min(320).max(2560),
    height: z.number().int().min(480).max(1600),
    label: z.string().min(1),
  })
  .strict();

export const personaSchema = z
  .object({
    id: z.string().regex(/^P[1-6]$/),
    slug: z.string().regex(/^[a-z0-9-]+$/),
    name: z.string().min(1),
    role: z.string().min(1),
    entry_source: z.string().min(1),
    viewports: z.array(viewportSchema).min(1),
    first_viewport_only_before_scroll: z.boolean(),
    exploratory_enabled: z.boolean(),
    goals: z.array(z.string().min(1)).min(2),
    skepticism_triggers: z.array(z.string().min(1)).min(2),
    must_verify_assertions: z.array(z.string().regex(/^MV-[A-Z0-9-]+$/)).min(1),
    /** Never embed must_verify_assertions IDs or answer keys inside exploratory_prompt. */
    exploratory_prompt: z.string().min(20).optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const raw = JSON.stringify(data);
    if (CONFIDENTIAL_BANK_DENYLIST.test(raw)) {
      ctx.addIssue({ code: 'custom', message: 'Persona file must not contain confidential client/bank names', path: [] });
    }
    if (data.exploratory_enabled && !data.exploratory_prompt) {
      ctx.addIssue({ code: 'custom', message: 'exploratory_prompt is required when exploratory_enabled is true', path: ['exploratory_prompt'] });
    }
    if (data.exploratory_prompt) {
      for (const id of data.must_verify_assertions) {
        if (data.exploratory_prompt.includes(id)) {
          ctx.addIssue({ code: 'custom', message: `exploratory_prompt must not leak assertion ID ${id}`, path: ['exploratory_prompt'] });
        }
      }
    }
  });

export type Persona = z.infer<typeof personaSchema>;

export function deriveDevice(viewports: Persona['viewports']): 'mobile' | 'desktop' | 'both' {
  const hasMobile = viewports.some((v) => v.width <= 480);
  const hasDesktop = viewports.some((v) => v.width >= 1024);
  if (hasMobile && hasDesktop) return 'both';
  return hasMobile ? 'mobile' : 'desktop';
}
