import { describe, it, expect } from 'vitest'
import { hasZeroCost } from '@/components/pos/zero-cost-notice'

describe('no-cost warning at the POS', () => {
  it('warns when the cost is visible and 0', () => {
    expect(hasZeroCost(0)).toBe(true)
    expect(hasZeroCost('0.00')).toBe(true)
  })
  it('stays quiet when the cost is known, or hidden from this person', () => {
    expect(hasZeroCost(150)).toBe(false)
    expect(hasZeroCost('12.50')).toBe(false)
    expect(hasZeroCost(undefined)).toBe(false)   // cashier: cost is not sent at all
    expect(hasZeroCost(null)).toBe(false)
    expect(hasZeroCost('')).toBe(false)
  })
})
