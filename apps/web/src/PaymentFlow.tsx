import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';

interface Fields { provider: string; accountReference: string; amountText: string; currency: 'ARS'; dueDate: string }
interface Invoice { id: string; provider: string; accountReference: string; amountCents: number; currency: 'ARS'; dueDate: string }
interface Payment { id: string; invoiceId: string; provider: string; amountCents: number; currency: 'ARS'; status: 'simulated' | 'simulated_succeeded' | 'simulated_rejected' | 'simulated_pending'; reason?: string; outcomeCode?: string; paymentMethod?: string; createdAt: string }
interface Draft { draftId: string; text: string; fields: Fields; reading: { mode: 'ocr' | 'manual'; message: string; confidence?: number } }
type Scenario = 'success' | 'declined' | 'timeout';
type PaymentMethod = 'demo-wallet' | 'demo-debit';
const emptyFields: Fields = { provider: '', accountReference: '', amountText: '', currency: 'ARS', dueDate: '' };

async function api<T>(path: string, data?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', ...(data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }) });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'No pudimos completar este paso. Intentá otra vez.');
  return result;
}
function amountLabel(value: number) { return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value / 100); }
function resultLabel(item: Payment) {
  if (item.status === 'simulated_rejected') return 'Rechazo simulado';
  if (item.status === 'simulated_pending') return 'Resultado pendiente simulado';
  return 'Pago de prueba exitoso';
}
function reasonLabel(item: Payment) {
  if (item.reason) return item.reason;
  if (item.status === 'simulated_rejected') return 'El medio de prueba rechazó la operación.';
  if (item.status === 'simulated_pending') return 'El canal de prueba no confirmó el resultado. Se conserva el intento.';
  return 'Simulación guardada. No hubo cobro ni acreditación real.';
}
function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No pudimos abrir la imagen.'));
    reader.onerror = () => reject(new Error('No pudimos abrir la imagen. Volvé a seleccionarla.'));
    reader.readAsDataURL(file);
  });
}

