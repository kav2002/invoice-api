/** Turns internal data (paise) into the JSON the API returns (rupees). */
const { toRupees } = require('../utils/money');
const { amountInWords } = require('../utils/amountInWords');

function presentInvoice({ id = null, invoiceNumber = null, issuedAt = null, customer, calc }, seller) {
  return {
    id,
    invoiceNumber,
    status: id ? 'ISSUED' : 'DRAFT',
    issuedAt,
    seller,
    customer,
    supplyType: calc.supplyType,
    items: calc.lines.map((line) => ({
      description: line.description,
      quantity: line.quantity,
      unitPrice: toRupees(line.unitPricePaise),
      lineTotal: toRupees(line.lineTotalPaise),
    })),
    summary: {
      subtotal: toRupees(calc.subtotalPaise),
      discountPercent: calc.discountPercent,
      discount: toRupees(calc.discountPaise),
      taxableAmount: toRupees(calc.taxablePaise),
      gstRate: calc.gstRate,
      cgst: toRupees(calc.cgstPaise),
      sgst: toRupees(calc.sgstPaise),
      igst: toRupees(calc.igstPaise),
      totalGst: toRupees(calc.gstTotalPaise),
      grandTotal: toRupees(calc.totalPaise),
      amountInWords: amountInWords(calc.totalPaise),
    },
  };
}

module.exports = { presentInvoice };
