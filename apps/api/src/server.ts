import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { aiStatus, analyzeInvoice } from "./invoice.ts";
import { database as db, databaseMode } from "./database.ts";
import { validateReview } from "./image-invoice.ts";
import { readDocumentIsolated } from "./document-reader.ts";
import { startRetention, retentionStatus } from "./retention.ts";
import { recoveryEmailConfigured, sendRecoveryEmail, resetPassword } from "./recovery.ts";
import { getVerificationPolicy, verifyEmail, sendVerificationEmail, verificationEmailConfigured } from "./verification.ts";
import { handleServiceActions } from "./service-actions.ts";

const scrypt = promisify(scryptCallback);
const port = Number(process.env.PORT || 4317);
const production = process.env.NODE_ENV === "production";
const origin = new URL(process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || `http://127.0.0.1:${port}`).origin;
if (production && !origin.startsWith("https://")) throw new Error("A public HTTPS origin is required in production.");
const cookieFlags = `HttpOnly; SameSite=Strict; Path=/${production ? "; Secure" : ""}`;

const sourceUrl = "https://ayuda.movistar.com.ar/pregunta/quiero-dar-de-baja-el-servicio.html";
const sessions = db.prepare("SELECT users.id, users.email, users.email_verified_at, users.registration_version FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?");
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const limits = new Map<string, { count: number; until: number }>();
const recoveryLimits = new Map<string, { count: number; until: number }>();

function json(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new Error("Formato de solicitud inválido.");
  let content = "";
  for await (const chunk of request) {
    content += chunk.toString();
    const maximum = ["/api/invoices/image", "/api/documents/read"].includes(request.url || "") ? 6 * 1024 * 1024 : 16_384;
    if (Buffer.byteLength(content) > maximum) throw new Error("La solicitud es demasiado grande.");
  }
  const value = JSON.parse(content);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Solicitud inválida.");
  return value;
}

async function currentUser(request: IncomingMessage) {
  const token = request.headers.cookie?.split("; ").find(value => value.startsWith("session="))?.slice(8);
  const user = token ? await sessions.get(digest(token), Date.now()) : undefined;
  if (!user) return undefined;
  const policy = getVerificationPolicy(user);
  return policy.canAuthenticate ? { id: String(user.id), email: String(user.email), ...policy } : undefined;
}

async function startSession(response: ServerResponse, userId: string) {
  const token = randomBytes(32).toString("hex");
  await db.transaction(async client => {
    await client.run("DELETE FROM sessions WHERE expires_at <= ?", [Date.now()]);
    await client.run("INSERT INTO sessions VALUES (?, ?, ?)", [digest(token), userId, Date.now() + 12 * 60 * 60 * 1000]);
  });
  response.setHeader("Set-Cookie", `session=${token}; ${cookieFlags}; Max-Age=43200`);
}

