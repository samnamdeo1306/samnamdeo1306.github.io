# samnamdeo1306.github.io

Source for <https://samnamdeo1306.github.io>: technical posts and architecture decision records.
Built with [Astro](https://astro.build) and deployed to GitHub Pages on every push to `main`.

## Run it

Needs Node 22.23.4 or later.

```sh
npm install
npm run dev      # live preview at http://localhost:4321, drafts included
npm run build    # the published site, in dist/
```

## Write a post

Add a Markdown file to `src/content/posts/`. The filename becomes the URL.

```md
---
title: The title
description: One sentence for lists and link previews.
date: 2026-01-31
---
```

Each post gets a layered pattern on its card. To draw a picture for one, add it to
`src/components/Cover.astro` and name it in the post's `cover` field.

The site's name and tagline live in `src/lib/site.ts`.

Decision records go in `src/content/adrs/` and also need a `number` and a `status`
(`Proposed`, `Accepted` or `Superseded`).

A file named `draft-something.md` appears in the local preview only: Git ignores it and the
build skips it. Rename it to publish it.

Fenced `mermaid` blocks become diagrams.
