import { fork } from 'node:child_process';
import type { readDocument } from './documents.ts';
import type { readGeminiDocument } from './gemini-document.ts';
type DocumentResult = Awaited<ReturnType<typeof readDocument>> | Awaited<ReturnType<typeof readGeminiDocument>>;

export const documentDeadlineMs = 120_000;
let active = false;

// A dedicated process bounds conversion + OCR together. Killing it also releases its OCR threads.
export async function readDocumentIsolated(data: unknown, signal?: AbortSignal, deadlineMs = documentDeadlineMs, onlineConsent = false) {
  if (typeof data !== 'string' || data.length > 6 * 1024 * 1024) throw new Error('Seleccioná un documento de hasta 4 MB.');
  if (active) throw new Error('Hay otra lectura en curso. Esperá unos instantes.');
  if (signal?.aborted) throw new Error('La lectura fue cancelada.');
  active = true;
  try {
    return await new Promise<DocumentResult>((resolve, reject) => {
      const child = fork(new URL('./document-worker.ts', import.meta.url), [], { execArgv: ['--experimental-strip-types'], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      let failure: Error | undefined;
      let result: DocumentResult | undefined;
      let settled = false;
      const stop = (error?: Error) => {
        if (settled) return;
        settled = true; failure = error;
        clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        child.kill('SIGKILL');
      };
      const cancel = () => stop(new Error('La lectura fue cancelada.'));
      const timer = setTimeout(() => stop(new Error('La lectura superó los dos minutos. Intentá con otro archivo o completá los datos a mano.')), deadlineMs);
      signal?.addEventListener('abort', cancel, { once: true });
      child.once('error', () => { stop(new Error('No pudimos iniciar la lectura del documento.')); });
      child.once('message', (message: { result?: typeof result; error?: string }) => {
        result = message.result;
        stop(message.error ? new Error(message.error) : undefined);
      });
      child.once('close', () => {
        clearTimeout(timer); signal?.removeEventListener('abort', cancel);
        if (failure) reject(failure);
        else if (result) resolve(result);
        else reject(new Error('La lectura se interrumpió. Volvé a intentarlo.'));
      });
      if (signal?.aborted) cancel();
      if (!settled) child.send({ dataUrl: data, onlineConsent }, error => { if (error) stop(new Error('No pudimos transferir el documento para su lectura.')); });
      data = undefined;
    });
  } finally { active = false; }
}
