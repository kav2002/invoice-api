/**
 * MONEY RULE: never use floating point for money (0.1 + 0.2 = 0.30000000000000004).
 * We store and calculate everything in PAISE (1 rupee = 100 paise) as whole numbers,
 * and round only once per calculated amount.
 */

/** Divide two non-negative whole numbers and round half-up, using integer maths only. */
const roundDiv = (a, b) => Math.floor((2 * a + b) / (2 * b));

/** Rupees (max 2 decimals, already validated) -> whole paise. */
const toPaise = (rupees) => Math.round(rupees * 100);

/** Whole paise -> rupees number for the JSON response (e.g. 138060 -> 1380.6). */
const toRupees = (paise) => paise / 100;

module.exports = { roundDiv, toPaise, toRupees };
