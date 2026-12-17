import { spawn } from "node:child_process";
import { mkdir, mkdtemp, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const root = resolve(".local-data");
await mkdir(root, { recursive: true });
const directory = await mkdtemp(resolve(root, "regression-"));
const base = "http://127.0.0.1:14317";
const child = spawn(process.execPath, ["--experimental-strip-types", "apps/api/src/server.ts"], {
  env: { ...process.env, PORT: "14317", NODE_ENV: "test", APP_ORIGIN: base, RENDER_EXTERNAL_URL: "", DATABASE_URL: "", DATA_DIRECTORY: directory, AI_PROVIDER: "ollama", OLLAMA_MODEL: "", RESEND_API_KEY: "", RECOVERY_FROM_EMAIL: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
let recoveryDatabase;
let issueVerificationToken;
let verifyEmail;
child.stdout.on("data", chunk => { output += chunk.toString(); });
child.stderr.on("data", () => {});

async function request(path, data, cookie, origin = base) {
  const result = await fetch(base + path, {
    method: data === undefined ? "GET" : "POST",
    headers: { Origin: origin, ...(data === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  return { status: result.status, cookie: result.headers.get("set-cookie")?.split(";")[0], body: await result.json() };
}

try {
  for (let count = 0; count < 100 && !output.includes("disponible"); count += 1) {
    if (child.exitCode !== null) throw new Error("El servidor de regresión no pudo iniciar.");
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.equal((await request("/api/health")).body.database, "sqlite");
  process.env.NODE_ENV = "test";
  process.env.DATABASE_URL = "";
  process.env.DATA_DIRECTORY = directory;
  recoveryDatabase = (await import("../apps/api/src/database.ts")).database;
  ({ issueVerificationToken, verifyEmail } = await import("../apps/api/src/verification.ts"));
  assert.equal((await request("/api/payments")).status, 401);
  const account = { email: "regression@example.test", password: "Prueba-segura-2026" };
  const registered = await request("/api/auth/register", account);
  assert.equal(registered.status, 201);
  assert.equal(registered.body.verificationRequired, true);
  assert.equal(registered.body.deliveryConfigured, false);
  assert.equal((await request("/api/auth/login", account)).status, 403);
  const verification = await issueVerificationToken(account.email);
  await verifyEmail(verification.token);
  assert.equal((await request("/api/auth/register", account)).status, 409);
  const logged = await request("/api/auth/login", account);
  assert.equal(logged.status, 200);
  registered.cookie = (await request("/api/auth/login", account)).cookie;
  const cookie = logged.cookie;
  const analyzed = await request("/api/invoices/analyze", { text: "Prestador: Edenor\nCuenta: DEMO-001\nTotal: ARS 12500,00\nVencimiento: 2026-12-10" }, cookie);
  assert.equal(analyzed.status, 201);
  const payload = { invoiceId: analyzed.body.invoice.id, confirmationKey: "regression-confirmation-123" };
  const payments = await Promise.all(Array.from({ length: 10 }, () => request("/api/payments", payload, cookie)));
  assert.ok(payments.every(item => item.status === 200));
  assert.equal(new Set(payments.map(item => item.body.payment.id)).size, 1);
  assert.equal((await request("/api/payments", undefined, cookie)).body.items.length, 1);
  const other = await request("/api/auth/register", { ...account, email: "other@example.test" });
  const otherVerification = await issueVerificationToken("other@example.test");
  await verifyEmail(otherVerification.token);
  other.cookie = (await request("/api/auth/login", { ...account, email: "other@example.test" })).cookie;
  assert.equal((await request("/api/payments", undefined, other.cookie)).body.items.length, 0);
  assert.equal((await request("/api/payments", payload, other.cookie)).status, 404);
  assert.equal((await request("/api/invoices/image", { dataUrl: "data:image/png;base64,ZmFrZQ==" }, cookie)).status, 422);
  const png = await readFile("apps/web/public/factura-ejemplo.png");
  const image = await request("/api/invoices/image", { dataUrl: `data:image/png;base64,${png.toString("base64")}` }, cookie);
  assert.equal(image.status, 201);
  assert.equal(image.body.reading.mode, "ocr");
  assert.equal(image.body.fields.amountText, "12500,00");
  assert.equal(image.body.fields.accountReference, "DEMO-001");
  assert.equal((await request("/api/payments", { invoiceId: image.body.draftId, confirmationKey: "unreviewed-invoice-123" }, cookie)).status, 409);
  assert.equal((await request("/api/invoices/review", { invoiceId: image.body.draftId, fields: image.body.fields }, other.cookie)).status, 404);
  const correctedFields = { ...image.body.fields, provider: "Edenor corregido" };
  const reviewed = await request("/api/invoices/review", { invoiceId: image.body.draftId, fields: correctedFields }, cookie);
  assert.equal(reviewed.status, 200);
  assert.equal(reviewed.body.invoice.amountCents, 1250000);
  assert.equal(reviewed.body.invoice.provider, "Edenor corregido");
  const success = await request("/api/payments", { invoiceId: reviewed.body.invoice.id, confirmationKey: "image-confirmation-123", scenario: "success", paymentMethod: "demo-debit" }, cookie);
  assert.equal(success.body.payment.status, "simulated_succeeded");
  assert.equal(success.body.payment.provider, "Edenor corregido");
  const same = await request("/api/payments", { invoiceId: reviewed.body.invoice.id, confirmationKey: "image-confirmation-123", scenario: "success", paymentMethod: "demo-debit" }, cookie);
  assert.equal(same.body.payment.id, success.body.payment.id);
  assert.equal((await request("/api/invoices/review", { invoiceId: image.body.draftId, fields: correctedFields }, cookie)).status, 409);
  const states = [];
  for (const scenario of ["declined", "timeout"]) {
    const invoice = await request("/api/invoices/review", { fields: image.body.fields }, cookie);
    const result = await request("/api/payments", { invoiceId: invoice.body.invoice.id, confirmationKey: `scenario-${scenario}-123456`, scenario, paymentMethod: "demo-wallet" }, cookie);
    assert.equal(result.status, 200);
    assert.ok(result.body.payment.reason.length > 10);
    states.push(result.body.payment.status);
  }
  assert.deepEqual(states, ["simulated_rejected", "simulated_pending"]);
  const finalHistory = await request("/api/payments", undefined, cookie);
  assert.equal(finalHistory.body.items.length, 4);
  assert.ok(finalHistory.body.items.every(item => typeof item.reason === "string" && item.reason.length > 10));
  const catalog = await request("/api/catalog", undefined, cookie);
  assert.equal(catalog.status, 200);
  assert.equal(catalog.body.services.length, 6);
  assert.equal(catalog.body.actions.length, 3);
  const selection = { action: "payment", service: "electricity", companyId: "edenor" };
  const documentFields = image.body.fields;
  for (const [file, mime] of [
    ["tests/fixtures/invoice-text.pdf", "application/pdf"],
    ["tests/fixtures/invoice-scanned.pdf", "application/pdf"],
    ["tests/fixtures/invoice.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ]) {
    const bytes = await readFile(file);
    const document = await request("/api/documents/read", { selection, dataUrl: `data:${mime};base64,${bytes.toString("base64")}` }, cookie);
    assert.equal(document.status, 201, JSON.stringify(document.body));
    assert.equal(document.body.fields.provider, "Edenor");
    assert.equal(document.body.fields.amountText, "12500,00");
  }
  const mismatch = await request("/api/actions/review", { selection, fields: { ...documentFields, provider: "Movistar" } }, cookie);
  assert.equal(mismatch.status, 422);
  const actionIds = [];
  for (const action of ["payment", "cancellation", "plans"]) {
    const selected = { ...selection, action };
    const review = await request("/api/actions/review", { selection: selected, fields: documentFields }, cookie);
    assert.equal(review.status, 200, JSON.stringify(review.body));
    const data = { invoiceId: review.body.invoice.id, confirmationKey: `wizard-${action}-confirmation`, scenario: "success", paymentMethod: "demo-wallet" };
    const completed = await request("/api/actions", data, cookie);
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal((await request("/api/actions", data, cookie)).body.action.id, completed.body.action.id);
    actionIds.push(completed.body.action.id);
    const receipt = await request(`/api/receipts/${completed.body.action.id}`, undefined, cookie);
    assert.equal(receipt.status, 200);
    assert.ok(receipt.body.receipt.disclaimer.includes("Sin validez"));
    assert.equal((await request(`/api/receipts/${completed.body.action.id}`, undefined, other.cookie)).status, 404);
    const mail = await request(`/api/receipts/${completed.body.action.id}/email`, {}, cookie);
    assert.equal(mail.status, 200);
    assert.equal(mail.body.deliveryConfigured, false);
  }
  const mobileCancellation = { action: "cancellation", service: "mobile", companyId: "movistar" };
  const reviewLine = accountReference => request("/api/actions/review", {
    selection: mobileCancellation, fields: { provider: "Movistar", accountReference },
  }, cookie);
  assert.equal((await reviewLine("123")).status, 422);
  const lineReview = await reviewLine("(11) 0000-0000");
  assert.equal(lineReview.status, 200, JSON.stringify(lineReview.body));
  assert.equal(lineReview.body.invoice.accountReference, "1100000000");
  const cancellationData = {
    invoiceId: lineReview.body.invoice.id, confirmationKey: "movistar-mobile-cancellation", scenario: "timeout",
  };
  const prepared = await request("/api/actions", cancellationData, cookie);
  assert.equal(prepared.status, 200);
  assert.equal(prepared.body.action.status, "prepared");
  assert.match(prepared.body.action.reason, /no se envió a Movistar/);
  assert.equal((await request("/api/actions", cancellationData, cookie)).body.action.id, prepared.body.action.id);
  actionIds.push(prepared.body.action.id);

  const saved = await request("/api/saved-services", {
    name: "Luz de casa", service: "electricity", companyId: "edenor",
  }, cookie);
  assert.equal(saved.status, 201);
  assert.equal(saved.body.item.accountReference, null);
  const savedLine = await request("/api/saved-services", {
    name: "Mi celular", service: "mobile", companyId: "movistar", accountReference: "1100000000",
  }, cookie);
  assert.equal(savedLine.status, 201);
  const savedList = await request("/api/saved-services", undefined, cookie);
  assert.deepEqual(savedList.body.items, [saved.body.item, savedLine.body.item]);
  assert.deepEqual((await request("/api/saved-services", undefined, other.cookie)).body.items, []);
  assert.equal((await request("/api/saved-services", {
    name: "Empresa incorrecta", service: "electricity", companyId: "movistar",
  }, cookie)).status, 422);

  const editSaved = { operation: "update", id: saved.body.item.id, name: "Luz del departamento" };
  for (const number of ["1234", "5678", ""]) {
    const updated = await request("/api/saved-services", { ...editSaved, accountReference: number }, cookie);
    assert.equal(updated.status, 200);
    assert.equal(updated.body.item.name, editSaved.name);
    assert.equal(updated.body.item.accountReference, number || null);
    assert.equal(updated.body.item.companyId, "edenor");
  }
  assert.equal((await request("/api/saved-services", editSaved, other.cookie)).status, 404);
  const removeSaved = { operation: "delete", id: saved.body.item.id };
  assert.equal((await request("/api/saved-services", removeSaved, other.cookie)).status, 404);
  assert.equal((await request("/api/saved-services", removeSaved, cookie)).status, 200);
  assert.deepEqual((await request("/api/saved-services", undefined, cookie)).body.items, [savedLine.body.item]);

  const history = await request("/api/actions/history", undefined, cookie);
  assert.equal(history.status, 200);
  assert.ok(actionIds.every(id => history.body.items.some(item => item.id === id)));
  assert.equal(history.body.items.filter(item => item.legacy).length, 4);
  assert.equal((await request("/api/actions/history", undefined, other.cookie)).body.items.length, 0);
  for (const [scenario, status] of [["declined", "rejected"], ["timeout", "pending"]]) {
    const review = await request("/api/actions/review", { selection, fields: documentFields }, cookie);
    const result = await request("/api/actions", { invoiceId: review.body.invoice.id, confirmationKey: `wizard-outcome-${scenario}`, scenario }, cookie);
    assert.equal(result.status, 200);
    assert.equal(result.body.action.status, status);
    assert.ok(result.body.action.reason.length > 10);
  }
  const recoveryKnown = await request("/api/auth/recovery", { email: account.email });
  const recoveryUnknown = await request("/api/auth/recovery", { email: "unknown@example.test" });
  assert.equal(recoveryKnown.status, 200);
  assert.deepEqual(recoveryKnown.body, recoveryUnknown.body);
  assert.equal(recoveryKnown.body.deliveryConfigured, false);
  assert.ok(!Object.hasOwn(recoveryKnown.body, "token"));
  assert.equal((await request("/api/auth/reset", { token: "wrong-token", password: "Nueva-clave-segura-2026" })).status, 422);
  process.env.NODE_ENV = "test"; process.env.DATABASE_URL = ""; process.env.DATA_DIRECTORY = directory;
  const { issueRecoveryToken } = await import("../apps/api/src/recovery.ts");
  recoveryDatabase = (await import("../apps/api/src/database.ts")).database;
  const expired = await issueRecoveryToken(account.email);
  assert.ok(expired);
  await recoveryDatabase.prepare("UPDATE password_resets SET expires_at = ? WHERE token_hash = ?").run(Date.now() - 1000, createHash("sha256").update(expired.token).digest("hex"));
  assert.equal((await request("/api/auth/reset", { token: expired.token, password: "Nueva-clave-segura-2026" })).status, 422);
  const superseded = await issueRecoveryToken(account.email);
  const active = await issueRecoveryToken(account.email);
  assert.ok(superseded && active);
  assert.equal((await request("/api/auth/reset", { token: superseded.token, password: "Nueva-clave-segura-2026" })).status, 422);
  const resetResults = await Promise.all(Array.from({ length: 2 }, () => request("/api/auth/reset", { token: active.token, password: "Nueva-clave-segura-2026", email: "other@example.test" })));
  assert.deepEqual(resetResults.map(item => item.status).sort(), [200, 422]);
  assert.equal((await request("/api/auth/me", undefined, cookie)).status, 401);
  assert.equal((await request("/api/auth/me", undefined, registered.cookie)).status, 401);
  assert.equal((await request("/api/auth/me", undefined, other.cookie)).status, 200);
  assert.equal((await request("/api/auth/login", account)).status, 401);
  assert.equal((await request("/api/auth/login", { ...account, password: "Nueva-clave-segura-2026" })).status, 200);
  assert.equal((await request("/api/auth/reset", { token: active.token, password: "Nueva-clave-segura-2026" })).status, 422);
  assert.equal((await request("/api/auth/logout", {}, cookie, "https://other.example")).status, 403);
  assert.equal((await request("/api/auth/logout", {}, cookie)).status, 200);
  assert.equal((await request("/api/auth/me", undefined, cookie)).status, 401);
  console.log(JSON.stringify({ result: "passed", database: "sqlite", concurrentConfirmations: 10, uniquePayments: 1, accountIsolation: true, csrf: true, logoutRevokesSession: true, imageOcr: true, scenarios: ["success", "declined", "timeout"], persistedAttempts: 4, wizard: { categories: 6, actions: 3, formats: ["png", "pdf-text", "pdf-scanned", "docx"], providerMismatchRejected: true, privateReceipts: true, legacyHistoryPreserved: true, disabledMailHonest: true }, passwordRecovery: { genericResponse: true, expiredRejected: true, supersededRejected: true, concurrentUseOnce: true, replayRejected: true, sessionsRevoked: true, otherAccountUnaffected: true } }));
} finally {
  if (recoveryDatabase) await recoveryDatabase.close();
  child.kill("SIGTERM");
}
