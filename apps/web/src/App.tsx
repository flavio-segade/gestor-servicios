import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import PaymentFlow from './PaymentFlow';

interface User { id: string; email: string }
interface Consultation {
  id: string;
  lineLabel: string;
  createdAt: string;
  service: string;
  information: {
    title: string;
    summary: string;
    steps: string[];
    sourceUrl: string;
    checkedAt: string;
    status: 'source_verified' | 'unavailable';
  };
}

async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, {
    credentials: 'same-origin',
    ...(body === undefined ? {} : {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'No pudimos completar la solicitud. Intentá nuevamente.');
  return result;
}

function dateLabel(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? 'Fecha no disponible' : date.toLocaleString('es-AR', {
    day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}

function Information({ item }: { item: Consultation }) {
  const information = item.information;
  const source = information.sourceUrl.startsWith('https://ayuda.movistar.com.ar/')
    ? information.sourceUrl : undefined;
  return <article className="information" aria-labelledby={`information-${item.id}`}>
    <span className={`badge ${information.status === 'unavailable' ? 'badge-warning' : ''}`}>
      {information.status === 'source_verified' ? 'Fuente oficial consultada' : 'Fuente no disponible'}
    </span>
    <h3 id={`information-${item.id}`}>{information.title}</h3>
    <p>{information.summary}</p>
    {information.steps.length > 0 && <ol className="steps">{information.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
    {source && <a href={source} target="_blank" rel="noreferrer">Abrir ayuda oficial de Movistar <span aria-hidden="true">↗</span></a>}
    <p className="metadata">Consulta realizada el {dateLabel(information.checkedAt)}.</p>
    <div className="notice"><strong>Consulta de orientación.</strong> La aplicación no envió una baja ni verificó la titularidad o la factura de esta línea.</div>
  </article>;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [category, setCategory] = useState('Telefonía móvil');
  const [company, setCompany] = useState('Movistar');
  const [lineLabel, setLineLabel] = useState('');
  const [items, setItems] = useState<Consultation[]>([]);
  const [selected, setSelected] = useState<Consultation | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [historyError, setHistoryError] = useState('');

  async function loadHistory() {
    setHistoryError('');
    try {
      const result = await request<{ items: Consultation[] }>('/history');
      setItems(result.items);
    } catch (failure) {
      setHistoryError(failure instanceof Error ? failure.message : 'No pudimos cargar el historial.');
    }
  }

  useEffect(() => {
    let active = true;
    fetch('/api/auth/me', { credentials: 'same-origin' }).then(async response => {
      if (response.status === 401) return;
      if (!response.ok) throw new Error('No pudimos comprobar tu sesión. Recargá la página.');
      const result = await response.json();
      if (active) setUser(result.user);
    }).catch(failure => { if (active) setError(failure.message); })
      .finally(() => { if (active) setBooting(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => { if (user) void loadHistory(); }, [user]);

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const result = await request<{ user: User }>(`/auth/${mode}`, { email, password });
      setUser(result.user);
      setPassword('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos iniciar sesión.'); }
    finally { setBusy(false); }
  }

  async function consult(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    if (category.trim().toLocaleLowerCase('es') !== 'telefonía móvil' || company.trim().toLocaleLowerCase('es') !== 'movistar') {
      setError('En esta primera versión podés consultar Movistar, dentro de Telefonía móvil.');
      return;
    }
    setBusy(true);
    try {
      const result = await request<{ item: Consultation }>('/consultations', { lineLabel: lineLabel.trim(), management: 'cancellation' });
      setSelected(result.item);
      setItems(previous => [result.item, ...previous.filter(item => item.id !== result.item.id)]);
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos consultar la fuente.'); }
    finally { setBusy(false); }
  }

  async function logout() {
    setBusy(true);
    setError('');
    try {
      await request('/auth/logout', {});
      setUser(null); setItems([]); setSelected(null); setLineLabel(''); setHistoryError('');
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos cerrar la sesión.'); }
    finally { setBusy(false); }
  }

  return <>
    <a className="skip-link" href="#main">Ir al contenido</a>
    <header className="site-header"><a className="brand" href="/" aria-label="Gestor de servicios, inicio"><span className="brand-icon" aria-hidden="true">G</span><span>Gestor de servicios<small>Tus gestiones, más claras</small></span></a>
      {user && <button className="quiet-button" disabled={busy} onClick={() => void logout()}>Cerrar sesión</button>}
    </header>
    <main id="main">
      {booting ? <div className="card" role="status">Comprobando tu sesión…</div> : !user ? <div className="auth-layout">
        <section className="intro"><span className="eyebrow">UN PASO A LA VEZ</span><h1>Entendé qué hacer con tus servicios.</h1><p>Consultá cómo gestionar una baja y guardá la información para volver a verla cuando la necesites.</p><div className="intro-note">Primer servicio disponible<strong>Movistar · Telefonía móvil</strong></div></section>
        <section className="card auth-card" aria-labelledby="auth-title"><h2 id="auth-title">{mode === 'login' ? 'Ingresá a tu cuenta' : 'Creá tu cuenta'}</h2><p>Tu historial queda asociado a esta cuenta local.</p>
          <form onSubmit={event => void authenticate(event)}>
            <label htmlFor="email">Correo electrónico</label><input id="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} />
            <label htmlFor="password">Contraseña</label><input id="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={10} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} aria-describedby="password-help" />
            <p className="field-help" id="password-help">Usá al menos 10 caracteres.</p>
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Un momento…' : mode === 'login' ? 'Iniciar sesión' : 'Crear cuenta'}</button>
          </form><button className="text-button" disabled={busy} onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'No tengo cuenta. Quiero registrarme' : 'Ya tengo cuenta. Quiero ingresar'}</button>
        </section>
      </div> : <>
        <section className="page-intro"><span className="eyebrow">TU ESPACIO</span><h1>¿Qué servicio querés gestionar?</h1><p>Elegí el servicio y consultá la información pública del prestador.</p></section>
        <PaymentFlow />
        <div className="dashboard"><section className="card" aria-labelledby="consult-title"><span className="section-number">01 / CONSULTAR</span><h2 id="consult-title">Prepará tu gestión</h2><form onSubmit={event => void consult(event)}>
          <label htmlFor="category">Tipo de servicio</label><div className="search-field"><span aria-hidden="true">⌕</span><input id="category" list="categories" required value={category} onChange={event => setCategory(event.target.value)} placeholder="Buscar servicio" /></div><datalist id="categories"><option value="Telefonía móvil" /></datalist>
          <label htmlFor="company">Compañía</label><div className="search-field"><span aria-hidden="true">⌕</span><input id="company" list="companies" required value={company} onChange={event => setCompany(event.target.value)} placeholder="Buscar compañía" /></div><datalist id="companies"><option value="Movistar" /></datalist>
          <label htmlFor="line-label">Nombre o referencia de tu línea</label><input id="line-label" required minLength={3} maxLength={40} value={lineLabel} onChange={event => setLineLabel(event.target.value)} placeholder="Por ejemplo, Mi celular" aria-describedby="line-help" /><p className="field-help" id="line-help">Podés usar un nombre para reconocerla. Este dato se guarda localmente y no se envía a Movistar.</p>
          <div className="management-choice"><strong>Solicitar baja</strong><span>Vamos a consultar cómo realizar el trámite en la fuente oficial.</span></div>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Consultando la fuente oficial…' : 'Consultar cómo solicitar la baja'}</button>
        </form><p className="field-help">Esta consulta no verifica una factura ni cancela tu servicio.</p></section>
        <section className="card result-panel" aria-labelledby="result-title"><span className="section-number">02 / INFORMACIÓN</span><h2 id="result-title">Tu consulta</h2><div aria-live="polite">{busy ? <div className="empty-state"><span className="loading-dot" aria-hidden="true" /><p>Estamos consultando la información. Esperá el resultado antes de volver a intentar.</p></div> : selected ? <><p className="line-heading">{selected.lineLabel}<span>Referencia ingresada por vos · Sin verificar</span></p><Information item={selected} /></> : <div className="empty-state"><span className="empty-icon" aria-hidden="true">↗</span><h3>Información clara, con su fuente</h3><p>Al consultar, verás los pasos publicados por Movistar y la fecha en que los revisamos.</p></div>}</div></section></div>
        <section className="card history" aria-labelledby="history-title"><div className="history-heading"><div><span className="section-number">03 / HISTORIAL</span><h2 id="history-title">Mis consultas</h2></div><button className="quiet-button" disabled={busy} onClick={() => void loadHistory()}>Actualizar</button></div>
          {historyError && <p className="error" role="alert">{historyError}</p>}
          {items.length === 0 ? <p>Todavía no tenés consultas guardadas.</p> : <ul className="history-list">{items.map(item => <li key={item.id}><div><strong>{item.lineLabel}</strong><span>{item.service} · {dateLabel(item.createdAt)}</span><span>Orientación consultada · Baja sin enviar</span></div><button className="secondary-button" onClick={() => { setSelected(item); document.getElementById('result-title')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>Ver información</button></li>)}</ul>}
        </section>
      </>}
    </main><footer>Gestor de servicios · Primera versión local con información oficial</footer>
  </>;
}
