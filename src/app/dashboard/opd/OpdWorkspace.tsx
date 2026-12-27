'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Plus, Trash2, Printer, Search, UserCheck, CheckCircle2, FileText,
} from 'lucide-react'
import { createClient } from '@/utils/supabase/client'
import { WAREHOUSES, type Warehouse } from '@/utils/warehouses'
import { formatDate, formatDateTime } from '@/utils/date'
import { Button } from '@/components/ui/Button'
import { Input, Label, Select, Textarea } from '@/components/ui/Input'
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/Card'
import { Badge } from '@/components/ui/Badge'
import { TableShell, TableScroll, Table, Thead, Th, Tr, Td, TableEmpty } from '@/components/ui/Table'
import { toast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { PRESET_MEDICINES, type PharmaBalanceRow } from '../pharma/pharmaUtils'
import {
  EYE_OPTIONS,
  GENDERS,
  OT_PROCEDURES,
  buildOpdRpcPayload,
  calculateOpdTotals,
  type Gender,
  type OpdMedicineLine,
  type OpdOpticalLine,
  type OpdVisitRecord,
} from './opdUtils'
import type { OpdOpticalProduct, OpdPatientOption } from './page'

type WorkspaceTab = 'entry' | 'history'
type HistoryPreset = 'all' | 'ot' | 'followup'

function makeLineId() {
  return typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID()
    : Math.random().toString(36).slice(2)
}

export default function OpdWorkspace({
  initialVisits,
  pharmaBalances,
  opticalProducts,
  patients,
  canSubmit,
}: {
  initialVisits: OpdVisitRecord[]
  pharmaBalances: PharmaBalanceRow[]
  opticalProducts: OpdOpticalProduct[]
  patients: OpdPatientOption[]
  canSubmit: boolean
}) {
  const router = useRouter()
  const supabase = createClient()

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(canSubmit ? 'entry' : 'history')
  const [warehouse, setWarehouse] = useState<Warehouse>('Manal')

  // Patient state
  const [patientLookup, setPatientLookup] = useState('')
  const [matchedPatientId, setMatchedPatientId] = useState<string | null>(null)
  const [patientName, setPatientName] = useState('')
  const [patientMobile, setPatientMobile] = useState('')
  const [patientAge, setPatientAge] = useState<number | ''>('')
  const [patientGender, setPatientGender] = useState<Gender | ''>('Male')
  const [patientAddress, setPatientAddress] = useState('')

  // Clinical & Billing state
  const [diagnosis, setDiagnosis] = useState('')
  const [consultationFee, setConsultationFee] = useState<number | ''>(200)
  const [medicines, setMedicines] = useState<OpdMedicineLine[]>([])
  const [opticals, setOpticals] = useState<OpdOpticalLine[]>([])

  // Follow-up & OT state
  const [followupRequired, setFollowupRequired] = useState(false)
  const [followupDate, setFollowupDate] = useState('')
  const [otRequired, setOtRequired] = useState(false)
  const [otProcedure, setOtProcedure] = useState('')
  const [whichEye, setWhichEye] = useState<string>('Right Eye')
  const [otBilling, setOtBilling] = useState<number | ''>('')
  const [nextOfKinName, setNextOfKinName] = useState('')
  const [nextOfKinMobile, setNextOfKinMobile] = useState('')
  const [paymentMode, setPaymentMode] = useState<'Cash' | 'UPI'>('Cash')

  const [isSubmitting, setIsSubmitting] = useState(false)
  const [lastVisitId, setLastVisitId] = useState<string | null>(null)

  // History filters
  const [historySearch, setHistorySearch] = useState('')
  const [historyWarehouse, setHistoryWarehouse] = useState<'All' | Warehouse>('All')
  const [historyPreset, setHistoryPreset] = useState<HistoryPreset>('all')

  const matchingPatients = useMemo(() => {
    const q = patientLookup.trim().toLowerCase()
    if (!q) return []
    return patients
      .filter(p => p.name.toLowerCase().includes(q) || p.phone.includes(q))
      .slice(0, 6)
  }, [patients, patientLookup])

  const warehouseMedicines = useMemo(
    () => pharmaBalances.filter(b => b.warehouse === warehouse),
    [pharmaBalances, warehouse],
  )

  const warehouseOpticals = useMemo(
    () => opticalProducts.filter(p => p.warehouse === warehouse),
    [opticalProducts, warehouse],
  )

  const totals = useMemo(
    () =>
      calculateOpdTotals({
        consultationFee,
        medicines,
        opticals,
        otRequired,
        otBilling,
      }),
    [consultationFee, medicines, opticals, otRequired, otBilling],
  )

  const filteredVisits = useMemo(() => {
    const q = historySearch.trim().toLowerCase()
    return initialVisits.filter(v => {
      if (historyWarehouse !== 'All' && v.warehouse !== historyWarehouse) return false
      if (historyPreset === 'ot' && !v.ot_required) return false
      if (historyPreset === 'followup' && !v.followup_required) return false
      if (q) {
        const hay = [
          v.patients?.name,
          v.patients?.phone,
          v.diagnosis,
          v.ot_procedure,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [initialVisits, historySearch, historyWarehouse, historyPreset])

  const handleSelectExistingPatient = (p: OpdPatientOption) => {
    setMatchedPatientId(p.patient_id)
    setPatientName(p.name)
    setPatientMobile(p.phone)
    setPatientAge(p.age ?? '')
    setPatientGender((p.gender as Gender) || '')
    setPatientAddress(p.address ?? '')
    setPatientLookup('')
  }

  const resetForm = () => {
    setMatchedPatientId(null)
    setPatientLookup('')
    setPatientName('')
    setPatientMobile('')
    setPatientAge('')
    setPatientGender('Male')
    setPatientAddress('')
    setDiagnosis('')
    setConsultationFee(200)
    setMedicines([])
    setOpticals([])
    setFollowupRequired(false)
    setFollowupDate('')
    setOtRequired(false)
    setOtProcedure('')
    setWhichEye('Right Eye')
    setOtBilling('')
    setNextOfKinName('')
    setNextOfKinMobile('')
    setPaymentMode('Cash')
  }

  const addMedicineLine = () => {
    setMedicines(prev => [
      ...prev,
      {
        id: makeLineId(),
        mode: warehouseMedicines.length > 0 ? 'catalog' : 'custom',
        name: '',
        qty: 1,
        expiry: '',
        unitPrice: '',
        lineTotal: '',
      },
    ])
  }

  const updateMedicineLine = (id: string, patch: Partial<OpdMedicineLine>) => {
    setMedicines(prev =>
      prev.map(line => {
        if (line.id !== id) return line
        const updated = { ...line, ...patch }
        if (
          ('qty' in patch || 'unitPrice' in patch) &&
          !('lineTotal' in patch) &&
          updated.unitPrice !== '' &&
          updated.qty !== ''
        ) {
          updated.lineTotal =
            Math.round(Number(updated.qty) * Number(updated.unitPrice) * 100) / 100
        }
        return updated
      }),
    )
  }

  const addOpticalLine = () => {
    setOpticals(prev => [
      ...prev,
      { id: makeLineId(), product_code: '', qty: 1, saleAmount: '', taxRate: 5 },
    ])
  }

  const updateOpticalLine = (id: string, patch: Partial<OpdOpticalLine>) => {
    setOpticals(prev =>
      prev.map(line => {
        if (line.id !== id) return line
        const updated = { ...line, ...patch }
        if (('product_code' in patch || 'qty' in patch) && !('saleAmount' in patch)) {
          const prod = warehouseOpticals.find(p => p.product_code === updated.product_code)
          if (prod?.mrp != null && updated.qty !== '') {
            updated.saleAmount = Math.round(prod.mrp * Number(updated.qty) * 100) / 100
          }
        }
        return updated
      }),
    )
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const built = buildOpdRpcPayload({
      warehouse,
      patient: {
        name: patientName,
        phone: patientMobile,
        age: patientAge,
        gender: patientGender,
        address: patientAddress,
      },
      diagnosis,
      consultationFee,
      followupRequired,
      followupDate,
      otRequired,
      otProcedure,
      whichEye,
      otBilling,
      nextOfKinName,
      nextOfKinMobile,
      paymentMode,
      medicines,
      opticals,
    })

    if (!built.ok) {
      toast.error(built.error)
      return
    }

    setIsSubmitting(true)
    const { data: visitId, error } = await supabase.rpc('submit_opd_visit', {
      payload: built.payload,
    })

    if (error || !visitId) {
      toast.error('Could not save OPD visit', error?.message ?? 'Unknown error')
      setIsSubmitting(false)
      return
    }

    setLastVisitId(visitId as string)
    toast.success('OPD visit saved & stock updated')
    resetForm()
    setIsSubmitting(false)
    router.refresh()
  }

  return (
    <div className="space-y-6">
      {/* Top tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-hairline bg-ink-50 p-0.5" role="tablist">
          {canSubmit && (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'entry'}
              onClick={() => setActiveTab('entry')}
              className={cn(
                'rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors',
                activeTab === 'entry'
                  ? 'bg-white text-brand-700 shadow-xs'
                  : 'text-ink-600 hover:text-ink-900',
              )}
            >
              New OPD entry
            </button>
          )}
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'history'}
            onClick={() => setActiveTab('history')}
            className={cn(
              'rounded-md px-3.5 py-1.5 text-[13px] font-medium transition-colors',
              activeTab === 'history'
                ? 'bg-white text-brand-700 shadow-xs'
                : 'text-ink-600 hover:text-ink-900',
            )}
          >
            Visit history ({initialVisits.length})
          </button>
        </div>

        {activeTab === 'entry' && (
          <div className="inline-flex items-center gap-2">
            <span className="text-[12.5px] font-medium text-ink-500">Branch:</span>
            <div className="inline-flex rounded-lg border border-hairline bg-ink-50 p-0.5">
              {WAREHOUSES.map(w => (
                <button
                  key={w}
                  type="button"
                  onClick={() => {
                    setWarehouse(w)
                    setOpticals([])
                  }}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors',
                    warehouse === w
                      ? 'bg-white text-brand-700 shadow-xs'
                      : 'text-ink-600 hover:text-ink-900',
                  )}
                >
                  {w}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Last saved banner */}
      {lastVisitId && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-[13px] text-accent-700">
          <div className="flex items-center gap-2 font-medium">
            <CheckCircle2 size={16} />
            OPD visit recorded and inventory updated.
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`/opd-summary/${lastVisitId}`}
              target="_blank"
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-[12.5px] font-semibold text-white hover:bg-brand-700"
            >
              <Printer size={14} /> Print OPD Summary
            </a>
            <button
              type="button"
              onClick={() => setLastVisitId(null)}
              className="rounded-md px-2 py-1 text-[12px] text-accent-700 hover:bg-accent-100"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {activeTab === 'entry' && canSubmit ? (
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Patient Demographics */}
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Patient Details</CardTitle>
                {matchedPatientId && (
                  <Badge tone="success">
                    <UserCheck size={12} /> Existing patient matched
                  </Badge>
                )}
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="relative max-w-md">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
                <Input
                  value={patientLookup}
                  onChange={e => setPatientLookup(e.target.value)}
                  placeholder="Lookup existing patient by mobile or name…"
                  className="pl-9"
                />
                {matchingPatients.length > 0 && (
                  <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-hairline bg-white shadow-[var(--shadow-lift)]">
                    {matchingPatients.map(p => (
                      <button
                        type="button"
                        key={p.patient_id}
                        onClick={() => handleSelectExistingPatient(p)}
                        className="flex w-full items-center justify-between border-b border-hairline px-3 py-2 text-left last:border-0 hover:bg-brand-50/60"
                      >
                        <span className="text-[13px] font-medium text-ink-900">{p.name}</span>
                        <span className="text-[12px] tabular text-ink-500">{p.phone}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
                <div className="flex flex-col gap-1.5 lg:col-span-2">
                  <Label htmlFor="opd-patient-name">Patient Name *</Label>
                  <Input
                    id="opd-patient-name"
                    required
                    value={patientName}
                    onChange={e => setPatientName(e.target.value)}
                    placeholder="Full name"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="opd-patient-mobile">Mobile Number *</Label>
                  <Input
                    id="opd-patient-mobile"
                    type="tel"
                    required
                    value={patientMobile}
                    onChange={e => {
                      setPatientMobile(e.target.value)
                      setMatchedPatientId(null)
                    }}
                    placeholder="10-digit mobile"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-patient-age">Age</Label>
                    <Input
                      id="opd-patient-age"
                      type="number"
                      min={0}
                      max={120}
                      value={patientAge}
                      onChange={e =>
                        setPatientAge(e.target.value === '' ? '' : parseInt(e.target.value, 10))
                      }
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-patient-gender">Gender</Label>
                    <Select
                      id="opd-patient-gender"
                      value={patientGender}
                      onChange={e => setPatientGender(e.target.value as Gender | '')}
                    >
                      <option value="">Select</option>
                      {GENDERS.map(g => (
                        <option key={g} value={g}>{g}</option>
                      ))}
                    </Select>
                  </div>
                </div>
                <div className="flex flex-col gap-1.5 md:col-span-2">
                  <Label htmlFor="opd-patient-address">Address / Village</Label>
                  <Input
                    id="opd-patient-address"
                    value={patientAddress}
                    onChange={e => setPatientAddress(e.target.value)}
                    placeholder="Village / Town"
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="opd-consultation-fee">Consultation Fee (₹)</Label>
                  <Input
                    id="opd-consultation-fee"
                    type="number"
                    min={0}
                    step="0.01"
                    value={consultationFee}
                    onChange={e =>
                      setConsultationFee(e.target.value === '' ? '' : Number(e.target.value))
                    }
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="opd-payment-mode">Payment Mode</Label>
                  <Select
                    id="opd-payment-mode"
                    value={paymentMode}
                    onChange={e => setPaymentMode(e.target.value as 'Cash' | 'UPI')}
                  >
                    <option value="Cash">Cash</option>
                    <option value="UPI">UPI</option>
                  </Select>
                </div>
                <div className="flex flex-col gap-1.5 md:col-span-2 lg:col-span-4">
                  <Label htmlFor="opd-diagnosis">Diagnosis / Notes</Label>
                  <Textarea
                    id="opd-diagnosis"
                    rows={2}
                    value={diagnosis}
                    onChange={e => setDiagnosis(e.target.value)}
                    placeholder="e.g. Conj B/E, CAT OD, refraction notes…"
                  />
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Medicines */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Medicines ({warehouse} Pharma)</CardTitle>
                <Button type="button" variant="secondary" size="sm" onClick={addMedicineLine}>
                  <Plus size={14} /> Add Medicine
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {medicines.length === 0 ? (
                <p className="text-[13px] text-ink-500">
                  No medicines added for this visit. Click &ldquo;Add Medicine&rdquo; to dispense.
                </p>
              ) : (
                <div className="space-y-3">
                  {medicines.map((line, idx) => (
                    <div
                      key={line.id}
                      className="grid grid-cols-1 gap-3 rounded-xl border border-hairline bg-ink-50/40 p-3 md:grid-cols-12 md:items-end"
                    >
                      <div className="flex flex-col gap-1.5 md:col-span-4">
                        <div className="flex items-center justify-between">
                          <Label>Medicine #{idx + 1}</Label>
                          {warehouseMedicines.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                updateMedicineLine(line.id, {
                                  mode: line.mode === 'catalog' ? 'custom' : 'catalog',
                                  name: '',
                                  expiry: '',
                                })
                              }
                              className="text-[11.5px] font-medium text-brand-600 hover:underline"
                            >
                              {line.mode === 'catalog' ? 'Enter custom' : 'Pick from stock'}
                            </button>
                          )}
                        </div>
                        {line.mode === 'catalog' && warehouseMedicines.length > 0 ? (
                          <Select
                            value={line.name ? `${line.name}::${line.expiry}` : ''}
                            onChange={e => {
                              const val = e.target.value
                              if (!val) {
                                updateMedicineLine(line.id, { name: '', expiry: '' })
                                return
                              }
                              const [name, exp] = val.split('::')
                              updateMedicineLine(line.id, { name, expiry: exp ?? '' })
                            }}
                          >
                            <option value="">Select stocked batch…</option>
                            {warehouseMedicines.map(b => (
                              <option
                                key={`${b.product_name}::${b.expiry ?? ''}`}
                                value={`${b.product_name}::${b.expiry ?? ''}`}
                              >
                                {b.product_name} · {b.expiry ? `Exp ${b.expiry}` : 'No exp'} · {b.stock} left
                              </option>
                            ))}
                          </Select>
                        ) : (
                          <>
                            <Input
                              list="opd-medicine-presets"
                              value={line.name}
                              onChange={e => updateMedicineLine(line.id, { name: e.target.value })}
                              placeholder="Medicine name"
                            />
                            <datalist id="opd-medicine-presets">
                              {PRESET_MEDICINES.map(m => (
                                <option key={m} value={m} />
                              ))}
                            </datalist>
                          </>
                        )}
                      </div>

                      <div className="flex flex-col gap-1.5 md:col-span-2">
                        <Label>Qty</Label>
                        <Input
                          type="number"
                          min={1}
                          value={line.qty}
                          onChange={e =>
                            updateMedicineLine(line.id, {
                              qty: e.target.value === '' ? '' : parseInt(e.target.value, 10),
                            })
                          }
                        />
                      </div>

                      <div className="flex flex-col gap-1.5 md:col-span-2">
                        <Label>Expiry</Label>
                        <Input
                          type="date"
                          value={line.expiry}
                          onChange={e => updateMedicineLine(line.id, { expiry: e.target.value })}
                        />
                      </div>

                      <div className="flex flex-col gap-1.5 md:col-span-2">
                        <Label>Unit Price (₹)</Label>
                        <Input
                          type="number"
                          min={0}
                          step="0.01"
                          value={line.unitPrice}
                          onChange={e =>
                            updateMedicineLine(line.id, {
                              unitPrice: e.target.value === '' ? '' : Number(e.target.value),
                            })
                          }
                          placeholder="0"
                        />
                      </div>

                      <div className="flex items-end gap-2 md:col-span-2">
                        <div className="flex flex-1 flex-col gap-1.5">
                          <Label>Line Total (₹)</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.lineTotal}
                            onChange={e =>
                              updateMedicineLine(line.id, {
                                lineTotal: e.target.value === '' ? '' : Number(e.target.value),
                              })
                            }
                            placeholder="0"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setMedicines(prev => prev.filter(m => m.id !== line.id))}
                          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-hairline bg-white text-coral-600 hover:bg-coral-50"
                          aria-label="Remove medicine"
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Spectacles / Opticals */}
          <Card>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle>Spectacles ({warehouse} Optical Stock)</CardTitle>
                <Button type="button" variant="secondary" size="sm" onClick={addOpticalLine}>
                  <Plus size={14} /> Add Spectacle
                </Button>
              </div>
            </CardHeader>
            <CardContent className="space-y-3">
              {opticals.length === 0 ? (
                <p className="text-[13px] text-ink-500">
                  No spectacles dispensed in this OPD visit.
                </p>
              ) : (
                <div className="space-y-3">
                  {opticals.map((line, idx) => {
                    const selectedProd = warehouseOpticals.find(
                      p => p.product_code === line.product_code,
                    )
                    return (
                      <div
                        key={line.id}
                        className="grid grid-cols-1 gap-3 rounded-xl border border-hairline bg-ink-50/40 p-3 md:grid-cols-12 md:items-end"
                      >
                        <div className="flex flex-col gap-1.5 md:col-span-5">
                          <Label>Product ({warehouse}) #{idx + 1}</Label>
                          <Select
                            value={line.product_code}
                            onChange={e =>
                              updateOpticalLine(line.id, { product_code: e.target.value })
                            }
                          >
                            <option value="">Select frame / lens SKU…</option>
                            {warehouseOpticals.map(p => (
                              <option key={p.product_code} value={p.product_code}>
                                {p.product_code} · {p.brands || 'No brand'} ({p.stock} left · MRP ₹
                                {p.mrp ?? '—'})
                              </option>
                            ))}
                          </Select>
                        </div>

                        <div className="flex flex-col gap-1.5 md:col-span-2">
                          <Label>
                            Qty{selectedProd ? ` (max ${selectedProd.stock})` : ''}
                          </Label>
                          <Input
                            type="number"
                            min={1}
                            max={selectedProd?.stock}
                            value={line.qty}
                            onChange={e =>
                              updateOpticalLine(line.id, {
                                qty: e.target.value === '' ? '' : parseInt(e.target.value, 10),
                              })
                            }
                          />
                        </div>

                        <div className="flex flex-col gap-1.5 md:col-span-3">
                          <Label>Sale Amount (₹)</Label>
                          <Input
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.saleAmount}
                            onChange={e =>
                              updateOpticalLine(line.id, {
                                saleAmount: e.target.value === '' ? '' : Number(e.target.value),
                              })
                            }
                            placeholder="0"
                          />
                        </div>

                        <div className="flex items-end gap-2 md:col-span-2">
                          <div className="flex flex-1 flex-col gap-1.5">
                            <Label>Tax</Label>
                            <Select
                              value={line.taxRate}
                              onChange={e =>
                                updateOpticalLine(line.id, {
                                  taxRate: Number(e.target.value) as 5 | 12,
                                })
                              }
                            >
                              <option value={5}>5%</option>
                              <option value={12}>12%</option>
                            </Select>
                          </div>
                          <button
                            type="button"
                            onClick={() => setOpticals(prev => prev.filter(o => o.id !== line.id))}
                            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-hairline bg-white text-coral-600 hover:bg-coral-50"
                            aria-label="Remove spectacle"
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Follow-up & OT */}
          <Card>
            <CardHeader>
              <CardTitle>Follow-Up & OT Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="opd-followup">Follow-up Required?</Label>
                  <Select
                    id="opd-followup"
                    value={followupRequired ? 'Yes' : 'No'}
                    onChange={e => setFollowupRequired(e.target.value === 'Yes')}
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </Select>
                </div>

                {followupRequired && (
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-followup-date">Follow-up Date</Label>
                    <Input
                      id="opd-followup-date"
                      type="date"
                      value={followupDate}
                      onChange={e => setFollowupDate(e.target.value)}
                    />
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="opd-ot-required">OT Required?</Label>
                  <Select
                    id="opd-ot-required"
                    value={otRequired ? 'Yes' : 'No'}
                    onChange={e => setOtRequired(e.target.value === 'Yes')}
                  >
                    <option value="No">No</option>
                    <option value="Yes">Yes</option>
                  </Select>
                </div>
              </div>

              {otRequired && (
                <div className="grid grid-cols-1 gap-4 rounded-xl border border-brand-200 bg-brand-50/40 p-4 md:grid-cols-2 lg:grid-cols-3">
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-ot-procedure">OT Procedure</Label>
                    <Select
                      id="opd-ot-procedure"
                      value={otProcedure}
                      onChange={e => setOtProcedure(e.target.value)}
                    >
                      <option value="">Select procedure…</option>
                      {OT_PROCEDURES.map(proc => (
                        <option key={proc} value={proc}>{proc}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-which-eye">Which Eye?</Label>
                    <Select
                      id="opd-which-eye"
                      value={whichEye}
                      onChange={e => setWhichEye(e.target.value)}
                    >
                      {EYE_OPTIONS.map(eye => (
                        <option key={eye} value={eye}>{eye}</option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-ot-billing">OT Billing (₹)</Label>
                    <Input
                      id="opd-ot-billing"
                      type="number"
                      min={0}
                      step="0.01"
                      value={otBilling}
                      onChange={e =>
                        setOtBilling(e.target.value === '' ? '' : Number(e.target.value))
                      }
                      placeholder="0"
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-kin-name">Next of Kin Name</Label>
                    <Input
                      id="opd-kin-name"
                      value={nextOfKinName}
                      onChange={e => setNextOfKinName(e.target.value)}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <Label htmlFor="opd-kin-mobile">Next of Kin Mobile</Label>
                    <Input
                      id="opd-kin-mobile"
                      type="tel"
                      value={nextOfKinMobile}
                      onChange={e => setNextOfKinMobile(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Billing Summary & Submit */}
          <Card className="border-brand-200 bg-brand-50/40">
            <CardContent className="flex flex-wrap items-center justify-between gap-6 py-5">
              <div className="flex flex-wrap items-center gap-6 text-[13px] tabular">
                <div>
                  <div className="text-ink-500">Consultation</div>
                  <div className="font-semibold text-ink-900">
                    ₹{totals.consultationFee.toLocaleString('en-IN')}
                  </div>
                </div>
                <div>
                  <div className="text-ink-500">Medicines</div>
                  <div className="font-semibold text-ink-900">
                    ₹{totals.medicineTotal.toLocaleString('en-IN')}
                  </div>
                </div>
                <div>
                  <div className="text-ink-500">Opticals</div>
                  <div className="font-semibold text-ink-900">
                    ₹{totals.opticalTotal.toLocaleString('en-IN')}
                  </div>
                </div>
                {otRequired && (
                  <div>
                    <div className="text-ink-500">OT Billing</div>
                    <div className="font-semibold text-ink-900">
                      ₹{totals.otBilling.toLocaleString('en-IN')}
                    </div>
                  </div>
                )}
                <div className="border-l border-brand-200 pl-6">
                  <div className="text-[11.5px] font-semibold uppercase tracking-wider text-brand-700">
                    Total Billing
                  </div>
                  <div className="text-[22px] font-semibold tracking-tight text-brand-800">
                    ₹{totals.totalBilling.toLocaleString('en-IN')}
                  </div>
                </div>
              </div>

              <Button type="submit" size="lg" disabled={isSubmitting}>
                {isSubmitting ? 'Saving OPD Visit…' : 'Save OPD Visit'}
              </Button>
            </CardContent>
          </Card>
        </form>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[220px] flex-1 max-w-sm">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
              <Input
                value={historySearch}
                onChange={e => setHistorySearch(e.target.value)}
                placeholder="Search patient, mobile, diagnosis…"
                className="pl-9"
              />
            </div>

            <div className="inline-flex rounded-lg border border-hairline bg-ink-50 p-0.5">
              {(['All', ...WAREHOUSES] as const).map(w => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setHistoryWarehouse(w)}
                  className={cn(
                    'rounded-md px-3 py-1.5 text-[12.5px] font-medium transition-colors',
                    historyWarehouse === w
                      ? 'bg-white text-brand-700 shadow-xs'
                      : 'text-ink-600 hover:text-ink-900',
                  )}
                >
                  {w}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              {(
                [
                  ['all', 'All visits'],
                  ['ot', 'OT only'],
                  ['followup', 'Follow-up'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setHistoryPreset(key)}
                  className={cn(
                    'rounded-full border px-3 py-1 text-[12px] font-medium transition-colors',
                    historyPreset === key
                      ? 'border-brand-300 bg-brand-50 text-brand-700'
                      : 'border-hairline bg-white text-ink-600 hover:bg-ink-50',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <TableShell>
            <TableScroll>
              <Table minWidth={980}>
                <Thead>
                  <tr>
                    <Th>Date</Th>
                    <Th>Branch</Th>
                    <Th>Patient</Th>
                    <Th>Diagnosis</Th>
                    <Th>Items</Th>
                    <Th>Flags</Th>
                    <Th className="text-right">Total</Th>
                    <Th className="text-right">Summary</Th>
                  </tr>
                </Thead>
                <tbody>
                  {filteredVisits.map(v => (
                    <Tr key={v.visit_id}>
                      <Td className="whitespace-nowrap text-ink-600">
                        {formatDateTime(v.visit_date)}
                      </Td>
                      <Td>
                        <Badge tone={v.warehouse === 'Manal' ? 'brand' : 'neutral'}>
                          {v.warehouse}
                        </Badge>
                      </Td>
                      <Td>
                        <div className="font-medium text-ink-900">{v.patients?.name ?? '—'}</div>
                        <div className="text-[12px] tabular text-ink-500">
                          {v.patients?.phone ?? ''}
                        </div>
                      </Td>
                      <Td className="max-w-[220px] truncate text-ink-700" title={v.diagnosis ?? ''}>
                        {v.diagnosis || '—'}
                      </Td>
                      <Td className="text-[12px] text-ink-600">
                        {v.medicine_items?.length ?? 0} med · {v.optical_items?.length ?? 0} opt
                      </Td>
                      <Td>
                        <div className="flex flex-wrap gap-1">
                          {v.ot_required && (
                            <Badge tone="warn">{v.ot_procedure || 'OT'}</Badge>
                          )}
                          {v.followup_required && (
                            <Badge tone="brand">
                              F/U {v.followup_date ? formatDate(v.followup_date) : ''}
                            </Badge>
                          )}
                          {!v.ot_required && !v.followup_required && (
                            <span className="text-ink-300">—</span>
                          )}
                        </div>
                      </Td>
                      <Td className="text-right font-semibold tabular text-ink-900">
                        ₹{Number(v.total_billing).toLocaleString('en-IN')}
                      </Td>
                      <Td className="text-right">
                        <div className="flex justify-end gap-2">
                          <a
                            href={`/opd-summary/${v.visit_id}`}
                            target="_blank"
                            className="inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-600 hover:text-brand-800"
                          >
                            <Printer size={13} /> Print
                          </a>
                          {v.transaction_id && (
                            <a
                              href={`/invoice/${v.transaction_id}`}
                              target="_blank"
                              className="inline-flex items-center gap-1 text-[12.5px] font-medium text-ink-600 hover:text-ink-900"
                            >
                              <FileText size={13} /> Invoice
                            </a>
                          )}
                        </div>
                      </Td>
                    </Tr>
                  ))}
                  {filteredVisits.length === 0 && (
                    <TableEmpty colSpan={8} message="No OPD visits recorded yet." />
                  )}
                </tbody>
              </Table>
            </TableScroll>
          </TableShell>
        </div>
      )}
    </div>
  )
}
