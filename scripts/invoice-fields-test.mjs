import assert from 'node:assert/strict';
import { proposedFields } from '../apps/api/src/image-invoice.ts';

assert.deepEqual(proposedFields('Prestador: Servicio de prueba\nCuenta: TEST-123\nTotal: $ 1.234,56\nVencimiento: 2026-12-20'), {
  provider: 'Servicio de prueba', accountReference: 'TEST-123', amountText: '1234,56', currency: 'ARS', dueDate: '2026-12-20',
});
const primary = proposedFields('Fecha de emisión: 01/12/2026\nFecha de vencimiento: 02/12/2026\nCuenta 1 234 567 890\nHasta el 20/12/2026\nTOTAL A PAGAR $ 1.234,56\n2°. Vencimiento con recargo hasta el 25/12/2026\n$ 1.300,00\nHasta el 28/12/2026 puede abonar en entidades\nTotal a pagar $ 1234,56');
assert.equal(primary.amountText, '1234,56');
assert.equal(primary.dueDate, '2026-12-20');
assert.equal(primary.accountReference, '1234567890');
assert.equal(proposedFields('Vencimiento: 20/12/2026').dueDate, '2026-12-20');
assert.equal(proposedFields('Vencimiento: 31/02/2026').dueDate, '');
assert.equal(proposedFields('Total: 100,00\nTOTAL A PAGAR 200,00').amountText, '');
assert.equal(proposedFields('Vencimiento: 2026-12-20\nVencimiento: 2026-12-21').dueDate, '');
assert.equal(proposedFields('Cuenta 1 234 567 890\nCuenta 1 234 567 891').accountReference, '');
assert.equal(proposedFields('Impuestos $ 100,00\nSubsidio $ 200,00\nSaldo anterior $ 300,00').amountText, '');
assert.equal(proposedFields('2do. Vencimiento con recargo hasta el 25/12/2026\n$ 1.300,00').dueDate, '');
assert.equal(proposedFields('TOTAL A PAGAR\n$ 100,00').amountText, '100,00');
assert.equal(proposedFields('Cuenta 1 234 56O 890').accountReference, '');
console.log('invoice-fields: 12 assertions passed');
