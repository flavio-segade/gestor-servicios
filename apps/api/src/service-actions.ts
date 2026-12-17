import { documentReaderStatus } from "./gemini-document.ts";
import { randomBytes } from "node:crypto";
import { database as db, databaseMode } from "./database.ts";
import { actions, services, validateSelection } from "../../../packages/contracts/src/catalog.ts";
import { validateReview } from "./image-invoice.ts";
import { readDocumentIsolated } from "./document-reader.ts";
import { recoveryEmailConfigured, sendAccountEmail } from "./recovery.ts";

type User = { id: string; email: string; emailVerified?: boolean };
type Input = Record<string, unknown>;
function isMovistarMobileCancellation(selection: ReturnType<typeof validateSelection>) {
  return selection.action === "cancellation" && selection.service === "mobile" && selection.companyId === "movistar";
}

type Reply = { status: number; body: unknown };
const receiptEmailLimits = new Map<string, { count: number; until: number }>();

function sameProvider(left: string, right: string) {
  const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/gi, "").toLowerCase();
  return normalize(left) === normalize(right);
}

export async function handleServiceActions(path: string, method: string, user: User, input: Input, signal?: AbortSignal): Promise<Reply | null> {
  const ok = (body: unknown, status = 200): Reply => ({ status, body });
  if (path === "/api/saved-services") {
    if (method === "GET") {
      const items = await db.prepare(`SELECT id, name, service, company_id AS "companyId",
        other_company AS "otherCompany", account_reference AS "accountReference"
        FROM saved_services WHERE user_id = ? ORDER BY name, id`).all(user.id);
      return ok({ items });
    }
    if (method === "POST") {
      const operation = input.operation ?? "create";
      if (operation !== "create" && operation !== "update" && operation !== "delete") {
        return ok({ error: "La operación no es válida." }, 422);
      }
      const id = input.id;
      if (operation !== "create" && (typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id))) {
        return ok({ error: "El servicio no es válido." }, 422);
      }
      const missing = () => ok({ error: "No encontramos ese servicio guardado." }, 404);
      if (operation === "delete") {
        const removed = await db.prepare("DELETE FROM saved_services WHERE id = ? AND user_id = ? RETURNING id").all(id as string, user.id);
        return removed.length ? ok({ id }) : missing();
      }
      const name = typeof input.name === "string" ? input.name.trim() : "";
      const reference = input.accountReference === undefined ? "" : input.accountReference;
      if (!name || name.length > 80 || typeof reference !== "string" || reference.length > 120) {
        return ok({ error: "Revisá el nombre y el número de cuenta o línea." }, 422);
      }
      if (operation === "update") {
        const [item] = await db.prepare(`UPDATE saved_services SET name = ?, account_reference = ?
          WHERE id = ? AND user_id = ?
          RETURNING id, name, service, company_id AS "companyId", other_company AS "otherCompany",
          account_reference AS "accountReference"`).all(name, reference.trim() || null, id as string, user.id);
        return item ? ok({ item }) : missing();
      }
      let selected;
      try { selected = validateSelection({ ...input, action: "payment" }); }
      catch (error) { return ok({ error: (error as Error).message }, 422); }
      const item = { id: randomBytes(16).toString("hex"), name, service: selected.service,
        companyId: selected.companyId, otherCompany: selected.otherCompany ?? null,
        accountReference: reference.trim() || null };
      await db.prepare("INSERT INTO saved_services (id, user_id, name, service, company_id, other_company, account_reference) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(item.id, user.id, item.name, item.service, item.companyId, item.otherCompany, item.accountReference);
      return ok({ item }, 201);
    }
  }
  if (path === "/api/catalog" && method === "GET") return ok({ actions, services, documentReader: documentReaderStatus() });
  if (path === "/api/documents/read" && method === "POST") {
    let selection;
    try { selection = validateSelection(input.selection); }
    catch (error) { return ok({ error: (error as Error).message }, 422); }
    let result;
    try { const data = input.dataUrl; delete input.dataUrl; result = await readDocumentIsolated(data, signal, undefined, input.onlineConsent === true); }
    catch (error) { return ok({ error: (error as Error).message }, 422); }
    if (signal?.aborted) return ok({ error: "La lectura fue cancelada." }, 422);
    if ("providerDetected" in result && result.providerDetected && !sameProvider(result.providerDetected, selection.provider)) return ok({ error: "La empresa le�da no coincide con la seleccionada. Revis� el documento o eleg� otra empresa." }, 422);
    if ("model" in result.reading) console.info(JSON.stringify({ event: "document_read", provider: "google", ...result.reading, message: undefined }));
    if (result.fields.provider && !sameProvider(result.fields.provider, selection.provider)) return ok({ error: `El documento indica ${result.fields.provider}, pero elegiste ${selection.provider}. Volvé a elegir la empresa o revisá el documento.` }, 422);
    const id = randomBytes(16).toString("hex");
    const fields = { ...result.fields, provider: selection.provider };
    await db.prepare("INSERT INTO invoices VALUES (?, ?, ?, ?)").run(id, user.id, JSON.stringify({ selection, fields, reading: result.reading, reviewed: false }), new Date().toISOString());
    return ok({ draftId: id, ...result, fields }, 201);
  }
  if (path === "/api/actions/review" && method === "POST") {
    let selection;
    try { selection = validateSelection(input.selection); }
    catch (error) { return ok({ error: (error as Error).message }, 422); }
    const fields = input.fields as Record<string, unknown> | undefined;
    if (!fields || fields.provider !== selection.provider) return ok({ error: "La empresa del formulario debe coincidir con la que elegiste en el paso anterior." }, 422);
    let account = typeof fields.accountReference === "string" ? fields.accountReference.trim() : "";
    if (!account || account.length > 120 || /[\u0000-\u001f]/.test(account)) return ok({ error: "Ingresá una referencia de cuenta válida." }, 422);
    if (isMovistarMobileCancellation(selection)) {
      account = account.replace(/[ ()-]/g, "");
      if (!/^[1-9][0-9]{9}$/.test(account)) return ok({ error: "Ingresá los 10 dígitos de la línea con código de área, sin 0 ni 15." }, 422);
    }
    let data;
    try { data = selection.action === "payment" ? validateReview(fields) : { provider: selection.provider, accountReference: account, currency: "ARS", reviewed: true }; }
    catch (error) { return ok({ error: (error as Error).message }, 422); }
    const invoice = { ...data, selection, action: selection.action, service: selection.service };
    const id = typeof input.draftId === "string" ? input.draftId : randomBytes(16).toString("hex");
    const result = await db.transaction(async client => {
      if (input.draftId) {
        if (databaseMode === "postgres") await client.all("SELECT id FROM invoices WHERE id = ? AND user_id = ? FOR UPDATE", [id, user.id]);
        const row = (await client.all("SELECT payload FROM invoices WHERE id = ? AND user_id = ?", [id, user.id]))[0];
        if (!row) return ok({ error: "No encontramos ese documento en tu cuenta." }, 404);
        const previous = JSON.parse(String(row.payload));
        if (JSON.stringify(previous.selection) !== JSON.stringify(selection)) return ok({ error: "La selección cambió. Volvé a cargar el documento para la nueva empresa o gestión." }, 409);
        if ((await client.all("SELECT id FROM service_actions WHERE invoice_id = ?", [id])).length || (await client.all("SELECT id FROM demo_payments WHERE invoice_id = ?", [id])).length) return ok({ error: "Este documento ya tiene una gestión. Consultala en el historial." }, 409);
        await client.run("UPDATE invoices SET payload = ? WHERE id = ? AND user_id = ?", [JSON.stringify(invoice), id, user.id]);
      } else await client.run("INSERT INTO invoices VALUES (?, ?, ?, ?)", [id, user.id, JSON.stringify(invoice), new Date().toISOString()]);
      return ok({ invoice: { id, ...invoice } });
    });
    return result;
  }
  if (path === "/api/actions/history" && method === "GET") {
    const rows = await db.prepare("SELECT payload FROM service_actions WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(user.id);
    const payments = await db.prepare("SELECT demo_payments.*, invoices.payload FROM demo_payments JOIN invoices ON invoices.id = demo_payments.invoice_id WHERE demo_payments.user_id = ? ORDER BY created_at DESC LIMIT 100").all(user.id);
    const consultations = await db.prepare("SELECT * FROM consultations WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(user.id);
    const previousPayments = payments.map(row => {
      const invoice = JSON.parse(String(row.payload));
      return { id: `legacy-payment-${row.id}`, receiptId: null, legacy: true, action: "payment", provider: invoice.provider, service: "other", accountReference: invoice.accountReference, amountCents: invoice.amountCents, currency: "ARS", status: row.status === "simulated_rejected" ? "rejected" : row.status === "simulated_pending" ? "pending" : "prepared", reason: row.reason, createdAt: row.created_at, environment: "test" };
    });
    const previousConsultations = consultations.map(row => ({ id: `legacy-consultation-${row.id}`, receiptId: null, legacy: true, action: "cancellation", provider: "Movistar", service: "mobile", accountReference: row.line_label, status: "information", reason: "Consulta anterior de ayuda pública. No se envió una baja al prestador.", createdAt: row.created_at, environment: "test" }));
    const items = [...rows.map(row => JSON.parse(String(row.payload))), ...previousPayments, ...previousConsultations].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 100);
    return ok({ items });
  }
  if (path === "/api/actions" && method === "POST") {
    if (typeof input.invoiceId !== "string" || typeof input.confirmationKey !== "string" || !/^[a-zA-Z0-9-]{16,80}$/.test(input.confirmationKey)) return ok({ error: "Revisá los datos antes de confirmar." }, 422);
    const requestedScenario = input.scenario || "success";
    const method = input.paymentMethod || "demo-wallet";
    if (!["success", "declined", "timeout"].includes(String(requestedScenario)) || !["demo-wallet", "demo-debit"].includes(String(method))) return ok({ error: "Elegí opciones de prueba válidas." }, 422);
    return db.transaction(async client => {
      if (databaseMode === "postgres") await client.all("SELECT id FROM invoices WHERE id = ? AND user_id = ? FOR UPDATE", [input.invoiceId as string, user.id]);
      const row = (await client.all("SELECT payload FROM invoices WHERE id = ? AND user_id = ?", [input.invoiceId as string, user.id]))[0];
      if (!row) return ok({ error: "No encontramos esos datos en tu cuenta." }, 404);
      const invoice = JSON.parse(String(row.payload));
      if (!invoice.reviewed || !invoice.selection) return ok({ error: "Completá la revisión de esta gestión antes de confirmar." }, 409);
      const selection = validateSelection(invoice.selection);
      const mobileCancellation = isMovistarMobileCancellation(selection);
      const scenario = mobileCancellation ? "success" : requestedScenario;
      const key = (await client.all("SELECT invoice_id FROM service_actions WHERE user_id = ? AND confirmation_key = ?", [user.id, input.confirmationKey as string]))[0];
      if (key && key.invoice_id !== input.invoiceId) return ok({ error: "Esta referencia ya corresponde a otra gestión." }, 409);
      const id = randomBytes(16).toString("hex");
      const isPayment = selection.action === "payment";
      const status = scenario === "declined" ? "rejected" : scenario === "timeout" ? "pending" : "prepared";
      const reason = scenario === "declined" ? (isPayment ? "El canal de prueba rechazó el pago por fondos insuficientes." : "El canal de prueba rechazó la solicitud. Revisá los datos y prepará una nueva gestión.") : scenario === "timeout" ? "El canal de prueba no confirmó la operación. Conservamos la referencia sin reenviar." : isPayment ? "Pago de prueba registrado correctamente. No se movió dinero ni se acreditó una factura real." : selection.action === "cancellation" ? (mobileCancellation ? "Solicitud guardada en Mi historial. Todavía no se envió a Movistar." : "Solicitud de baja preparada en el entorno de prueba. No se envió al prestador ni se canceló el servicio.") : "Consulta de planes preparada. No se contrataron planes ni se verificaron ofertas comerciales.";
      const item = { id, receiptId: id, action: selection.action, provider: selection.provider, service: selection.service, accountReference: invoice.accountReference, amountCents: invoice.amountCents, currency: "ARS", status, reason, createdAt: new Date().toISOString(), scenario, paymentMethod: String(method), environment: "test" };
      await client.run("INSERT INTO service_actions VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING", [id, user.id, input.invoiceId as string, input.confirmationKey as string, JSON.stringify(item), item.createdAt]);
      const savedKey = (await client.all("SELECT invoice_id FROM service_actions WHERE user_id = ? AND confirmation_key = ?", [user.id, input.confirmationKey as string]))[0];
      if (savedKey && savedKey.invoice_id !== input.invoiceId) return ok({ error: "Esta referencia corresponde a otra gestión." }, 409);
      const saved = (await client.all("SELECT payload FROM service_actions WHERE user_id = ? AND invoice_id = ?", [user.id, input.invoiceId as string]))[0];
      if (!saved) throw new Error("Action record missing");
      const action = JSON.parse(String(saved.payload));
      if (action.scenario !== scenario || action.paymentMethod !== method) return ok({ error: "La gestión ya tiene otro resultado u opciones. Consultá su comprobante." }, 409);
      return ok({ action });
    });
  }
  const receipt = path.match(/^\/api\/receipts\/([a-f0-9]{32})(\/email)?$/);
  if (receipt && (method === "GET" || (method === "POST" && receipt[2]))) {
    const row = await db.prepare("SELECT payload FROM service_actions WHERE id = ? AND user_id = ?").get(receipt[1], user.id);
    if (!row) return ok({ error: "No encontramos ese comprobante en tu cuenta." }, 404);
    const action = JSON.parse(String(row.payload));
    const result = { ...action, disclaimer: "Comprobante del entorno de prueba. Sin validez de pago, baja ni contratación ante el prestador." };
    if (method === "GET") return ok({ receipt: result });
    if (!user.emailVerified) return ok({ error: "Verificá el correo de tu cuenta antes de enviar comprobantes." }, 403);
    if (!recoveryEmailConfigured()) return ok({ message: "El envío por correo no está configurado. Podés imprimir el comprobante.", deliveryConfigured: false });
    const previous = receiptEmailLimits.get(user.id);
    const limit = previous && previous.until > Date.now() ? previous : { count: 0, until: Date.now() + 15 * 60 * 1000 };
    if (limit.count >= 3) return ok({ error: "Alcanzaste el máximo de 3 envíos en 15 minutos. Podés imprimir el comprobante." }, 429);
    limit.count += 1; receiptEmailLimits.set(user.id, limit);
    if (receiptEmailLimits.size > 500) for (const [key, value] of receiptEmailLimits) if (value.until <= Date.now()) receiptEmailLimits.delete(key);
    const amount = Number.isSafeInteger(action.amountCents) ? new Intl.NumberFormat("es-AR", { style: "currency", currency: "ARS" }).format(action.amountCents / 100) : "No corresponde";
    try {
      await sendAccountEmail(user.email, "Tu comprobante de Gestor de servicios", `Referencia: ${action.id}\nGestión: ${actions.find(item => item.id === action.action)?.label || action.action}\nEmpresa: ${action.provider}\nCuenta: ${action.accountReference}\nFecha: ${action.createdAt}\nImporte: ${amount}\nEstado: ${action.status}\n${action.reason}\n\n${result.disclaimer}`);
    } catch { return ok({ error: "El proveedor no aceptó el envío en este momento. Podés imprimir el comprobante o intentar más tarde." }, 503); }
    return ok({ message: "El proveedor aceptó el envío al correo verificado de tu cuenta.", deliveryConfigured: true });
  }
  return null;
}
