import { readDocument } from './documents.ts';
import { readGeminiDocument } from './gemini-document.ts';
process.once('disconnect', () => process.exit(0));
process.once('message', async (input: unknown) => {
  try {
    const payload = typeof input === 'string' ? { dataUrl: input, onlineConsent: false } : input as { dataUrl: unknown; onlineConsent?: boolean };
    const result = process.env.DOCUMENT_READER === 'gemini'
      ? await readGeminiDocument(payload.dataUrl, payload.onlineConsent, { log: () => {} })
      : await readDocument(payload.dataUrl);
    process.send?.({ result });
  } catch (error) {
    process.send?.({ error: process.env.DOCUMENT_READER === 'gemini' && error instanceof Error ? error.message : 'No pudimos leer el archivo. Revisá su formato o completá los datos a mano.' });
  }
});
