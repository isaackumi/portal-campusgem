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

type AnalyticsRegistration = { id: string; role: string; status: string; name?: string; code?: string }
type CheckIn = {
  activity_id: string
  registration_id: string
  checked_in_at: number
  check_in_method?: string
}

export type CampAnalyticsCamper = {
  id: string
  name: string
  code: string
  role: string
  checkIns: number
  withoutCheckIn: number
  rate: number | null
  firstAt: number | null
  lastAt: number | null
}

export type CampAnalyticsCamperCheckIn = { sessionId: string; checkedInAt: number; method: string }
export type CampAnalyticsCamperFilter = 'all' | 'present' | 'no-check-in' | 'missed'

const METHODS = {
  manual: 'Manual',
  qr: 'QR scan',
  code: 'Camp code',
  arrival: 'Arrival desk',
  unspecified: 'Unspecified',
}

export function campCheckInMethodLabel(method?: string) {
  return method === 'manual' || method === 'qr' || method === 'code' || method === 'arrival'
    ? METHODS[method]
    : METHODS.unspecified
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
  checkIns: readonly CheckIn[],
  includePeople = false
) {
  const active = registrations.filter((reg) => reg.status !== 'cancelled')
  const activeIds = new Set(active.map((reg) => reg.id))
  const visitsByCamper = new Map<string, number>()
  const timesByCamper = new Map<string, { firstAt: number; lastAt: number }>()
  const visitsByPeriod = new Map(CAMP_CHECK_IN_PERIODS.map((period) => [period, new Set<string>()]))
  const checkInsBySession = new Map<string, CheckIn[]>()
  const hours = Array.from({ length: 24 }, () => 0)
  const methods = { manual: 0, qr: 0, code: 0, arrival: 0, unspecified: 0 }
  const days = new Map<string, {
    periods: Record<CampCheckInPeriod, number>
    campers: Set<string>
    sessions: number
    recorded: number
    checkIns: number
  }>()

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
    const day = days.get(session.date) ?? {
      periods: { dawn: 0, morning: 0, afternoon: 0, evening: 0, custom: 0 },
      campers: new Set<string>(), sessions: 0, recorded: 0, checkIns: 0,
    }
    let first = 0
    for (const checkIn of records) {
      const id = checkIn.registration_id
      if (!activeIds.has(id) || present.has(id)) continue
      present.add(id)
      day.campers.add(id)
      const prior = visitsByCamper.get(id) ?? 0
      if (prior === 0) first++
      visitsByCamper.set(id, prior + 1)
      visitsByPeriod.get(session.period)?.add(id)

      const hour = new Date(checkIn.checked_in_at).getUTCHours()
      if (Number.isFinite(hour)) hours[hour] = (hours[hour] ?? 0) + 1
      if (includePeople && Number.isFinite(hour)) {
        const times = timesByCamper.get(id)
        timesByCamper.set(id, {
          firstAt: Math.min(times?.firstAt ?? checkIn.checked_in_at, checkIn.checked_in_at),
          lastAt: Math.max(times?.lastAt ?? checkIn.checked_in_at, checkIn.checked_in_at),
        })
      }
      const method = checkIn.check_in_method
      if (method === 'manual' || method === 'qr' || method === 'code' || method === 'arrival') methods[method]++
      else methods.unspecified++
    }
    const recorded = records.length > 0 || session.status === 'completed'
    day.periods[session.period] += present.size
    day.sessions++
    if (recorded) day.recorded++
    day.checkIns += present.size
    days.set(session.date, day)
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
  const recordedSessions = rows.filter((row) => row.recorded).length
  const people: CampAnalyticsCamper[] = []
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
    if (includePeople) {
      const times = timesByCamper.get(reg.id)
      people.push({
        id: reg.id,
        name: reg.name?.trim() || 'Unnamed camper',
        code: reg.code ?? '',
        role,
        checkIns: count,
        withoutCheckIn: recordedSessions - count,
        rate: campAttendancePercent(count, recordedSessions),
        firstAt: times?.firstAt ?? null,
        lastAt: times?.lastAt ?? null,
      })
    }
  }

  return {
    registered: active.length,
    uniqueCampers: visitsByCamper.size,
    totalCheckIns: rows.reduce((sum, row) => sum + row.present, 0),
    recordedSessions,
    sessions: rows,
    periods,
    days: Array.from(days, ([date, totals]) => ({
      date,
      ...totals.periods,
      campers: totals.campers.size,
      checkIns: totals.checkIns,
      sessions: totals.sessions,
      recorded: totals.recorded,
      rate: campAttendancePercent(totals.checkIns, totals.recorded * active.length),
    })),
    hours,
    methods: Object.entries(METHODS).map(([key, name]) => ({ name, value: methods[key as keyof typeof methods] })),
    frequency,
    roles: Array.from(roles, ([role, totals]) => ({
      role,
      ...totals,
      rate: campAttendancePercent(totals.present, totals.registered),
    })).sort((a, b) => b.registered - a.registered || a.role.localeCompare(b.role)),
    ...(includePeople ? { people: people.sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id)) } : {}),
  }
}

export type CampCheckInAnalytics = ReturnType<typeof buildCampCheckInAnalytics>
