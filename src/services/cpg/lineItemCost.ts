/**
 * Line Item Cost - Discriminated Union Type
 *
 * Replaces boolean hasCompleteLineItem() with a type that makes
 * wrong access impossible at compile time.
 *
 * Previously: hasCompleteLineItem returns true but caller doesn't know
 * WHICH branch passed - could be manual_line_total OR units+price.
 * Four call sites guessed wrong and could crash at runtime.
 *
 * Now: parseLineItemCost returns a discriminated union. On 'manual',
 * the units/price fields don't exist. On 'computed', they do. The
 * compiler enforces correct access.
 */

import Decimal from 'decimal.js';

/**
 * Discriminated union for line item cost data.
 *
 * - 'manual': Line has a manual_line_total override (Decimal already parsed)
 * - 'computed': Line has units_purchased and unit_price (Decimals already parsed)
 * - 'incomplete': Line is missing required data or has invalid values
 */
export type LineItemCost =
  | { kind: 'manual'; total: Decimal }
  | { kind: 'computed'; units: Decimal; price: Decimal; total: Decimal }
  | { kind: 'incomplete'; reason: string };

/**
 * Parse a string value to Decimal, handling all edge cases.
 *
 * Returns null with reason for:
 * - null
 * - undefined
 * - empty string ''
 * - whitespace only '   '
 * - invalid number 'abc'
 *
 * Returns Decimal for:
 * - '0' (genuinely zero - free sample)
 * - '0.00'
 * - '123.45'
 * - negative values
 */
function parseDecimalValue(
  value: string | null | undefined,
  fieldName: string
): { ok: true; decimal: Decimal } | { ok: false; reason: string } {
  // null or undefined
  if (value === null || value === undefined) {
    return { ok: false, reason: `${fieldName} is null` };
  }

  // Empty string or whitespace only
  const trimmed = value.trim();
  if (trimmed === '') {
    return { ok: false, reason: `${fieldName} is empty` };
  }

  // Try to parse as Decimal
  try {
    const decimal = new Decimal(trimmed);
    // Check for NaN (Decimal doesn't throw for all invalid inputs)
    if (!decimal.isFinite()) {
      return { ok: false, reason: `${fieldName} is not a valid number: ${value}` };
    }
    return { ok: true, decimal };
  } catch {
    return { ok: false, reason: `${fieldName} is not a valid number: ${value}` };
  }
}

/**
 * Parse line item cost data into a discriminated union.
 *
 * Priority:
 * 1. If manual_line_total is provided and valid → return 'manual'
 * 2. If both units_purchased and unit_price are valid → return 'computed'
 * 3. Otherwise → return 'incomplete'
 *
 * This function validates and parses ONCE. Callers get pre-validated
 * Decimals and cannot access the wrong fields.
 *
 * @param units_purchased - Units purchased (string or null)
 * @param unit_price - Unit price (string or null)
 * @param manual_line_total - Optional manual override (string or null/undefined)
 * @returns Discriminated union that enforces correct access
 */
export function parseLineItemCost(
  units_purchased: string | null | undefined,
  unit_price: string | null | undefined,
  manual_line_total?: string | null
): LineItemCost {
  // Priority 1: Manual line total override
  if (manual_line_total !== null && manual_line_total !== undefined) {
    const manualResult = parseDecimalValue(manual_line_total, 'manual_line_total');
    if (manualResult.ok) {
      return { kind: 'manual', total: manualResult.decimal };
    }
    // Manual total provided but invalid - don't fall through, report the error
    // (If user entered something in the manual field, they intended to use it)
    if (manual_line_total.trim() !== '' && manualResult.ok === false) {
      return { kind: 'incomplete', reason: manualResult.reason };
    }
    // Empty manual total - fall through to computed
  }

  // Priority 2: Computed from units × price
  const unitsResult = parseDecimalValue(units_purchased, 'units_purchased');
  const priceResult = parseDecimalValue(unit_price, 'unit_price');

  if (unitsResult.ok && priceResult.ok) {
    const total = unitsResult.decimal.times(priceResult.decimal);
    return {
      kind: 'computed',
      units: unitsResult.decimal,
      price: priceResult.decimal,
      total,
    };
  }

  // Priority 3: Incomplete
  const reasons: string[] = [];
  if (unitsResult.ok === false) reasons.push(unitsResult.reason);
  if (priceResult.ok === false) reasons.push(priceResult.reason);
  return { kind: 'incomplete', reason: reasons.join('; ') };
}

/**
 * Parse units received for a line item.
 *
 * Falls back to units_purchased if units_received is not provided.
 * Returns null if neither is valid (caller should skip this line).
 */
export function parseUnitsReceived(
  units_received: string | null | undefined,
  units_purchased: string | null | undefined
): Decimal | null {
  // Try units_received first
  if (units_received !== null && units_received !== undefined) {
    const result = parseDecimalValue(units_received, 'units_received');
    if (result.ok) {
      return result.decimal;
    }
  }

  // Fall back to units_purchased
  if (units_purchased !== null && units_purchased !== undefined) {
    const result = parseDecimalValue(units_purchased, 'units_purchased');
    if (result.ok) {
      return result.decimal;
    }
  }

  return null;
}

/**
 * Safe division that returns zero when dividing by zero.
 * Prevents Infinity results in CPU calculations.
 */
export function safeDivide(numerator: Decimal, denominator: Decimal): Decimal {
  if (denominator.isZero()) {
    return new Decimal(0);
  }
  return numerator.dividedBy(denominator);
}
