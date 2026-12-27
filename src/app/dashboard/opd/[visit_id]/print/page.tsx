import { redirect } from 'next/navigation'

export default async function LegacyOpdPrintRedirect({
  params,
}: {
  params: Promise<{ visit_id: string }>
}) {
  const { visit_id } = await params
  redirect(`/opd-summary/${visit_id}`)
}
