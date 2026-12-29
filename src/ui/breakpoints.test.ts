import { describe, expect, test } from 'bun:test';

const VIEWPORT_WIDTHS = ['40rem', '68rem'];

const VIEWPORT_MEDIA_QUERY =
  /@media\s*\(\s*(?:(?:min|max)-width\s*:\s*|width\s*[<>]=?\s*)(\d+(?:\.\d+)?(?:px|r?em))/g;

describe('responsive breakpoints', () => {
  test('uses the canonical viewport widths in every stylesheet', async () => {
    const widths = new Set<string>();

    for (const path of new Bun.Glob('src/**/*.css').scanSync('.')) {
      const css = await Bun.file(path).text();
      for (const match of css.matchAll(VIEWPORT_MEDIA_QUERY)) {
        widths.add(match[1]);
      }
    }

    expect([...widths].sort()).toEqual(VIEWPORT_WIDTHS);
  });
});
