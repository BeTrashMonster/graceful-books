/**
 * Line Item Cost - Integration Tests
 *
 * Tests the discriminated union type for line item cost parsing.
 * Ensures correct handling of edge cases that previously caused runtime crashes.
 *
 * Test cases from bug fix requirements:
 * - Blank MSRP (null unit_price)
 * - Line item with no unit (null units_purchased)
 * - $0 free sample (unit_price = '0' - valid, not null)
 * - Complete line (valid units + price)
 * - Manual line total override
 * - Edge cases: null, undefined, '', whitespace, '0', '0.00', 'abc'
 */

import { describe, it, expect } from 'vitest';
import Decimal from 'decimal.js';
import {
  parseLineItemCost,
  parseUnitsReceived,
  safeDivide,
} from './lineItemCost';

describe('parseLineItemCost', () => {
  // ============================================================================
  // Priority 1: Manual Line Total
  // ============================================================================

  describe('manual line total (priority 1)', () => {
    it('should return manual kind when manual_line_total is valid', () => {
      const result = parseLineItemCost(null, null, '100.00');
      expect(result.kind).toBe('manual');
      if (result.kind === 'manual') {
        expect(result.total.toFixed(2)).toBe('100.00');
      }
    });

    it('should prefer manual over computed when both are valid', () => {
      const result = parseLineItemCost('10', '5', '75.00');
      // Manual takes priority even though computed would give 50.00
      expect(result.kind).toBe('manual');
      if (result.kind === 'manual') {
        expect(result.total.toFixed(2)).toBe('75.00');
      }
    });

    it('should handle manual_line_total of zero (free sample override)', () => {
      const result = parseLineItemCost(null, null, '0');
      expect(result.kind).toBe('manual');
      if (result.kind === 'manual') {
        expect(result.total.toFixed(2)).toBe('0.00');
      }
    });

    it('should handle manual_line_total of 0.00', () => {
      const result = parseLineItemCost(null, null, '0.00');
      expect(result.kind).toBe('manual');
      if (result.kind === 'manual') {
        expect(result.total.isZero()).toBe(true);
      }
    });

    it('should return incomplete when manual_line_total is invalid (non-empty)', () => {
      const result = parseLineItemCost(null, null, 'abc');
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('manual_line_total');
        expect(result.reason).toContain('not a valid number');
      }
    });

    it('should fall through to computed when manual_line_total is empty string', () => {
      const result = parseLineItemCost('10', '5', '');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.toFixed(2)).toBe('50.00');
      }
    });

    it('should fall through to computed when manual_line_total is whitespace only', () => {
      const result = parseLineItemCost('10', '5', '   ');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.toFixed(2)).toBe('50.00');
      }
    });
  });

  // ============================================================================
  // Priority 2: Computed (units × price)
  // ============================================================================

  describe('computed line item (priority 2)', () => {
    it('should return computed kind when units and price are valid', () => {
      const result = parseLineItemCost('10', '5.50');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.units.toFixed(0)).toBe('10');
        expect(result.price.toFixed(2)).toBe('5.50');
        expect(result.total.toFixed(2)).toBe('55.00');
      }
    });

    it('should handle $0 free sample (unit_price = 0) - VALID, not incomplete', () => {
      const result = parseLineItemCost('100', '0');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.isZero()).toBe(true);
        expect(result.price.isZero()).toBe(true);
      }
    });

    it('should handle zero units (edge case)', () => {
      const result = parseLineItemCost('0', '10');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.isZero()).toBe(true);
      }
    });

    it('should handle decimal units (fractional)', () => {
      const result = parseLineItemCost('2.5', '4');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.toFixed(2)).toBe('10.00');
      }
    });

    it('should handle negative values (returns, credits)', () => {
      const result = parseLineItemCost('-5', '10');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.toFixed(2)).toBe('-50.00');
      }
    });

    it('should handle large numbers without precision loss', () => {
      const result = parseLineItemCost('1000000', '0.001');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.toFixed(2)).toBe('1000.00');
      }
    });

    it('should trim whitespace from values', () => {
      const result = parseLineItemCost('  10  ', '  5  ');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.total.toFixed(2)).toBe('50.00');
      }
    });
  });

  // ============================================================================
  // Priority 3: Incomplete
  // ============================================================================

  describe('incomplete line item (priority 3)', () => {
    it('should return incomplete when units is null', () => {
      const result = parseLineItemCost(null, '10');
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('units_purchased');
        expect(result.reason).toContain('null');
      }
    });

    it('should return incomplete when price is null', () => {
      const result = parseLineItemCost('10', null);
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('unit_price');
        expect(result.reason).toContain('null');
      }
    });

    it('should return incomplete when both are null', () => {
      const result = parseLineItemCost(null, null);
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('units_purchased');
        expect(result.reason).toContain('unit_price');
      }
    });

    it('should return incomplete when units is undefined', () => {
      const result = parseLineItemCost(undefined, '10');
      expect(result.kind).toBe('incomplete');
    });

    it('should return incomplete when price is undefined', () => {
      const result = parseLineItemCost('10', undefined);
      expect(result.kind).toBe('incomplete');
    });

    it('should return incomplete when units is empty string', () => {
      const result = parseLineItemCost('', '10');
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('empty');
      }
    });

    it('should return incomplete when price is empty string (blank MSRP)', () => {
      const result = parseLineItemCost('10', '');
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('empty');
      }
    });

    it('should return incomplete when units is whitespace only', () => {
      const result = parseLineItemCost('   ', '10');
      expect(result.kind).toBe('incomplete');
    });

    it('should return incomplete when price is whitespace only', () => {
      const result = parseLineItemCost('10', '   ');
      expect(result.kind).toBe('incomplete');
    });

    it('should return incomplete when units is invalid number (abc)', () => {
      const result = parseLineItemCost('abc', '10');
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(result.reason).toContain('not a valid number');
      }
    });

    it('should return incomplete when price is invalid number (abc)', () => {
      const result = parseLineItemCost('10', 'abc');
      expect(result.kind).toBe('incomplete');
    });

    it('should return incomplete when units is Infinity', () => {
      const result = parseLineItemCost('Infinity', '10');
      expect(result.kind).toBe('incomplete');
    });

    it('should return incomplete when price is NaN', () => {
      const result = parseLineItemCost('10', 'NaN');
      expect(result.kind).toBe('incomplete');
    });
  });

  // ============================================================================
  // Type Safety: Discriminated Union Access
  // ============================================================================

  describe('discriminated union type safety', () => {
    it('manual kind should have total but not units/price fields', () => {
      const result = parseLineItemCost(null, null, '100');
      expect(result.kind).toBe('manual');
      if (result.kind === 'manual') {
        expect(result.total).toBeInstanceOf(Decimal);
        // TypeScript would error if we tried: result.units or result.price
      }
    });

    it('computed kind should have units, price, and total fields', () => {
      const result = parseLineItemCost('10', '5');
      expect(result.kind).toBe('computed');
      if (result.kind === 'computed') {
        expect(result.units).toBeInstanceOf(Decimal);
        expect(result.price).toBeInstanceOf(Decimal);
        expect(result.total).toBeInstanceOf(Decimal);
      }
    });

    it('incomplete kind should have reason field', () => {
      const result = parseLineItemCost(null, null);
      expect(result.kind).toBe('incomplete');
      if (result.kind === 'incomplete') {
        expect(typeof result.reason).toBe('string');
        expect(result.reason.length).toBeGreaterThan(0);
      }
    });
  });
});

