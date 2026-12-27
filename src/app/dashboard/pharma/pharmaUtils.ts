import type { Warehouse } from '../../../utils/warehouses.ts'

export const PHARMA_OPERATIONS = ['Inward', 'Return', 'Adjustment'] as const
export type PharmaOperation = (typeof PHARMA_OPERATIONS)[number]
export type PharmaLedgerOperation = PharmaOperation | 'Auto-Deduct'

export const PRESET_MEDICINES = [
  'Civi ML',
  'CC Kool',
  'CivGat',
  'CivFlow',
  'Civflow Ultra',
  'CivKet M',
  'CivMeth T',
  'LycoCiv Capsule',
  'Lycome Syrup',
  'Civfen SP',
  'MoxiFlew',
  'MoxiFlew KT',
  'GatiShine',
  'Kaicid',
  'Kazibrox TL',
  'Megalin Tablet',
  'Vefen P Tablets',
  'HPD CEF 200 LB Tablets',
  'Mefcas P Tablets',
  'Civtas 20',
  'Civmont L',
] as const

export type PharmaBalanceRow = {
  warehouse: Warehouse
  product_name: string
  expiry: string | null
  stock: number
  last_entry_date: string | null
}

export type PharmaEntryRow = {
  entry_id: string
  warehouse: Warehouse
  operation: PharmaLedgerOperation
  product_name: string
  expiry: string | null
  quantity_delta: number
  unit_price: number | null
  amount: number | null
  reason_for_return: string | null
  patient_name: string | null
  opd_visit_id: string | null
  entry_date: string
  created_at: string
}

export type ExpiryStatus = 'none' | 'expired' | 'expiring_soon' | 'ok'

/**
 * Converts a user-entered quantity and operation into a signed ledger delta.
 * Throws or returns null when the quantity is invalid (0 or non-integer).
 */
export function computePharmaQuantityDelta(
  operation: PharmaOperation,
  rawQty: number,
): number | null {
  if (!Number.isFinite(rawQty) || !Number.isInteger(rawQty) || rawQty === 0) {
    return null
  }
  if (operation === 'Adjustment') return rawQty
  return Math.abs(rawQty)
}

/**
 * Classifies batch expiry relative to todayISO (YYYY-MM-DD).
 * Batches expiring within 60 days are flagged as 'expiring_soon'.
 */
export function getExpiryStatus(
  expiry: string | null | undefined,
  todayISO: string,
): ExpiryStatus {
  if (!expiry) return 'none'
  const expDate = new Date(`${expiry}T00:00:00Z`)
  const todayDate = new Date(`${todayISO}T00:00:00Z`)
  if (Number.isNaN(expDate.getTime()) || Number.isNaN(todayDate.getTime())) {
    return 'none'
  }
  const diffDays = Math.floor((expDate.getTime() - todayDate.getTime()) / 86_400_000)
  if (diffDays < 0) return 'expired'
  if (diffDays <= 60) return 'expiring_soon'
  return 'ok'
}

export function buildPharmaBalancesCsv(rows: PharmaBalanceRow[]) {
  return rows.map(r => ({
    Warehouse: r.warehouse,
    'Product Name': r.product_name,
    Expiry: r.expiry ?? '',
    Stock: r.stock,
    'Last Movement': r.last_entry_date ?? '',
  }))
}

export function buildPharmaLedgerCsv(rows: PharmaEntryRow[]) {
  return rows.map(r => ({
    Date: r.entry_date,
    Warehouse: r.warehouse,
    Operation: r.operation,
    'Product Name': r.product_name,
    Expiry: r.expiry ?? '',
    'Qty Delta': r.quantity_delta,
    'Unit Price': r.unit_price ?? '',
    Amount: r.amount ?? '',
    Patient: r.patient_name ?? '',
    'Reason for Return': r.reason_for_return ?? '',
  }))
}
