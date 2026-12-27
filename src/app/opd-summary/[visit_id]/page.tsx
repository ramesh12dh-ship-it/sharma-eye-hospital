import { redirect } from 'next/navigation'
import Image from 'next/image'
import { Printer, X } from 'lucide-react'
import { createClient, getAuthUser, getUserRoles } from '@/utils/supabase/server'
import { hasRole } from '@/utils/roles'
import { AccessDenied } from '@/components/ui/AccessDenied'
import InvoicePrintTrigger from '@/app/invoice/[transaction_id]/InvoicePrintTrigger'
import type { OpdVisitRecord } from '@/app/dashboard/opd/opdUtils'

export default async function OpdSummaryPage({
  params,
}: {
  params: Promise<{ visit_id: string }>
}) {
  const [{ visit_id }, user, userRoles, supabase] = await Promise.all([
    params,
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
    return <AccessDenied resource="this OPD summary" />
  }

  const { data: rawVisit, error } = await supabase
    .from('opd_visits')
    .select('*, patients ( name, phone, age, gender, address )')
    .eq('visit_id', visit_id)
    .single()

  if (error || !rawVisit) {
    return (
      <div className="p-8 font-mono text-sm">
        <h2 className="text-amber-700">OPD visit not found</h2>
        <p className="mt-1 text-ink-600">
          Visit ID: <code>{visit_id}</code>
        </p>
        <p className="mt-1 text-ink-500">
          This OPD record does not exist or you do not have access.
        </p>
      </div>
    )
  }

  const visit = rawVisit as unknown as OpdVisitRecord
  const visitDate = new Date(visit.visit_date)
  const shortRef = visit.visit_id.split('-')[0].toUpperCase()
  const medicines = Array.isArray(visit.medicine_items) ? visit.medicine_items : []
  const opticals = Array.isArray(visit.optical_items) ? visit.optical_items : []

  return (
    <>
      <InvoicePrintTrigger />

      {/* Standalone edge-to-edge route — uses a div instead of a header element so globals.css print rules never hide the letterhead. */}
      <div className="opd-shell min-h-dvh bg-ink-100 print:bg-white">
        <div className="opd-page relative mx-auto bg-white text-ink-900 shadow-[var(--shadow-lift)] print:shadow-none">
          {/* Letterhead */}
          <div className="flex items-start justify-between border-b-2 border-brand-700 px-12 pt-10 pb-6 print:px-0">
            <div className="flex items-center gap-4">
              <Image src="/logo.png" alt="Sharma Eye Hospital" width={64} height={64} className="object-contain" />
              <div>
                <div className="text-[20pt] font-semibold tracking-tight text-brand-700">
                  Sharma Eye Hospital
                </div>
                <div className="mt-0.5 text-[9pt] uppercase tracking-[0.16em] text-ink-500">
                  OPD Summary · {visit.warehouse} Branch
                </div>
              </div>
            </div>
            <div className="text-right">
              <div className="text-[15pt] font-semibold tracking-[0.06em] text-brand-700">OPD SLIP</div>
              <div className="mt-2 space-y-0.5 text-[9pt] tabular text-ink-600">
                <div className="font-mono text-ink-800">#{shortRef}</div>
                <div>{visitDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })}</div>
                <div>{visitDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</div>
              </div>
            </div>
          </div>

          {/* Patient & Diagnosis */}
          <section className="grid grid-cols-2 gap-5 px-12 py-6 print:px-0">
            <div className="rounded-xl border border-hairline bg-ink-50/50 p-4">
              <div className="mb-1.5 text-[8pt] font-semibold uppercase tracking-[0.14em] text-ink-500">
                Patient
              </div>
              <div className="text-[12pt] font-semibold text-ink-900">
                {visit.patients?.name ?? 'Unknown Patient'}
              </div>
              <div className="mt-0.5 text-[10pt] text-ink-600">
                {[
                  visit.patients?.age !== null && visit.patients?.age !== undefined
                    ? `${visit.patients.age} yrs`
                    : null,
                  visit.patients?.gender,
                ]
                  .filter(Boolean)
                  .join(' · ') || 'Age/gender not recorded'}
              </div>
              {visit.patients?.phone && (
                <div className="mt-0.5 text-[10pt] tabular text-ink-600">{visit.patients.phone}</div>
              )}
              {visit.patients?.address && (
                <div className="mt-0.5 text-[10pt] text-ink-600">{visit.patients.address}</div>
              )}
            </div>

            <div className="rounded-xl border border-hairline bg-ink-50/50 p-4">
              <div className="mb-1.5 text-[8pt] font-semibold uppercase tracking-[0.14em] text-ink-500">
                Clinical Notes
              </div>
              <div className="text-[10.5pt] text-ink-900">
                <strong>Diagnosis:</strong> {visit.diagnosis || '—'}
              </div>
              <div className="mt-1.5 text-[10pt] text-ink-700">
                <strong>Follow-up:</strong>{' '}
                {visit.followup_required
                  ? visit.followup_date
                    ? new Date(`${visit.followup_date}T00:00:00`).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })
                    : 'Required'
                  : 'No'}
              </div>
              <div className="mt-1 text-[10pt] text-ink-700">
                <strong>OT Required:</strong> {visit.ot_required ? 'Yes' : 'No'}
              </div>
            </div>
          </section>

          {/* OT Details */}
          {visit.ot_required && (
            <section className="px-12 pb-5 print:px-0">
              <div className="rounded-xl border border-brand-200 bg-brand-50/40 p-4 text-[10pt]">
                <div className="mb-1 text-[8pt] font-semibold uppercase tracking-[0.14em] text-brand-700">
                  OT / Procedure Plan
                </div>
                <div className="grid grid-cols-2 gap-2 text-ink-800">
                  <div><strong>Procedure:</strong> {visit.ot_procedure || '—'}</div>
                  <div><strong>Eye:</strong> {visit.which_eye || '—'}</div>
                  <div><strong>Next of Kin:</strong> {visit.next_of_kin_name || '—'}</div>
                  <div><strong>Kin Mobile:</strong> {visit.next_of_kin_mobile || '—'}</div>
                </div>
              </div>
            </section>
          )}

          {/* Medicines */}
          {medicines.length > 0 && (
            <section className="px-12 pb-5 print:px-0">
              <div className="mb-2 text-[9pt] font-semibold uppercase tracking-[0.12em] text-ink-500">
                Medicines Dispensed
              </div>
              <table className="w-full border-collapse text-[10pt] tabular">
                <thead>
                  <tr className="bg-brand-700 text-white">
                    <th className="px-3 py-2 text-left font-semibold">#</th>
                    <th className="px-3 py-2 text-left font-semibold">Medicine</th>
                    <th className="px-3 py-2 text-left font-semibold">Expiry</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {medicines.map((m, idx) => (
                    <tr key={`${m.name}-${idx}`} className="border-b border-hairline">
                      <td className="px-3 py-2 text-ink-500">{idx + 1}</td>
                      <td className="px-3 py-2 font-medium text-ink-900">{m.name}</td>
                      <td className="px-3 py-2 text-ink-600">{m.expiry || '—'}</td>
                      <td className="px-3 py-2 text-right text-ink-800">{m.qty}</td>
                      <td className="px-3 py-2 text-right font-semibold text-ink-900">
                        {m.line_total !== null && m.line_total !== undefined
                          ? `₹${Number(m.line_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
                          : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* Opticals */}
          {opticals.length > 0 && (
            <section className="px-12 pb-5 print:px-0">
              <div className="mb-2 text-[9pt] font-semibold uppercase tracking-[0.12em] text-ink-500">
                Spectacles / Opticals
              </div>
              <table className="w-full border-collapse text-[10pt] tabular">
                <thead>
                  <tr className="bg-brand-700 text-white">
                    <th className="px-3 py-2 text-left font-semibold">#</th>
                    <th className="px-3 py-2 text-left font-semibold">Product Code</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold">Tax</th>
                    <th className="px-3 py-2 text-right font-semibold">Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {opticals.map((o, idx) => (
                    <tr key={`${o.product_code}-${idx}`} className="border-b border-hairline">
                      <td className="px-3 py-2 text-ink-500">{idx + 1}</td>
                      <td className="px-3 py-2 font-medium text-ink-900">{o.product_code}</td>
                      <td className="px-3 py-2 text-right text-ink-800">{o.qty}</td>
                      <td className="px-3 py-2 text-right text-ink-600">{o.tax_rate}%</td>
                      <td className="px-3 py-2 text-right font-semibold text-ink-900">
                        ₹{Number(o.sale_amount).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          {/* Billing Totals */}
          <section className="flex justify-end px-12 py-6 print:px-0">
            <div className="w-[290px]">
              <div className="flex items-center justify-between border-t border-hairline py-1.5 text-[10pt]">
                <span className="text-ink-500">Consultation Fee</span>
                <span className="tabular text-ink-800">
                  ₹{Number(visit.consultation_fee).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-hairline py-1.5 text-[10pt]">
                <span className="text-ink-500">Medicines</span>
                <span className="tabular text-ink-800">
                  ₹{Number(visit.medicine_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-hairline py-1.5 text-[10pt]">
                <span className="text-ink-500">Opticals</span>
                <span className="tabular text-ink-800">
                  ₹{Number(visit.optical_total).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
              {visit.ot_required && (
                <div className="flex items-center justify-between border-t border-hairline py-1.5 text-[10pt]">
                  <span className="text-ink-500">OT Billing</span>
                  <span className="tabular text-ink-800">
                    ₹{Number(visit.ot_billing).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              )}
              <div className="mt-1 flex items-center justify-between border-y-2 border-brand-700 py-3">
                <span className="text-[11pt] font-semibold text-brand-800">Total Billing</span>
                <span className="tabular text-[14pt] font-semibold text-brand-800">
                  ₹{Number(visit.total_billing).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </section>

          {/* Footer */}
          <footer className="border-t border-hairline px-12 py-6 text-center print:px-0">
            <p className="text-[10pt] text-ink-600">
              Thank you for choosing Sharma Eye Hospital. Wishing you clear vision and good health.
            </p>
            <p className="mt-1.5 text-[8pt] tracking-wide text-ink-400">
              Computer-generated OPD summary · No signature required
            </p>
          </footer>

          {/* Action bar — screen only */}
          <div className="no-print flex items-center justify-end gap-2 border-t border-hairline bg-ink-50/50 px-12 py-4 print:hidden">
            {visit.transaction_id && (
              <a
                href={`/invoice/${visit.transaction_id}`}
                target="_blank"
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-hairline bg-white px-3.5 text-[13px] font-medium text-brand-700 hover:bg-brand-50"
              >
                Optical Invoice
              </a>
            )}
            <a
              href="javascript:window.close()"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-hairline bg-white px-3.5 text-[13px] font-medium text-ink-700 hover:bg-ink-100"
            >
              <X size={14} /> Close
            </a>
            <a
              href="javascript:window.print()"
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 text-[13px] font-medium text-white shadow-sm hover:bg-brand-700"
            >
              <Printer size={14} /> Print
            </a>
          </div>
        </div>
      </div>

      <style>{`
        .opd-page {
          width: 210mm;
          min-height: 297mm;
          margin-block: 24px;
        }
        @media print {
          .opd-shell { background: white !important; }
          .opd-page {
            margin: 0;
            box-shadow: none;
            width: 100%;
            min-height: 100vh;
          }
          @page { size: A4; margin: 12mm 14mm; }
        }
      `}</style>
    </>
  )
}
