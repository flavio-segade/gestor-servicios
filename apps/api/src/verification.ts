import { randomBytes, createHash } from "node:crypto";
import { database as db, databaseMode } from "./database.ts";
import { recoveryEmailConfigured, sendAccountEmail } from "./recovery.ts";

const tokenHash = (value: string) => createHash("sha256").update(value).digest("hex");
const invalidTokenMessage = "El enlace de verificación no es válido o venció. Solicitá uno nuevo.";

export const verificationEmailConfigured = recoveryEmailConfigured;

export function getVerificationPolicy(user: Record<string, unknown>) {
  const emailVerified = Number(user.email_verified_at) > 0;
  const legacyAccount = Number(user.registration_version) === 1;
  return { emailVerified, legacyAccount, canAuthenticate: emailVerified || legacyAccount };
}

export async function issueVerificationToken(email: string) {
  const token = randomBytes(32).toString("hex");
  const expiresAt = Date.now() + 24 * 60 * 60 * 1000;
  const issued = await db.transaction(async client => {
    const lock = databaseMode === "postgres" ? " FOR UPDATE" : "";
    const user = (await client.all(`SELECT id, email_verified_at FROM users WHERE email = ?${lock}`, [email]))[0];
    if (!user || Number(user.email_verified_at) > 0) return false;
    await client.run("DELETE FROM email_verifications WHERE user_id = ? OR expires_at <= ?", [String(user.id), Date.now()]);
    await client.run("INSERT INTO email_verifications (token_hash, user_id, expires_at, used_at) VALUES (?, ?, ?, NULL)", [tokenHash(token), String(user.id), expiresAt]);
    return true;
  });
  return issued ? { token, expiresAt } : null;
}

export async function verifyEmail(token: unknown) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) throw new Error(invalidTokenMessage);
  const digest = tokenHash(token);
  const candidate = await db.prepare("SELECT user_id FROM email_verifications WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL").get(digest, Date.now());
  if (!candidate) throw new Error(invalidTokenMessage);
  const verified = await db.transaction(async client => {
    if (databaseMode === "postgres") await client.all("SELECT id FROM users WHERE id = ? FOR UPDATE", [String(candidate.user_id)]);
    const current = (await client.all("SELECT user_id FROM email_verifications WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL", [digest, Date.now()]))[0];
    if (!current) return false;
    const now = Date.now();
    await client.run("UPDATE users SET email_verified_at = ? WHERE id = ?", [now, String(current.user_id)]);
    await client.run("UPDATE email_verifications SET used_at = ? WHERE user_id = ? AND used_at IS NULL", [now, String(current.user_id)]);
    return true;
  });
  if (!verified) throw new Error(invalidTokenMessage);
}

export async function sendVerificationEmail(email: string, origin: string) {
  if (!verificationEmailConfigured()) return false;
  const issued = await issueVerificationToken(email);
  if (!issued) return false;
  const link = `${origin}/#verify=${issued.token}`;
  try {
    await sendAccountEmail(email, "Verificá tu correo en Gestor de servicios", `Abrí este enlace para verificar tu correo. Vence en 24 horas y solo se puede usar una vez. Si no creaste esta cuenta, ignorá el mensaje.\n\n${link}`);
    return true;
  } catch {
    await db.prepare("DELETE FROM email_verifications WHERE token_hash = ?").run(tokenHash(issued.token));
    console.error(JSON.stringify({ event: "email_verification_delivery_failed" }));
    return false;
  }
}
