import { CAMP_DAILY_SESSION_PERIODS, matchDailySessionPeriod } from './daily-sessions'

export const CAMP_CHECK_IN_PERIODS = [...CAMP_DAILY_SESSION_PERIODS, 'custom'] as const
export type CampCheckInPeriod = typeof CAMP_CHECK_IN_PERIODS[number]

export const CAMP_CHECK_IN_PERIOD_LABELS: Record<CampCheckInPeriod, string> = {
  dawn: 'Dawn',
  morning: 'Morning',
  afternoon: 'Afternoon',
  evening: 'Evening',
  custom: 'Custom',
}

export type CampAnalyticsSession = {
  id: string
  title: string
  date: string
  startTime: string
  period: CampCheckInPeriod
  status: string
}

export type CampCheckInScope = {
  yearId: string
  from?: string
  to?: string
  period?: CampCheckInPeriod
  sessionId?: string
}

type AnalyticsRegistration = { id: string; role: string; status: string }
type CheckIn = {
  activity_id: string
  registration_id: string
  checked_in_at: number
  check_in_method?: string
}

const METHODS = {
  manual: 'Manual',
  qr: 'QR scan',
  code: 'Camp code',
  arrival: 'Arrival desk',
  unspecified: 'Unspecified',
}

export function campCheckInPeriod(activity: Parameters<typeof matchDailySessionPeriod>[0]): CampCheckInPeriod {
  return matchDailySessionPeriod(activity) ?? 'custom'
}

export function campAttendancePercent(numerator: number, denominator: number) {
  return denominator ? Math.round(numerator / denominator * 100) : null
}

export function buildCampCheckInAnalytics(
  sessions: readonly CampAnalyticsSession[],
  registrations: readonly AnalyticsRegistration[],
  checkIns: readonly CheckIn[]
) {
  const active = registrations.filter((reg) => reg.status !== 'cancelled')
  const activeIds = new Set(active.map((reg) => reg.id))
  const visitsByCamper = new Map<string, number>()
  const visitsByPeriod = new Map(CAMP_CHECK_IN_PERIODS.map((period) => [period, new Set<string>()]))
  const checkInsBySession = new Map<string, CheckIn[]>()
  const hours = Array.from({ length: 24 }, () => 0)
  const methods = { manual: 0, qr: 0, code: 0, arrival: 0, unspecified: 0 }
  const days = new Map<string, Record<CampCheckInPeriod, number>>()

  for (const checkIn of checkIns) {
    const list = checkInsBySession.get(checkIn.activity_id) ?? []
    list.push(checkIn)
    checkInsBySession.set(checkIn.activity_id, list)
  }

  const ordered = [...sessions].sort((a, b) =>
    (a.date || '9999').localeCompare(b.date || '9999')
    || a.startTime.localeCompare(b.startTime)
    || a.title.localeCompare(b.title)
    || a.id.localeCompare(b.id)
  )

  const rows = ordered.map((session) => {
    const records = checkInsBySession.get(session.id) ?? []
    const present = new Set<string>()
    let first = 0
    for (const checkIn of records) {
      const id = checkIn.registration_id
      if (!activeIds.has(id) || present.has(id)) continue
      present.add(id)
      const prior = visitsByCamper.get(id) ?? 0
      if (prior === 0) first++
      visitsByCamper.set(id, prior + 1)
      visitsByPeriod.get(session.period)?.add(id)

      const hour = new Date(checkIn.checked_in_at).getUTCHours()
      if (Number.isFinite(hour)) hours[hour] = (hours[hour] ?? 0) + 1
      const method = checkIn.check_in_method
      if (method === 'manual' || method === 'qr' || method === 'code' || method === 'arrival') methods[method]++
      else methods.unspecified++
    }
    const day = days.get(session.date) ?? { dawn: 0, morning: 0, afternoon: 0, evening: 0, custom: 0 }
    day[session.period] += present.size
    days.set(session.date, day)
    const recorded = records.length > 0 || session.status === 'completed'
    return {
      ...session,
      present: present.size,
      missing: recorded ? active.length - present.size : null,
      rate: recorded ? campAttendancePercent(present.size, active.length) : null,
      first,
      repeat: present.size - first,
      recorded,
    }
  })

  const periods = CAMP_CHECK_IN_PERIODS.map((period) => {
    const group = rows.filter((row) => row.period === period)
    const recorded = group.filter((row) => row.recorded).length
    const checkIns = group.reduce((sum, row) => sum + row.present, 0)
    return {
      period,
      sessions: group.length,
      recorded,
      checkIns,
      campers: visitsByPeriod.get(period)?.size ?? 0,
      rate: campAttendancePercent(checkIns, recorded * active.length),
    }
  })

  const roles = new Map<string, { registered: number; present: number }>()
  const frequency = { none: 0, once: 0, twoToThree: 0, fourPlus: 0 }
  for (const reg of active) {
    const role = reg.role.trim() || 'Unspecified'
    const count = visitsByCamper.get(reg.id) ?? 0
    const entry = roles.get(role) ?? { registered: 0, present: 0 }
    entry.registered++
    if (count) entry.present++
    roles.set(role, entry)
    if (count === 0) frequency.none++
    else if (count === 1) frequency.once++
    else if (count <= 3) frequency.twoToThree++
    else frequency.fourPlus++
  }

  return {
    registered: active.length,
    uniqueCampers: visitsByCamper.size,
    totalCheckIns: rows.reduce((sum, row) => sum + row.present, 0),
    recordedSessions: rows.filter((row) => row.recorded).length,
    sessions: rows,
    periods,
    days: Array.from(days, ([date, totals]) => ({ date, ...totals })),
    hours,
    methods: Object.entries(METHODS).map(([key, name]) => ({ name, value: methods[key as keyof typeof methods] })),
    frequency,
    roles: Array.from(roles, ([role, totals]) => ({
      role,
      ...totals,
      rate: campAttendancePercent(totals.present, totals.registered),
    })).sort((a, b) => b.registered - a.registered || a.role.localeCompare(b.role)),
  }
}

export type CampCheckInAnalytics = ReturnType<typeof buildCampCheckInAnalytics>
