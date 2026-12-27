import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { CampPublicReportForm } from '@/components/camp/reports/public-report-form'
import { ConfirmLinkShell } from '@/components/camp/confirm/confirm-link-shell'
import { getCampYearByYear } from '@/lib/actions/camp'
import { parseCampCalendarYear } from '@/lib/camp/reports'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: 'Camp report form', robots: { index: false, follow: false } }

export default async function CampReportPage({ params }: { params: Promise<{ year: string }> }) {
  const year = parseCampCalendarYear((await params).year)
  if (year == null) notFound()
  const { data: camp } = await getCampYearByYear(year)
  if (!camp) notFound()

  return (
    <ConfirmLinkShell>
      <CampPublicReportForm year={camp.year} />
    </ConfirmLinkShell>
  )
}
