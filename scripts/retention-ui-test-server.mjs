// Disposable localhost-only environment for manual browser checks; never uses Supabase or real mail.
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { scryptSync } from 'node:crypto';

await mkdir('.local-data', { recursive: true });
const directory = await mkdtemp(resolve('.local-data/retention-ui-'));
process.env.DATABASE_URL = '';
process.env.NODE_ENV = 'test';
process.env.DATA_DIRECTORY = directory;
const { database } = await import('../apps/api/src/database.ts');
await database.prepare('INSERT INTO users (id, email, password_hash, salt) VALUES (?, ?, ?, ?)').run('privacy-ui', 'privacy-ui@example.invalid', scryptSync('Prueba-local-2030', 'fixture-salt', 64).toString('hex'), 'fixture-salt');
await database.close();
const child = spawn(process.execPath, ['--experimental-strip-types', 'apps/api/src/server.ts'], {
  env: { ...process.env, PORT: '14318', APP_ORIGIN: 'http://127.0.0.1:14318', RENDER_EXTERNAL_URL: '', MAIL_PROVIDER: '', BREVO_API_KEY: '', RESEND_API_KEY: '', DOCUMENT_READER: 'local', AI_PROVIDER: 'ollama', OLLAMA_MODEL: '' },
  stdio: 'inherit',
});
let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  child.kill('SIGTERM');
}
process.on('SIGINT', stop); process.on('SIGTERM', stop);
process.stdin.resume();
process.stdin.on('data', chunk => { if (chunk.toString().trim() === 'stop') void stop(); });
child.once('exit', async code => { await rm(directory, { recursive: true, force: true }); process.exit(code || 0); });
