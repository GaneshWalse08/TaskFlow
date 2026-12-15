// Creates an account with a realistic mix of jobs and schedules. Everything goes
// through the public API and runs on the real workers; no result is made up.
//
// Usage: npm run demo:data                  (against http://localhost:8080)
//        BASE_URL=https://... npm run demo:data
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

export async function createDemoData(baseUrl: string) {
  const email = `demo-${randomUUID().slice(0, 8)}@example.com`;
  const password = randomUUID();
  let cookie = '';

  async function post(path: string, body: object | Buffer, contentType = 'application/json', method = 'POST'): Promise<{ id: string }> {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': contentType, cookie },
      body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
    });
    const json = (await response.json()) as { data: { id: string }; error?: { message: string } };
    if (!response.ok) throw new Error(`${path}: ${json.error?.message}`);
    cookie ||= response.headers.get('set-cookie')?.split(';')[0] ?? '';
    return json.data;
  }
  const job = (name: string, type: string, payload: object, extra: object = {}) => post('/api/jobs', { name, type, payload, ...extra });

  await post('/api/auth/register', { name: 'Demo User', email, password });
  await post('/api/auth/me', { timezone: 'Asia/Kolkata' }, 'application/json', 'PATCH');

  const sales = Array.from({ length: 2000 }, (_, i) => `${['north', 'south', 'east', 'west'][i % 4]},${(i * 37) % 900},${1 + (i % 5)}`);
  const logo = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#2f6fed' } }).png().toBuffer();
  const upload = await post('/api/files?name=banner.png', logo, 'image/png');

  await job('Monthly sales totals', 'CSV_PROCESSING', { csv: `region,revenue,units\n${sales.join('\n')}`, summarize: ['revenue', 'units'] });
  await job('Quarterly report', 'PDF_REPORT', {
    title: 'Quarterly report',
    sections: [
      { heading: 'Summary', body: 'Orders grew in every region. '.repeat(30) },
      { heading: 'Outlook', body: 'The next quarter starts with two new warehouses. '.repeat(20) },
    ],
  });
  await job('Banner thumbnail', 'IMAGE_RESIZE', { fileId: upload.id, width: 400, format: 'webp' });
  await job('Top scores', 'DATA_TRANSFORM', {
    records: [{ name: 'Ada', score: 92 }, { name: 'Linus', score: 71 }, { name: 'Grace', score: 97 }],
    operations: [{ op: 'sort', field: 'score', direction: 'desc' }],
  });
  await job('Welcome email', 'EMAIL_SIMULATION', { to: 'new.customer@example.com', subject: 'Welcome', body: 'Thank you for signing up.' }, { priority: 'HIGH' });
  await job('Flaky import', 'DEMO_TASK', { durationMs: 800, failAttempts: 2 }, { maxAttempts: 4, backoffDelayMs: 2000 });
  await job('Broken export', 'DEMO_TASK', { durationMs: 300, failPermanently: true });
  await job('Endless sync', 'DEMO_TASK', { durationMs: 20_000 }, { timeoutSeconds: 3, maxAttempts: 1 });
  await job('Payment reconciliation', 'DEMO_TASK', { durationMs: 1500 }, { priority: 'CRITICAL' });
  await job('New year greeting', 'EMAIL_SIMULATION', { to: 'team@example.com', subject: 'Happy new year', body: 'See you soon.' }, {
    scheduledAt: new Date(Date.UTC(new Date().getUTCFullYear() + 1, 0, 1)).toISOString(),
  });

  const schedule = (name: string, cronExpression: string, type: string, payload: object) =>
    post('/api/schedules', { name, cronExpression, type, payload, timezone: 'Asia/Kolkata' });
  await schedule('Cache warm-up', '* * * * *', 'DEMO_TASK', { durationMs: 1200 });
  await schedule('Weekly digest', '0 9 * * MON', 'EMAIL_SIMULATION', { to: 'team@example.com', subject: 'This week', body: 'What happened this week.' });

  // More jobs than free slots, so that a queue forms.
  for (let i = 1; i <= 30; i++) await job(`Thumbnail batch ${i}`, 'DEMO_TASK', { durationMs: 1000 + (i % 5) * 500 }, { priority: i % 6 === 0 ? 'LOW' : 'NORMAL' });

  return { email, password, createJob: job };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const baseUrl = process.env.BASE_URL ?? 'http://localhost:8080';
  const { email, password } = await createDemoData(baseUrl);
  console.log(`Demo jobs created. Sign in at ${baseUrl} with:\n\n  Email:    ${email}\n  Password: ${password}\n`);
}
