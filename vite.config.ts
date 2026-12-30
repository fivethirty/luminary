import { defineConfig, type Plugin } from 'vite';

// Puts the CSS in the page, so the page never shows up without it.
const inlineCss: Plugin = {
  name: 'inline-css',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const page = bundle['index.html'];
    if (page?.type !== 'asset') throw new Error('No index.html');
    page.source = String(page.source).replace(
      /<link rel="stylesheet"[^>]*href="\/([^"]+)"[^>]*>/,
      (_, name) => {
        const css = bundle[name];
        if (css?.type !== 'asset') throw new Error(`No ${name}`);
        delete bundle[name];
        return `<style>${css.source}</style>`;
      }
    );
  },
};

export default defineConfig({
  build: { assetsInlineLimit: 0 },
  plugins: [inlineCss],
  resolve: { tsconfigPaths: true },
  worker: { format: 'es' },
});
