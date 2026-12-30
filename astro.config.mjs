import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://samnamdeo1306.github.io',
  markdown: {
    // Leave mermaid blocks as plain text; Mermaid.astro draws them in the browser.
    syntaxHighlight: { type: 'shiki', excludeLangs: ['mermaid', 'math'] },
    shikiConfig: {
      themes: { light: 'github-light', dark: 'github-dark' },
    },
  },
});
