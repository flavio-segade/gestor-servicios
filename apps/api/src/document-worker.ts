import { readDocument } from './documents.ts';

process.once('disconnect', () => process.exit(0));

process.once('message', async (input: unknown) => {
  try { process.send?.({ result: await readDocument(input) }); }
  catch { process.send?.({ error: 'No pudimos leer el archivo. Revisá su formato o completá los datos a mano.' }); }
});
