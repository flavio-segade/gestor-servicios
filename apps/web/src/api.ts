export class ApiError extends Error {
  code?: string;
  status?: number;
  reference?: string;

  constructor(message: string, options: { code?: string; status?: number; reference?: string } = {}) {
    super(message);
    this.code = options.code;
    this.status = options.status;
    this.reference = options.reference;
  }
}

function responseError(response: Response) {
  const candidate = response.headers.get('x-request-id') || response.headers.get('rndr-id') || response.headers.get('cf-ray') || '';
  const reference = /^[a-zA-Z0-9_-]{4,80}$/.test(candidate) ? candidate : undefined;
  const description = response.status === 413
    ? 'El servidor no aceptó el tamaño del archivo. Usá uno más liviano o completá los datos a mano.'
    : response.status === 429
      ? 'El servidor recibió muchas solicitudes. Esperá unos instantes para volver a intentar.'
      : 'El servidor no pudo completar la solicitud en este momento. Podés reintentar; para una factura también podés completar los datos a mano.';
  return new ApiError(`${description} (HTTP ${response.status})${reference ? ` Referencia: ${reference}.` : ''}`, { status: response.status, reference });
}

export async function apiRequest<T>(path: string, data?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      credentials: 'same-origin', signal: AbortSignal.any([AbortSignal.timeout(path === '/documents/read' ? 125_000 : 20_000), ...(signal ? [signal] : [])]),
      ...(data === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
    });
  } catch (failure) {
    throw new ApiError(failure instanceof DOMException && failure.name === 'TimeoutError'
      ? 'La solicitud demoró demasiado. Podés reintentar o completar los datos de la factura a mano.'
      : 'No pudimos conectar con la aplicación. Revisá la conexión y volvé a intentar.');
  }
  if (!/application\/(?:[a-z0-9.-]+\+)?json\b/i.test(response.headers.get('content-type') || '')) throw responseError(response);
  let result;
  try { result = await response.json(); }
  catch { throw responseError(response); }
  if (!response.ok) {
    const error = result && typeof result === 'object' && typeof result.error === 'string' ? result.error.slice(0, 600) : 'No pudimos completar la solicitud. Intentá nuevamente.';
    throw new ApiError(error, { status: response.status, code: result?.code });
  }
  return result as T;
}
