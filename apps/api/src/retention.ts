import { database as db, databaseMode } from './database.ts';

export const retentionPolicy = { draftHours: 24, historyDays: 90, sweepMinutes: 5 } as const;
const day = 86_400_000;
let lastSuccessfulRunAt: string | null = null;

export function retentionStatus() {
  return { ...retentionPolicy, lastSuccessfulRunAt };
}

// Clock is injectable for boundary tests. No payload or user identifiers enter audit logs.
export async function purgeExpiredData(now = new Date()) {
  const draftCutoff = new Date(now.getTime() - retentionPolicy.draftHours * 3_600_000).toISOString();
  const historyCutoff = new Date(now.getTime() - retentionPolicy.historyDays * day).toISOString();
  return db.transaction(async client => {
    if (databaseMode === 'postgres') await client.run('SELECT pg_advisory_xact_lock(728149202)');
    const counts = { drafts: 0, invoices: 0, actions: 0, payments: 0, consultations: 0, preservedPending: 0 };
    const invoices = await client.all(`SELECT id, created_at FROM invoices WHERE created_at <= ? ORDER BY id${databaseMode === 'postgres' ? ' FOR UPDATE' : ''}`, [draftCutoff]);
    for (const invoice of invoices) {
      const id = String(invoice.id);
      const actions = await client.all('SELECT payload, created_at FROM service_actions WHERE invoice_id = ?', [id]);
      const payments = await client.all('SELECT status, created_at FROM demo_payments WHERE invoice_id = ?', [id]);
      let pending = false;
      // Unknown or malformed states fail closed, preserving evidence for reconciliation.
      for (const action of actions) {
        try { const status = JSON.parse(String(action.payload)).status; if (!['prepared', 'rejected', 'information'].includes(status)) pending = true; }
        catch { pending = true; }
      }
      if (payments.some(payment => !['simulated_succeeded', 'simulated_rejected'].includes(String(payment.status)))) pending = true;
      if (pending) { counts.preservedPending++; continue; }
      if (actions.length || payments.length) {
        if (String(invoice.created_at) > historyCutoff || [...actions, ...payments].some(row => String(row.created_at) > historyCutoff)) continue;
        await client.run('DELETE FROM service_actions WHERE invoice_id = ?', [id]);
        await client.run('DELETE FROM demo_payments WHERE invoice_id = ?', [id]);
        counts.actions += actions.length; counts.payments += payments.length;
      } else counts.drafts++;
      await client.run('DELETE FROM invoices WHERE id = ?', [id]);
      counts.invoices++;
    }
    const consultations = await client.all('DELETE FROM consultations WHERE created_at <= ? RETURNING id', [historyCutoff]);
    counts.consultations = consultations.length;
    return counts;
  });
}

export async function startRetention(clock: () => Date = () => new Date()) {
  let running = false;
  const sweep = async () => {
    if (running) return;
    running = true;
    try {
      const counts = await purgeExpiredData(clock());
      lastSuccessfulRunAt = new Date().toISOString();
      console.log(JSON.stringify({ event: 'retention_purge', at: new Date().toISOString(), ...counts }));
    } finally { running = false; }
  };
  // Run before accepting requests, including after a restore or a sleeping free instance.
  await sweep();
  const timer = setInterval(() => { void sweep().catch(() => console.error(JSON.stringify({ event: 'retention_purge_failed' }))); }, retentionPolicy.sweepMinutes * 60_000);
  timer.unref();
  return () => clearInterval(timer);
}
