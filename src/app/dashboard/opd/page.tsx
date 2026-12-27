import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getAuthUser, getUserRoles, createClient } from '@/utils/supabase/server'
import { hasRole } from '@/utils/roles'
import { PageHeader } from '@/components/ui/PageHeader'
import { AccessDenied } from '@/components/ui/AccessDenied'
import OpdWorkspace from './OpdWorkspace'
import type { OpdVisitRecord } from './opdUtils'
import type { PharmaBalanceRow } from '../pharma/pharmaUtils'
import type { Warehouse } from '@/utils/warehouses'

export type OpdOpticalProduct = {
  product_code: string
  warehouse: Warehouse
  brands: string | null
  type: string | null
  mrp: number | null
  stock: number
}

export type OpdPatientOption = {
  patient_id: string
  name: string
  phone: string
  age: number | null
  gender: string | null
  address: string | null
}

export default async function OpdPage() {
  const [user, userRoles, supabase] = await Promise.all([
    getAuthUser(),
    getUserRoles(),
    createClient(),
  ])
  if (!user) redirect('/login')

  const canView =
    hasRole(userRoles, 'receptionist') ||
    hasRole(userRoles, 'doctor') ||
    hasRole(userRoles, 'store_manager') ||
    hasRole(userRoles, 'accountant')

  if (!canView) {
    return <AccessDenied resource="OPD" />
  }

  const canSubmit =
    hasRole(userRoles, 'receptionist') ||
    hasRole(userRoles, 'doctor') ||
    hasRole(userRoles, 'store_manager')

  const [visitsRes, pharmaRes, productsRes, patientsRes] = await Promise.all([
    supabase
      .from('opd_visits')
      .select('*, patients ( name, phone, age, gender, address )')
      .order('visit_date', { ascending: false })
      .limit(100),
    supabase
      .from('pharma_stock_balances')
      .select('warehouse, product_name, expiry, stock, last_entry_date')
      .gt('stock', 0)
      .order('product_name', { ascending: true })
      .order('expiry', { ascending: true }),
    supabase
      .from('products')
      .select('product_code, warehouse, brands, type, mrp, stock')
      .gt('stock', 0)
      .order('product_code', { ascending: true }),
    supabase
      .from('patients')
      .select('patient_id, name, phone, age, gender, address')
      .order('name', { ascending: true }),
  ])

  if (visitsRes.error) console.error('Error fetching OPD visits:', visitsRes.error)
  if (pharmaRes.error) console.error('Error fetching pharma stock:', pharmaRes.error)
  if (productsRes.error) console.error('Error fetching optical stock:', productsRes.error)
  if (patientsRes.error) console.error('Error fetching patients:', patientsRes.error)

  return (
    <div>
      <PageHeader
        title="OPD & Clinical Entry"
        description="Record patient visits, dispense medicines & spectacles, and print OPD summaries."
      />
      <Suspense fallback={null}>
        <OpdWorkspace
          initialVisits={(visitsRes.data ?? []) as unknown as OpdVisitRecord[]}
          pharmaBalances={(pharmaRes.data ?? []) as PharmaBalanceRow[]}
          opticalProducts={(productsRes.data ?? []) as OpdOpticalProduct[]}
          patients={(patientsRes.data ?? []) as OpdPatientOption[]}
          canSubmit={canSubmit}
        />
      </Suspense>
    </div>
  )
}
