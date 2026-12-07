import { randomBytes, createHash, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { database as db, databaseMode } from "./database.ts";

const scrypt = promisify(scryptCallback);
const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
const invalidTokenMessage = "El enlace no es válido o venció. Solicitá uno nuevo.";

export const recoveryEmailConfigured = () => process.env.MAIL_PROVIDER === "brevo"
  ? Boolean(process.env.BREVO_API_KEY && process.env.MAIL_FROM_EMAIL)
  : Boolean(process.env.RESEND_API_KEY && process.env.RECOVERY_FROM_EMAIL);

/** Internal transport. HTTP handlers choose the authenticated account as recipient. */
export async function sendAccountEmail(to: string, subject: string, text: string): Promise<void> {
  if (!recoveryEmailConfigured()) throw new Error("Email delivery is not configured");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) throw new Error("Invalid recipient");
  const brevo = process.env.MAIL_PROVIDER === "brevo";
  const url = brevo ? "https://api.brevo.com/v3/smtp/email" : "https://api.resend.com/emails";
  const headers: Record<string, string> = brevo
    ? { "api-key": process.env.BREVO_API_KEY!, "Content-Type": "application/json" }
    : { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" };
  const body = brevo
    ? { sender: { email: process.env.MAIL_FROM_EMAIL, name: process.env.MAIL_FROM_NAME || "Gestor de servicios" }, to: [{ email: to }], subject, textContent: text }
    : { from: process.env.RECOVERY_FROM_EMAIL, to: [to], subject, text };
  const response = await fetch(url, {
    method: "POST", signal: AbortSignal.timeout(10_000),
    headers, body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error("Email delivery unavailable");
}

export async function issueRecoveryToken(email: string) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 15 * 60 * 1000;
  const issued = await db.transaction(async client => {
    const user = (await client.all("SELECT id FROM users WHERE email = ?", [email]))[0];
    if (!user) return false;
    if (databaseMode === "postgres") await client.all("SELECT id FROM users WHERE id = ? FOR UPDATE", [String(user.id)]);
    await client.run("DELETE FROM password_resets WHERE user_id = ? OR expires_at <= ?", [String(user.id), Date.now()]);
    await client.run("INSERT INTO password_resets (token_hash, user_id, expires_at, used_at) VALUES (?, ?, ?, NULL)", [tokenHash(token), String(user.id), expiresAt]);
    return true;
  });
  return issued ? { token, expiresAt } : null;
}

export async function sendRecoveryEmail(email: string, origin: string) {
  if (!recoveryEmailConfigured()) return false;
  const issued = await issueRecoveryToken(email);
  if (!issued) return;
  const link = `${origin}/#reset=${issued.token}`;
  try {
    await sendAccountEmail(email, "Recuperá tu cuenta de Gestor de servicios", `Usá este enlace para elegir una contraseña nueva. Vence en 15 minutos y solo se puede usar una vez. Si no pediste el cambio, ignorá este mensaje.\n\n${link}`);
  } catch {
    await db.prepare("DELETE FROM password_resets WHERE token_hash = ?").run(tokenHash(issued.token));
    console.error(JSON.stringify({ event: "password_recovery_delivery_failed" }));
  }
}

export async function resetPassword(token: unknown, password: unknown) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw new Error(invalidTokenMessage);
  if (typeof password !== "string" || password.length < 10 || password.length > 128) throw new Error("Usá una contraseña de 10 a 128 caracteres.");
  const digest = tokenHash(token);
  const candidate = await db.prepare("SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL").get(digest, Date.now());
  if (!candidate) throw new Error(invalidTokenMessage);
  const salt = randomBytes(16).toString("hex");
  const hash = (await scrypt(password, salt, 64) as Buffer).toString("hex");
  const changed = await db.transaction(async client => {
    if (databaseMode === "postgres") await client.all("SELECT id FROM users WHERE id = ? FOR UPDATE", [String(candidate.user_id)]);
    const current = (await client.all("SELECT user_id FROM password_resets WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL", [digest, Date.now()]))[0];
    if (!current) return false;
    await client.run("UPDATE users SET password_hash = ?, salt = ? WHERE id = ?", [hash, salt, String(current.user_id)]);
    await client.run("DELETE FROM sessions WHERE user_id = ?", [String(current.user_id)]);
    // Consume all links for this account in the same transaction as the password change.
    await client.run("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL", [Date.now(), String(current.user_id)]);
    return true;
  });
  if (!changed) throw new Error(invalidTokenMessage);
}
