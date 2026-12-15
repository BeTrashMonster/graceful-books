/**
 * Money Utilities Tests
 *
 * Tests for currency handling utilities to ensure consistent
 * cents-based storage and dollar-based display.
 */

import { describe, it, expect } from 'vitest'
import {
  toCents,
  fromCents,
  formatMoney,
  parseMoney,
  isBalanced,
  addMoney,
  subtractMoney,
  multiplyMoney,
  sumMoney,
  calculatePercentage,
  ZERO_CENTS,
} from './money'

describe('money utilities', () => {
  describe('toCents', () => {
    it('converts dollars to cents', () => {
      expect(toCents(10.99)).toBe(1099)
      expect(toCents(0.01)).toBe(1)
      expect(toCents(750)).toBe(75000)
      expect(toCents(0)).toBe(0)
    })

    it('handles rounding correctly', () => {
      // Values that could have floating point issues
      expect(toCents(10.999)).toBe(1100) // Rounds up
      expect(toCents(10.994)).toBe(1099) // Rounds down
      expect(toCents(0.005)).toBe(1) // Half cent rounds up
      expect(toCents(0.004)).toBe(0) // Less than half cent rounds down
    })

    it('handles negative values', () => {
      expect(toCents(-10.99)).toBe(-1099)
      expect(toCents(-0.01)).toBe(-1)
    })

    it('handles large amounts', () => {
      expect(toCents(1000000)).toBe(100000000) // $1M
      expect(toCents(999999.99)).toBe(99999999)
    })
  })

  describe('fromCents', () => {
    it('converts cents to dollars', () => {
      expect(fromCents(1099)).toBe(10.99)
      expect(fromCents(1)).toBe(0.01)
      expect(fromCents(75000)).toBe(750)
      expect(fromCents(0)).toBe(0)
    })

    it('handles negative values', () => {
      expect(fromCents(-1099)).toBe(-10.99)
      expect(fromCents(-1)).toBe(-0.01)
    })

    it('handles large amounts', () => {
      expect(fromCents(100000000)).toBe(1000000) // $1M
    })
  })

  describe('roundtrip conversion', () => {
    it('maintains precision through roundtrip', () => {
      const testValues = [0.01, 0.99, 1.00, 10.50, 100.00, 750.00, 1234.56]
      for (const value of testValues) {
        expect(fromCents(toCents(value))).toBe(value)
      }
    })
  })

  describe('formatMoney', () => {
    it('formats cents as USD currency', () => {
      expect(formatMoney(1099)).toBe('$10.99')
      expect(formatMoney(75000)).toBe('$750.00')
      expect(formatMoney(1)).toBe('$0.01')
      expect(formatMoney(0)).toBe('$0.00')
    })

    it('formats negative values correctly', () => {
      expect(formatMoney(-1099)).toBe('-$10.99')
    })

    it('formats large amounts with thousands separator', () => {
      expect(formatMoney(100000000)).toBe('$1,000,000.00')
    })
  })

  describe('parseMoney', () => {
    it('parses simple dollar amounts', () => {
      expect(parseMoney('10.99')).toBe(1099)
      expect(parseMoney('750')).toBe(75000)
      expect(parseMoney('0.01')).toBe(1)
    })

    it('parses with currency symbol', () => {
      expect(parseMoney('$10.99')).toBe(1099)
      expect(parseMoney('$750.00')).toBe(75000)
    })

    it('parses with thousands separators', () => {
      expect(parseMoney('1,000.00')).toBe(100000)
      expect(parseMoney('$1,234.56')).toBe(123456)
    })

    it('returns null for invalid input', () => {
      expect(parseMoney('')).toBe(null)
      expect(parseMoney('abc')).toBe(null)
      expect(parseMoney('$')).toBe(null)
    })
  })

  describe('isBalanced', () => {
    it('validates balanced transactions', () => {
      expect(isBalanced(1000, 1000)).toBe(true)
      expect(isBalanced(0, 0)).toBe(true)
      expect(isBalanced(75000, 75000)).toBe(true)
    })

    it('detects unbalanced transactions', () => {
      expect(isBalanced(1000, 1001)).toBe(false)
      expect(isBalanced(1000, 999)).toBe(false)
      expect(isBalanced(75000, 74999)).toBe(false)
    })
  })

  describe('addMoney', () => {
    it('adds amounts in cents', () => {
      expect(addMoney(1000, 500)).toBe(1500)
      expect(addMoney(0, 100)).toBe(100)
    })
  })

  describe('subtractMoney', () => {
    it('subtracts amounts in cents', () => {
      expect(subtractMoney(1000, 500)).toBe(500)
      expect(subtractMoney(500, 1000)).toBe(-500)
    })
  })

  describe('multiplyMoney', () => {
    it('multiplies and rounds correctly', () => {
      expect(multiplyMoney(1000, 2)).toBe(2000)
      expect(multiplyMoney(1000, 0.5)).toBe(500)
      expect(multiplyMoney(1000, 0.333)).toBe(333) // Rounds down
    })
  })

  describe('sumMoney', () => {
    it('sums array of cent amounts', () => {
      expect(sumMoney([100, 200, 300])).toBe(600)
      expect(sumMoney([])).toBe(0)
      expect(sumMoney([75000])).toBe(75000)
    })
  })

  describe('calculatePercentage', () => {
    it('calculates percentage correctly', () => {
      expect(calculatePercentage(10000, 10)).toBe(1000) // 10% of $100
      expect(calculatePercentage(10000, 8.25)).toBe(825) // 8.25% of $100
    })
  })

  describe('ZERO_CENTS', () => {
    it('equals zero', () => {
      expect(ZERO_CENTS).toBe(0)
    })
  })
})

describe('transaction scenarios', () => {
  it('handles typical expense entry: $750.00', () => {
    // User enters $750.00
    const userInput = 750.00
    const storedCents = toCents(userInput)
    expect(storedCents).toBe(75000)

    // Display shows $750.00
    const displayDollars = fromCents(storedCents)
    expect(displayDollars).toBe(750.00)

    // Formatted display
    const formatted = formatMoney(storedCents)
    expect(formatted).toBe('$750.00')
  })

  it('handles small amount: $0.01', () => {
    const userInput = 0.01
    const storedCents = toCents(userInput)
    expect(storedCents).toBe(1)
    expect(fromCents(storedCents)).toBe(0.01)
    expect(formatMoney(storedCents)).toBe('$0.01')
  })

  it('handles balanced transaction', () => {
    // Expense: Debit Office Supplies $150.00, Credit Cash $150.00
    const debitCents = toCents(150.00)
    const creditCents = toCents(150.00)

    expect(debitCents).toBe(15000)
    expect(creditCents).toBe(15000)
    expect(isBalanced(debitCents, creditCents)).toBe(true)
  })

  it('detects unbalanced transaction', () => {
    // Incorrect entry: Debit $150.00, Credit $149.99
    const debitCents = toCents(150.00)
    const creditCents = toCents(149.99)

    expect(debitCents).toBe(15000)
    expect(creditCents).toBe(14999)
    expect(isBalanced(debitCents, creditCents)).toBe(false)
  })
})
