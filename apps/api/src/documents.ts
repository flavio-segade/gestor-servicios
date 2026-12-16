import { readInvoiceImage, proposedFields } from "./image-invoice.ts";
import yauzl from "yauzl";
import { createCanvas } from "@napi-rs/canvas";
import sharp from "sharp";

function docxText(bytes: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(bytes, { lazyEntries: true, validateEntrySizes: true }, (error, zip) => {
      if (error || !zip) { reject(new Error("El archivo no es un DOCX válido.")); return; }
      let document = ""; let contentTypes = ""; let total = 0; let entries = 0;
      let failed = false;
      function fail(message: string) { failed = true; zip.close(); reject(new Error(message)); }
      zip.on("error", () => fail("No pudimos leer el documento Word."));
      zip.on("entry", entry => {
        if (failed) return;
        entries += 1; total += entry.uncompressedSize;
        if (entries > 300 || total > 24 * 1024 * 1024 || entry.uncompressedSize > 16 * 1024 * 1024 || /vbaProject|embeddings\//i.test(entry.fileName) || entry.isEncrypted()) { fail("El DOCX contiene contenido no permitido o supera los límites de lectura."); return; }
        if (!["word/document.xml", "[Content_Types].xml"].includes(entry.fileName)) { zip.readEntry(); return; }
        if (entry.uncompressedSize > 2 * 1024 * 1024) { fail("El texto del DOCX supera el límite de lectura."); return; }
        zip.openReadStream(entry, (readError, stream) => {
          if (readError || !stream) { fail("No pudimos abrir el texto del DOCX."); return; }
          const chunks: Buffer[] = []; let size = 0;
          stream.on("data", (chunk: Buffer) => { size += chunk.length; if (size > 2 * 1024 * 1024) { stream.destroy(); fail("El texto del DOCX es demasiado grande."); } else chunks.push(chunk); });
          stream.on("error", () => fail("El DOCX está dañado."));
          stream.on("end", () => {
            if (failed) return;
            const xml = Buffer.concat(chunks).toString("utf8");
            if (entry.fileName === "word/document.xml") document = xml; else contentTypes = xml;
            zip.readEntry();
          });
        });
      });
      zip.on("end", () => {
        if (failed) return;
        if (!document || !contentTypes || /macroEnabled|<!DOCTYPE|<!ENTITY/i.test(document + contentTypes)) { reject(new Error("Solo se admiten DOCX sin macros ni contenido externo.")); return; }
        const text = document.replace(/<\/w:p>/g, "\n").replace(/<w:tab\b[^>]*\/>/g, " ").replace(/<[^>]+>/g, "")
          .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&apos;/g, "'");
        resolve(text.slice(0, 8000).trim());
      });
      zip.readEntry();
    });
  });
}

async function pdfText(bytes: Buffer, online = false) {
  const { getDocument } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const task = getDocument({ data: new Uint8Array(bytes), useSystemFonts: true, disableFontFace: true });
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const document = await Promise.race([task.promise, new Promise<never>((_, reject) => { timeout = setTimeout(() => reject(new Error("La lectura del PDF superó el tiempo permitido.")), 15_000); })]);
    if (document.numPages > 3) throw new Error("El piloto admite PDF de hasta 3 páginas. Cargá solo la factura necesaria.");
    const parts: string[] = []; const images: { inlineData: { mimeType: string; data: string } }[] = []; let usedOcr = false;
    for (let i = 1; i <= document.numPages; i += 1) {
      const page = await document.getPage(i);
      const content = await page.getTextContent();
      let text = content.items.map(item => "str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "").join("");
      if (online || text.trim().length < 30) {
        const viewport = page.getViewport({ scale: 1.5 });
        if (viewport.width * viewport.height > 8_000_000) throw new Error("La página PDF supera el límite de resolución.");
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        const render = page.render({ canvas: canvas as never, canvasContext: canvas.getContext("2d") as never, viewport });
        let renderTimeout: ReturnType<typeof setTimeout> | undefined;
        try {
          await Promise.race([render.promise, new Promise<never>((_, reject) => { renderTimeout = setTimeout(() => { render.cancel(); reject(new Error("No pudimos convertir la página PDF a tiempo.")); }, 10_000); })]);
          const png = canvas.toBuffer("image/png");
          try {
            if (online) images.push({ inlineData: { mimeType: "image/png", data: png.toString("base64") } });
            else { const result = await readInvoiceImage(`data:image/png;base64,${png.toString("base64")}`); text = result.text; usedOcr = true; }
          }
          finally { png.fill(0); }
        } finally { if (renderTimeout) clearTimeout(renderTimeout); canvas.width = 1; canvas.height = 1; }
      }
      parts.push(text); page.cleanup();
    }
    return { text: parts.join("\n").slice(0, 8000).trim(), usedOcr, images };
  } finally { if (timeout) clearTimeout(timeout); await task.destroy(); }
}

