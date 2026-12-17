import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { apiRequest as api } from './api';
import SavedServices, { type SavedService } from './SavedServices';
import MovistarPlans from './MovistarPlans';

type ActionKind = 'payment' | 'cancellation' | 'plans';
interface Company { id: string; label: string }
interface Service { id: string; label: string; companies: Company[] }
interface Catalog { documentReader?: { provider: string; enabled: boolean; requiresConsent: boolean; model?: string }; services: Service[]; actions: { id: ActionKind; label: string }[] }
interface Selection { action: ActionKind; service: string; companyId: string; otherCompany?: string }
interface Fields { provider: string; accountReference: string; amountText: string; currency: 'ARS'; dueDate: string }
interface Invoice { id: string; provider: string; accountReference: string; amountCents?: number; currency: 'ARS'; dueDate?: string; action: ActionKind; service: string }
interface Reading { mode: 'ocr' | 'text' | 'manual' | 'vision'; message: string; confidence?: number }
interface Draft { evidence?: Record<string, string>; draftId: string; text: string; fields: Fields; reading: Reading }
interface ActionRecord { id: string; action: ActionKind; provider: string; accountReference: string; amountCents?: number; currency: 'ARS'; status: 'prepared' | 'rejected' | 'pending' | 'information'; reason: string; createdAt: string; receiptId: string | null; service?: string; email?: string; legacy?: boolean }
const actionLabels = { payment: 'Pagar factura', cancellation: 'Dar de baja', plans: 'Buscar planes' };
const stepLabels = ['Gestión', 'Servicio', 'Empresa', 'Datos', 'Revisión', 'Resultado'];
const blankFields: Fields = { provider: '', accountReference: '', amountText: '', currency: 'ARS', dueDate: '' };

function money(value: number) { return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(value / 100); }
function dateLabel(value: string) { return new Date(value).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }); }
function stateLabel(item: ActionRecord) { return item.status === 'information' ? 'Información consultada' : item.status === 'rejected' ? 'No se pudo completar' : item.status === 'pending' ? 'Confirmación pendiente' : item.action === 'cancellation' ? 'Solicitud de baja preparada' : 'Gestión preparada'; }
function historyStatus(item: ActionRecord) {
  if (item.action === 'payment' && item.status === 'pending') return {
    label: 'Pago de prueba pendiente',
    detail: 'El simulador no confirmó el resultado. Esta gestión no mueve dinero.',
    next: 'Conservá este intento. No hace falta volver a cargar la factura para consultar lo que quedó registrado.',
    button: 'Ver detalle del pago',
  };
  if (item.action === 'cancellation' && item.status === 'prepared') return {
    label: 'Solicitud de baja preparada',
    detail: item.reason,
    next: 'Podés guardar la constancia interna. Para cancelar el servicio, todavía tenés que solicitar la baja por un canal oficial de la empresa.',
    button: 'Ver constancia interna',
  };
  if (item.status === 'rejected') return {
    label: 'No se pudo completar',
    detail: item.reason,
    next: 'Revisá el motivo. Si querés probar de nuevo, elegí Nueva gestión.',
    button: 'Ver detalle',
  };
  if (item.status === 'information') return {
    label: 'Información consultada',
    detail: item.reason,
    next: 'Si necesitás información actual, iniciá una nueva consulta.',
    button: 'Ver detalle',
  };
  if (item.action === 'payment' && item.status === 'prepared') return {
    label: 'Pago de prueba registrado',
    detail: 'El simulador guardó el resultado del pago de prueba.',
    next: item.receiptId ? 'Podés guardar la constancia interna para recordar el resultado.' : 'Usá este registro para recordar el resultado de la prueba.',
    button: 'Ver constancia interna',
  };
  return {
    label: stateLabel(item),
    detail: item.reason,
    next: item.status === 'pending'
      ? 'Consultá el resultado guardado antes de iniciar otra gestión.'
      : 'Abrí la constancia para revisar qué quedó registrado.',
    button: 'Ver detalle',
  };
}

