import assert from 'node:assert/strict';

// Read-only public verification. No credentials or customer data are accessed.
const notBefore = process.argv[2] ? Date.parse(process.argv[2]) : 0;
assert.ok(Number.isFinite(notBefore), 'Provide an ISO timestamp if waiting for a new sweep.');
let confirmed = false;
for (let attempt = 0; attempt < (notBefore ? 9 : 1); attempt++) {
  const response = await fetch('https://gestor-servicios.onrender.com/api/health', { signal: AbortSignal.timeout(45_000) });
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.status, 'ok'); assert.equal(health.database, 'postgres');
  assert.equal(health.retention?.draftHours, 24); assert.equal(health.retention?.historyDays, 90); assert.equal(health.retention?.sweepMinutes, 5);
  const lastRun = Date.parse(health.retention.lastSuccessfulRunAt);
  assert.ok(Number.isFinite(lastRun), 'The deployment has no successful retention sweep.');
  assert.ok(lastRun <= Date.now() + 60_000, 'Unexpected future sweep timestamp.');
  if (lastRun > notBefore) {
    console.log(JSON.stringify({ result: 'passed', database: health.database, retention: health.retention }));
    confirmed = true; break;
  }
  if (attempt < 8) await new Promise(resolve => setTimeout(resolve, 15_000));
}
assert.ok(confirmed, 'No sweep newer than the requested timestamp was observed.');
