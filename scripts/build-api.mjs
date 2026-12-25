import { build } from 'esbuild';
import fs from 'node:fs';

// Bundle our own TypeScript; third-party packages stay in node_modules so native parts load normally.
await build({
  entryPoints: { server: 'apps/api/src/server.ts', cli: 'apps/api/src/cli.ts', 'io-worker': 'apps/api/src/io-worker.ts' }, outdir: 'dist/api', outExtension: { '.js': '.mjs' }, bundle: true, platform: 'node', format: 'esm', target: 'node22', sourcemap: true, logLevel: 'info',
  plugins: [{ name: 'externals', setup(b) { b.onResolve({ filter: /^[^./]/ }, (a) => (a.path.startsWith('@pos/') || a.kind === 'entry-point' ? undefined : { path: a.path, external: true })); } }],
});
fs.chmodSync('dist/api/server.mjs', 0o644);
