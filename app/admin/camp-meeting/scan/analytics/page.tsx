import { getAllCampYears } from '@/lib/actions/camp'
import { optionalSessionUser } from '@/lib/auth/action-guard'
import { hasPermission } from '@/lib/auth/roles'
import { AccessDenied } from '@/components/auth/access-denied'
import { CampCheckInAnalyticsDashboard } from '@/components/camp/check-in-analytics-dashboard'

export default async function CheckInAnalyticsPage() {
  const user = await optionalSessionUser()
  if (!user || !hasPermission(user.role, 'camp.manage', user.permissions)) {
    return <AccessDenied permission="camp.manage" />
  }

  const { data, error } = await getAllCampYears().catch(() => ({ data: null, error: 'Could not load camp years.' }))
  return <CampCheckInAnalyticsDashboard years={data ?? []} error={error} />
}
