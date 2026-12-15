// Generates the Prisma client as JavaScript. Prisma only writes TypeScript, so the
// types are removed from its output. Usage: npm run db:generate
import { execSync } from 'node:child_process';
import { globSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const out = 'src/generated';

rmSync(new URL(out, import.meta.url), { recursive: true, force: true });
execSync('prisma generate', { cwd, stdio: 'inherit' });
const files = globSync(`${out}/**/*.ts`, { cwd });
await build({ absWorkingDir: cwd, entryPoints: files, outbase: out, outdir: out, target: 'node24', logLevel: 'warning' });
for (const file of files) rmSync(new URL(file.replaceAll('\\', '/'), import.meta.url));
