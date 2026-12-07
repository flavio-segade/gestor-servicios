export const actions = [
  { id: "payment", label: "Pagar una factura" },
  { id: "cancellation", label: "Solicitar una baja" },
  { id: "plans", label: "Consultar mejores planes" },
];
const other = { id: "other", label: "Otra empresa" };
export const services = [
  { id: "water", label: "Agua", companies: [{ id: "aysa", label: "AySA" }, other] },
  { id: "electricity", label: "Luz", companies: [{ id: "edenor", label: "Edenor" }, { id: "edesur", label: "Edesur" }, other] },
  { id: "gas", label: "Gas", companies: [{ id: "metrogas", label: "Metrogas" }, { id: "naturgy", label: "Naturgy" }, other] },
  { id: "mobile", label: "Telefonía móvil", companies: [{ id: "movistar", label: "Movistar" }, { id: "claro", label: "Claro" }, { id: "personal", label: "Personal" }, other] },
  { id: "internet", label: "Internet", companies: [{ id: "movistar", label: "Movistar" }, { id: "telecentro", label: "Telecentro" }, { id: "personal", label: "Personal" }, other] },
  { id: "other", label: "Otros servicios", companies: [{ id: "netflix", label: "Netflix" }, other] },
];

export function validateSelection(value: unknown) {
  if (!value || typeof value !== "object") throw new Error("Elegí una acción, un servicio y una empresa.");
  const input = value as Record<string, unknown>;
  const action = actions.find(item => item.id === input.action);
  const service = services.find(item => item.id === input.service);
  const company = service?.companies.find(item => item.id === input.companyId);
  if (!action || !service || !company) throw new Error("La empresa no corresponde al servicio seleccionado.");
  const name = company.id === "other" && typeof input.otherCompany === "string" ? input.otherCompany.trim() : company.label;
  if (company.id === "other" && (typeof input.otherCompany !== "string" || name.length < 2 || name.length > 80 || /[\u0000-\u001f<>]/.test(name))) throw new Error("Escribí el nombre de la empresa, entre 2 y 80 caracteres.");
  return { action: action.id, service: service.id, companyId: company.id, provider: name, ...(company.id === "other" ? { otherCompany: name } : {}) };
}
