import sharp from "sharp";
import { createWorker, type Worker } from "tesseract.js";
import { resolve } from "node:path";

export type ReviewFields = { provider: string; accountReference: string; amountText: string; currency: "ARS"; dueDate: string };
const emptyFields = (): ReviewFields => ({ provider: "", accountReference: "", amountText: "", currency: "ARS", dueDate: "" });
let readingImage = false;

export function proposedFields(text: string): ReviewFields {
  return {
    provider: text.match(/^\s*Prestador\s*:\s*(.+)$/im)?.[1]?.trim() || "",
    accountReference: text.match(/^\s*Cuenta\s*:\s*(.+)$/im)?.[1]?.trim() || "",
    amountText: text.match(/^\s*Total\s*:\s*(?:ARS|\$)?\s*([\d.]+,\d{2})/im)?.[1] || "",
    currency: "ARS",
    dueDate: text.match(/^\s*Vencimiento\s*:\s*(\d{4}-\d{2}-\d{2})/im)?.[1] || "",
  };
}

export async function readInvoiceImage(dataUrl: unknown) {
  if (typeof dataUrl !== "string") throw new Error("Seleccioná una imagen PNG o JPEG.");
  const match = dataUrl.match(/^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error("El archivo debe ser una imagen PNG o JPEG válida.");
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 4 * 1024 * 1024) throw new Error("La imagen supera el máximo de 4 MB.");
  let sanitized: Buffer | undefined;
  try {
    const metadata = await sharp(bytes, { limitInputPixels: 12_000_000, failOn: "error" }).metadata();
    if (metadata.format !== match[1] || !metadata.width || !metadata.height || metadata.width < 30 || metadata.height < 30 || (metadata.pages || 1) > 1) throw new Error();
    sanitized = await sharp(bytes, { limitInputPixels: 12_000_000, failOn: "error" }).rotate().flatten({ background: "white" }).resize({ width: 2200, withoutEnlargement: true }).png().toBuffer();
  } catch {
    throw new Error("No pudimos decodificar la imagen. Probá un PNG o JPEG de hasta 12 megapíxeles.");
  } finally { bytes.fill(0); }

  if (readingImage) {
    sanitized.fill(0);
    return { text: "", fields: emptyFields(), reading: { mode: "manual", message: "El lector está ocupado. Podés completar los datos manualmente o volver a intentar." } };
  }
  readingImage = true;
  let worker: Worker | undefined;
  let initialization: Promise<Worker> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 30_000); });
    initialization = createWorker("spa", 1, {
      langPath: resolve("node_modules/@tesseract.js-data/spa/4.0.0"),
      cacheMethod: "none", gzip: true, errorHandler: () => {},
    });
    worker = await Promise.race([initialization, deadline]);
    const result = await Promise.race([
      worker.recognize(sanitized),
      deadline,
    ]);
    const text = result.data.text.slice(0, 8000).trim();
    if (!text) return { text: "", fields: emptyFields(), reading: { mode: "manual", message: "No encontramos texto legible. Revisá la foto o completá los datos manualmente." } };
    return { text, fields: proposedFields(text), reading: { mode: "ocr", confidence: Math.round(result.data.confidence), message: "Lectura OCR local. Revisá y corregí los campos; el prestador no verificó estos datos." } };
  } catch {
    return { text: "", fields: emptyFields(), reading: { mode: "manual", message: "El lector no pudo procesar la imagen a tiempo. Los datos se pueden completar manualmente." } };
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) {
      await worker.terminate().catch(() => {});
      readingImage = false;
    } else if (initialization) {
      // Keep the slot occupied until late initialization finishes, preventing worker accumulation.
      void initialization.then(lateWorker => lateWorker.terminate()).catch(() => {}).finally(() => { readingImage = false; });
    } else readingImage = false;
    sanitized.fill(0);
  }
}

export function validateReview(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("Revisá los datos de la factura.");
  const fields = value as Record<string, unknown>;
  for (const field of ["provider", "accountReference", "amountText", "dueDate"]) {
    if (typeof fields[field] !== "string" || !fields[field].trim() || fields[field].length > 120 || /[\u0000-\u001f]/.test(fields[field])) throw new Error("Completá prestador, cuenta, importe y vencimiento con datos válidos.");
  }
  if (fields.currency !== "ARS") throw new Error("El piloto admite importes en pesos argentinos (ARS).");
  const amountText = String(fields.amountText).trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{2}$/.test(amountText)) throw new Error("Usá un importe con dos decimales, por ejemplo 12500,00.");
  const amountCents = Number(amountText.replaceAll(".", "").replace(",", ""));
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > 1_000_000_000) throw new Error("El importe debe ser mayor que cero y menor o igual a ARS 10.000.000.");
  const dueDate = String(fields.dueDate);
  const parsed = new Date(dueDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || !Number.isFinite(parsed.valueOf()) || parsed.toISOString().slice(0, 10) !== dueDate) throw new Error("Ingresá una fecha de vencimiento válida.");
  return { provider: String(fields.provider).trim(), accountReference: String(fields.accountReference).trim(), amountCents, currency: "ARS", dueDate, reviewed: true };
}