describe('parseUnitsReceived', () => {
  it('should return units_received when valid', () => {
    const result = parseUnitsReceived('95', '100');
    expect(result).not.toBeNull();
    expect(result!.toFixed(0)).toBe('95');
  });

  it('should fall back to units_purchased when units_received is null', () => {
    const result = parseUnitsReceived(null, '100');
    expect(result).not.toBeNull();
    expect(result!.toFixed(0)).toBe('100');
  });

  it('should fall back to units_purchased when units_received is empty', () => {
    const result = parseUnitsReceived('', '100');
    expect(result).not.toBeNull();
    expect(result!.toFixed(0)).toBe('100');
  });

  it('should return null when both are null', () => {
    const result = parseUnitsReceived(null, null);
    expect(result).toBeNull();
  });

  it('should return null when both are empty', () => {
    const result = parseUnitsReceived('', '');
    expect(result).toBeNull();
  });

  it('should return null when both are invalid', () => {
    const result = parseUnitsReceived('abc', 'xyz');
    expect(result).toBeNull();
  });

  it('should handle zero units_received', () => {
    const result = parseUnitsReceived('0', '100');
    expect(result).not.toBeNull();
    expect(result!.isZero()).toBe(true);
  });

  it('should trim whitespace', () => {
    const result = parseUnitsReceived('  50  ', '100');
    expect(result).not.toBeNull();
    expect(result!.toFixed(0)).toBe('50');
  });
});

