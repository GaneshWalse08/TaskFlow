import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

interface StackOptions {
  /** Docker Compose project. Containers, volumes and network all carry this name. */
  project: `taskflow-${string}`;
  ports: { web: number; postgres: number; redis: number };
  /** Settings from .env.example to change. */
  env?: Record<string, string>;
}

/**
 * A second, disposable copy of the whole system, next to the normal one. Tests
 * and benchmarks use it so that they can stop containers and fill the database
 * without touching anyone's work. It does not read secrets from .env.
 */
export class Stack {
  readonly baseUrl: string;
  readonly databaseUrl: string;
  readonly redisUrl: string;
  readonly #project: string;
  readonly #env: Record<string, string>;

  constructor({ project, ports, env = {} }: StackOptions) {
    const password = randomBytes(12).toString('hex');
    this.#project = project;
    this.baseUrl = `http://localhost:${ports.web}`;
    this.databaseUrl = `postgresql://taskflow:${password}@localhost:${ports.postgres}/taskflow`;
    this.redisUrl = `redis://localhost:${ports.redis}`;
    this.#env = {
      POSTGRES_USER: 'taskflow',
      POSTGRES_PASSWORD: password,
      POSTGRES_DB: 'taskflow',
      JWT_SECRET: randomBytes(48).toString('hex'),
      WEB_PORT: String(ports.web),
      POSTGRES_PORT: String(ports.postgres),
      REDIS_PORT: String(ports.redis),
      LOG_LEVEL: 'info',
      ...env,
    };
  }

  /** Starts or changes the stack and waits until every container is healthy. */
  up({ workers = 2, apis = 1, build = false, env = {} }: { workers?: number; apis?: number; build?: boolean; env?: Record<string, string> } = {}): void {
    Object.assign(this.#env, env);
    const flags = ['--detach', '--wait', '--scale', `worker=${workers}`, '--scale', `api=${apis}`, ...(build ? ['--build'] : [])];
    // "migrate" ends when it is done, which --wait would report as a failure.
    this.#run(['up', ...flags, 'postgres', 'redis', 'api', 'worker', 'web']);
  }

  /** Removes the containers and their data. */
  down(): void {
    this.#run(['down', '--volumes', '--remove-orphans']);
  }

  containers(service: string): string[] {
    return this.compose('ps', '--quiet', service).split('\n').filter(Boolean);
  }

  /** Runs a Compose command and returns what it prints. */
  compose(...args: string[]): string {
    return execFileSync('docker', ['compose', '--project-name', this.#project, ...args], {
      cwd: ROOT, env: { ...process.env, ...this.#env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024,
    }).trim();
  }

  #run(args: string[]): void {
    const { status } = spawnSync('docker', ['compose', '--project-name', this.#project, '--progress', 'quiet', ...args], {
      cwd: ROOT, env: { ...process.env, ...this.#env }, stdio: 'inherit',
    });
    if (status !== 0) throw new Error(`docker compose ${args[0]} failed`);
  }
}
