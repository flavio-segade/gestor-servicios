import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import PaymentFlow from './PaymentFlow';

const initialResetToken = (() => {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const token = params.get('reset');
  if (token !== null) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : '';
})();

type AuthMode = 'login' | 'register' | 'recovery' | 'reset';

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
  const [mode, setMode] = useState<AuthMode>(initialResetToken ? 'reset' : 'login');
  const [resetToken, setResetToken] = useState(initialResetToken);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirmation, setPasswordConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [authMessage, setAuthMessage] = useState('');
  const [localRecovery, setLocalRecovery] = useState(false);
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
    if (initialResetToken) { setBooting(false); return; }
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

  function changeMode(next: AuthMode) {
    setMode(next); setPassword(''); setPasswordConfirmation('');
    setShowPassword(false); setShowConfirmation(false); setError('');
    setAuthMessage(''); setLocalRecovery(false);
  }

  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setAuthMessage('');
    if (mode === 'reset' && password !== passwordConfirmation) {
      setError('Las contraseñas no coinciden. Revisá los dos campos.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'recovery') {
        const result = await request<{ message: string; deliveryConfigured: boolean; localRecovery: boolean }>('/auth/recovery', { email });
        setAuthMessage(result.message); setLocalRecovery(result.localRecovery);
        return;
      }
      if (mode === 'reset') {
        const result = await request<{ message: string }>('/auth/reset', { token: resetToken, password });
        setResetToken(''); changeMode('login'); setAuthMessage(result.message);
        return;
      }
      const result = await request<{ user: User }>(`/auth/${mode}`, { email, password });
      setUser(result.user);
      setPassword(''); setShowPassword(false);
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
        <section className="intro"><span className="eyebrow">UN PASO A LA VEZ</span><h1>Tus facturas, paso a paso.</h1><p>Subí una imagen de prueba, revisá sus datos y simulá un pago con resultado e historial.</p><div className="intro-note">Recorrido principal<strong>Factura → revisión → pago de prueba</strong></div></section>
        <section className="card auth-card" aria-labelledby="auth-title"><h2 id="auth-title">{{ login: 'Ingresá a tu cuenta', register: 'Creá tu cuenta', recovery: 'Recuperá tu contraseña', reset: 'Elegí una nueva contraseña' }[mode]}</h2><p>{mode === 'recovery' ? 'Ingresá el correo de tu cuenta para conocer las opciones de recuperación.' : mode === 'reset' ? 'Este enlace permite cambiar tu contraseña una sola vez.' : 'Tu historial queda asociado a esta cuenta.'}</p>
          <form onSubmit={event => void authenticate(event)}>
            {mode !== 'reset' && <><label htmlFor="email">Correo electrónico</label><input id="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></>}
            {mode !== 'recovery' && <><label htmlFor="password">{mode === 'reset' ? 'Nueva contraseña' : 'Contraseña'}</label><div className="password-field"><input id="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={10} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} aria-describedby="password-help" /><button type="button" className="password-toggle" aria-controls="password" aria-pressed={showPassword} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} onPointerDown={event => event.preventDefault()} onClick={() => setShowPassword(value => !value)}>{showPassword ? 'Ocultar' : 'Mostrar'}</button></div><p className="field-help" id="password-help">Usá al menos 10 caracteres.</p></>}
            {mode === 'reset' && <><label htmlFor="password-confirmation">Repetí la nueva contraseña</label><div className="password-field"><input id="password-confirmation" type={showConfirmation ? 'text' : 'password'} autoComplete="new-password" minLength={10} maxLength={128} required value={passwordConfirmation} onChange={event => setPasswordConfirmation(event.target.value)} /><button type="button" className="password-toggle" aria-controls="password-confirmation" aria-pressed={showConfirmation} aria-label={showConfirmation ? 'Ocultar confirmación de contraseña' : 'Mostrar confirmación de contraseña'} onPointerDown={event => event.preventDefault()} onClick={() => setShowConfirmation(value => !value)}>{showConfirmation ? 'Ocultar' : 'Mostrar'}</button></div></>}
            {error && <p className="error" role="alert">{error}</p>}
            {authMessage && <div className="notice" role="status"><p>{authMessage}</p>{localRecovery && <><p>En esta computadora, ejecutá el procedimiento local de recuperación indicado en README. El correo no se envió.</p><p>Desde PowerShell, en la carpeta del proyecto:</p><code className="recovery-command">.\scripts\recover-password.ps1</code></>}</div>}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Un momento…' : { login: 'Iniciar sesión', register: 'Crear cuenta', recovery: 'Ver opciones de recuperación', reset: 'Guardar nueva contraseña' }[mode]}</button>
          </form>
          {mode === 'login' && <button className="text-button" type="button" disabled={busy} onClick={() => changeMode('recovery')}>Olvidé mi contraseña</button>}
          <button className="text-button" type="button" disabled={busy} onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'No tengo cuenta. Quiero registrarme' : 'Volver a iniciar sesión'}</button>
        </section>
      </div> : <>
        <section className="page-intro"><span className="eyebrow">TU ESPACIO</span><h1>Tus facturas y servicios</h1><p>Empezá por la factura. La consulta de información de Movistar sigue disponible más abajo.</p></section>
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
