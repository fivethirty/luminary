import { rm } from 'node:fs/promises';

// Puts the built CSS in the page, so the page never shows up without it.
const PAGE = 'dist/index.html';
const LINK = /<link rel="stylesheet"[^>]*href="\.\/([^"]+)"[^>]*>/;

const html = await Bun.file(PAGE).text();
const file = html.match(LINK)?.[1];
if (!file) throw new Error(`No stylesheet in ${PAGE}`);

const css = await Bun.file(`dist/${file}`).text();
await Bun.write(
  PAGE,
  html.replace(LINK, () => `<style>${css}</style>`)
);
await rm(`dist/${file}`);
