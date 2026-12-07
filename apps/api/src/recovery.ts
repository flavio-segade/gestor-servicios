import { randomBytes, createHash, scrypt as scryptCallback } from "node:crypto";
import { promisify } from "node:util";
import { database as db, databaseMode } from "./database.ts";

const scrypt = promisify(scryptCallback);
const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
const invalidTokenMessage = "El enlace no es válido o venció. Solicitá uno nuevo.";

export const recoveryEmailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.RECOVERY_FROM_EMAIL);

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
  const issued = await issueRecoveryToken(email);
  if (!issued) return;
  const link = `${origin}/#reset=${issued.token}`;
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: process.env.RECOVERY_FROM_EMAIL, to: [email], subject: "Recuperá tu cuenta de Gestor de servicios", text: `Usá este enlace para elegir una contraseña nueva. Vence en 15 minutos y solo se puede usar una vez. Si no pediste el cambio, ignorá este mensaje.\n\n${link}` }),
    });
    if (!response.ok) throw new Error("delivery failed");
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
