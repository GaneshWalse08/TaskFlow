import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Loads the nearest .env above the working directory, if there is one.
 * Variables that are already set win, so containers and CI stay in control.
 */
export function loadDotEnv(start = process.cwd()) {
  for (let dir = start; ; dir = dirname(dir)) {
    const file = join(dir, '.env');
    if (existsSync(file)) {
      process.loadEnvFile(file);
      return;
    }
    if (dirname(dir) === dir) return;
  }
}

/** Validates configuration at startup. Errors name the variable, never its value. */
export function parseEnv(schema, env = process.env) {
  const result = schema.safeParse(env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n${problems.join('\n')}`);
  }
  return result.data;
}