describe('safeDivide', () => {
  it('should divide normally when denominator is non-zero', () => {
    const result = safeDivide(new Decimal(100), new Decimal(4));
    expect(result.toFixed(2)).toBe('25.00');
  });

  it('should return zero when denominator is zero', () => {
    const result = safeDivide(new Decimal(100), new Decimal(0));
    expect(result.isZero()).toBe(true);
  });

  it('should handle zero numerator', () => {
    const result = safeDivide(new Decimal(0), new Decimal(100));
    expect(result.isZero()).toBe(true);
  });

  it('should preserve precision', () => {
    const result = safeDivide(new Decimal(1), new Decimal(3));
    expect(result.toFixed(10)).toBe('0.3333333333');
  });
});

// ============================================================================
// Integration Tests: Real-World Scenarios
// ============================================================================

describe('integration tests: real-world scenarios', () => {
  describe('worksheet import scenarios', () => {
    it('Scenario 1: Complete line item', () => {
      // User enters: 100 units at $5.00 each
      const cost = parseLineItemCost('100', '5.00');
      expect(cost.kind).toBe('computed');
      if (cost.kind === 'computed') {
        expect(cost.total.toFixed(2)).toBe('500.00');
      }
    });

    it('Scenario 2: Blank MSRP (price not entered yet)', () => {
      // User enters units but leaves price blank
      const cost = parseLineItemCost('100', null);
      expect(cost.kind).toBe('incomplete');
      if (cost.kind === 'incomplete') {
        expect(cost.reason).toContain('unit_price');
      }
    });

    it('Scenario 3: Line item with no unit (units not entered yet)', () => {
      // User enters price but leaves units blank
      const cost = parseLineItemCost(null, '5.00');
      expect(cost.kind).toBe('incomplete');
      if (cost.kind === 'incomplete') {
        expect(cost.reason).toContain('units_purchased');
      }
    });

    it('Scenario 4: $0 free sample (genuinely zero cost)', () => {
      // Free sample: 50 units at $0.00 each
      // This is COMPLETE - '0' is a valid value, not null
      const cost = parseLineItemCost('50', '0');
      expect(cost.kind).toBe('computed');
      if (cost.kind === 'computed') {
        expect(cost.total.isZero()).toBe(true);
        expect(cost.units.toFixed(0)).toBe('50');
        expect(cost.price.isZero()).toBe(true);
      }
    });

    it('Scenario 5: Manual line total override', () => {
      // Invoice shows $75.00 but units/price don't add up (discount, etc.)
      const cost = parseLineItemCost('10', '10', '75.00');
      expect(cost.kind).toBe('manual');
      if (cost.kind === 'manual') {
        expect(cost.total.toFixed(2)).toBe('75.00');
      }
    });

    it('Scenario 6: Row with no data entered', () => {
      // Empty row in worksheet
      const cost = parseLineItemCost(null, null, null);
      expect(cost.kind).toBe('incomplete');
    });

    it('Scenario 7: S+H line with manual total only', () => {
      // Shipping line: no units/price, just a flat fee
      const cost = parseLineItemCost(null, null, '25.00');
      expect(cost.kind).toBe('manual');
      if (cost.kind === 'manual') {
        expect(cost.total.toFixed(2)).toBe('25.00');
      }
    });
  });

  describe('CPU calculation scenarios', () => {
    it('should calculate CPU correctly for complete line', () => {
      const cost = parseLineItemCost('100', '5.00');
      const units = parseUnitsReceived('95', '100'); // 95 received

      expect(cost.kind).toBe('computed');
      expect(units).not.toBeNull();

      if (cost.kind !== 'incomplete' && units) {
        const cpu = safeDivide(cost.total, units);
        // CPU = $500 / 95 units = $5.26 (landed cost per unit)
        expect(cpu.toFixed(2)).toBe('5.26');
      }
    });

    it('should handle free sample CPU (zero cost)', () => {
      const cost = parseLineItemCost('50', '0');
      const units = parseUnitsReceived('50', '50');

      expect(cost.kind).toBe('computed');
      expect(units).not.toBeNull();

      if (cost.kind !== 'incomplete' && units) {
        const cpu = safeDivide(cost.total, units);
        expect(cpu.isZero()).toBe(true);
      }
    });

    it('should return zero CPU when units is zero (safeDivide)', () => {
      const cost = parseLineItemCost('100', '5.00');
      const units = new Decimal(0);

      if (cost.kind !== 'incomplete') {
        const cpu = safeDivide(cost.total, units);
        expect(cpu.isZero()).toBe(true); // Not Infinity!
      }
    });
  });
});
