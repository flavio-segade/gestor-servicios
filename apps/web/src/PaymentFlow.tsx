import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';

interface Invoice {
  id: string;
  provider: string;
  accountReference: string;
  amountCents: number;
  currency: 'ARS';
  dueDate: string;
  analysis: {
    mode: 'deterministic' | 'ollama' | 'cloud';
    message: string;
    model?: string;
    durationMs?: number;
    inputTokens?: number;
    outputTokens?: number;
  };
}

interface Payment {
  id: string;
  invoiceId: string;
  provider: string;
  amountCents: number;
  currency: 'ARS';
  status: 'simulated';
  createdAt: string;
}

interface AiStatus {
  available: boolean;
  provider: string;
  models: string[];
  message: string;
}

async function api<T>(path: string, data?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...(data === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'No pudimos completar este paso. Intentá otra vez.');
  return result;
}

function amountLabel(amountCents: number): string {
  return new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS' }).format(amountCents / 100);
}

function paymentDate(value: string): string {
  return new Date(value).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' });
}

const exampleInvoice = 'Prestador: Edenor\nCuenta: DEMO-001\nTotal: ARS 12500,00\nVencimiento: 2026-12-10';

export default function PaymentFlow() {
  const [text, setText] = useState(exampleInvoice);
  const [invoice, setInvoice] = useState<Invoice | null>(null);
  const [confirmationKey, setConfirmationKey] = useState('');
  const [payment, setPayment] = useState<Payment | null>(null);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [ai, setAi] = useState<AiStatus | null>(null);
  const [aiMessage, setAiMessage] = useState('');
  const [busy, setBusy] = useState<'analysis' | 'payment' | null>(null);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');

  async function loadPayments() {
    setHistoryError('');
    try {
      const result = await api<{ items: Payment[] }>('/payments');
      setPayments(result.items);
    } catch (failure) {
      setHistoryError(failure instanceof Error ? failure.message : 'No pudimos recuperar los pagos de prueba.');
    }
  }

  useEffect(() => {
    let active = true;
    api<AiStatus>('/ai/status').then(result => {
      if (active) setAi(result);
    }).catch(() => {
      if (active) setAiMessage('No pudimos comprobar si el motor de IA está disponible.');
    });
    void loadPayments();
    return () => { active = false; };
  }, []);

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy('analysis');
    setError('');
    setInvoice(null);
    setPayment(null);
    setConfirmationKey('');
    try {
      const result = await api<{ invoice: Invoice; ai: { available: boolean; message: string } }>('/invoices/analyze', { text });
      setInvoice(result.invoice);
      setConfirmationKey(crypto.randomUUID());
      setAiMessage(result.ai.message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No pudimos leer los datos de la factura.');
    } finally {
      setBusy(null);
    }
  }

  async function confirmPayment() {
    if (!invoice || !confirmationKey || busy || payment) return;
    setBusy('payment');
    setError('');
    try {
      const result = await api<{ payment: Payment }>('/payments', { invoiceId: invoice.id, confirmationKey });
      setPayment(result.payment);
      setPayments(previous => [result.payment, ...previous.filter(item => item.id !== result.payment.id)]);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'No pudimos guardar el pago de prueba. Podés volver a intentar.');
    } finally {
      setBusy(null);
    }
  }

  return <section className="payment-flow" aria-labelledby="payment-title">
    <div className="payment-heading"><div><span className="eyebrow">FACTURAS</span><h2 id="payment-title">Revisá una factura de prueba</h2></div><span className="badge badge-warning">Simulación · Sin movimiento de dinero</span></div>
    <div className="dashboard">
      <section className="card" aria-labelledby="invoice-input-title">
        <span className="section-number">01 / LEER LOS DATOS</span><h3 id="invoice-input-title">Texto de la factura</h3>
        <p>Usá el ejemplo ficticio para probar el recorrido de revisión y confirmación.</p>
        <form onSubmit={event => void analyze(event)}>
          <label htmlFor="invoice-text">Datos de la factura de prueba</label>
          <textarea id="invoice-text" required minLength={15} maxLength={8000} value={text} disabled={busy !== null} onChange={event => { setText(event.target.value); setInvoice(null); setPayment(null); setConfirmationKey(''); }} aria-describedby="invoice-help" rows={6} />
          <p className="field-help" id="invoice-help">Este piloto recibe texto. La carga de fotos y PDF se incorporará después. Ingresá únicamente datos ficticios.</p>
          <div className="notice" role="status">{ai ? ai.available ? `Motor de IA disponible. ${ai.message}` : `Lectura por reglas; IA no disponible. ${ai.message}` : aiMessage || 'Comprobando la disponibilidad de IA…'}</div>
          <button className="primary-button" type="submit" disabled={busy !== null}>{busy === 'analysis' ? 'Analizando la factura…' : 'Analizar factura'}</button>
        </form>
      </section>
      <section className="card" aria-labelledby="invoice-review-title">
        <span className="section-number">02 / REVISAR Y CONFIRMAR</span><h3 id="invoice-review-title">Revisá el total</h3>
        <div aria-live="polite">
          {busy === 'analysis' ? <div className="empty-state"><span className="loading-dot" aria-hidden="true" /><p>Estamos leyendo el texto. El análisis puede demorar unos segundos.</p></div> : invoice ? <>
            <dl className="invoice-details"><div><dt>Prestador</dt><dd>{invoice.provider}</dd></div><div><dt>Cuenta de ejemplo</dt><dd>{invoice.accountReference}</dd></div><div><dt>Vencimiento leído</dt><dd>{invoice.dueDate}</dd></div><div className="invoice-total"><dt>Total de prueba</dt><dd>{amountLabel(invoice.amountCents)}</dd></div></dl>
            <p className="field-help">Datos extraídos del texto ingresado. El prestador no verificó esta factura ni su importe.</p>
            <p className="metadata">{invoice.analysis.mode === 'deterministic' ? 'Lectura por reglas; IA no disponible.' : 'Interpretación asistida por IA.'} {invoice.analysis.message}</p>
            {aiMessage && <p className="field-help">{aiMessage}</p>}
            {payment ? <div className="notice payment-success" role="status"><strong>Pago de prueba registrado.</strong><p>{amountLabel(payment.amountCents)} · {paymentDate(payment.createdAt)}</p><span>Simulación guardada. No se cobró dinero ni se acreditó un pago al prestador.</span></div> : <><div className="notice">Al confirmar se guardará una simulación en tu historial. No ingreses un medio de pago.</div><button className="primary-button" type="button" disabled={busy !== null} onClick={() => void confirmPayment()}>{busy === 'payment' ? 'Guardando la simulación…' : `Confirmar pago de prueba · ${amountLabel(invoice.amountCents)}`}</button><button className="text-button" type="button" disabled={busy !== null} onClick={() => { setInvoice(null); setConfirmationKey(''); document.getElementById('invoice-text')?.focus(); }}>Volver a revisar el texto</button></>}
          </> : <div className="empty-state"><h3>El importe se revisa antes de confirmar</h3><p>Analizá la factura de ejemplo para ver los datos y registrar un pago de prueba.</p></div>}
        </div>
        {error && <p className="error" role="alert">{error}</p>}
      </section>
    </div>
    <section className="card history" aria-labelledby="payment-history-title"><div className="history-heading"><div><span className="section-number">03 / HISTORIAL DE PRUEBA</span><h3 id="payment-history-title">Mis pagos de prueba</h3></div><button className="quiet-button" type="button" disabled={busy !== null} onClick={() => void loadPayments()}>Actualizar</button></div>
      {historyError && <p className="error" role="alert">{historyError}</p>}
      {payments.length === 0 ? <p>Todavía no registraste pagos de prueba.</p> : <ul className="history-list">{payments.map(item => <li key={item.id}><div><strong>{item.provider} · {amountLabel(item.amountCents)}</strong><span>{paymentDate(item.createdAt)}</span><span>Simulación registrada · Sin cobro ni acreditación real</span></div><span className="badge badge-warning">Prueba</span></li>)}</ul>}
    </section>
  </section>;
}
