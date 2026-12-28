import type { CampCheckInAttendance, CampRegistration, CampSessionAttendance } from '@/lib/types'
import { campRegistrationDisplayName } from './manual-check-in-search'
import type { QueuedCampCheckIn } from './offline-checkin-queue'

export function buildCampCheckInRoster(
  registrations: readonly CampRegistration[],
  attendance: CampCheckInAttendance | undefined,
  queue: readonly QueuedCampCheckIn[],
  campYearId: string | undefined,
  activityId: string,
  campActivityIds: ReadonlySet<string>
) {
  const queuedForYear = queue.filter((item) =>
    item.status === 'pending' && (item.camp_year_id ? item.camp_year_id === campYearId : campActivityIds.has(item.activity_id))
  )
  const queuedIds = new Set(queuedForYear.filter((item) => item.activity_id === activityId).map((item) => item.registration_id))
  const sessionCheckedInIds = new Set(attendance?.session_registration_ids)
  queuedIds.forEach((id) => sessionCheckedInIds.add(id))

  const attendedIds = new Set(attendance?.attended_registration_ids)
  for (const item of queuedForYear) attendedIds.add(item.registration_id)

  const active = registrations
    .filter((registration) => registration.status !== 'cancelled')
    .sort((a, b) => campRegistrationDisplayName(a).localeCompare(campRegistrationDisplayName(b)))

  const present: CampRegistration[] = []
  const missing: CampRegistration[] = []
  const missingCheckedInAtCamp: CampRegistration[] = []
  const never: CampRegistration[] = []
  for (const registration of active) {
    const attended = attendedIds.has(registration.id)
    if (sessionCheckedInIds.has(registration.id)) {
      present.push(registration)
    } else {
      missing.push(registration)
      if (attended || registration.status === 'checked_in') missingCheckedInAtCamp.push(registration)
    }
    if (!attended) never.push(registration)
  }

  return {
    activeCount: active.length,
    present,
    sessionCheckedInIds,
    queuedIds,
    missing,
    missingCheckedInAtCamp,
    never,
  }
}

/** Use confirmed writes while the next server snapshot is in flight. */
export function applyCampCheckIns(
  snapshot: CampCheckInAttendance,
  confirmed: CampSessionAttendance[],
  activityId: string
): CampCheckInAttendance {
  if (confirmed.length === 0) return snapshot
  const sessionRows = confirmed.filter((row) => row.activity_id === activityId)
  const updatedIds = new Set(sessionRows.map((row) => row.registration_id))
  return {
    attended_registration_ids: Array.from(new Set([
      ...snapshot.attended_registration_ids,
      ...confirmed.map((row) => row.registration_id),
    ])),
    session_registration_ids: Array.from(new Set([...snapshot.session_registration_ids, ...Array.from(updatedIds)])),
    recent: [
      ...sessionRows,
      ...snapshot.recent.filter((row) => !updatedIds.has(row.registration_id)),
    ].sort((a, b) => b.checked_in_at.localeCompare(a.checked_in_at)).slice(0, 12),
  }
}
