// Shared by the contact form (build time: topic options) and functions/api/contact.ts (runtime validation).
// Never imported by browser scripts: zod stays out of the 10KB JS budget.
import { z } from 'zod';

export const TOPICS = [
  { value: 'general', label: 'Just saying hello' },
  { value: 'work', label: 'Working together' },
  { value: 'covalenbridge', label: 'CovalenBridge' },
  { value: 'nirman', label: 'Nirman' },
  { value: 'artha-ai', label: 'Artha AI' },
  { value: 'niyat', label: 'Niyat' },
] as const;

export type TopicValue = (typeof TOPICS)[number]['value'];
export const TOPIC_VALUES = TOPICS.map((t) => t.value) as [TopicValue, ...TopicValue[]];

/** Single-line fields must never carry CR/LF (mail header injection) or control characters. */
const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'control characters are not allowed');

export const contactSchema = z.object({
  name: oneLine(100),
  email: z.email().max(254),
  topic: z.enum(TOPIC_VALUES),
  message: z.string().trim().min(10).max(4000),
  /** Cloudflare Turnstile token (present only when the form ran in live mode). */
  token: z.string().max(4096).optional(),
});

export type ContactInput = z.infer<typeof contactSchema>;

/** Honeypot field name: looks like a real field to bots, is invisible and untabbable to people. */
export const HONEYPOT = 'company_url';
