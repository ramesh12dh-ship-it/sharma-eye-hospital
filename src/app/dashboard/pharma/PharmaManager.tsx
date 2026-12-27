'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Papa from 'papaparse'
import { Plus, Download, X, Search } from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { WAREHOUSES, type Warehouse } from '@/utils/warehouses'
import { formatDate } from '@/utils/date'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select } from '@/components/ui/Input'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { TableShell, TableScroll, Table, Thead, Th, Tr, Td, TableEmpty } from '@/components/ui/Table'
import { toast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import {
  PHARMA_OPERATIONS,
  PRESET_MEDICINES,
  buildPharmaBalancesCsv,
  buildPharmaLedgerCsv,
  computePharmaQuantityDelta,
  getExpiryStatus,
  type PharmaBalanceRow,
  type PharmaEntryRow,
  type PharmaOperation,
} from './pharmaUtils'

type Tab = 'balances' | 'ledger'
type BalancePreset = 'all' | 'low' | 'expiring' | 'expired'

function localTodayISO() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function triggerCsvDownload(rows: Record<string, unknown>[], filename: string) {
  const blob = new Blob([Papa.unparse(rows)], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.setAttribute('download', filename)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}

export default function PharmaManager({
  initialBalances,
  initialEntries,
  canWrite,
  userId,
}: {
  initialBalances: PharmaBalanceRow[]
  initialEntries: PharmaEntryRow[]
  canWrite: boolean
  userId: string
}) {
  const router = useRouter()
  const supabase = createClient()
  const todayISO = useMemo(() => localTodayISO(), [])

  const [balances, setBalances] = useState<PharmaBalanceRow[]>(initialBalances)
  const [entries, setEntries] = useState<PharmaEntryRow[]>(initialEntries)
  const [activeTab, setActiveTab] = useState<Tab>('balances')
  const [warehouseFilter, setWarehouseFilter] = useState<'All' | Warehouse>('All')
  const [preset, setPreset] = useState<BalancePreset>('all')
  const [searchQuery, setSearchQuery] = useState('')

  const [isAdding, setIsAdding] = useState(false)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [warehouse, setWarehouse] = useState<Warehouse>('Manal')
  const [operation, setOperation] = useState<PharmaOperation>('Inward')
  const [productName, setProductName] = useState('')
  const [expiry, setExpiry] = useState('')
  const [quantity, setQuantity] = useState('')
  const [unitPrice, setUnitPrice] = useState('')
  const [amount, setAmount] = useState('')
  const [entryDate, setEntryDate] = useState(todayISO)
  const [patientName, setPatientName] = useState('')
  const [reasonForReturn, setReasonForReturn] = useState('')

  const medicineSuggestions = useMemo(() => {
    const names = new Set<string>(PRESET_MEDICINES)
    for (const b of balances) {
      if (b.product_name) names.add(b.product_name.trim())
    }
    return Array.from(names).sort((a, b) => a.localeCompare(b))
  }, [balances])

  const filteredBalances = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return balances.filter(b => {
      if (warehouseFilter !== 'All' && b.warehouse !== warehouseFilter) return false
      if (q && !b.product_name.toLowerCase().includes(q)) return false
      const expStatus = getExpiryStatus(b.expiry, todayISO)
      if (preset === 'low' && !(b.stock > 0 && b.stock <= 5)) return false
      if (preset === 'expiring' && expStatus !== 'expiring_soon') return false
      if (preset === 'expired' && expStatus !== 'expired') return false
      return true
    })
  }, [balances, warehouseFilter, searchQuery, preset, todayISO])

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return entries.filter(e => {
      if (warehouseFilter !== 'All' && e.warehouse !== warehouseFilter) return false
      if (q) {
        const hay = [e.product_name, e.patient_name, e.operation, e.reason_for_return]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [entries, warehouseFilter, searchQuery])

  const syncComputedAmount = (nextQty: string, nextUnitPrice: string) => {
    const q = parseInt(nextQty, 10)
    const p = parseFloat(nextUnitPrice)
    if (!Number.isNaN(q) && q !== 0 && !Number.isNaN(p) && p >= 0) {
      setAmount(String(Math.round(Math.abs(q) * p * 100) / 100))
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const trimmedName = productName.trim()
    if (!trimmedName) {
      toast.error('Product name is required')
      return
    }
    const delta = computePharmaQuantityDelta(operation, Number(quantity))
    if (delta === null) {
      toast.error('Enter a non-zero whole number for quantity')
      return
    }

    const parsedUnitPrice = unitPrice.trim() ? Number(unitPrice) : null
    const parsedAmount = amount.trim() ? Number(amount) : null
    if ((parsedUnitPrice !== null && parsedUnitPrice < 0) || (parsedAmount !== null && parsedAmount < 0)) {
      toast.error('Prices and amounts cannot be negative')
      return
    }

    setIsSubmitting(true)
    const { data, error } = await supabase
      .from('pharma_stock_entries')
      .insert({
        warehouse,
        operation,
        product_name: trimmedName,
        expiry: expiry || null,
        quantity_delta: delta,
        unit_price: parsedUnitPrice,
        amount: parsedAmount,
        reason_for_return: operation === 'Return' ? reasonForReturn.trim() || null : null,
        patient_name: operation === 'Return' ? patientName.trim() || null : null,
        entry_date: entryDate || todayISO,
        recorded_by: userId,
      })
      .select(
        'entry_id, warehouse, operation, product_name, expiry, quantity_delta, unit_price, amount, reason_for_return, patient_name, opd_visit_id, entry_date, created_at',
      )
      .single()

    if (error || !data) {
      toast.error('Could not record stock entry', error?.message ?? 'Unknown error')
      setIsSubmitting(false)
      return
    }

    const saved = data as PharmaEntryRow
    setEntries(prev => [saved, ...prev])
    setBalances(prev => {
      const idx = prev.findIndex(
        b =>
          b.warehouse === saved.warehouse &&
          b.product_name === saved.product_name &&
          (b.expiry ?? null) === (saved.expiry ?? null),
      )
      if (idx === -1) {
        return [
          {
            warehouse: saved.warehouse,
            product_name: saved.product_name,
            expiry: saved.expiry,
            stock: saved.quantity_delta,
            last_entry_date: saved.entry_date,
          },
          ...prev,
        ]
      }
      return prev.map((b, i) =>
        i === idx
          ? {
              ...b,
              stock: b.stock + saved.quantity_delta,
              last_entry_date: saved.entry_date,
            }
          : b,
      )
    })

    toast.success(`${operation} recorded for ${trimmedName}`)
    setProductName('')
    setExpiry('')
    setQuantity('')
    setUnitPrice('')
    setAmount('')
    setPatientName('')
    setReasonForReturn('')
    setIsAdding(false)
    setIsSubmitting(false)
    router.refresh()
  }

  const handleExport = () => {
    if (activeTab === 'balances') {
      if (filteredBalances.length === 0) {
        toast.error('No balance rows to export')
        return
      }
      triggerCsvDownload(buildPharmaBalancesCsv(filteredBalances), `pharma_stock_${todayISO}.csv`)
    } else {
      if (filteredEntries.length === 0) {
        toast.error('No ledger entries to export')
        return
      }
      triggerCsvDownload(buildPharmaLedgerCsv(filteredEntries), `pharma_ledger_${todayISO}.csv`)
    }
  }

  return (
    <div className="space-y-5">
      {/* Top action & tab bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-hairline bg-ink-50 p-0.5" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'balances'}
            onClick={() => setActiveTab('balances')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors',
              activeTab === 'balances'
                ? 'bg-white text-brand-700 shadow-xs'
                : 'text-ink-600 hover:text-ink-900',
            )}
          >
            Stock balances ({balances.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ledger'}
            onClick={() => setActiveTab('ledger')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors',
              activeTab === 'ledger'
                ? 'bg-white text-brand-700 shadow-xs'
                : 'text-ink-600 hover:text-ink-900',
            )}
          >
            Movement ledger ({entries.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canWrite && (
            <Button size="sm" onClick={() => setIsAdding(v => !v)}>
              {isAdding ? <X size={14} /> : <Plus size={14} />}
              {isAdding ? 'Cancel' : 'Record stock movement'}
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={handleExport}>
            <Download size={14} /> Export CSV
          </Button>
        </div>
      </div>

      {/* Inward / Return / Adjustment Form */}
      {isAdding && canWrite && (
        <Card>
          <CardHeader>
            <CardTitle>Record Pharma Stock Movement</CardTitle>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-warehouse">Warehouse *</Label>
                  <Select
                    id="pharma-warehouse"
                    value={warehouse}
                    onChange={e => setWarehouse(e.target.value as Warehouse)}
                  >
                    {WAREHOUSES.map(w => (
                      <option key={w} value={w}>{w}</option>
                    ))}
                  </Select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-operation">Operation *</Label>
                  <Select
                    id="pharma-operation"
                    value={operation}
                    onChange={e => setOperation(e.target.value as PharmaOperation)}
                  >
                    {PHARMA_OPERATIONS.map(op => (
                      <option key={op} value={op}>{op}</option>
                    ))}
                  </Select>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-product">Product Name *</Label>
                  <Input
                    id="pharma-product"
                    list="pharma-medicine-suggestions"
                    required
                    value={productName}
                    onChange={e => setProductName(e.target.value)}
                    placeholder="Type or pick medicine…"
                  />
                  <datalist id="pharma-medicine-suggestions">
                    {medicineSuggestions.map(name => (
                      <option key={name} value={name} />
                    ))}
                  </datalist>
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-qty">
                    {operation === 'Adjustment' ? 'Quantity Delta (+/-) *' : 'Quantity *'}
                  </Label>
                  <Input
                    id="pharma-qty"
                    type="number"
                    required
                    value={quantity}
                    onChange={e => {
                      setQuantity(e.target.value)
                      syncComputedAmount(e.target.value, unitPrice)
                    }}
                    placeholder={operation === 'Adjustment' ? 'e.g. -2 or 5' : 'e.g. 20'}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-expiry">Expiry Date</Label>
                  <Input
                    id="pharma-expiry"
                    type="date"
                    value={expiry}
                    onChange={e => setExpiry(e.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-entry-date">Entry Date</Label>
                  <Input
                    id="pharma-entry-date"
                    type="date"
                    value={entryDate}
                    onChange={e => setEntryDate(e.target.value)}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-unit-price">Unit Price (₹)</Label>
                  <Input
                    id="pharma-unit-price"
                    type="number"
                    min={0}
                    step="0.01"
                    value={unitPrice}
                    onChange={e => {
                      setUnitPrice(e.target.value)
                      syncComputedAmount(quantity, e.target.value)
                    }}
                    placeholder="Optional"
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="pharma-amount">Total Amount (₹)</Label>
                  <Input
                    id="pharma-amount"
                    type="number"
                    min={0}
                    step="0.01"
                    value={amount}
                    onChange={e => setAmount(e.target.value)}
                    placeholder="Optional"
                  />
                </div>

                {operation === 'Return' && (
                  <>
                    <div className="flex flex-col gap-1.5">
                      <Label htmlFor="pharma-patient">Patient Name</Label>
                      <Input
                        id="pharma-patient"
                        value={patientName}
                        onChange={e => setPatientName(e.target.value)}
                        placeholder="Returning patient"
                      />
                    </div>
                    <div className="flex flex-col gap-1.5 md:col-span-2">
                      <Label htmlFor="pharma-reason">Reason for Return</Label>
                      <Input
                        id="pharma-reason"
                        value={reasonForReturn}
                        onChange={e => setReasonForReturn(e.target.value)}
                        placeholder="e.g. Changed prescription, unused sealed bottle"
                      />
                    </div>
                  </>
                )}
              </div>

              <div className="flex justify-end">
                <Button type="submit" disabled={isSubmitting}>
                  {isSubmitting ? 'Saving…' : `Save ${operation}`}
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {/* Search & Filter Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 max-w-sm">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
          <Input
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Search medicine, patient, reason…"
            className="pl-9"
          />
        </div>

        <div className="inline-flex rounded-lg border border-hairline bg-ink-50 p-0.5">
          {(['All', ...WAREHOUSES] as const).map(w => (
            <button
              key={w}
              type="button"
              onClick={() => setWarehouseFilter(w)}
              className={cn(
                'rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors',
                warehouseFilter === w
                  ? 'bg-white text-brand-700 shadow-xs'
                  : 'text-ink-600 hover:text-ink-900',
              )}
            >
              {w}
            </button>
          ))}
        </div>

        {activeTab === 'balances' && (
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', 'All batches'],
                ['low', 'Low stock (≤5)'],
                ['expiring', 'Expiring ≤60d'],
                ['expired', 'Expired'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPreset(key)}
                className={cn(
                  'rounded-full border px-3 py-1 text-[12px] font-medium transition-colors',
                  preset === key
                    ? 'border-brand-300 bg-brand-50 text-brand-700'
                    : 'border-hairline bg-white text-ink-600 hover:bg-ink-50',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Balances Table */}
      {activeTab === 'balances' ? (
        <TableShell>
          <TableScroll>
            <Table minWidth={720}>
              <Thead>
                <tr>
                  <Th>Medicine</Th>
                  <Th>Warehouse</Th>
                  <Th>Expiry</Th>
                  <Th className="text-right">Stock</Th>
                  <Th>Last movement</Th>
                </tr>
              </Thead>
              <tbody>
                {filteredBalances.map(row => {
                  const expStatus = getExpiryStatus(row.expiry, todayISO)
                  return (
                    <Tr key={`${row.warehouse}:${row.product_name}:${row.expiry ?? 'none'}`}>
                      <Td className="font-medium text-ink-900">{row.product_name}</Td>
                      <Td>
                        <Badge tone={row.warehouse === 'Manal' ? 'brand' : 'neutral'}>
                          {row.warehouse}
                        </Badge>
                      </Td>
                      <Td>
                        {row.expiry ? (
                          <div className="flex items-center gap-2">
                            <span className="tabular text-ink-700">{formatDate(row.expiry)}</span>
                            {expStatus === 'expired' && <Badge tone="danger">Expired</Badge>}
                            {expStatus === 'expiring_soon' && <Badge tone="warn">Expiring soon</Badge>}
                          </div>
                        ) : (
                          <span className="text-ink-400">—</span>
                        )}
                      </Td>
                      <Td className="text-right tabular">
                        {row.stock <= 0 ? (
                          <Badge tone="danger">{row.stock}</Badge>
                        ) : row.stock <= 5 ? (
                          <Badge tone="warn">{row.stock}</Badge>
                        ) : (
                          <span className="font-semibold text-ink-900">{row.stock}</span>
                        )}
                      </Td>
                      <Td className="text-ink-500">
                        {row.last_entry_date ? formatDate(row.last_entry_date) : '—'}
                      </Td>
                    </Tr>
                  )
                })}
                {filteredBalances.length === 0 && (
                  <TableEmpty colSpan={5} message="No pharmacy batches match your filters." />
                )}
              </tbody>
            </Table>
          </TableScroll>
        </TableShell>
      ) : (
        <TableShell>
          <TableScroll>
            <Table minWidth={960}>
              <Thead>
                <tr>
                  <Th>Date</Th>
                  <Th>Warehouse</Th>
                  <Th>Operation</Th>
                  <Th>Medicine</Th>
                  <Th>Expiry</Th>
                  <Th className="text-right">Qty</Th>
                  <Th className="text-right">Amount</Th>
                  <Th>Notes / Patient</Th>
                </tr>
              </Thead>
              <tbody>
                {filteredEntries.map(entry => (
                  <Tr key={entry.entry_id}>
                    <Td className="whitespace-nowrap text-ink-600">{formatDate(entry.entry_date)}</Td>
                    <Td>
                      <Badge tone={entry.warehouse === 'Manal' ? 'brand' : 'neutral'}>
                        {entry.warehouse}
                      </Badge>
                    </Td>
                    <Td>
                      <Badge
                        tone={
                          entry.operation === 'Inward'
                            ? 'success'
                            : entry.operation === 'Return'
                              ? 'brand'
                              : entry.operation === 'Auto-Deduct'
                                ? 'warn'
                                : 'neutral'
                        }
                      >
                        {entry.operation}
                      </Badge>
                    </Td>
                    <Td className="font-medium text-ink-900">{entry.product_name}</Td>
                    <Td className="text-ink-600">{entry.expiry ? formatDate(entry.expiry) : '—'}</Td>
                    <Td className="text-right font-semibold tabular">
                      <span className={entry.quantity_delta > 0 ? 'text-accent-700' : 'text-coral-700'}>
                        {entry.quantity_delta > 0 ? `+${entry.quantity_delta}` : entry.quantity_delta}
                      </span>
                    </Td>
                    <Td className="text-right tabular text-ink-700">
                      {entry.amount !== null ? `₹${Number(entry.amount).toLocaleString('en-IN')}` : '—'}
                    </Td>
                    <Td className="max-w-[260px] truncate text-ink-500">
                      {[entry.patient_name, entry.reason_for_return].filter(Boolean).join(' · ') || '—'}
                    </Td>
                  </Tr>
                ))}
                {filteredEntries.length === 0 && (
                  <TableEmpty colSpan={8} message="No stock movements recorded yet." />
                )}
              </tbody>
            </Table>
          </TableScroll>
        </TableShell>
      )}
    </div>
  )
}
