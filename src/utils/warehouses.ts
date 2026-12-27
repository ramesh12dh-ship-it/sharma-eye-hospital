export const WAREHOUSES = ['Dhuri', 'Manal'] as const

export type Warehouse = (typeof WAREHOUSES)[number]

export const DEFAULT_WAREHOUSE: Warehouse = 'Dhuri'

/**
 * Normalizes a warehouse label (case-insensitive) to a canonical Warehouse value.
 * Returns null for blank values and 'INVALID' for unrecognized strings.
 */
export function normalizeWarehouse(value: unknown): Warehouse | null | 'INVALID' {
  if (value === null || value === undefined) return null
  const trimmed = String(value).trim()
  if (trimmed === '') return null

  const match = WAREHOUSES.find(w => w.toLowerCase() === trimmed.toLowerCase())
  return match ?? 'INVALID'
}
