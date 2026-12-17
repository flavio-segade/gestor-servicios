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
        <button className="secondary-button" onClick={() => onChoose(item)} disabled={busy}>Elegir {item.name}</button>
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
