import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { readGeminiDocument, documentReaderStatus, validateGeminiProposal } from '../apps/api/src/gemini-document.ts';
import { readDocumentIsolated } from '../apps/api/src/document-reader.ts';
const env = { DOCUMENT_READER: 'gemini', GEMINI_MODEL: 'gemini-test', GEMINI_API_KEY: 'fake-test-key' };
const canvas = createCanvas(300, 200); const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0,0,300,200); ctx.fillStyle = 'black'; ctx.fillText('FACTURA FICTICIA',20,40);
const image = `data:image/png;base64,${canvas.toBuffer('image/png').toString('base64')}`;
const proposal = { providerDetected:'Edenor', accountReference:'DEMO-001', amountText:'12500,00', currency:'ARS', dueDate:'2030-01-02', evidence:{providerDetected:'Edenor',accountReference:'Cuenta DEMO-001',amountText:'Total $ 12.500,00',dueDate:'Hasta el 02/01/2030'},warnings:[] };
let calls=0; const logs=[];
const success = async (url, options) => {
 calls++; assert.match(url,/generativelanguage.googleapis.com/); assert.equal(options.headers['x-goog-api-key'],env.GEMINI_API_KEY);
 const request=JSON.parse(options.body); assert.equal(request.generationConfig.responseMimeType,'application/json'); assert.equal(request.contents[0].parts[0].inlineData.mimeType,'image/png'); assert.ok(!options.body.includes(env.GEMINI_API_KEY));
 return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify(proposal)}]}}],usageMetadata:{promptTokenCount:100,candidatesTokenCount:50}});
};
assert.equal(documentReaderStatus({}).provider,'local'); assert.equal(documentReaderStatus({DOCUMENT_READER:'gemini'}).enabled,false);
await assert.rejects(readGeminiDocument(image,false,{env,fetch:success}),/Autorizá/); assert.equal(calls,0);
await assert.rejects(readGeminiDocument(image,true,{env:{DOCUMENT_READER:'gemini'},fetch:success}),/configurada/); assert.equal(calls,0);
const result=await readGeminiDocument(image,true,{env,fetch:success,log:value=>logs.push(value)});
assert.equal(result.fields.amountText,'12500,00'); assert.equal(result.fields.dueDate,'2030-01-02'); assert.equal(result.fields.accountReference,'DEMO-001'); assert.equal(result.reading.inputTokens,100); assert.equal(result.text,''); assert.equal(calls,1);
assert.ok(!JSON.stringify(logs).includes('DEMO-001')); assert.ok(!JSON.stringify(logs).includes(env.GEMINI_API_KEY));
assert.equal(validateGeminiProposal({...proposal,amountText:'999,00'}).fields.amountText,'');
assert.equal(validateGeminiProposal({...proposal,evidence:{...proposal.evidence,accountReference:null}}).fields.accountReference,'');
assert.equal(validateGeminiProposal({...proposal,dueDate:'2030-02-31',evidence:{...proposal.evidence,dueDate:'31/02/2030'}}).fields.dueDate,'');
await assert.rejects(readGeminiDocument('data:image/png;base64,YWJj',true,{env,fetch:success}),/./); assert.equal(calls,1);
for (const status of [401,403,404,429,500]) await assert.rejects(readGeminiDocument(image,true,{env,fetch:async()=>new Response('private provider detail',{status})}),/Google|clave/);
await assert.rejects(readGeminiDocument(image,true,{env,fetch:async()=>new Response('<html>bad gateway</html>')}),/no válida/);
await assert.rejects(readGeminiDocument(image,true,{env,fetch:async()=>new Response('x'.repeat(65000))}),/límite/);
await assert.rejects(readGeminiDocument(image,true,{env,fetch:async()=>{throw new DOMException('timeout','TimeoutError')}}),/30 segundos/);
await assert.rejects(readGeminiDocument(image,true,{env,fetch:async()=>Response.json({candidates:[{finishReason:'MAX_TOKENS'}]})}),/no completó/);
const old=process.env.DOCUMENT_READER; process.env.DOCUMENT_READER='gemini';
try { await assert.rejects(readDocumentIsolated(image,undefined,5000,false),/Autorizá/); }
finally { if(old===undefined) delete process.env.DOCUMENT_READER; else process.env.DOCUMENT_READER=old; }
console.log('Gemini: configuración, consentimiento, extracción, evidencia, métricas, límites, errores y proceso aislado correctos. Sin llamadas reales ni claves privadas.');
