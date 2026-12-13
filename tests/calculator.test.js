const { calculateInvoice } = require('../src/services/invoiceCalculator');
const { amountInWords } = require('../src/utils/amountInWords');
const { roundDiv } = require('../src/utils/money');

const seller = { sellerState: 'Karnataka', gstRate: 18 };
const base = {
  customerName: 'Test Customer',
  customerState: 'Karnataka',
  items: [
    { description: 'Keyboard', quantity: 2, unitPrice: 500 },
    { description: 'Mouse', quantity: 1, unitPrice: 300 },
  ],
  discountPercent: 10,
};

describe('calculateInvoice', () => {
  test('intra-state: 18% GST is split into 9% CGST + 9% SGST', () => {
    const r = calculateInvoice(base, seller);
    expect(r.subtotalPaise).toBe(130000); // 1300.00
    expect(r.discountPaise).toBe(13000); // 130.00
    expect(r.taxablePaise).toBe(117000); // 1170.00
    expect(r.cgstPaise).toBe(10530); // 105.30
    expect(r.sgstPaise).toBe(10530);
    expect(r.igstPaise).toBe(0);
    expect(r.totalPaise).toBe(138060); // 1380.60
    expect(r.supplyType).toBe('INTRA_STATE');
  });

  test('inter-state: the whole 18% is charged as IGST', () => {
    const r = calculateInvoice({ ...base, customerState: 'Maharashtra' }, seller);
    expect(r.cgstPaise).toBe(0);
    expect(r.sgstPaise).toBe(0);
    expect(r.igstPaise).toBe(21060);
    expect(r.totalPaise).toBe(138060);
    expect(r.supplyType).toBe('INTER_STATE');
  });

  test('no discount means taxable = subtotal', () => {
    const r = calculateInvoice({ ...base, discountPercent: 0 }, seller);
    expect(r.discountPaise).toBe(0);
    expect(r.taxablePaise).toBe(r.subtotalPaise);
  });

  test('rounding: an odd GST paisa goes to SGST so CGST + SGST always equals GST', () => {
    const r = calculateInvoice({ ...base, items: [{ description: 'Pen', quantity: 1, unitPrice: 0.5 }], discountPercent: 0 }, seller);
    expect(r.gstTotalPaise).toBe(9);
    expect(r.cgstPaise).toBe(4);
    expect(r.sgstPaise).toBe(5);
    expect(r.cgstPaise + r.sgstPaise).toBe(r.gstTotalPaise);
    expect(r.totalPaise).toBe(59);
  });

  test('no floating point errors (0.1 + 0.2 style bugs)', () => {
    const r = calculateInvoice({ ...base, items: [{ description: 'Item', quantity: 3, unitPrice: 0.1 }, { description: 'Item 2', quantity: 1, unitPrice: 0.2 }], discountPercent: 0 }, seller);
    expect(r.subtotalPaise).toBe(50);
  });

  test('rejects a subtotal above the business limit', () => {
    const items = Array.from({ length: 50 }, (_, i) => ({ description: `Item ${i}`, quantity: 10000, unitPrice: 1000000 }));
    expect(() => calculateInvoice({ ...base, items }, seller)).toThrow(/cannot exceed/);
  });
});

describe('helpers', () => {
  test('roundDiv rounds half up with integers', () => {
    expect(roundDiv(5, 2)).toBe(3);
    expect(roundDiv(4, 2)).toBe(2);
    expect(roundDiv(1, 3)).toBe(0);
  });

  test('amountInWords uses the Indian number system', () => {
    expect(amountInWords(138060)).toBe('One Thousand Three Hundred Eighty Rupees and Sixty Paise Only');
    expect(amountInWords(10000000)).toBe('One Lakh Rupees Only');
    expect(amountInWords(125000000)).toBe('Twelve Lakh Fifty Thousand Rupees Only');
    expect(amountInWords(100)).toBe('One Rupees Only');
    expect(amountInWords(5)).toBe('Zero Rupees and Five Paise Only');
  });
});
