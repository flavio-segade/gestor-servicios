import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import ServiceWizard from './ServiceWizard';

const initialLink = (() => {
  const params = new URLSearchParams(window.location.hash.slice(1));
  const reset = params.get('reset') || '';
  const verify = params.get('verify') || '';
  if (params.has('reset') || params.has('verify')) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  return { reset: /^[a-f0-9]{64}$/.test(reset) ? reset : '', verify: /^[a-f0-9]{64}$/.test(verify) ? verify : '' };
})();

type AuthMode = 'login' | 'register' | 'recovery' | 'reset' | 'verification' | 'verify';
interface User { id: string; email: string; emailVerified: boolean; legacyAccount: boolean }
interface AuthResult { user?: User; message?: string; verificationRequired?: boolean; deliveryConfigured?: boolean; localRecovery?: boolean; localVerification?: boolean }
class ApiError extends Error {
  code?: string;
  constructor(message: string, code?: string) { super(message); this.code = code; }
}
async function request<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api${path}`, { credentials: 'same-origin', signal: AbortSignal.timeout(15_000), ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) });
  const result = await response.json();
  if (!response.ok) throw new ApiError(result.error || 'No pudimos completar la solicitud. Intentá nuevamente.', result.code);
  return result;
}

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [booting, setBooting] = useState(true);
  const [mode, setMode] = useState<AuthMode>(initialLink.reset ? 'reset' : initialLink.verify ? 'verify' : 'login');
  const [resetToken, setResetToken] = useState(initialLink.reset);
  const [verifyToken, setVerifyToken] = useState(initialLink.verify);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [message, setMessage] = useState('');
  const [localHelp, setLocalHelp] = useState<'recovery' | 'verification' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [profileMessage, setProfileMessage] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileLocalHelp, setProfileLocalHelp] = useState(false);
  const [verifyingProfile, setVerifyingProfile] = useState(false);
  const [profileCooldown, setProfileCooldown] = useState(false);
  const [commandCopied, setCommandCopied] = useState(false);

  useEffect(() => {
    if (!profileCooldown) return;
    const timer = setTimeout(() => setProfileCooldown(false), 30_000);
    return () => clearTimeout(timer);
  }, [profileCooldown]);

  useEffect(() => {
    if (initialLink.reset || initialLink.verify) { setBooting(false); return; }
    let active = true;
    request<{ user: User }>('/auth/me').then(result => { if (active) setUser(result.user); })
      .catch(failure => { if (active && !(failure instanceof ApiError)) setError('No pudimos comprobar tu sesión. Recargá la página.'); })
      .finally(() => { if (active) setBooting(false); });
    return () => { active = false; };
  }, []);

  function changeMode(next: AuthMode) {
    setMode(next); setPassword(''); setConfirmation(''); setShowPassword(false); setShowConfirmation(false); setError(''); setMessage(''); setLocalHelp(null);
  }
  async function authenticate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(''); setMessage('');
    if (mode === 'reset' && password !== confirmation) { setError('Las contraseñas no coinciden. Revisá los dos campos.'); return; }
    setBusy(true);
    try {
      if (mode === 'recovery' || mode === 'verification') {
        const result = await request<AuthResult>(mode === 'recovery' ? '/auth/recovery' : '/auth/verification/request', { email });
        setMessage(result.message || 'Revisá las opciones de tu cuenta.');
        setLocalHelp(result.localRecovery ? 'recovery' : result.localVerification ? 'verification' : null);
      } else if (mode === 'reset') {
        const result = await request<AuthResult>('/auth/reset', { token: resetToken, password });
        setResetToken(''); changeMode('login'); setMessage(result.message || 'Tu contraseña cambió. Ingresá nuevamente.');
      } else if (mode === 'verify') {
        const result = await request<AuthResult>('/auth/verify', { token: verifyToken });
        setVerifyToken(''); changeMode('login'); setMessage(result.message || 'Correo verificado. Ya podés ingresar.');
      } else {
        const result = await request<AuthResult>(`/auth/${mode}`, { email, password });
        if (result.verificationRequired) {
          changeMode('verification'); setMessage(result.message || 'Verificá tu correo para ingresar.');
          setLocalHelp(result.localVerification ? 'verification' : null);
        } else if (result.user) { setUser(result.user); setPassword(''); setShowPassword(false); }
      }
    } catch (failure) {
      if (failure instanceof ApiError && failure.code === 'EMAIL_UNVERIFIED') { changeMode('verification'); setMessage(failure.message); }
      else setError(failure instanceof Error ? failure.message : 'No pudimos completar este paso.');
    } finally { setBusy(false); }
  }
  async function logout() {
    setBusy(true); setError('');
    try { await request('/auth/logout', {}); setUser(null); changeMode('login'); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'No pudimos cerrar sesión.'); }
    finally { setBusy(false); }
  }
  async function requestVerificationForProfile() {
    if (!user || verifyingProfile || profileCooldown) return;
    setVerifyingProfile(true); setProfileError(''); setProfileMessage('Consultando las opciones de verificación…'); setProfileLocalHelp(false); setCommandCopied(false);
    try {
      const result = await request<AuthResult>('/auth/verification/request', { email: user.email });
      setProfileMessage(result.message || 'Consultá las opciones de verificación disponibles.'); setProfileLocalHelp(Boolean(result.localVerification)); setProfileCooldown(true);
    } catch (failure) {
      setProfileMessage('');
      setProfileError(failure instanceof DOMException && failure.name === 'TimeoutError' ? 'La consulta demoró demasiado. Volvé a intentar en unos segundos.' : failure instanceof ApiError ? failure.message : 'No pudimos conectar con la aplicación. Revisá la conexión y volvé a intentar.');
    } finally { setVerifyingProfile(false); }
  }
  const title = { login: 'Ingresá a tu cuenta', register: 'Creá tu cuenta', recovery: 'Recuperá tu contraseña', reset: 'Elegí una nueva contraseña', verification: 'Verificá tu correo', verify: 'Confirmá tu correo' }[mode];
  const needsPassword = mode === 'login' || mode === 'register' || mode === 'reset';
  const needsEmail = mode !== 'reset' && mode !== 'verify';
  const help = localHelp && <div className="notice"><p>El envío por correo no está configurado. En esta computadora podés usar el procedimiento administrativo local desde PowerShell, en la carpeta del proyecto.</p><code className="recovery-command">{localHelp === 'recovery' ? '.\\scripts\\recover-password.ps1' : '.\\scripts\\verify-email.ps1'}</code><p>El enlace privado aparece únicamente en esa terminal. No lo compartas.</p></div>;

  return <>
    <a className="skip-link" href="#main">Ir al contenido</a>
    <header className="site-header"><a className="brand" href="/" aria-label="Gestor de servicios, inicio"><span className="brand-icon" aria-hidden="true">G</span><span>Gestor de servicios<small>Tus gestiones, más claras</small></span></a>
      {user ? <details className="user-profile"><summary><span className="profile-avatar" aria-hidden="true">{user.email.charAt(0).toUpperCase()}</span><span className="profile-email">{user.email}<small>{user.emailVerified ? 'Correo verificado' : 'Verificación pendiente'}</small></span></summary><div className="profile-menu"><p>{user.email}</p>{!user.emailVerified && <button type="button" className="quiet-button" disabled={busy || verifyingProfile || profileCooldown} aria-describedby="profile-verification-feedback" onClick={() => void requestVerificationForProfile()}>{verifyingProfile ? 'Consultando opciones…' : profileCooldown ? 'Opciones actualizadas · Esperá para repetir' : 'Verificar mi correo'}</button>}<div id="profile-verification-feedback" className="profile-feedback" aria-busy={verifyingProfile}>{profileMessage && <p role="status">{profileMessage}</p>}{profileError && <p className="error" role="alert">{profileError}</p>}{profileLocalHelp && <div className="profile-local-help"><strong>Verificación en esta computadora</strong><p>Abrí PowerShell en la carpeta del proyecto y ejecutá:</p><code className="recovery-command">.\scripts\verify-email.ps1</code><p>El procedimiento pide tu correo y muestra un enlace privado. Abrilo para confirmar tu cuenta.</p><button className="text-button" type="button" onClick={() => { void navigator.clipboard.writeText('.\\scripts\\verify-email.ps1').then(() => setCommandCopied(true)).catch(() => setProfileError('No pudimos copiar el comando. Podés seleccionarlo y copiarlo manualmente.')); }}>{commandCopied ? 'Comando copiado' : 'Copiar comando'}</button></div>}</div><button type="button" className="quiet-button" disabled={busy} onClick={() => void logout()}>Cerrar sesión</button></div></details> : null}
    </header>
    <main id="main">
      {booting ? <div className="card" role="status">Comprobando tu sesión…</div> : !user ? <div className="auth-layout">
        <section className="intro"><span className="eyebrow">UN PASO A LA VEZ</span><h1>Una forma más simple de gestionar tus servicios.</h1><p>Elegí qué necesitás hacer, cargá tu factura y revisá los datos antes de confirmar.</p><div className="intro-note">Todo en un mismo lugar<strong>Pagos, bajas, planes e historial</strong></div></section>
        <section className="card auth-card" aria-labelledby="auth-title"><h2 id="auth-title">{title}</h2><p>{mode === 'verification' ? 'Las cuentas nuevas requieren verificar el correo antes de ingresar.' : mode === 'verify' ? 'Confirmá el correo de la cuenta usando este enlace de un solo uso.' : mode === 'reset' ? 'Este enlace permite cambiar tu contraseña una sola vez.' : 'Tu historial queda asociado a tu cuenta.'}</p>
          <form onSubmit={event => void authenticate(event)}>
            {needsEmail && <><label htmlFor="email">Correo electrónico</label><input id="email" type="email" autoComplete="email" required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></>}
            {needsPassword && <><label htmlFor="password">{mode === 'reset' ? 'Nueva contraseña' : 'Contraseña'}</label><div className="password-field"><input id="password" type={showPassword ? 'text' : 'password'} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={10} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} aria-describedby="password-help" /><button type="button" className="password-toggle" aria-controls="password" aria-pressed={showPassword} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} onPointerDown={event => event.preventDefault()} onClick={() => setShowPassword(value => !value)}>{showPassword ? 'Ocultar' : 'Mostrar'}</button></div><p className="field-help" id="password-help">Usá al menos 10 caracteres.</p></>}
            {mode === 'reset' && <><label htmlFor="password-confirmation">Repetí la nueva contraseña</label><div className="password-field"><input id="password-confirmation" type={showConfirmation ? 'text' : 'password'} autoComplete="new-password" minLength={10} maxLength={128} required value={confirmation} onChange={event => setConfirmation(event.target.value)} /><button type="button" className="password-toggle" aria-controls="password-confirmation" aria-pressed={showConfirmation} aria-label={showConfirmation ? 'Ocultar confirmación de contraseña' : 'Mostrar confirmación de contraseña'} onPointerDown={event => event.preventDefault()} onClick={() => setShowConfirmation(value => !value)}>{showConfirmation ? 'Ocultar' : 'Mostrar'}</button></div></>}
            {error && <p className="error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}{help}
            <button className="primary-button" type="submit" disabled={busy}>{busy ? 'Un momento…' : { login: 'Iniciar sesión', register: 'Crear cuenta', recovery: 'Recuperar contraseña', reset: 'Guardar nueva contraseña', verification: 'Solicitar enlace de verificación', verify: 'Confirmar mi correo' }[mode]}</button>
          </form>
          {mode === 'login' && <button className="text-button" type="button" disabled={busy} onClick={() => changeMode('recovery')}>Olvidé mi contraseña</button>}
          <button className="text-button" type="button" disabled={busy} onClick={() => changeMode(mode === 'login' ? 'register' : 'login')}>{mode === 'login' ? 'No tengo cuenta. Quiero registrarme' : 'Volver a iniciar sesión'}</button>
        </section>
      </div> : <>{error && <p className="error" role="alert">{error}</p>}{message && <p className="notice" role="status">{message}</p>}{help}<ServiceWizard /></>}
    </main><footer>Gestor de servicios <span className="environment-label">Entorno de prueba</span></footer>
  </>;
}
