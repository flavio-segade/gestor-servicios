const offer = {
  checkedOn: '16/12/2026',
  source: 'https://tienda.movistar.com.ar/pasate-a-movistar/plans?gafl=Pospago_scNoOK&gafn=Portability&gasn=gallery-score&gast=5&plan=oferta',
  months: 6,
  plans: [
    { gb: 4, price: 32998, discount: 11250 },
    { gb: 8, price: 45346, discount: 15700, roaming: 3 },
    { gb: 15, price: 65751, discount: 23350, roaming: 5 },
    { gb: 30, price: 71946, discount: 24950, roaming: 8 },
    { gb: 50, price: 81410, discount: 28000, roaming: 8 },
  ],
};

const pesos = new Intl.NumberFormat('es-AR', {
  style: 'currency', currency: 'ARS', maximumFractionDigits: 0,
});

export default function MovistarPlans() {
  return <>
    <p>Ofertas para traer tu número de otra compañía a Movistar. Son precios publicados en la fecha indicada y pueden cambiar.</p>
    <ul className="history-list" aria-label="Planes ordenados por precio mensual">
      {offer.plans.map(plan => <li key={plan.gb}>
        <div>
          <strong>{plan.gb} GB</strong>
          <span>Precio final publicado: {pesos.format(plan.price)} por mes</span>
          <span>Ahorro de {pesos.format(plan.discount)} por mes durante {offer.months} meses.</span>
          {plan.roaming && <span>{plan.roaming} GB por mes para roaming internacional.</span>}
        </div>
      </li>)}
    </ul>
    <h2>Condiciones para pasarte a Movistar</h2>
    <ul>
      <li>Tener al menos 18 años.</li>
      <li>Si tu línea actual tiene factura, deben haber pasado más de 30 días desde la última portabilidad.</li>
      <li>Si tu línea es prepaga, se requieren al menos 60 días desde el alta y una recarga de al menos $30 en los últimos 60 días.</li>
    </ul>
    <p>Si ya sos cliente, las opciones para cambiar tu abono dependen de tu línea.</p>
    <p>Fuente: <a href={offer.source} target="_blank" rel="noopener noreferrer">Tienda oficial de Movistar, ofertas de portabilidad (abre otra pestaña)</a>. Consultada el {offer.checkedOn}.</p>
  </>;
}