async function officialInformation() {
  const checkedAt = new Date().toISOString();
  try {
    const result = await fetch(sourceUrl, {
      signal: AbortSignal.timeout(15_000), redirect: "error",
      headers: { Accept: "text/html", "User-Agent": "GestorServiciosAcademicPilot/0.1" },
    });
    if (!result.ok || !result.headers.get("content-type")?.includes("text/html")) throw new Error("Source unavailable");
    const html = await result.text();
    const text = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ")
      .replace(/&[a-z]+;|&#\d+;/gi, " ").replace(/\s+/g, " ");
    const hasProcedure = /baja\s+de\s+servicio/i.test(text) && /ventana/i.test(text) && /movistar\.com\.ar/i.test(text);
    if (!hasProcedure) throw new Error("Procedure changed");
    return {
      title: "Cómo solicitar la baja en Movistar",
      summary: "La ayuda pública de Movistar describe un trámite desde su sitio oficial. Consultamos esa página ahora; tu línea no fue enviada al prestador.",
      steps: [
        "Ingresá en www.movistar.com.ar.",
        "Buscá la sección ¿En qué te podemos ayudar hoy?",
        "Elegí Baja de servicio para abrir la ventana de gestión.",
      ],
      sourceUrl, checkedAt, status: "source_verified",
    };
  } catch {
    return {
      title: "No pudimos verificar la información ahora",
      summary: "La fuente oficial no respondió o cambió su contenido. Conservamos tu consulta y el enlace para que puedas volver a intentarlo.",
      steps: [] as string[], sourceUrl, checkedAt, status: "unavailable",
    };
  }
}

function historyItem(row: Record<string, unknown>) {
  return {
    id: row.id, service: "Movistar móvil", management: "cancellation", lineLabel: row.line_label,
    createdAt: row.created_at, information: JSON.parse(String(row.information)),
  };
}

function paymentItem(row: Record<string, unknown>) {
  const invoice = JSON.parse(String(row.payload));
  return { id: row.id, invoiceId: row.invoice_id, provider: invoice.provider, amountCents: invoice.amountCents,
    currency: "ARS", status: row.status, reason: row.reason, outcomeCode: row.outcome_code, paymentMethod: row.payment_method, createdAt: row.created_at };
}

const server = createServer(async (request, response) => {
  const processing = new AbortController();
  response.once("close", () => { if (!response.writableEnded) processing.abort(); });
  const started = performance.now();
  const path = new URL(request.url || "/", origin).pathname;
  const method = request.method || "GET";
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  response.on("finish", () => {
    console.log(JSON.stringify({ method, path: path.startsWith("/api/") ? path : "web", status: response.statusCode, durationMs: Math.round(performance.now() - started) }));
  });
  try {
    if (method === "POST" && request.headers.origin !== origin) return json(response, 403, { error: "Abrí la aplicación desde su dirección local para continuar." });
    if (path.startsWith("/api/")) {
      const key = `${request.socket.remoteAddress}:${path}`;
      const old = limits.get(key);
      const limit = old && old.until > Date.now() ? old : { count: 0, until: Date.now() + 60_000 };
      limit.count += 1; limits.set(key, limit);
      if (limit.count > 30) return json(response, 429, { error: "Hubo muchos intentos. Esperá un minuto para continuar." });
      if (limits.size > 500) for (const [key, value] of limits) if (value.until <= Date.now()) limits.delete(key);
    }
    if (path === "/api/health" && method === "GET") {
      try { await db.health(); return json(response, 200, { status: "ok", database: databaseMode, retention: retentionStatus() }); }
      catch { return json(response, 503, { error: "La base de datos no está disponible." }); }
    }
    if (path === "/api/auth/recovery" && method === "POST") {
      const input = await body(request);
      const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
      const configured = recoveryEmailConfigured();
      const localRecovery = !production && databaseMode === "sqlite";
      if (configured && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254) {
        const key = digest(email);
        const previous = recoveryLimits.get(key);
        const limit = previous && previous.until > Date.now() ? previous : { count: 0, until: Date.now() + 15 * 60 * 1000 };
        limit.count += 1; recoveryLimits.set(key, limit);
        if (limit.count <= 3) void sendRecoveryEmail(email, origin).catch(() => console.error(JSON.stringify({ event: "password_recovery_failed" })));
        if (recoveryLimits.size > 500) for (const [key, value] of recoveryLimits) if (value.until <= Date.now()) recoveryLimits.delete(key);
      }
      return json(response, 200, {
        deliveryConfigured: configured, localRecovery,
        message: configured ? "Si el correo está registrado y el envío está disponible, recibirás un enlace de recuperación. Revisá también la carpeta de correo no deseado." : "El envío por correo todavía no está configurado. No se envió ningún mensaje. Usá el procedimiento local o contactá al administrador.",
      });
    }
    if (path === "/api/auth/reset" && method === "POST") {
      const input = await body(request);
      try { await resetPassword(input.token, input.password); }
      catch (error) { return json(response, 422, { error: (error as Error).message }); }
      response.setHeader("Set-Cookie", `session=; ${cookieFlags}; Max-Age=0`);
      return json(response, 200, { message: "Tu contraseña cambió. Ingresá con la nueva contraseña." });
    }
    if (path === "/api/auth/verification/request" && method === "POST") {
      const input = await body(request);
      const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
      const configured = verificationEmailConfigured();
      const key = `verification:${digest(email)}`;
      const previous = recoveryLimits.get(key);
      const limit = previous && previous.until > Date.now() ? previous : { count: 0, until: Date.now() + 15 * 60 * 1000 };
      limit.count += 1; recoveryLimits.set(key, limit);
      if (configured && limit.count <= 3 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254) void sendVerificationEmail(email, origin).catch(() => console.error(JSON.stringify({ event: "verification_delivery_failed" })));
      return json(response, 200, { deliveryConfigured: configured, localVerification: !production && databaseMode === "sqlite", message: configured ? "Si la cuenta requiere verificación y el envío está disponible, recibirás un enlace para verificarla." : "El correo no está configurado. No se envió ningún mensaje. Usá la verificación local o contactá al administrador." });
    }
    if (path === "/api/auth/verify" && method === "POST") {
      const input = await body(request);
      try { await verifyEmail(input.token); }
      catch (error) { return json(response, 422, { error: (error as Error).message }); }
      return json(response, 200, { message: "Correo verificado. Ya podés ingresar a tu cuenta." });
    }
    if (["/api/auth/register", "/api/auth/login"].includes(path) && method === "POST") {
      const input = await body(request);
      const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
      const password = typeof input.password === "string" ? input.password : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 10 || password.length > 128) return json(response, 400, { error: "Ingresá un correo válido y una contraseña de 10 a 128 caracteres." });
      if (path.endsWith("register")) {
        const salt = randomBytes(16).toString("hex");
        const hash = await scrypt(password, salt, 64) as Buffer;
        const id = randomBytes(16).toString("hex");
        try { await db.prepare("INSERT INTO users (id, email, password_hash, salt, registration_version) VALUES (?, ?, ?, ?, 2)").run(id, email, hash.toString("hex"), salt); }
        catch { return json(response, 409, { error: "No se pudo crear la cuenta. Si ya la registraste, elegí Ingresar." }); }
        const configured = verificationEmailConfigured();
        if (configured) void sendVerificationEmail(email, origin).catch(() => console.error(JSON.stringify({ event: "verification_delivery_failed" })));
        return json(response, 201, { verificationRequired: true, deliveryConfigured: configured, localVerification: !production && databaseMode === "sqlite", message: configured ? "Cuenta creada. Verificá tu correo antes de ingresar. El envío depende del proveedor configurado." : "Cuenta creada pendiente de verificar. El correo no está configurado; no se envió ningún mensaje. Usá el procedimiento local de verificación." });
      }
      const user = await db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      const candidate = await scrypt(password, String(user?.salt || "missing-user-salt"), 64) as Buffer;
      if (!user || !timingSafeEqual(candidate, Buffer.from(String(user.password_hash), "hex"))) return json(response, 401, { error: "El correo o la contraseña no coinciden." });
      const policy = getVerificationPolicy(user);
      if (!policy.canAuthenticate) return json(response, 403, { code: "EMAIL_UNVERIFIED", emailVerificationRequired: true, error: "Verificá el correo de tu cuenta antes de ingresar." });
      await startSession(response, String(user.id));
      return json(response, 200, { user: { id: user.id, email: user.email, ...policy } });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      const token = request.headers.cookie?.split("; ").find(value => value.startsWith("session="))?.slice(8);
      if (token) await db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(token));
      response.setHeader("Set-Cookie", `session=; ${cookieFlags}; Max-Age=0`);
      return json(response, 200, { ok: true });
    }
    if (path.startsWith("/api/")) {
      const user = await currentUser(request);
      if (!user) return json(response, 401, { error: "Ingresá a tu cuenta para continuar." });
      if (["/api/catalog", "/api/saved-services", "/api/documents/read", "/api/actions/review", "/api/actions/history", "/api/actions"].includes(path) || /^\/api\/receipts\//.test(path)) {
        const input = method === "POST" ? await body(request) : {};
        const result = await handleServiceActions(path, method, user, input, processing.signal);
        if (result) return json(response, result.status, result.body);
      }
      if (path === "/api/invoices/image" && method === "POST") {
        const input = await body(request);
        let result;
        try { const data = input.dataUrl; delete input.dataUrl; result = await readDocumentIsolated(data, processing.signal); }
        catch (error) { return json(response, 422, { error: (error as Error).message }); }
        if (processing.signal.aborted) return;
        const id = randomBytes(16).toString("hex");
        await db.prepare("INSERT INTO invoices VALUES (?, ?, ?, ?)").run(id, user.id, JSON.stringify({ reviewed: false, fields: result.fields, reading: result.reading }), new Date().toISOString());
        return json(response, 201, { draftId: id, ...result });
      }
      if (path === "/api/invoices/review" && method === "POST") {
        const input = await body(request);
        let reviewed;
        try { reviewed = validateReview(input.fields); }
        catch (error) { return json(response, 422, { error: (error as Error).message }); }
        const invoiceId = typeof input.invoiceId === "string" ? input.invoiceId : randomBytes(16).toString("hex");
        const result = await db.transaction(async client => {
          if (input.invoiceId) {
            if (databaseMode === "postgres") await client.all("SELECT id FROM invoices WHERE id = ? AND user_id = ? FOR UPDATE", [invoiceId, user.id]);
            const existing = (await client.all("SELECT * FROM invoices WHERE id = ? AND user_id = ?", [invoiceId, user.id]))[0];
            if (!existing) return { status: 404, error: "No encontramos esa factura en tu cuenta." };
            if ((await client.all("SELECT id FROM demo_payments WHERE invoice_id = ?", [invoiceId])).length) return { status: 409, error: "Esta factura ya tiene un intento. Cargá otra factura para hacer una nueva prueba." };
            await client.run("UPDATE invoices SET payload = ? WHERE id = ? AND user_id = ?", [JSON.stringify(reviewed), invoiceId, user.id]);
          } else await client.run("INSERT INTO invoices VALUES (?, ?, ?, ?)", [invoiceId, user.id, JSON.stringify(reviewed), new Date().toISOString()]);
          return { status: 200 };
        });
        if (result.error) return json(response, result.status, { error: result.error });
        return json(response, 200, { invoice: { id: invoiceId, ...reviewed } });
      }
      if (path === "/api/ai/status" && method === "GET") return json(response, 200, await aiStatus());
      if (path === "/api/invoices/analyze" && method === "POST") {
        const input = await body(request);
        if (typeof input.text !== "string" || input.text.length < 20 || input.text.length > 8000) return json(response, 400, { error: "Ingresá entre 20 y 8000 caracteres de texto de una factura de prueba." });
        let result;
        try { result = await analyzeInvoice(input.text); }
        catch (error) { return json(response, 422, { error: (error as Error).message }); }
        const id = randomBytes(16).toString("hex");
        await db.prepare("INSERT INTO invoices VALUES (?, ?, ?, ?)").run(id, user.id, JSON.stringify({ ...result.invoice, reviewed: true }), new Date().toISOString());
        console.log(JSON.stringify({ event: "invoice_analysis", mode: result.invoice.analysis.mode, model: result.invoice.analysis.model, inputTokens: result.invoice.analysis.inputTokens, outputTokens: result.invoice.analysis.outputTokens, durationMs: result.invoice.analysis.durationMs }));
        return json(response, 201, { ...result, invoice: { ...result.invoice, id } });
      }
      if (path === "/api/payments" && method === "GET") {
        const rows = await db.prepare("SELECT demo_payments.*, invoices.payload FROM demo_payments JOIN invoices ON invoices.id = demo_payments.invoice_id WHERE demo_payments.user_id = ? ORDER BY demo_payments.created_at DESC").all(user.id);
        return json(response, 200, { items: rows.map(paymentItem) });
      }
      if (path === "/api/payments" && method === "POST") {
        const input = await body(request);
        if (typeof input.invoiceId !== "string" || typeof input.confirmationKey !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(input.confirmationKey)) return json(response, 400, { error: "Revisá la factura antes de confirmar." });
        const invoice = await db.prepare("SELECT * FROM invoices WHERE id = ? AND user_id = ?").get(input.invoiceId, user.id);
        if (!invoice) return json(response, 404, { error: "No encontramos esa factura en tu cuenta." });
        const payload = JSON.parse(String(invoice.payload));
        if (payload.reviewed === false) return json(response, 409, { error: "Revisá y guardá los datos de la factura antes de confirmar." });
        const scenario = input.scenario || "success";
        const paymentMethod = input.paymentMethod || "demo-wallet";
        if (!["success", "declined", "timeout"].includes(String(scenario)) || !["demo-wallet", "demo-debit"].includes(String(paymentMethod))) return json(response, 422, { error: "Elegí un medio y un escenario de prueba válidos." });
        const outcomes = {
          success: { status: "simulated_succeeded", code: "DEMO_APPROVED", reason: "El simulador aprobó el intento. No se movió dinero ni se acreditó un pago real." },
          declined: { status: "simulated_rejected", code: "DEMO_INSUFFICIENT_FUNDS", reason: "Rechazo de prueba: fondos insuficientes en el medio simulado. No se movió dinero." },
          timeout: { status: "simulated_pending", code: "DEMO_CONFIRMATION_TIMEOUT", reason: "Tiempo de confirmación agotado en el canal de prueba. El intento queda pendiente y no se vuelve a enviar." },
        };
        const outcome = outcomes[scenario as keyof typeof outcomes];
        const result = await db.transaction(async client => {
          // Lock the invoice in PostgreSQL so review and confirmation cannot race.
          if (databaseMode === "postgres") await client.all("SELECT id FROM invoices WHERE id = ? AND user_id = ? FOR UPDATE", [String(invoice.id), user.id]);
          const current = (await client.all("SELECT payload FROM invoices WHERE id = ? AND user_id = ?", [String(invoice.id), user.id]))[0];
          if (!current || JSON.parse(String(current.payload)).reviewed === false) return { error: "Revisá los datos antes de confirmar.", status: 409 };
          const key = (await client.all("SELECT * FROM demo_payments WHERE user_id = ? AND confirmation_key = ?", [user.id, input.confirmationKey as string]))[0];
          if (key && key.invoice_id !== invoice.id) return { error: "Esta confirmación corresponde a otra factura.", status: 409 };
          await client.run("INSERT INTO demo_payments (id, user_id, invoice_id, confirmation_key, created_at, status, reason, outcome_code, payment_method, scenario) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", [randomBytes(16).toString("hex"), user.id, String(invoice.id), input.confirmationKey as string, new Date().toISOString(), outcome.status, outcome.reason, outcome.code, String(paymentMethod), String(scenario)]);
          const savedKey = (await client.all("SELECT * FROM demo_payments WHERE user_id = ? AND confirmation_key = ?", [user.id, input.confirmationKey as string]))[0];
          if (savedKey && savedKey.invoice_id !== invoice.id) return { error: "Esta confirmación corresponde a otra factura.", status: 409 };
          const saved = (await client.all("SELECT demo_payments.*, invoices.payload FROM demo_payments JOIN invoices ON invoices.id = demo_payments.invoice_id WHERE invoice_id = ? AND demo_payments.user_id = ?", [String(invoice.id), user.id]))[0];
          if (!saved) throw new Error("Payment record missing");
          if (saved.scenario !== scenario || saved.payment_method !== paymentMethod) return { error: "El intento ya existe con otro medio o escenario. Consultá su estado en el historial.", status: 409 };
          return { payment: paymentItem(saved), status: 200 };
        });
        return json(response, result.status, result.error ? { error: result.error } : { payment: result.payment });
      }
      if (path === "/api/auth/me" && method === "GET") return json(response, 200, { user });
      if (path === "/api/history" && method === "GET") {
        const rows = await db.prepare("SELECT * FROM consultations WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(user.id);
        return json(response, 200, { items: rows.map(historyItem) });
      }
      if (path === "/api/consultations" && method === "POST") {
        const input = await body(request);
        const lineLabel = typeof input.lineLabel === "string" ? input.lineLabel.trim() : "";
        if (lineLabel.length < 3 || lineLabel.length > 40 || /[\u0000-\u001f]/.test(lineLabel) || input.management !== "cancellation") return json(response, 400, { error: "Escribí una referencia de línea de 3 a 40 caracteres y elegí consultar la baja." });
        const information = await officialInformation();
        const id = randomBytes(16).toString("hex");
        const createdAt = new Date().toISOString();
        await db.prepare("INSERT INTO consultations VALUES (?, ?, ?, ?, ?)").run(id, user.id, lineLabel, createdAt, JSON.stringify(information));
        return json(response, 201, { item: historyItem({ id, line_label: lineLabel, created_at: createdAt, information: JSON.stringify(information) }) });
      }
      return json(response, 404, { error: "No encontramos esa operación." });
    }
    if (method !== "GET") return json(response, 405, { error: "Operación no admitida." });
    const file = path === "/" ? "index.html" : path.slice(1);
    if (!/^[a-zA-Z0-9_./-]+$/.test(file) || file.includes("..")) return json(response, 404, { error: "No encontrado." });
    const content = await readFile(resolve("dist", file));
    const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".svg": "image/svg+xml" };
    response.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Cache-Control": "no-store" });
    response.end(content);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return json(response, 404, { error: "Archivo no encontrado. Primero compilá la interfaz." });
    return json(response, 400, { error: "No pudimos procesar la solicitud. Revisá los datos e intentá otra vez." });
  }
});

const stopRetention = await startRetention();
server.listen(port, production ? "0.0.0.0" : "127.0.0.1", () => console.log(`Gestor de servicios disponible en ${origin}`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    stopRetention();
    server.close(() => { void db.close().then(() => process.exit(0)); });
    setTimeout(() => process.exit(1), 10_000).unref();
  });
}
