/**
 * Convert Shopify money amounts (decimal strings, e.g. "12.34") into integer
 * minor units. All money in the DB is stored this way (task 10 rule), so this
 * conversion happens exactly once, at the webhook boundary.
 */

/** Currencies with no minor unit (ISO 4217). */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "BIF",
  "CLP",
  "DJF",
  "GNF",
  "ISK",
  "JPY",
  "KMF",
  "KRW",
  "PYG",
  "RWF",
  "UGX",
  "VND",
  "VUV",
  "XAF",
  "XOF",
  "XPF",
]);

export function currencyMinorUnitFactor(currencyCode: string): number {
  return ZERO_DECIMAL_CURRENCIES.has(currencyCode.toUpperCase()) ? 1 : 100;
}

/**
 * Parse a Shopify decimal money string into minor units.
 * Round-half-up (Shopify never sends more than 2 decimals, but be safe).
 *
 * @example toMinorUnits("12.34", "USD") // 1234
 * @example toMinorUnits("1200", "JPY")  // 1200
 */
export function toMinorUnits(
  amount: string | number,
  currencyCode: string,
): number {
  const factor = currencyMinorUnitFactor(currencyCode);
  const value = typeof amount === "number" ? amount : Number.parseFloat(amount);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid money amount: ${JSON.stringify(amount)}`);
  }
  return Math.round(value * factor);
}

/** Format minor units back into a decimal string, e.g. 1234 → "12.34". */
export function fromMinorUnits(
  minor: number,
  currencyCode: string,
): string {
  const factor = currencyMinorUnitFactor(currencyCode);
  return (minor / factor).toFixed(factor === 1 ? 0 : 2);
}

/** Read a cart/note attribute by name from a Shopify attributes array. */
export function findAttribute(
  attributes: ReadonlyArray<{ name?: unknown; value?: unknown }> | null | undefined,
  name: string,
): string | undefined {
  const match = attributes?.find(
    (attribute) => attribute?.name === name && typeof attribute?.value === "string",
  );
  const value = match?.value;
  return typeof value === "string" && value.length > 0 ? value : undefined;
}
