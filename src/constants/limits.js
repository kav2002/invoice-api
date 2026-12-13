/** Business limits. Changing a number here changes the rule everywhere. */
module.exports = {
  MAX_ITEMS: 50, // max line items on one invoice
  MAX_QUANTITY: 10000, // max quantity per line
  MAX_UNIT_PRICE: 1000000, // rupees per unit
  MAX_DISCOUNT_PERCENT: 50, // discount above 50% needs manual approval (not supported)
  MAX_SUBTOTAL_PAISE: 10000000000, // Rs 10 crore: keeps all integer maths safe
};
