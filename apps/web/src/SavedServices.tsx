import { useEffect, useState, type FormEvent } from 'react';
import { apiRequest as api } from './api';

export interface SavedService {
  id: string;
  name: string;
  service: string;
  companyId: string;
  otherCompany: string | null;
  accountReference: string | null;
}

interface ServiceOption {
  id: string;
  label: string;
  companies: { id: string; label: string }[];
}

export default function SavedServices({ services, onChoose }: {
  services: ServiceOption[];
  onChoose: (item: SavedService) => void;
}) {
  const [items, setItems] = useState<SavedService[]>([]);
  const [service, setService] = useState('');
  const [companyId, setCompanyId] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<{ items: SavedService[] }>('/saved-services', undefined, controller.signal)
      .then(({ items }) => { if (!controller.signal.aborted) setItems(items); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const { item } = await api<{ item: SavedService }>('/saved-services', data);
      setItems(previous => [...previous, item]);
      form.reset();
      setService('');
      setCompanyId('');
      setMessage('Servicio guardado.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el servicio.');
    } finally {
      setBusy(false);
    }
  }

  async function change(item: SavedService, operation: 'update' | 'delete', data = {}) {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      if (operation === 'update') {
        const { item: updated } = await api<{ item: SavedService }>('/saved-services', { ...data, operation, id: item.id });
        setItems(previous => previous.map(entry => entry.id === item.id ? updated : entry));
        setEditing(null);
        setMessage('Cambios guardados.');
      } else {
        await api('/saved-services', { operation, id: item.id });
        setItems(previous => previous.filter(entry => entry.id !== item.id));
        setDeleting(null);
        setMessage('Servicio eliminado de Mis servicios.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos modificar el servicio.');
    } finally {
      setBusy(false);
    }
  }

  const companies = services.find(item => item.id === service)?.companies ?? [];
  return <section className="card">
    <h1>Mis servicios</h1>
    {error && <p className="error" role="alert">{error}</p>}
    {message && <p role="status">{message}</p>}
    {loading ? <p role="status">Cargando tus servicios…</p> : items.length > 0 ?
      <ul className="history-list">{items.map(item => <li key={item.id}>
        <div><strong>{item.name}</strong><span>
          {services.find(option => option.id === item.service)?.label} · {item.otherCompany ||
            services.find(option => option.id === item.service)?.companies.find(option => option.id === item.companyId)?.label}
        </span></div>
        {editing === item.id ? <form onSubmit={event => {
          event.preventDefault();
          void change(item, 'update', Object.fromEntries(new FormData(event.currentTarget)));
        }}>
          <fieldset className="invoice-fields" disabled={busy}>
            <legend>Editar {item.name}</legend>
            <label htmlFor="edit-service-name">Nombre del servicio</label>
            <input id="edit-service-name" name="name" defaultValue={item.name} required maxLength={80} />
            <label htmlFor="edit-service-number">Número de cuenta o línea (opcional)</label>
            <input id="edit-service-number" name="accountReference" defaultValue={item.accountReference ?? ''} maxLength={120} />
            <p className="field-help">Dejá el campo vacío para quitar el número guardado.</p>
            <div className="button-row">
              <button className="primary-button" type="submit">Guardar cambios</button>
              <button className="quiet-button" type="button" onClick={() => setEditing(null)}>Cancelar edición</button>
            </div>
          </fieldset>
        </form> : deleting === item.id ? <div role="group" aria-label="Confirmar eliminación">
          <p>¿Eliminar {item.name} de Mis servicios? Las gestiones anteriores seguirán en Mi historial.</p>
          <div className="button-row">
            <button className="secondary-button" disabled={busy} onClick={() => void change(item, 'delete')}>Sí, eliminar servicio</button>
            <button className="quiet-button" disabled={busy} onClick={() => setDeleting(null)}>Cancelar</button>
          </div>
        </div> : <div className="button-row">
          <button className="secondary-button" onClick={() => onChoose(item)} disabled={busy}>Elegir {item.name}</button>
          <button className="quiet-button" aria-label={'Editar ' + item.name} disabled={busy}
            onClick={() => { setEditing(item.id); setDeleting(null); setError(''); }}>Editar</button>
          <button className="quiet-button" aria-label={'Eliminar ' + item.name} disabled={busy}
            onClick={() => { setDeleting(item.id); setEditing(null); setError(''); }}>Eliminar</button>
        </div>}
      </li>)}</ul> : <p>Todavía no tenés servicios guardados.</p>}
    <h2>Guardar un servicio</h2>
    <form onSubmit={save}>
      <fieldset className="invoice-fields" disabled={busy || loading}>
        <label htmlFor="saved-name">Nombre del servicio</label>
        <input id="saved-name" name="name" placeholder="Luz de casa" required maxLength={80} />
        <label htmlFor="saved-type">Tipo de servicio</label>
        <select id="saved-type" name="service" required value={service} onChange={event => {
          setService(event.target.value);
          setCompanyId('');
        }}>
          <option value="">Elegí un servicio</option>
          {services.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        <label htmlFor="saved-company">Empresa</label>
        <select id="saved-company" name="companyId" required value={companyId} onChange={event => setCompanyId(event.target.value)}>
          <option value="">Elegí una empresa</option>
          {companies.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
        {companyId === 'other' && <><label htmlFor="saved-other">Nombre de la empresa</label>
          <input id="saved-other" name="otherCompany" required minLength={2} maxLength={80} /></>}
        <label htmlFor="saved-reference">Número de cuenta o línea (opcional)</label>
        <input id="saved-reference" name="accountReference" maxLength={120} />
        <button className="primary-button" type="submit">Guardar servicio</button>
      </fieldset>
    </form>
  </section>;
}
