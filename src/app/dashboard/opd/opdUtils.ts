import type { Warehouse } from '../../../utils/warehouses.ts'

export const GENDERS = ['Male', 'Female', 'Other'] as const
export type Gender = (typeof GENDERS)[number]

export const OT_PROCEDURES = [
  'Pterigium',
  'Cataract',
  'Retina',
  'Glaucoma',
  'OCT',
  'YAG Capsulotomy',
  'Sac Syringing',
  'Foreign Body Removal',
  'Other',
] as const

export const EYE_OPTIONS = [
  'Right Eye',
  'Left Eye',
  'Both Eyes',
  'Others',
] as const

export type OpdMedicineLine = {
  id: string
  mode: 'catalog' | 'custom'
  name: string
  qty: number | ''
  expiry: string
  unitPrice: number | ''
  lineTotal: number | ''
}

export type OpdOpticalLine = {
  id: string
  product_code: string
  qty: number | ''
  saleAmount: number | ''
  taxRate: 5 | 12
}

export type OpdVisitRecord = {
  visit_id: string
  patient_id: string
  warehouse: Warehouse
  visit_date: string
  diagnosis: string | null
  consultation_fee: number
  medicine_total: number
  optical_total: number
  ot_billing: number
  total_billing: number
  followup_required: boolean
  followup_date: string | null
  ot_required: boolean
  ot_procedure: string | null
  which_eye: string | null
  next_of_kin_name: string | null
  next_of_kin_mobile: string | null
  medicine_items: Array<{
    name: string
    qty: number
    expiry?: string | null
    unit_price?: number | null
    line_total?: number | null
  }>
  optical_items: Array<{
    product_code: string
    qty: number
    sale_amount: number
    tax_rate: number
  }>
  transaction_id: string | null
  patients: {
    name: string
    phone: string
    age: number | null
    gender: string | null
    address: string | null
  } | null
}

function roundMoney(value: number) {
  return Math.round(value * 100) / 100
}

export function resolveMedicineLineTotal(line: Pick<OpdMedicineLine, 'qty' | 'unitPrice' | 'lineTotal'>): number {
  if (line.lineTotal !== '' && Number.isFinite(Number(line.lineTotal))) {
    return Math.max(0, roundMoney(Number(line.lineTotal)))
  }
  const q = Number(line.qty) || 0
  const p = Number(line.unitPrice) || 0
  return Math.max(0, roundMoney(q * p))
}

/**
 * Computes itemized and grand totals matching submit_opd_visit(JSONB) on the server.
 */
export function calculateOpdTotals({
  consultationFee,
  medicines,
  opticals,
  otRequired,
  otBilling,
}: {
  consultationFee: number | ''
  medicines: Pick<OpdMedicineLine, 'name' | 'qty' | 'unitPrice' | 'lineTotal'>[]
  opticals: Pick<OpdOpticalLine, 'product_code' | 'qty' | 'saleAmount'>[]
  otRequired: boolean
  otBilling: number | ''
}) {
  const consultation = Math.max(0, roundMoney(Number(consultationFee) || 0))
  const medicineTotal = roundMoney(
    medicines.reduce((sum, m) => {
      if (!m.name.trim() || !m.qty || Number(m.qty) <= 0) return sum
      return sum + resolveMedicineLineTotal(m)
    }, 0),
  )
  const opticalTotal = roundMoney(
    opticals.reduce((sum, o) => {
      if (!o.product_code.trim() || !o.qty || Number(o.qty) <= 0) return sum
      return sum + Math.max(0, Number(o.saleAmount) || 0)
    }, 0),
  )
  const ot = otRequired ? Math.max(0, roundMoney(Number(otBilling) || 0)) : 0
  const totalBilling = roundMoney(consultation + medicineTotal + opticalTotal + ot)

  return {
    consultationFee: consultation,
    medicineTotal,
    opticalTotal,
    otBilling: ot,
    totalBilling,
  }
}

export function buildOpdRpcPayload(input: {
  warehouse: Warehouse
  patient: {
    name: string
    phone: string
    age: number | ''
    gender: Gender | ''
    address: string
  }
  diagnosis: string
  consultationFee: number | ''
  followupRequired: boolean
  followupDate: string
  otRequired: boolean
  otProcedure: string
  whichEye: string
  otBilling: number | ''
  nextOfKinName: string
  nextOfKinMobile: string
  paymentMode: 'Cash' | 'UPI'
  medicines: OpdMedicineLine[]
  opticals: OpdOpticalLine[]
}) {
  const name = input.patient.name.trim()
  const phone = input.patient.phone.trim()
  if (!name || !phone) {
    return { ok: false, error: 'Patient name and mobile number are required.' } as const
  }

  const medicinesPayload = []
  for (const m of input.medicines) {
    const medName = m.name.trim()
    const qty = Number(m.qty)
    if (!medName && !m.qty) continue
    if (!medName || !Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: 'Each medicine row needs a name and positive whole quantity.' } as const
    }
    const unitPrice = m.unitPrice === '' ? null : Number(m.unitPrice)
    const lineTotal = resolveMedicineLineTotal(m)
    if ((unitPrice !== null && unitPrice < 0) || lineTotal < 0) {
      return { ok: false, error: `Medicine "${medName}" cannot have negative pricing.` } as const
    }
    medicinesPayload.push({
      name: medName,
      qty,
      expiry: m.expiry.trim() || null,
      unit_price: unitPrice,
      line_total: lineTotal,
    })
  }

  const opticalsPayload = []
  for (const o of input.opticals) {
    const code = o.product_code.trim()
    const qty = Number(o.qty)
    if (!code && !o.qty) continue
    if (!code || !Number.isInteger(qty) || qty <= 0) {
      return { ok: false, error: 'Each spectacle row needs a selected SKU and positive whole quantity.' } as const
    }
    const saleAmount = Number(o.saleAmount || 0)
    if (saleAmount < 0) {
      return { ok: false, error: `Spectacle "${code}" cannot have a negative sale amount.` } as const
    }
    opticalsPayload.push({
      product_code: code,
      qty,
      sale_amount: roundMoney(saleAmount),
      tax_rate: o.taxRate,
    })
  }

  const consultation = Number(input.consultationFee || 0)
  const otAmt = input.otRequired ? Number(input.otBilling || 0) : 0
  if (consultation < 0 || otAmt < 0) {
    return { ok: false, error: 'Consultation and OT billing amounts cannot be negative.' } as const
  }

  return {
    ok: true,
    payload: {
      warehouse: input.warehouse,
      patient: {
        name,
        phone,
        age: input.patient.age === '' ? null : Number(input.patient.age),
        gender: input.patient.gender || null,
        address: input.patient.address.trim() || null,
      },
      diagnosis: input.diagnosis.trim() || null,
      consultation_fee: roundMoney(consultation),
      followup_required: input.followupRequired,
      followup_date: input.followupRequired && input.followupDate ? input.followupDate : null,
      ot_required: input.otRequired,
      ot_procedure: input.otRequired ? input.otProcedure.trim() || null : null,
      which_eye: input.otRequired ? input.whichEye.trim() || null : null,
      ot_billing: roundMoney(otAmt),
      next_of_kin_name: input.otRequired ? input.nextOfKinName.trim() || null : null,
      next_of_kin_mobile: input.otRequired ? input.nextOfKinMobile.trim() || null : null,
      payment_mode: input.paymentMode,
      medicines: medicinesPayload,
      opticals: opticalsPayload,
    },
  } as const
}
