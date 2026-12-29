import type { BunPlugin } from 'bun';

// Component templates are imported as text, but after an edit Bun's dev server
// forgets that and serves them empty until it restarts. Loading them as text
// here avoids it. Delete this, and its lines in bunfig.toml, once Bun fixes
// https://github.com/oven-sh/bun/issues/22533.
export default {
  name: 'html-text',
  setup(build) {
    build.onLoad({ filter: /[\\/]src[\\/]ui[\\/].*\.html$/ }, async (args) => ({
      loader: 'text',
      contents: await Bun.file(args.path).text(),
    }));
  },
} satisfies BunPlugin;
