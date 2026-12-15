// Creates .env from .env.example with random secrets. Never overwrites an existing .env.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const target = new URL('../.env', import.meta.url);
if (existsSync(target)) {
  console.log('.env already exists; leaving it unchanged.');
  process.exit(0);
}

const dbPassword = randomBytes(18).toString('hex');
const jwtSecret = randomBytes(48).toString('hex');
const content = readFileSync(new URL('../.env.example', import.meta.url), 'utf8')
  .replace('JWT_SECRET=__GENERATED__', `JWT_SECRET=${jwtSecret}`)
  .replaceAll('__GENERATED__', dbPassword);

writeFileSync(target, content, { mode: 0o600 });
console.log('Created .env with generated secrets.');
