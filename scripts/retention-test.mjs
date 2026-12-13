import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createCanvas } from '@napi-rs/canvas';

await mkdir('.local-data', { recursive: true });
const directory = await mkdtemp(resolve('.local-data/retention-test-'));
delete process.env.DATABASE_URL;
process.env.NODE_ENV = 'test';
process.env.DATA_DIRECTORY = directory;
const { database: db } = await import('../apps/api/src/database.ts');
const { purgeExpiredData, startRetention, retentionStatus } = await import('../apps/api/src/retention.ts');
const { readDocumentIsolated } = await import('../apps/api/src/document-reader.ts');
const now = new Date('2030-01-01T12:00:00.000Z');
const ago = days => new Date(now.getTime() - days * 86_400_000).toISOString();
const selection = { action: 'payment', service: 'electricity', companyId: 'edenor' };
const fields = { provider: 'Edenor', accountReference: 'CUENTA-FICTICIA', amountText: '100,00', currency: 'ARS', dueDate: '2030-01-02' };
async function invoice(id, days) {
  await db.prepare('INSERT INTO invoices VALUES (?, ?, ?, ?)').run(id, 'test-user', JSON.stringify({ fields, selection, reviewed: false }), ago(days));
}
async function action(id, days, status, invoiceId = id) {
  await db.prepare('INSERT INTO service_actions VALUES (?, ?, ?, ?, ?, ?)').run(id, 'test-user', invoiceId, `key-${id}`, JSON.stringify({ status, accountReference: fields.accountReference }), ago(days));
}
async function exists(table, id) { return Boolean(await db.prepare(`SELECT id FROM ${table} WHERE id = ?`).get(id)); }
let checks = 0;
function check(value, message) { assert.ok(value, message); checks++; }
try {
  await db.prepare('INSERT INTO users (id, email, password_hash, salt) VALUES (?, ?, ?, ?)').run('test-user', 'ficticio@example.invalid', 'hash', 'salt');
  for (const [id, days] of [['draft-expired', 1], ['draft-fresh', 0.99], ['old-terminal', 91], ['boundary-terminal', 90], ['fresh-terminal', 89], ['pending', 100], ['unknown', 100], ['old-invoice-fresh-action', 100], ['legacy', 100], ['legacy-pending', 100], ['reviewed-draft', 2]]) await invoice(id, days);
  await action('old-terminal', 91, 'prepared'); await action('boundary-terminal', 90, 'rejected');
  await action('fresh-terminal', 89, 'prepared'); await action('pending', 100, 'pending');
  await action('unknown', 100, 'future-state'); await action('old-invoice-fresh-action', 1, 'prepared');
  for (const [id, status] of [['legacy', 'simulated_succeeded'], ['legacy-pending', 'simulated_pending']]) {
    await db.prepare('INSERT INTO demo_payments (id, user_id, invoice_id, confirmation_key, created_at, status) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'test-user', id, id, ago(100), status);
  }
  await db.prepare('INSERT INTO consultations VALUES (?, ?, ?, ?, ?)').run('old-consultation', 'test-user', 'ficticia', ago(90), '{}');
  await db.prepare('INSERT INTO consultations VALUES (?, ?, ?, ?, ?)').run('fresh-consultation', 'test-user', 'ficticia', ago(89), '{}');
  const counts = await purgeExpiredData(now);
  assert.deepEqual(counts, { drafts: 2, invoices: 5, actions: 2, payments: 1, consultations: 1, preservedPending: 3 }); checks++;
  for (const id of ['draft-expired', 'old-terminal', 'boundary-terminal', 'legacy', 'reviewed-draft']) check(!await exists('invoices', id), `delete ${id}`);
  for (const id of ['draft-fresh', 'fresh-terminal', 'pending', 'unknown', 'old-invoice-fresh-action', 'legacy-pending']) check(await exists('invoices', id), `preserve ${id}`);
  check(!await exists('consultations', 'old-consultation'), 'consultation boundary');
  check(await exists('consultations', 'fresh-consultation'), 'recent consultation');
  check((await purgeExpiredData(now)).invoices === 0, 'idempotent purge');
  // A constraint failure rolls back the entire sweep instead of leaving partial deletion.
  await invoice('rollback', 5);
  await invoice('aa-rollback-other', 5);
  await db.prepare("CREATE TRIGGER reject_purge BEFORE DELETE ON invoices WHEN OLD.id = 'rollback' BEGIN SELECT RAISE(ABORT, 'test'); END").run();
  await assert.rejects(purgeExpiredData(now)); checks++;
  check(await exists('invoices', 'rollback'), 'rollback preserves invoice');
  check(await exists('invoices', 'aa-rollback-other'), 'earlier deletions are rolled back too');
  await db.prepare('DROP TRIGGER reject_purge').run();
  const stop = await startRetention(() => now); stop();
  check(Boolean(retentionStatus().lastSuccessfulRunAt), 'successful sweep exposes only policy and timestamp for deployment verification');
  check(!await exists('invoices', 'rollback'), 'startup sweep deletes expired records before serving requests');
// Isolated readers release their child after rejection, deadline, abort and success.
await assert.rejects(readDocumentIsolated('invalid-document')); checks++;
await assert.rejects(readDocumentIsolated('invalid-document', undefined, 1), /dos minutos/); checks++;
const controller = new AbortController();
const pending = readDocumentIsolated('invalid-document', controller.signal);
await assert.rejects(readDocumentIsolated('invalid-document'), /otra lectura/); checks++;
controller.abort(); await assert.rejects(pending, /cancelada/); checks++;
// A minimal text PDF avoids network calls and exercises actual parsing in the child process.
const stream = 'BT /F1 12 Tf 20 160 Td (Prestador: Edenor) Tj 0 -20 Td (Cuenta: FICTICIA) Tj 0 -20 Td (Total a pagar: 100,00) Tj ET';
const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
let pdf = '%PDF-1.4\n'; const offsets = [0];
objects.forEach((value, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${value}\nendobj\n`; });
const xref = Buffer.byteLength(pdf);
pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
const reading = await readDocumentIsolated(`data:application/pdf;base64,${Buffer.from(pdf).toString('base64')}`);
check(reading.text.includes('FICTICIA'), 'synthetic PDF successfully read after aborted tasks');
const canvas = createCanvas(900, 420);
const context = canvas.getContext('2d');
context.fillStyle = 'white'; context.fillRect(0, 0, 900, 420);
context.fillStyle = 'black'; context.font = '32px sans-serif';
['Prestador: Edenor', 'Cuenta: 1234567890', 'Total a pagar: $ 100,00', 'Vencimiento: 2030-01-02'].forEach((line, i) => context.fillText(line, 40, 70 + i * 80));
const image = canvas.toBuffer('image/png');
const imageReading = await readDocumentIsolated(`data:image/png;base64,${image.toString('base64')}`);
check(imageReading.reading.mode === 'ocr', 'real local OCR runs in isolated process');
check(imageReading.fields.accountReference === '1234567890', 'synthetic account recognized');
image.fill(0); canvas.width = 1; canvas.height = 1;
const { handleServiceActions } = await import('../apps/api/src/service-actions.ts');
const upload = { selection, dataUrl: `data:application/pdf;base64,${Buffer.from(pdf).toString('base64')}` };
const reply = await handleServiceActions('/api/documents/read', 'POST', { id: 'test-user', email: 'ficticio@example.invalid' }, upload);
check(reply.status === 201, 'actual document route succeeds');
const saved = await db.prepare('SELECT payload FROM invoices WHERE id = ?').get(reply.body.draftId);
check(!('dataUrl' in upload), 'request releases source reference');
check(!saved.payload.includes('base64') && !saved.payload.includes('Prestador:') && !('text' in JSON.parse(saved.payload)), 'database keeps fields, never original or raw OCR');
check((await readdir(directory)).every(name => /^gestor\.sqlite(?:-wal|-shm)?$/.test(name)), 'no uploaded files on disk');
const cancelled = new AbortController(); cancelled.abort();
const cancelledReply = await handleServiceActions('/api/documents/read', 'POST', { id: 'test-user', email: 'ficticio@example.invalid' }, { selection, dataUrl: 'invalid-document' }, cancelled.signal);
check(cancelledReply.status === 422, 'cancelled upload does not create a draft');
const concurrent = await Promise.all([purgeExpiredData(now), purgeExpiredData(now)]);
check(concurrent.reduce((sum, item) => sum + item.invoices, 0) === 1, 'concurrent purges delete expired uploaded draft exactly once');
console.log(`retention: ${checks} checks passed`);
} finally {
  await db.close();
  await rm(directory, { recursive: true, force: true });
}
