import { defineCollection } from 'astro:content';
import { file } from 'astro/loaders';
import { parse } from 'yaml';
import { createProfileSchema } from './lib/schema';

// One file, one entry (id: "profile"). Edit src/content/profile.yaml only.
const profile = defineCollection({
  loader: file('src/content/profile.yaml', {
    parser: (text) => ({ profile: parse(text) as Record<string, unknown> }),
  }),
  schema: ({ image }) => createProfileSchema(image),
});

export const collections = { profile };