export default function PaymentFlow() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [manual, setManual] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fields, setFields] = useState<Fields>(emptyFields);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [payment, setPayment] = useState<Payment | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [scenario, setScenario] = useState<Scenario>('success');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('demo-wallet');
  const [busy, setBusy] = useState<'image' | 'review' | 'payment' | null>(null);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');
  const [attemptStarted, setAttemptStarted] = useState(false);
  const attempt = useRef<{ confirmationKey: string; scenario: Scenario; paymentMethod: PaymentMethod } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!file) { setPreview(''); return; }
    const url = URL.createObjectURL(file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  async function loadPayments() {
    setHistoryError('');
    try { setPayments((await api<{ items: Payment[] }>('/payments')).items); }
    catch (failure) { setHistoryError(failure instanceof Error ? failure.message : 'No pudimos recuperar los pagos de prueba.'); }
  }
  useEffect(() => { void loadPayments(); }, []);
  function resetReview() {
    setDraft(null); setFields(emptyFields); setInvoice(null); setPayment(null); setError(''); setAttemptStarted(false); attempt.current = null;
  }
  function newInvoice() {
    resetReview(); setFile(null); setManual(false);
    if (fileInput.current) fileInput.current.value = '';
  }
  function chooseFile(next: File | null) {
    resetReview(); setFile(null);
    if (!next) return;
    if (!['image/png', 'image/jpeg'].includes(next.type)) { setError('Elegí una imagen PNG o JPG. Los PDF todavía no están disponibles.'); return; }
    if (next.size > 4 * 1024 * 1024) { setError('La imagen supera los 4 MB. Usá una foto más pequeña.'); return; }
    if (next.size === 0) { setError('La imagen está vacía. Elegí otra.'); return; }
    setFile(next);
  }
  async function readImage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!file) return;
    setError(''); setBusy('image'); setInvoice(null); setPayment(null);
    try {
      const result = await api<Draft>('/invoices/image', { dataUrl: await readDataUrl(file) });
      setDraft(result); setFields({ ...emptyFields, ...result.fields });
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos leer la imagen. Podés cargar los datos a mano.'); }
    finally { setBusy(null); }
  }
  async function reviewFields(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setBusy('review');
    try {
      const result = await api<{ invoice: Invoice }>('/invoices/review', { ...(draft ? { invoiceId: draft.draftId } : {}), fields });
      setInvoice(result.invoice); attempt.current = null; setAttemptStarted(false);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Revisá los datos de la factura.'); }
    finally { setBusy(null); }
  }
  async function confirmPayment() {
    if (!invoice || busy || payment) return;
    setBusy('payment'); setError(''); setAttemptStarted(true);
    attempt.current ??= { confirmationKey: crypto.randomUUID(), scenario, paymentMethod };
    try {
      const result = await api<{ payment: Payment }>('/payments', { invoiceId: invoice.id, ...attempt.current });
      setPayment(result.payment); setPayments(previous => [result.payment, ...previous.filter(item => item.id !== result.payment.id)]);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos recuperar el resultado. Reintentá con la misma referencia.'); }
    finally { setBusy(null); }
  }
  return <section className="payment-flow" aria-labelledby="payment-title">
    <div className="payment-heading"><div><span className="eyebrow">PAGAR UN SERVICIO</span><h2 id="payment-title">Empezá con una foto de la factura</h2></div><span className="badge badge-warning">Demostración · Sin movimiento de dinero</span></div>
    <div className="dashboard">
      <section className="card" aria-labelledby="invoice-input-title">
        <span className="section-number">01 / CARGAR Y REVISAR</span><h3 id="invoice-input-title">Tu factura</h3><p>Subí una imagen de prueba. Después podés corregir todos los datos leídos.</p><p><a href="/factura-ejemplo.png" download="factura-ejemplo.png">Descargar factura ficticia para probar</a></p>
        <label className="checkbox-label"><input type="checkbox" checked={manual} disabled={busy !== null || attemptStarted} onChange={event => { resetReview(); setManual(event.target.checked); setFile(null); }} />Prefiero ingresar los datos a mano</label>
        {!manual && <form onSubmit={event => void readImage(event)}><label htmlFor="invoice-image">Foto de la factura</label><input ref={fileInput} id="invoice-image" type="file" accept="image/png,image/jpeg" capture="environment" disabled={busy !== null || attemptStarted} onChange={event => chooseFile(event.target.files?.[0] || null)} aria-describedby="invoice-image-help" /><p id="invoice-image-help" className="field-help">PNG o JPG, hasta 4 MB. Usá datos de prueba. La imagen se procesa temporalmente y no se conserva en el historial.</p>{preview && <img className="invoice-preview" src={preview} alt="Vista previa de la factura seleccionada" />}<button className="primary-button" type="submit" disabled={!file || busy !== null || attemptStarted}>{busy === 'image' ? 'Leyendo la imagen…' : 'Leer datos de la imagen'}</button></form>}
        {busy === 'image' && <p role="status">Estamos reconociendo el texto. La lectura puede demorar unos segundos.</p>}
        {draft && <div className="notice" role="status"><strong>{draft.reading.mode === 'ocr' ? 'Lectura automática de la imagen' : 'Carga manual necesaria'}</strong><p>{draft.reading.message}</p>{draft.reading.confidence !== undefined && <span>Confianza del reconocimiento: {Math.round(draft.reading.confidence)}%. Revisá cada campo.</span>}</div>}
        {draft?.text && <details className="ocr-evidence"><summary>Ver el texto reconocido</summary><pre>{draft.text}</pre></details>}
        {(manual || draft) && <form onSubmit={event => void reviewFields(event)}><p className="field-help">{manual ? 'Datos ingresados a mano; no se realizó una lectura automática.' : 'Completá lo que falte y corregí cualquier error de lectura.'} El prestador todavía no verificó esta factura.</p><fieldset className="invoice-fields" disabled={busy !== null || invoice !== null || attemptStarted}><legend>Revisá los datos</legend>
          <label htmlFor="invoice-provider">Compañía o prestador</label><input id="invoice-provider" required maxLength={120} value={fields.provider} onChange={event => setFields({ ...fields, provider: event.target.value })} />
          <label htmlFor="invoice-account">Número de cuenta o referencia</label><input id="invoice-account" required maxLength={120} value={fields.accountReference} onChange={event => setFields({ ...fields, accountReference: event.target.value })} />
          <label htmlFor="invoice-amount">Importe en pesos</label><input id="invoice-amount" required inputMode="decimal" placeholder="12500,00" value={fields.amountText} onChange={event => setFields({ ...fields, amountText: event.target.value })} aria-describedby="invoice-amount-help" /><p id="invoice-amount-help" className="field-help">Usá coma y dos decimales. Moneda: pesos argentinos (ARS).</p>
          <label htmlFor="invoice-due">Vencimiento</label><input id="invoice-due" type="date" required value={fields.dueDate} onChange={event => setFields({ ...fields, dueDate: event.target.value })} />
        </fieldset>{!invoice && <button className="primary-button" type="submit" disabled={busy !== null}>{busy === 'review' ? 'Guardando revisión…' : 'Guardar datos y revisar el pago'}</button>}</form>}
      </section>
      <section className="card" aria-labelledby="invoice-review-title"><span className="section-number">02 / CONFIRMAR UNA PRUEBA</span><h3 id="invoice-review-title">Revisá antes de confirmar</h3>
        {invoice ? <><dl className="invoice-details"><div><dt>Prestador</dt><dd>{invoice.provider}</dd></div><div><dt>Cuenta</dt><dd>{invoice.accountReference}</dd></div><div><dt>Vencimiento</dt><dd>{invoice.dueDate}</dd></div><div className="invoice-total"><dt>Total de prueba</dt><dd>{amountLabel(invoice.amountCents)}</dd></div></dl><p className="field-help">Estos datos son tu revisión de la factura. No se consultó deuda ni se verificó el importe con el prestador.</p>
          {payment ? <div className={`notice ${payment.status === 'simulated_rejected' ? 'payment-rejected' : payment.status === 'simulated_pending' ? 'payment-pending' : 'payment-success'}`} role="status"><strong>{resultLabel(payment)}</strong><p>{reasonLabel(payment)}</p><span>Referencia de prueba: {payment.id}</span><p>No se cobró dinero ni se acreditó un pago real.</p></div> : <><label htmlFor="demo-payment-method">Medio de pago de prueba</label><select id="demo-payment-method" value={paymentMethod} disabled={busy !== null || attemptStarted} onChange={event => setPaymentMethod(event.target.value as PaymentMethod)}><option value="demo-wallet">Billetera de demostración</option><option value="demo-debit">Débito de demostración</option></select><fieldset className="demo-scenario" disabled={busy !== null || attemptStarted}><legend>Escenario del simulador</legend><p className="field-help">Elegí el resultado que querés probar. No representa una respuesta bancaria.</p><label htmlFor="demo-scenario">Resultado de prueba</label><select id="demo-scenario" value={scenario} onChange={event => setScenario(event.target.value as Scenario)}><option value="success">Éxito simulado</option><option value="declined">Rechazo simulado</option><option value="timeout">Falta de confirmación simulada</option></select></fieldset><div className="notice">Al confirmar se guardará el intento y su resultado de prueba. No ingreses datos de tarjeta ni de una billetera real.</div><button className="primary-button" type="button" disabled={busy !== null} onClick={() => void confirmPayment()}>{busy === 'payment' ? 'Guardando el intento…' : `Confirmar simulación · ${amountLabel(invoice.amountCents)}`}</button>{!attemptStarted && <button className="text-button" type="button" disabled={busy !== null} onClick={() => setInvoice(null)}>Volver a corregir los datos</button>}</>}
          {(payment || attemptStarted) && <p className="field-help">La referencia se conserva al reintentar. Para probar otro resultado, empezá una factura nueva.</p>}<button className="text-button" type="button" disabled={busy !== null} onClick={newInvoice}>Empezar otra factura de prueba</button>
        </> : <div className="empty-state"><h3>Primero revisá la factura</h3><p>Subí una imagen o completá los datos manualmente. Vas a revisar el total antes de simular el pago.</p></div>}{error && <p className="error" role="alert">{error}</p>}
      </section>
    </div>
    <section className="card history" aria-labelledby="payment-history-title"><div className="history-heading"><div><span className="section-number">03 / HISTORIAL DE PRUEBA</span><h3 id="payment-history-title">Mis intentos de pago</h3></div><button className="quiet-button" type="button" disabled={busy !== null} onClick={() => void loadPayments()}>Actualizar</button></div>{historyError && <p className="error" role="alert">{historyError}</p>}{payments.length === 0 ? <p>Todavía no registraste intentos de pago de prueba.</p> : <ul className="history-list">{payments.map(item => <li key={item.id}><div><strong>{item.provider} · {amountLabel(item.amountCents)}</strong><span>{new Date(item.createdAt).toLocaleString('es-AR')}</span><span>{resultLabel(item)}</span><span>{reasonLabel(item)}</span><span>Referencia de prueba: {item.id}</span><span>Sin cobro ni acreditación real</span></div><span className="badge badge-warning">Simulación</span></li>)}</ul>}</section>
  </section>;
}
