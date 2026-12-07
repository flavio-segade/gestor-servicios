import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

if (process.env.NODE_ENV === "production" || process.env.DATABASE_URL) {
  throw new Error("Este procedimiento está reservado para la base SQLite local en esta computadora.");
}
const { database } = await import("../apps/api/src/database.ts");
const { issueRecoveryToken } = await import("../apps/api/src/recovery.ts");
const terminal = createInterface({ input: stdin, output: stdout });
try {
  const email = (await terminal.question("Correo de la cuenta local que querés recuperar: ")).trim().toLowerCase();
  const issued = await issueRecoveryToken(email);
  if (!issued) console.log("No se encontró esa cuenta en la base local. Verificá el correo o creá una cuenta nueva.");
  else {
    const port = Number(process.env.PORT || 4317);
    console.log("Abrí este enlace en tu navegador. Vence en 15 minutos. Mantenelo privado y no lo pegues en chats.");
    console.log(`http://127.0.0.1:${port}/#reset=${issued.token}`);
  }
} finally {
  terminal.close();
  await database.close();
}