// Re-encode images and render PDFs locally so metadata, scripts and attachments never leave the server.
export async function prepareOnlineDocument(dataUrl: unknown) {
  if (typeof dataUrl !== "string") throw new Error("Seleccioná un archivo PNG, JPG, PDF o DOCX.");
  const match = dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error("El archivo no tiene un formato válido.");
  const bytes = Buffer.from(match[2], "base64");
  try {
    if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error("El archivo debe pesar hasta 4 MB.");
    if (["image/png", "image/jpeg"].includes(match[1])) {
      const image = sharp(bytes, { limitInputPixels: 12_000_000, failOn: "error" });
      const meta = await image.metadata();
      if (meta.format !== (match[1] === "image/png" ? "png" : "jpeg") || !meta.width || !meta.height || meta.width < 30 || meta.height < 30 || (meta.pages || 1) > 1) throw new Error("La imagen no coincide con su formato o supera los límites.");
      const clean = await image.rotate().flatten({ background: "white" }).resize({ width: 2200, height: 2200, fit: "inside", withoutEnlargement: true }).png().toBuffer();
      try { return [{ inlineData: { mimeType: "image/png", data: clean.toString("base64") } }]; }
      finally { clean.fill(0); }
    }
    if (match[1] === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-") return (await pdfText(bytes, true)).images;
    if (["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"].includes(match[1]) && bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const text = await docxText(bytes);
      if (!text) throw new Error("No encontramos texto legible en el DOCX.");
      return [{ text }];
    }
    throw new Error("El formato no coincide con el contenido. Usá PNG, JPG, PDF o DOCX.");
  } finally { bytes.fill(0); }
}

export async function readDocument(dataUrl: unknown) {
  if (typeof dataUrl !== "string") throw new Error("Seleccioná un archivo PNG, JPG, PDF o DOCX.");
  if (dataUrl.startsWith("data:image/")) return readInvoiceImage(dataUrl);
  const match = dataUrl.match(/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) throw new Error("No pudimos leer el archivo. Usá PNG, JPG, PDF o DOCX.");
  const bytes = Buffer.from(match[2], "base64");
  if (!bytes.length || bytes.length > 4 * 1024 * 1024) throw new Error("El archivo debe tener contenido y pesar hasta 4 MB.");
  try {
    let text = ""; let mode = "text";
    if (match[1] === "application/pdf" && bytes.subarray(0, 5).toString() === "%PDF-") {
      const result = await pdfText(bytes); text = result.text; mode = result.usedOcr ? "ocr" : "text";
    } else if (["application/vnd.openxmlformats-officedocument.wordprocessingml.document", "application/octet-stream"].includes(match[1]) && bytes[0] === 0x50 && bytes[1] === 0x4b) text = await docxText(bytes);
    else throw new Error("El formato no coincide con su contenido. Los DOC antiguos no están admitidos: convertí el archivo a PDF o DOCX.");
    return { text, fields: proposedFields(text), reading: { mode: text ? mode : "manual", message: text ? "Texto leído localmente. Revisá los datos y completá los campos que falten." : "No encontramos texto legible. Completá los datos manualmente o cargá otro documento." } };
  } finally { bytes.fill(0); }
}
