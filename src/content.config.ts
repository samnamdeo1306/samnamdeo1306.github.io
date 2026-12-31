import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

// Files named draft-*.md show up in `npm run dev` only. They are also gitignored.
const pattern = import.meta.env.PROD ? ['**/*.md', '!**/draft-*.md'] : '**/*.md';

const posts = defineCollection({
  loader: glob({ base: './src/content/posts', pattern }),
  schema: z.object({
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    updated: z.coerce.date().optional(),
    // Picture on the post's card. Leave it out to get the layers pattern.
    cover: z.enum(['survival']).optional(),
  }),
});

const adrs = defineCollection({
  loader: glob({ base: './src/content/adrs', pattern }),
  schema: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    description: z.string(),
    date: z.coerce.date(),
    status: z.enum(['Proposed', 'Accepted', 'Superseded']),
  }),
});

export const collections = { posts, adrs };
