/**
 * THE HEART OF THE API: pure calculation, no database, no HTTP.
 * Pure functions are easy to test and easy to explain.
 *
 * Steps (all in paise):
 *   1. line total   = quantity x unit price
 *   2. subtotal     = sum of line totals
 *   3. discount     = subtotal x discount%
 *   4. taxable      = subtotal - discount
 *   5. GST          = taxable x GST rate (18% by default)
 *   6. same state   -> CGST (half) + SGST (half);  other state -> IGST (full)
 *   7. grand total  = taxable + GST
 */
const AppError = require('../errors/AppError');
const { MAX_SUBTOTAL_PAISE } = require('../constants/limits');
const { roundDiv, toPaise } = require('../utils/money');

function calculateInvoice(input, { sellerState, gstRate }) {
  const lines = input.items.map((item) => {
    const unitPricePaise = toPaise(item.unitPrice);
    return {
      description: item.description,
      quantity: item.quantity,
      unitPricePaise,
      lineTotalPaise: unitPricePaise * item.quantity,
    };
  });

  const subtotalPaise = lines.reduce((sum, line) => sum + line.lineTotalPaise, 0);

  // Business rule: stay inside the range where integer maths is exact.
  if (subtotalPaise > MAX_SUBTOTAL_PAISE) {
    throw new AppError(422, 'INVOICE_LIMIT_EXCEEDED', 'Invoice subtotal cannot exceed Rs 10,00,00,000.');
  }

  const discountPercent = input.discountPercent || 0;
  const discountPaise = roundDiv(subtotalPaise * Math.round(discountPercent * 100), 10000);
  const taxablePaise = subtotalPaise - discountPaise;

  const gstTotalPaise = roundDiv(taxablePaise * Math.round(gstRate * 100), 10000);
  const supplyType = input.customerState === sellerState ? 'INTRA_STATE' : 'INTER_STATE';

  let cgstPaise = 0;
  let sgstPaise = 0;
  let igstPaise = 0;
  if (supplyType === 'INTRA_STATE') {
    cgstPaise = Math.floor(gstTotalPaise / 2);
    sgstPaise = gstTotalPaise - cgstPaise; // an odd paisa goes to SGST so the two always add up to the GST
  } else {
    igstPaise = gstTotalPaise;
  }

  return {
    lines,
    subtotalPaise,
    discountPercent,
    discountPaise,
    taxablePaise,
    gstRate,
    cgstPaise,
    sgstPaise,
    igstPaise,
    gstTotalPaise,
    totalPaise: taxablePaise + gstTotalPaise,
    supplyType,
  };
}

module.exports = { calculateInvoice };
