import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) {
  throw new Error("Este procedimiento está reservado para la base SQLite local en esta computadora.");
}
const { database } = await import("../apps/api/src/database.ts");
const { issueVerificationToken } = await import("../apps/api/src/verification.ts");
const terminal = createInterface({ input: stdin, output: stdout });
try {
  const email = (await terminal.question("Correo de la cuenta local que querés verificar: ")).trim().toLowerCase();
  const issued = await issueVerificationToken(email);
  if (!issued) console.log("No se encontró una cuenta pendiente de verificación con ese correo.");
  else {
    const port = Number(process.env.PORT || 4317);
    console.log("Abrí este enlace privado en tu navegador. Vence en 24 horas. No lo pegues en chats.");
    console.log(`http://127.0.0.1:${port}/#verify=${issued.token}`);
    console.log("Es una autorización administrativa local para probar el flujo. No se envió un correo.");
  }
} finally {
  terminal.close();
  await database.close();
}
