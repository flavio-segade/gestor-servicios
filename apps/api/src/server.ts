import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash } from "node:crypto";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { mkdir, readFile } from "node:fs/promises";
import { resolve, extname } from "node:path";
import { aiStatus, analyzeInvoice } from "./invoice.ts";

const scrypt = promisify(scryptCallback);
const port = Number(process.env.PORT || 4317);
const origin = `http://127.0.0.1:${port}`;
const dataDirectory = resolve(process.env.DATA_DIRECTORY || ".local-data");
await mkdir(dataDirectory, { recursive: true });
const db = new DatabaseSync(resolve(dataDirectory, "gestor.sqlite"));
db.exec(`
  PRAGMA foreign_keys = ON;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), expires_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS consultations (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), line_label TEXT NOT NULL,
    created_at TEXT NOT NULL, information TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS consultations_owner ON consultations(user_id, created_at);
  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), payload TEXT NOT NULL, created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS demo_payments (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), invoice_id TEXT UNIQUE NOT NULL REFERENCES invoices(id),
    confirmation_key TEXT NOT NULL, created_at TEXT NOT NULL, UNIQUE(user_id, confirmation_key)
  );
`);

const sourceUrl = "https://ayuda.movistar.com.ar/pregunta/quiero-dar-de-baja-el-servicio.html";
const sessions = db.prepare("SELECT users.id, users.email FROM sessions JOIN users ON users.id = sessions.user_id WHERE token_hash = ? AND expires_at > ?");
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
const limits = new Map<string, { count: number; until: number }>();

function json(response: ServerResponse, status: number, payload: unknown) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  response.end(JSON.stringify(payload));
}

async function body(request: IncomingMessage): Promise<Record<string, unknown>> {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw new Error("Formato de solicitud inválido.");
  let content = "";
  for await (const chunk of request) {
    content += chunk.toString();
    if (Buffer.byteLength(content) > 16_384) throw new Error("La solicitud es demasiado grande.");
  }
  const value = JSON.parse(content);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Solicitud inválida.");
  return value;
}

function currentUser(request: IncomingMessage) {
  const token = request.headers.cookie?.split("; ").find(value => value.startsWith("session="))?.slice(8);
  return token ? sessions.get(digest(token), Date.now()) as { id: string; email: string } | undefined : undefined;
}

