/** Daily camp check-in periods and their default schedules. */
export const CAMP_DAILY_SESSION_PERIODS = ['dawn', 'morning', 'afternoon', 'evening'] as const

export type CampDailySessionPeriod = (typeof CAMP_DAILY_SESSION_PERIODS)[number]

export const CAMP_DAILY_SESSION_META: Record<
  CampDailySessionPeriod,
  { title: string; start_time: string; end_time: string; label: string }
> = {
  dawn: { title: 'Dawn session', label: 'Dawn', start_time: '05:00', end_time: '06:30' },
  morning: { title: 'Morning session', label: 'Morning', start_time: '08:00', end_time: '12:00' },
  afternoon: { title: 'Afternoon session', label: 'Afternoon', start_time: '13:00', end_time: '17:00' },
  evening: { title: 'Evening session', label: 'Evening', start_time: '17:00', end_time: '21:30' },
}

type SessionTimes = { start_time?: string | null; end_time?: string | null }

export function normalizeCampSessionTime(value?: string | null): string | null {
  const match = value?.trim().match(/^([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/)
  return match ? match[1].padStart(2, '0') + ':' + match[2] : null
}

export function campSessionTimeLabel(session: SessionTimes): string {
  return [normalizeCampSessionTime(session.start_time), normalizeCampSessionTime(session.end_time)]
    .filter(Boolean)
    .join('–')
}

export function validateCampSessionTimes(input: SessionTimes): { start_time: string; end_time: string } {
  const start = normalizeCampSessionTime(input.start_time)
  const end = normalizeCampSessionTime(input.end_time)
  if (!start || !end) throw new Error('Enter a start and end time.')
  if (end <= start) throw new Error('End time must be after start time.')
  return { start_time: start, end_time: end }
}

export function todayIsoDate(now = new Date()): string {
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return [year, month, day].join('-')
}

/** Suggest the current session, the next one during a gap, or the last one after hours. */
export function suggestDailySessionPeriod(
  now = new Date(),
  activities?: ReadonlyMap<CampDailySessionPeriod, SessionTimes & { status?: string | null }>,
): CampDailySessionPeriod {
  const time = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')
  const schedule = CAMP_DAILY_SESSION_PERIODS.flatMap((period) => {
    const activity = activities?.get(period)
    if ((activities && !activity) || activity?.status === 'cancelled') return []
    const defaults = CAMP_DAILY_SESSION_META[period]
    return [{
      period,
      start: normalizeCampSessionTime(activity?.start_time) ?? defaults.start_time,
      end: normalizeCampSessionTime(activity?.end_time) ?? defaults.end_time,
    }]
  }).sort((a, b) => a.start.localeCompare(b.start))

  const current = schedule.filter((slot) => slot.start <= time && time < slot.end).pop()
  return current?.period ?? schedule.find((slot) => slot.start > time)?.period ?? schedule.at(-1)?.period ?? 'dawn'
}

export function matchDailySessionPeriod(
  activity: {
    title?: string | null
    start_time?: string | null
    metadata?: Record<string, unknown> | null
  }
): CampDailySessionPeriod | null {
  const fromMeta = activity.metadata?.daily_period
  if (fromMeta === 'custom') return null
  if (
    typeof fromMeta === 'string' &&
    (CAMP_DAILY_SESSION_PERIODS as readonly string[]).includes(fromMeta)
  ) {
    return fromMeta as CampDailySessionPeriod
  }
  const title = (activity.title || '').trim().toLowerCase()
  for (const period of CAMP_DAILY_SESSION_PERIODS) {
    if (title === period || title === CAMP_DAILY_SESSION_META[period].title.toLowerCase()) return period
  }
  if (title && title !== 'session') return null
  const start = normalizeCampSessionTime(activity.start_time)
  // Dawn is new, so a legacy unnamed session at 05:00 still belongs to its original custom group.
  return CAMP_DAILY_SESSION_PERIODS.find((period) =>
    period !== 'dawn' && CAMP_DAILY_SESSION_META[period].start_time === start,
  ) ?? null
}
