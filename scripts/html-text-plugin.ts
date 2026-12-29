import type { BunPlugin } from 'bun';

// Component templates are imported as text, but after an edit Bun's dev server
// forgets that and serves them empty until it restarts. Loading them as text
// here avoids it. Delete this, and its lines in bunfig.toml, once Bun fixes
// https://github.com/oven-sh/bun/issues/22533.
// Some editors save by replacing the file, so it can be missing for a moment.
async function readTemplate(path: string): Promise<string> {
  for (let tries = 0; tries < 20; tries++) {
    if (await Bun.file(path).exists()) break;
    await Bun.sleep(10);
  }
  return Bun.file(path).text();
}

export default {
  name: 'html-text',
  setup(build) {
    build.onLoad({ filter: /[\\/]src[\\/]ui[\\/].*\.html$/ }, async (args) => ({
      loader: 'text',
      contents: await readTemplate(args.path),
    }));
  },
} satisfies BunPlugin;
