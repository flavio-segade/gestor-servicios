import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { createHash } from "node:crypto";

const root = resolve(".local-data");
await mkdir(root, { recursive: true });
process.env.DATA_DIRECTORY = await mkdtemp(resolve(root, "verification-test-"));
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "";
process.env.MAIL_PROVIDER = "brevo";
process.env.BREVO_API_KEY = "";
process.env.MAIL_FROM_EMAIL = "";
const { database: db } = await import("../apps/api/src/database.ts");
const { issueVerificationToken, verifyEmail, getVerificationPolicy, sendVerificationEmail } = await import("../apps/api/src/verification.ts");
const { sendAccountEmail, recoveryEmailConfigured } = await import("../apps/api/src/recovery.ts");
const originalFetch = globalThis.fetch;
try {
  const columns = await db.prepare("PRAGMA table_info(users)").all();
  if (!columns.some(column => column.name === "email_verified_at")) {
    const migration = await readFile("database/migrations/004_email_verification.sql", "utf8");
    await db.transaction(async client => {
      for (const sql of migration.split(";").map(item => item.trim()).filter(Boolean)) await client.run(sql);
    });
  }
  await db.prepare("INSERT INTO users (id, email, password_hash, salt) VALUES (?, ?, ?, ?)").run("old", "old@example.test", "test-hash", "test-salt");
  await db.prepare("INSERT INTO users (id, email, password_hash, salt, registration_version) VALUES (?, ?, ?, ?, ?)").run("new", "new@example.test", "test-hash", "test-salt", 2);
  const old = await db.prepare("SELECT * FROM users WHERE id = ?").get("old");
  const fresh = await db.prepare("SELECT * FROM users WHERE id = ?").get("new");
  assert.deepEqual(getVerificationPolicy(old), { emailVerified: false, legacyAccount: true, canAuthenticate: true });
  assert.deepEqual(getVerificationPolicy(fresh), { emailVerified: false, legacyAccount: false, canAuthenticate: false });
  assert.equal(getVerificationPolicy({}).canAuthenticate, false);
  assert.equal(await issueVerificationToken("unknown@example.test"), null);
  const expired = await issueVerificationToken("new@example.test");
  assert.ok(expired);
  const stored = await db.prepare("SELECT token_hash FROM email_verifications WHERE user_id = ?").get("new");
  assert.notEqual(stored.token_hash, expired.token);
  assert.equal(stored.token_hash, createHash("sha256").update(expired.token).digest("hex"));
  await db.prepare("UPDATE email_verifications SET expires_at = ? WHERE user_id = ?").run(Date.now() - 1, "new");
  await assert.rejects(() => verifyEmail(expired.token));
  const replaced = await issueVerificationToken("new@example.test");
  const current = await issueVerificationToken("new@example.test");
  assert.ok(replaced && current);
  await assert.rejects(() => verifyEmail(replaced.token));
  const results = await Promise.allSettled([verifyEmail(current.token), verifyEmail(current.token)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.filter(result => result.status === "rejected").length, 1);
  await assert.rejects(() => verifyEmail(current.token));
  const verified = await db.prepare("SELECT * FROM users WHERE id = ?").get("new");
  assert.deepEqual(getVerificationPolicy(verified), { emailVerified: true, legacyAccount: false, canAuthenticate: true });
  assert.equal(getVerificationPolicy(await db.prepare("SELECT * FROM users WHERE id = ?").get("old")).emailVerified, false);
  assert.equal(await issueVerificationToken("new@example.test"), null);
  assert.equal(recoveryEmailConfigured(), false);
  await assert.rejects(() => sendAccountEmail("new@example.test", "Test", "Test"));
  process.env.BREVO_API_KEY = "test-placeholder";
  process.env.MAIL_FROM_EMAIL = "sender@example.test";
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls += 1;
    assert.equal(url, "https://api.brevo.com/v3/smtp/email");
    const payload = JSON.parse(options.body);
    assert.deepEqual(payload.to, [{ email: "old@example.test" }]);
    assert.equal(payload.sender.email, "sender@example.test");
    assert.ok(payload.textContent.includes("#verify="));
    return new Response(JSON.stringify({ messageId: "fake-provider-id" }), { status: 201 });
  };
  assert.equal(await sendVerificationEmail("old@example.test", "http://127.0.0.1:4317"), true);
  assert.equal(calls, 1);
  assert.equal(recoveryEmailConfigured(), true);
  console.log(JSON.stringify({ result: "passed", oldAccountsPreserved: true, newAccountsRequireVerification: true, hashedTokens: true, expiredRejected: true, replacedRejected: true, concurrentUseOnce: true, replayRejected: true, disabledTransportHonest: true, brevoContractMock: true, realEmailsSent: 0 }));
} finally {
  globalThis.fetch = originalFetch;
  await db.close();
}
