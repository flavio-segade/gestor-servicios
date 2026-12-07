import assert from "node:assert/strict";
import { apiRequest, ApiError } from "../apps/web/src/api.ts";

const originalFetch = globalThis.fetch;
try {
  for (const status of [413, 429, 502, 503, 504, 520]) {
    globalThis.fetch = async () => new Response("<!DOCTYPE html><html>Proxy failure</html>", { status, headers: { "Content-Type": "text/html", "cf-ray": "test-reference-520" } });
    await assert.rejects(() => apiRequest("/documents/read", {}), error => {
      assert.ok(error instanceof ApiError);
      assert.equal(error.status, status);
      assert.ok(error.message.includes(`HTTP ${status}`));
      assert.ok(!error.message.includes("DOCTYPE") && !error.message.includes("Unexpected token"));
      assert.equal(error.reference, "test-reference-520");
      return true;
    });
  }
  globalThis.fetch = async () => new Response("invalid JSON", { status: 200, headers: { "Content-Type": "application/json" } });
  await assert.rejects(() => apiRequest("/catalog"), ApiError);
  globalThis.fetch = async () => new Response(JSON.stringify({ error: "Verificá tu correo.", code: "EMAIL_UNVERIFIED" }), { status: 403, headers: { "Content-Type": "application/json" } });
  await assert.rejects(() => apiRequest("/auth/login", {}), error => error instanceof ApiError && error.code === "EMAIL_UNVERIFIED");
  globalThis.fetch = async () => { throw new DOMException("raw timeout", "TimeoutError"); };
  await assert.rejects(() => apiRequest("/documents/read", {}), error => error instanceof ApiError && error.message.includes("demoró demasiado"));
  globalThis.fetch = async () => new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
  assert.deepEqual(await apiRequest("/catalog"), { ok: true });
  console.log(JSON.stringify({ result: "passed", htmlStatuses: [413, 429, 502, 503, 504, 520], malformedJson: true, preservedAuthCode: true, timeout: true, normalJson: true }));
} finally { globalThis.fetch = originalFetch; }