function fileData(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('No pudimos abrir el archivo.'));
    reader.onerror = () => reject(new Error('No pudimos abrir el archivo. Volvé a seleccionarlo.'));
    reader.readAsDataURL(file);
  });
}

export default function ServiceWizard() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [loading, setLoading] = useState(true);
  const [savedChoice, setSavedChoice] = useState<SavedService | null>(null);
  const [step, setStep] = useState(1);
  const [view, setView] = useState<'wizard' | 'history' | 'receipt' | 'saved'>('wizard');
  const [action, setAction] = useState<ActionKind>('payment');
  const [serviceId, setServiceId] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [companySearch, setCompanySearch] = useState('');
  const [otherCompany, setOtherCompany] = useState('');
  const [manual, setManual] = useState(false);
  const [onlineConsent, setOnlineConsent] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [fields, setFields] = useState<Fields>(blankFields);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [scenario, setScenario] = useState('success');
  const [paymentMethod, setPaymentMethod] = useState('demo-wallet');
  const [result, setResult] = useState<ActionRecord | null>(null);
  const [items, setItems] = useState<ActionRecord[]>([]);
  const [receipt, setReceipt] = useState<ActionRecord | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const attempt = useRef<{ confirmationKey: string; paymentMethod: string; scenario: string } | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const readingRequest = useRef<AbortController | null>(null);
  const browsingPlans = action === 'plans';
  const preparingMobileCancellation = action === 'cancellation' && serviceId === 'mobile' && companyId === 'movistar';
  const visibleSteps = browsingPlans ? ['Gestión', 'Servicio', 'Empresa', 'Planes'] : stepLabels;
  const progressSteps = visibleSteps.map((label, index) => ({ label, number: index + 1 })).filter(({ number }) => !savedChoice || (number !== 2 && number !== 3));
  const progressPosition = progressSteps.findIndex(({ number }) => number === step) + 1;
  const service = catalog?.services.find(item => item.id === serviceId);
  const company = service?.companies.find(item => item.id === companyId);
  const companyName = companyId === 'other' ? otherCompany.trim() : company?.label || '';
  const selection: Selection = { action, service: serviceId, companyId, ...(companyId === 'other' ? { otherCompany: otherCompany.trim() } : {}) };

  useEffect(() => {
    let active = true;
    api<Catalog>('/catalog').then(value => { if (active) setCatalog(value); })
      .catch(failure => { if (active) setError(failure.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!file || !file.type.startsWith('image/')) { setPreview(''); return; }
    const url = URL.createObjectURL(file); setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  useEffect(() => { heading.current?.focus(); }, [step, view]);
  useEffect(() => () => { readingRequest.current?.abort(); readingRequest.current = null; }, []);

  function discardSource() {
    readingRequest.current?.abort(); readingRequest.current = null;
    setFile(null); setPreview(''); setOnlineConsent(false);
    if (fileInput.current) fileInput.current.value = '';
  }

  function clearDocument() {
    discardSource();
    setDraft(null); setInvoice(null); setFile(null); setFields({ ...blankFields, provider: companyName }); setResult(null); attempt.current = null; setError(''); setMessage('');
    if (fileInput.current) fileInput.current.value = '';
  }
  function cancelReading() {
    discardSource(); setDraft(null); setBusy(false); setMessage('Lectura cancelada. Podés seleccionar otro archivo o completar los datos a mano.');
  }
  function startAgain() {
    setSavedChoice(null);
    clearDocument(); setStep(1); setView('wizard'); setServiceId(''); setCompanyId(''); setOtherCompany(''); setCompanySearch(''); setManual(false); setScenario('success'); setPaymentMethod('demo-wallet');
  }
  function chooseSaved(item: SavedService) {
    startAgain();
    setSavedChoice(item);
    setServiceId(item.service);
    setCompanyId(item.companyId);
    setOtherCompany(item.otherCompany ?? '');
  }
  function continueFromAction() {
    if (!savedChoice) { setStep(2); return; }
    setFields({ ...blankFields, provider: companyName, accountReference: action === 'plans' ? '' : savedChoice.accountReference ?? '' });
    setManual(action !== 'plans' && Boolean(savedChoice.accountReference));
    setStep(4);
  }
  function back() {
    if (!busy && !attempt.current && step === 4 && savedChoice) {
      clearDocument(); setStep(1); return;
    } if (busy || attempt.current) return; setError(''); setMessage(''); if (step <= 4) clearDocument(); setStep(previous => Math.max(1, previous - 1)); }
  async function showHistory() {
    setBusy(true); setError(''); setMessage('');
    try { setItems((await api<{ items: ActionRecord[] }>('/actions/history')).items); clearDocument(); setStep(1); setView('history'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos cargar el historial.'); }
    finally { setBusy(false); }
  }
  function chooseFile(next: File | null) {
    setOnlineConsent(false);
    setDraft(null); setInvoice(null); setFile(null); setError(''); setMessage(''); setFields({ ...blankFields, provider: companyName });
    if (!next) { discardSource(); return; }
    if (/\.doc$/i.test(next.name)) { discardSource(); setError('El formato DOC antiguo no es compatible. Convertí el archivo a PDF o DOCX, o completá los datos a mano.'); return; }
    if (!/\.(png|jpe?g|pdf|docx)$/i.test(next.name)) { discardSource(); setError('Elegí un archivo JPG, PNG, PDF o DOCX.'); return; }
    if (next.size === 0 || next.size > 4 * 1024 * 1024) { discardSource(); setError('El archivo debe tener contenido y pesar hasta 4 MB.'); return; }
    setFile(next);
  }
  async function readDocument(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!file) return;
    if (catalog?.documentReader?.requiresConsent && !onlineConsent) { setError('Confirm� el env�o a Google o complet� los datos a mano.'); return; }
    setBusy(true); setError('');
    const controller = new AbortController(); readingRequest.current = controller;
    try {
      const dataUrl = await fileData(file);
      if (controller.signal.aborted) return;
      const value = await api<Draft>('/documents/read', { dataUrl, selection, onlineConsent }, controller.signal);
      if (controller.signal.aborted) return;
      setDraft(value); setFields({ ...blankFields, ...value.fields, provider: companyName });
    } catch (failure) { if (!controller.signal.aborted) setError(failure instanceof Error ? failure.message : 'No pudimos leer el archivo. Podés cargar los datos a mano.'); }
    finally { if (readingRequest.current === controller) { readingRequest.current = null; setBusy(false); } }
  }
  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      const value = await api<{ invoice: Invoice }>('/actions/review', { ...(draft ? { draftId: draft.draftId } : {}), selection, fields: { ...fields, provider: companyName } });
      discardSource(); setDraft(previous => previous ? { ...previous, text: '', evidence: undefined } : null); setInvoice(value.invoice); attempt.current = null; setStep(5);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Revisá los datos antes de continuar.'); }
    finally { setBusy(false); }
  }
  async function confirm() {
    if (!invoice || busy || result) return;
    attempt.current ??= { confirmationKey: crypto.randomUUID(), paymentMethod, scenario };
    setBusy(true); setError('');
    try {
      const value = await api<{ action: ActionRecord }>('/actions', { invoiceId: invoice.id, ...attempt.current });
      setResult(value.action); setStep(6);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos recuperar el resultado. Reintentá para consultar el mismo intento.'); }
    finally { setBusy(false); }
  }
  async function openReceipt(id: string) {
    setBusy(true); setError(''); setMessage('');
    try { setReceipt((await api<{ receipt: ActionRecord }>(`/receipts/${encodeURIComponent(id)}`)).receipt); setView('receipt'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos abrir la constancia.'); }
    finally { setBusy(false); }
  }
  async function emailReceipt() {
    if (!receipt) return;
    setBusy(true); setError(''); setMessage('');
    try { const value = await api<{ message: string; deliveryConfigured: boolean }>(`/receipts/${encodeURIComponent(receipt.receiptId || receipt.id)}/email`, {}); setMessage(value.message); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos enviar la constancia.'); }
    finally { setBusy(false); }
  }

  if (loading) return <div className="card" role="status">Cargando tus opciones…</div>;
  if (!catalog) return <div className="card"><h1>No pudimos cargar los servicios</h1><p className="error" role="alert">{error}</p><button className="primary-button" onClick={() => window.location.reload()}>Volver a intentar</button></div>;

  return <div className="service-wizard">
    <div className="wizard-toolbar no-print"><div><button className="quiet-button" disabled={busy} onClick={() => { startAgain(); setView('saved'); }}>Mis servicios</button><button className="quiet-button" disabled={busy} onClick={startAgain}>Nueva gestión</button><button className="quiet-button" disabled={busy} onClick={() => void showHistory()}>Mi historial</button></div></div>
    {view === 'saved' && <SavedServices services={catalog.services} onChoose={chooseSaved} />}
    {view === 'wizard' && <>
      <ol className="wizard-progress" aria-label="Pasos de la gestión">{progressSteps.map(({ label, number }, index) => <li key={label} className={step === number ? 'current' : step > number ? 'complete' : ''} aria-current={step === number ? 'step' : undefined}><span>{index + 1}</span>{label}</li>)}</ol>
      <section className="card wizard-card" aria-busy={busy}>
        <span className="section-number">PASO {progressPosition} DE {progressSteps.length}</span>
        <h1 ref={heading} tabIndex={-1}>{step === 4 && browsingPlans ? 'Planes públicos' : ['¿Qué necesitás hacer?', '¿Qué servicio querés gestionar?', '¿A qué empresa?', 'Completá los datos', 'Revisá antes de confirmar', 'Resultado de tu gestión'][step - 1]}</h1>
        {step > 1 && step < 6 && <p className="wizard-context">{actionLabels[action]}{service ? ` · ${service.label}` : ''}{step > 3 && companyName ? ` · ${companyName}` : ''}</p>}
        {step === 1 && <><p>{savedChoice ? `Servicio elegido: ${savedChoice.name} · ${companyName}` : 'Elegí una gestión. Después te pediremos solo los datos necesarios.'}</p><div className="choice-grid">{catalog.actions.map(item => <button className={`choice-card ${action === item.id ? 'selected' : ''}`} type="button" aria-pressed={action === item.id} key={item.id} onClick={() => setAction(item.id)}><strong>{item.label}</strong><span>{item.id === 'payment' ? 'Revisá tu factura y prepará el pago.' : item.id === 'cancellation' ? 'Prepará una solicitud para dar de baja.' : 'Consultá precios y condiciones de planes publicados.'}</span></button>)}</div><button className="primary-button" onClick={continueFromAction}>Continuar</button></>}
        {step === 2 && <><label htmlFor="service-search">Tipo de servicio</label><select id="service-search" value={serviceId} onChange={event => { setServiceId(event.target.value); setCompanyId(''); setCompanySearch(''); clearDocument(); }}><option value="">Elegí un servicio</option>{catalog.services.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select><button className="primary-button" disabled={!serviceId} onClick={() => setStep(3)}>Continuar</button></>}
        {step === 3 && <><label htmlFor="company-search">Buscar empresa</label><div className="search-field"><span aria-hidden="true">⌕</span><input id="company-search" value={companySearch} onChange={event => setCompanySearch(event.target.value)} placeholder="Escribí el nombre de la empresa" /></div><div className="company-options">{service?.companies.filter(item => item.label.toLocaleLowerCase('es').includes(companySearch.toLocaleLowerCase('es')) || item.id === 'other').map(item => <button className={`choice-card ${companyId === item.id ? 'selected' : ''}`} key={item.id} aria-pressed={companyId === item.id} onClick={() => { setCompanyId(item.id); clearDocument(); }}><strong>{item.label}</strong></button>)}</div>{companyId === 'other' && <><label htmlFor="other-company">Nombre de la empresa</label><input id="other-company" required maxLength={80} value={otherCompany} onChange={event => setOtherCompany(event.target.value)} /></>}<button className="primary-button" disabled={!companyId || !companyName} onClick={() => { clearDocument(); setFields({ ...blankFields, provider: companyName }); setStep(4); }}>Continuar</button></>}
        {step === 4 && browsingPlans && (serviceId === 'mobile' && companyId === 'movistar'
          ? <MovistarPlans />
          : <p role="status">Por ahora podés consultar ofertas públicas de Movistar móvil. Volvé a elegir Telefonía móvil y Movistar para verlas.</p>)}
        {step === 4 && preparingMobileCancellation && <form onSubmit={review}>
          <label htmlFor="mobile-cancellation-line">Número de la línea</label>
          <input id="mobile-cancellation-line" type="tel" inputMode="tel" required
            maxLength={20} aria-describedby="mobile-cancellation-help" disabled={busy}
            value={fields.accountReference}
            onChange={event => setFields({ ...fields, accountReference: event.target.value })} />
          <p id="mobile-cancellation-help" className="field-help">Ingresá los 10 dígitos con código de área, sin 0 ni 15.</p>
          <button className="primary-button" type="submit" disabled={busy}>Revisar solicitud</button>
        </form>}
        {step === 4 && !browsingPlans && !preparingMobileCancellation && <>
          <div className="input-mode"><button type="button" className={!manual ? 'selected' : ''} aria-pressed={!manual} disabled={busy} onClick={() => { setManual(false); clearDocument(); }}>Adjuntar documento</button><button type="button" className={manual ? 'selected' : ''} aria-pressed={manual} disabled={busy} onClick={() => { setManual(true); clearDocument(); }}>Completar a mano</button></div>
          {!manual && <form onSubmit={event => void readDocument(event)}><label htmlFor="service-document">Factura o documento</label><input ref={fileInput} id="service-document" type="file" accept="image/png,image/jpeg,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.docx" disabled={busy} onChange={event => chooseFile(event.target.files?.[0] || null)} aria-describedby="document-help" /><p id="document-help" className="field-help">JPG, PNG, PDF o DOCX. Hasta 4 MB. El DOC antiguo requiere conversión. El archivo se procesa en memoria y no se guarda. La vista previa y el texto leído se eliminan al aceptar los datos o abandonar la gestión.</p>{catalog.documentReader?.requiresConsent && <div className="notice"><p>La lectura con Gemini env�a el contenido del documento a Google. Para el piloto gratuito, us� una factura ficticia o anonimizada, sin datos personales ni confidenciales. La eliminaci�n local no elimina las copias del proveedor.</p><label><input type="checkbox" checked={onlineConsent} disabled={busy} onChange={event => setOnlineConsent(event.target.checked)} /> Confirmo que el documento no contiene datos personales ni confidenciales y autorizo su env�o a Google para leerlo.</label>{!catalog.documentReader.enabled && <p role="alert">La lectura online todav�a no est� configurada. Pod�s completar los campos a mano.</p>}</div>}<a href="/factura-ejemplo.png" download="factura-ejemplo.png">Descargar una factura ficticia de ejemplo</a>{preview && <img className="invoice-preview" src={preview} alt="Vista previa del documento seleccionado" />}<button className="primary-button" disabled={!file || busy || Boolean(catalog.documentReader?.requiresConsent && (!onlineConsent || !catalog.documentReader.enabled))} type="submit">{busy ? 'Leyendo el documento…' : 'Leer datos del documento'}</button>{busy && readingRequest.current && <button className="quiet-button" type="button" onClick={cancelReading}>Cancelar lectura</button>}</form>}
          {draft && <div className="notice" role="status"><strong>{draft.reading.mode === 'manual' ? 'Completá los datos a mano' : draft.reading.mode === 'vision' ? 'Datos propuestos por Gemini' : draft.reading.mode === 'ocr' ? 'Texto reconocido en el documento' : 'Texto extraído del documento'}</strong><p>{draft.reading.message}</p>{draft.evidence && Object.keys(draft.evidence).length > 0 && <details><summary>Ver citas que respaldan los datos</summary><ul>{Object.entries(draft.evidence).map(([key, quote]) => <li key={key}><strong>{({ providerDetected: 'Empresa', accountReference: 'Cuenta', amountText: 'Importe', dueDate: 'Vencimiento' } as Record<string, string>)[key] || key}:</strong> {quote}</li>)}</ul><p>Las citas tambi�n son propuestas del modelo. Contrastalas con la factura.</p></details>}{draft.reading.confidence !== undefined && <span>Puntuación orientativa de lectura: {draft.reading.confidence}/100. Revisá los números y las fechas contra la factura.</span>}</div>}
          {draft?.text && <details className="ocr-evidence"><summary>Ver texto leído</summary><pre>{draft.text}</pre></details>}
          {(manual || draft) && <form onSubmit={event => void review(event)}><fieldset className="invoice-fields" disabled={busy}><legend>Revisá y completá</legend><label htmlFor="selected-provider">Empresa seleccionada</label><input id="selected-provider" value={companyName} readOnly aria-describedby="provider-help" /><p className="field-help" id="provider-help">Para cambiar la empresa, volvé al paso anterior.</p><label htmlFor="account-reference">{serviceId === 'mobile' ? 'Número o referencia de la línea' : 'Número de cliente o cuenta'}</label><input id="account-reference" required maxLength={120} value={fields.accountReference} onChange={event => setFields({ ...fields, accountReference: event.target.value })} />
            {action === 'payment' && <><label htmlFor="review-amount">Importe</label><input id="review-amount" required inputMode="decimal" placeholder="Ingresá el importe de la factura" aria-describedby="amount-help" value={fields.amountText} onChange={event => setFields({ ...fields, amountText: event.target.value })} /><p id="amount-help" className="field-help">Usá el importe que figura en la factura, con dos decimales. Si este campo está vacío, el lector no pudo identificarlo de forma suficiente.</p><label htmlFor="review-currency">Moneda</label><input id="review-currency" value="ARS · Pesos argentinos" readOnly /><label htmlFor="review-due">Vencimiento</label><input id="review-due" type="date" required value={fields.dueDate} onChange={event => setFields({ ...fields, dueDate: event.target.value })} /></>}
          </fieldset><p className="field-help">{manual ? 'Datos ingresados a mano.' : 'Datos leídos del documento y revisados por vos.'} La empresa no verificó estos datos.</p><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Guardando la revisión…' : 'Revisar gestión'}</button></form>}
        </>}
        {step === 5 && invoice && <><dl className="invoice-details"><div><dt>Gestión</dt><dd>{actionLabels[action]}</dd></div><div><dt>Servicio</dt><dd>{service?.label}</dd></div><div><dt>Empresa</dt><dd>{invoice.provider}</dd></div><div><dt>Cuenta o línea</dt><dd>{invoice.accountReference}</dd></div>{typeof invoice.amountCents === 'number' && <div className="invoice-total"><dt>Total</dt><dd>{money(invoice.amountCents)}</dd></div>}{invoice.dueDate && <div><dt>Vencimiento</dt><dd>{invoice.dueDate}</dd></div>}</dl>{action === 'payment' && <><label htmlFor="payment-method">Medio de pago</label><select id="payment-method" value={paymentMethod} disabled={busy || !!attempt.current} onChange={event => setPaymentMethod(event.target.value)}><option value="demo-wallet">Billetera de prueba</option><option value="demo-debit">Débito de prueba</option></select></>}
          {!preparingMobileCancellation && <details className="demo-scenario"><summary>Opciones del entorno de prueba</summary><label htmlFor="test-scenario">Resultado a comprobar</label><select id="test-scenario" value={scenario} disabled={busy || !!attempt.current} onChange={event => setScenario(event.target.value)}><option value="success">Gestión preparada</option><option value="declined">Rechazo con motivo</option><option value="timeout">Falta de confirmación</option></select></details>}<p className="field-help">{preparingMobileCancellation ? 'La solicitud se guardará en Mi historial. La línea seguirá activa porque todavía no hay un canal para enviarla a Movistar.' : 'Esta versión prepara una gestión de prueba. No mueve dinero ni envía una solicitud real a la empresa.'}</p><button className="primary-button" disabled={busy} onClick={() => void confirm()}>{busy ? 'Procesando…' : attempt.current ? 'Consultar el mismo intento' : action === 'payment' ? `Confirmar · ${money(invoice.amountCents || 0)}` : preparingMobileCancellation ? 'Guardar solicitud de baja' : 'Confirmar gestión'}</button></>}
        {step === 6 && result && <div className={`notice result-notice ${result.status === 'rejected' ? 'payment-rejected' : result.status === 'pending' ? 'payment-pending' : 'payment-success'}`} role="status"><h2>{stateLabel(result)}</h2><p>{result.reason}</p><p className="metadata">Referencia: {result.id}</p><div className="button-row"><button className="primary-button" disabled={busy} onClick={() => void openReceipt(result.receiptId || result.id)}>Ver constancia</button><button className="quiet-button" disabled={busy} onClick={() => void showHistory()}>Ver historial</button></div></div>}
        {error && <p className="error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}
        {step > 1 && step < 6 && !attempt.current && <button className="text-button" type="button" disabled={busy} onClick={back}>Volver al paso anterior</button>}
      </section>
    </>}
    {view === 'history' && <section className="card">
      <h1 ref={heading} tabIndex={-1}>Mi historial</h1>
      <p>Revisá qué pasó con cada gestión y qué podés hacer después.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {items.length ? <ul className="history-list operation-history">{items.map(item => {
        const status = historyStatus(item);
        return <li key={item.id}>
          <div>
            <h2>{actionLabels[item.action] || item.action} · {item.provider}</h2>
            <span>{dateLabel(item.createdAt)}{item.legacy ? ' · Registro anterior' : ''}</span>
            <p><strong>{status.label}</strong></p>
            <p>{status.detail}</p>
            <p><strong>Qué podés hacer ahora</strong><br />{status.next}</p>
          </div>
          {item.receiptId && <button className="secondary-button" disabled={busy}
            onClick={() => void openReceipt(item.receiptId!)}>{status.button}</button>}
        </li>;
      })}</ul> : <p>Todavía no tenés gestiones guardadas.</p>}
    </section>}
    {view === 'receipt' && receipt && <section className="card receipt-print"><span className="section-number">CONSTANCIA DE GESTIÓN</span><h1 ref={heading} tabIndex={-1}>Gestor de servicios</h1><p className="receipt-environment">Entorno de prueba · Sin validez de pago o solicitud real</p><dl className="invoice-details"><div><dt>Referencia</dt><dd>{receipt.id}</dd></div><div><dt>Fecha</dt><dd>{dateLabel(receipt.createdAt)}</dd></div><div><dt>Gestión</dt><dd>{actionLabels[receipt.action] || receipt.action}</dd></div><div><dt>Empresa</dt><dd>{receipt.provider}</dd></div><div><dt>Cuenta o línea</dt><dd>{receipt.accountReference}</dd></div>{typeof receipt.amountCents === 'number' && <div><dt>Importe</dt><dd>{money(receipt.amountCents)}</dd></div>}<div><dt>Estado</dt><dd>{stateLabel(receipt)}</dd></div></dl><p>{receipt.reason}</p><p className="field-help">Esta constancia acredita el registro dentro de la aplicación de prueba. No acredita un pago, una baja ni una contratación ante la empresa.</p><div className="button-row no-print"><button className="primary-button" onClick={() => window.print()}>Imprimir o guardar PDF</button><button className="quiet-button" disabled={busy} onClick={() => void emailReceipt()}>Enviar a mi correo</button><button className="quiet-button" disabled={busy} onClick={() => void showHistory()}>Volver al historial</button></div>{error && <p className="error no-print" role="alert">{error}</p>}{message && <p className="notice no-print" role="status">{message}</p>}</section>}
  </div>;
}
