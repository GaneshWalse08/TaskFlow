// Bundles an app with the workspace packages it uses. npm packages stay external.
// Usage, from the app's folder: node ../../scripts/bundle.mjs <entry.ts> [...more entries]
import { build } from 'esbuild';

await build({
  entryPoints: process.argv.slice(2),
  outdir: 'dist',
  // Puts every entry directly in dist/, whatever folder its source is in.
  entryNames: '[name]',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  plugins: [
    {
      name: 'external-npm-packages',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, ({ path, kind }) =>
          kind === 'entry-point' || path.startsWith('@taskflow/') || /^[A-Za-z]:/.test(path)
            ? undefined
            : { path, external: true },
        );
      },
    },
  ],
});