function startSession(response: ServerResponse, userId: string) {
  const token = randomBytes(32).toString("hex");
  db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
  db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").run(digest(token), userId, Date.now() + 12 * 60 * 60 * 1000);
  response.setHeader("Set-Cookie", `session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`);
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

const server = createServer(async (request, response) => {
  const started = performance.now();
  const path = new URL(request.url || "/", origin).pathname;
  const method = request.method || "GET";
  response.setHeader("X-Content-Type-Options", "nosniff");
  response.setHeader("Referrer-Policy", "no-referrer");
  response.setHeader("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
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
    if (path === "/api/health" && method === "GET") return json(response, 200, { status: "ok", mode: "local-pilot" });
    if (["/api/auth/register", "/api/auth/login"].includes(path) && method === "POST") {
      const input = await body(request);
      const email = typeof input.email === "string" ? input.email.trim().toLowerCase() : "";
      const password = typeof input.password === "string" ? input.password : "";
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length < 10 || password.length > 128) return json(response, 400, { error: "Ingresá un correo válido y una contraseña de 10 a 128 caracteres." });
      if (path.endsWith("register")) {
        const salt = randomBytes(16).toString("hex");
        const hash = await scrypt(password, salt, 64) as Buffer;
        const id = randomBytes(16).toString("hex");
        try { db.prepare("INSERT INTO users VALUES (?, ?, ?, ?)").run(id, email, hash.toString("hex"), salt); }
        catch { return json(response, 409, { error: "No se pudo crear la cuenta. Si ya la registraste, elegí Ingresar." }); }
        startSession(response, id);
        return json(response, 201, { user: { id, email } });
      }
      const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);
      const candidate = await scrypt(password, String(user?.salt || "missing-user-salt"), 64) as Buffer;
      if (!user || !timingSafeEqual(candidate, Buffer.from(String(user.password_hash), "hex"))) return json(response, 401, { error: "El correo o la contraseña no coinciden." });
      startSession(response, String(user.id));
      return json(response, 200, { user: { id: user.id, email: user.email } });
    }
    if (path === "/api/auth/logout" && method === "POST") {
      const token = request.headers.cookie?.split("; ").find(value => value.startsWith("session="))?.slice(8);
      if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(digest(token));
      response.setHeader("Set-Cookie", "session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0");
      return json(response, 200, { ok: true });
    }
    if (path.startsWith("/api/")) {
      const user = currentUser(request);
      if (!user) return json(response, 401, { error: "Ingresá a tu cuenta para continuar." });
      if (path === "/api/ai/status" && method === "GET") return json(response, 200, await aiStatus());
      if (path === "/api/invoices/analyze" && method === "POST") {
        const input = await body(request);
        if (typeof input.text !== "string" || input.text.length < 20 || input.text.length > 8000) return json(response, 400, { error: "Ingresá entre 20 y 8000 caracteres de texto de una factura de prueba." });
        let result;
        try { result = await analyzeInvoice(input.text); }
        catch (error) { return json(response, 422, { error: (error as Error).message }); }
        const id = randomBytes(16).toString("hex");
        db.prepare("INSERT INTO invoices VALUES (?, ?, ?, ?)").run(id, user.id, JSON.stringify(result.invoice), new Date().toISOString());
        console.log(JSON.stringify({ event: "invoice_analysis", mode: result.invoice.analysis.mode, model: result.invoice.analysis.model, inputTokens: result.invoice.analysis.inputTokens, outputTokens: result.invoice.analysis.outputTokens, durationMs: result.invoice.analysis.durationMs }));
        return json(response, 201, { ...result, invoice: { ...result.invoice, id } });
      }
      if (path === "/api/payments" && method === "GET") {
        const rows = db.prepare("SELECT demo_payments.*, invoices.payload FROM demo_payments JOIN invoices ON invoices.id = demo_payments.invoice_id WHERE demo_payments.user_id = ? ORDER BY demo_payments.created_at DESC").all(user.id);
        return json(response, 200, { items: rows.map(row => ({ id: row.id, invoiceId: row.invoice_id, provider: JSON.parse(String(row.payload)).provider, amountCents: JSON.parse(String(row.payload)).amountCents, currency: "ARS", status: "simulated", createdAt: row.created_at })) });
      }
      if (path === "/api/payments" && method === "POST") {
        const input = await body(request);
        if (typeof input.invoiceId !== "string" || typeof input.confirmationKey !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(input.confirmationKey)) return json(response, 400, { error: "Revisá la factura antes de confirmar." });
        const invoice = db.prepare("SELECT * FROM invoices WHERE id = ? AND user_id = ?").get(input.invoiceId, user.id);
        if (!invoice) return json(response, 404, { error: "No encontramos esa factura en tu cuenta." });
        const byKey = db.prepare("SELECT * FROM demo_payments WHERE user_id = ? AND confirmation_key = ?").get(user.id, input.confirmationKey);
        if (byKey && byKey.invoice_id !== invoice.id) return json(response, 409, { error: "Esta confirmación corresponde a otra factura." });
        let payment = db.prepare("SELECT * FROM demo_payments WHERE invoice_id = ? AND user_id = ?").get(invoice.id, user.id);
        if (!payment) {
          const id = randomBytes(16).toString("hex");
          db.prepare("INSERT INTO demo_payments VALUES (?, ?, ?, ?, ?)").run(id, user.id, invoice.id, input.confirmationKey, new Date().toISOString());
          payment = db.prepare("SELECT * FROM demo_payments WHERE id = ?").get(id)!;
        }
        const payload = JSON.parse(String(invoice.payload));
        return json(response, 200, { payment: { id: payment.id, invoiceId: invoice.id, provider: payload.provider, amountCents: payload.amountCents, currency: "ARS", status: "simulated", createdAt: payment.created_at } });
      }
      if (path === "/api/auth/me" && method === "GET") return json(response, 200, { user });
      if (path === "/api/history" && method === "GET") {
        const rows = db.prepare("SELECT * FROM consultations WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(user.id);
        return json(response, 200, { items: rows.map(historyItem) });
      }
      if (path === "/api/consultations" && method === "POST") {
        const input = await body(request);
        const lineLabel = typeof input.lineLabel === "string" ? input.lineLabel.trim() : "";
        if (lineLabel.length < 3 || lineLabel.length > 40 || /[\u0000-\u001f]/.test(lineLabel) || input.management !== "cancellation") return json(response, 400, { error: "Escribí una referencia de línea de 3 a 40 caracteres y elegí consultar la baja." });
        const information = await officialInformation();
        const id = randomBytes(16).toString("hex");
        const createdAt = new Date().toISOString();
        db.prepare("INSERT INTO consultations VALUES (?, ?, ?, ?, ?)").run(id, user.id, lineLabel, createdAt, JSON.stringify(information));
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

server.listen(port, "127.0.0.1", () => console.log(`Gestor de servicios disponible en ${origin}`));
