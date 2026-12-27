import { CampReportsInbox } from '@/components/camp/reports/reports-inbox'
import { AccessDenied } from '@/components/auth/access-denied'
import { getAllCampYears } from '@/lib/actions/camp'
import { optionalSessionUser } from '@/lib/auth/action-guard'
import { hasPermission } from '@/lib/auth/roles'
import { DEFAULT_CAMP_REPORT_YEAR, parseCampCalendarYear } from '@/lib/camp/reports'
import { siteOrigin } from '@/lib/site-url'

export default async function CampReportsPage({ searchParams }: {
  searchParams: Promise<{ year?: string }>
}) {
  const user = await optionalSessionUser()
  if (!user || !hasPermission(user.role, 'camp.manage', user.permissions)) {
    return <AccessDenied permission="camp.manage" />
  }

  const { data, error } = await getAllCampYears().catch(() => ({ data: null, error: 'Could not load camp years.' }))
  const initialYear = parseCampCalendarYear((await searchParams).year) ?? DEFAULT_CAMP_REPORT_YEAR
  return (
    <CampReportsInbox
      years={Array.from(new Set((data ?? []).map((camp) => camp.year)))}
      initialYear={initialYear}
      origin={siteOrigin()}
      canText={hasPermission(user.role, 'sms.send', user.permissions)}
      loadError={error}
    />
  )
}
