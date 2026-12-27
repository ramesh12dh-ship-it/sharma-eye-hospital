import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getAuthUser, getUserRoles, createClient } from '@/utils/supabase/server'
import { hasRole } from '@/utils/roles'
import { PageHeader } from '@/components/ui/PageHeader'
import { AccessDenied } from '@/components/ui/AccessDenied'
import PharmaManager from './PharmaManager'
import type { PharmaBalanceRow, PharmaEntryRow } from './pharmaUtils'

export default async function PharmaPage() {
  const [user, userRoles, supabase] = await Promise.all([
    getAuthUser(),
    getUserRoles(),
    createClient(),
  ])
  if (!user) redirect('/login')

  const canView =
    hasRole(userRoles, 'store_manager') ||
    hasRole(userRoles, 'receptionist') ||
    hasRole(userRoles, 'doctor') ||
    hasRole(userRoles, 'accountant')

  if (!canView) {
    return <AccessDenied resource="Pharma Stock" />
  }

  const canWrite =
    hasRole(userRoles, 'store_manager') || hasRole(userRoles, 'receptionist')

  const [balancesRes, entriesRes] = await Promise.all([
    supabase
      .from('pharma_stock_balances')
      .select('warehouse, product_name, expiry, stock, last_entry_date')
      .order('product_name', { ascending: true })
      .order('expiry', { ascending: true }),
    supabase
      .from('pharma_stock_entries')
      .select(
        'entry_id, warehouse, operation, product_name, expiry, quantity_delta, unit_price, amount, reason_for_return, patient_name, opd_visit_id, entry_date, created_at',
      )
      .order('created_at', { ascending: false })
      .limit(250),
  ])

  if (balancesRes.error) {
    console.error('Error fetching pharma balances:', balancesRes.error)
  }
  if (entriesRes.error) {
    console.error('Error fetching pharma entries:', entriesRes.error)
  }

  return (
    <div>
      <PageHeader
        title="Pharma Stock"
        description="Batch-level medicine stock, expiry alerts, inward receipts, and returns."
      />
      <Suspense fallback={null}>
        <PharmaManager
          initialBalances={(balancesRes.data ?? []) as PharmaBalanceRow[]}
          initialEntries={(entriesRes.data ?? []) as PharmaEntryRow[]}
          canWrite={canWrite}
          userId={user.id}
        />
      </Suspense>
    </div>
  )
}
