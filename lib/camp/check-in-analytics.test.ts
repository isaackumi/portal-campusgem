import { describe, expect, test } from 'bun:test'
import { buildCampCheckInAnalytics, campCheckInPeriod, type CampAnalyticsSession } from './check-in-analytics'

const date = '2026-12-27'

function session(id: string, period: CampAnalyticsSession['period'], startTime: string, status = 'scheduled'): CampAnalyticsSession {
  return { id, date, title: id, period, startTime, status }
}

const registrations = [
  { id: 'a', status: 'registered', role: 'Participant' },
  { id: 'b', status: 'checked_in', role: 'Staff' },
  { id: 'c', status: 'registered', role: 'Participant' },
  { id: 'd', status: 'cancelled', role: 'Participant' },
]

function checkedIn(activity_id: string, registration_id: string, check_in_method = 'manual') {
  return { activity_id, registration_id, checked_in_at: Date.UTC(2026, 11, 27, 9), check_in_method }
}

describe('camp check-in analytics', () => {
  test('identifies daily and custom sessions independently of custom start time', () => {
    expect(campCheckInPeriod({ title: 'Morning session' })).toBe('morning')
    expect(campCheckInPeriod({ title: 'Evening', metadata: { daily_period: 'custom' } })).toBe('custom')
    expect(campCheckInPeriod({ title: 'Workshop', start_time: '08:00' })).toBe('custom')
  })

  test('separates unique campers from repeated visits and excludes cancelled registrations', () => {
    const report = buildCampCheckInAnalytics(
      [session('workshop', 'custom', '10:00'), session('morning', 'morning', '08:00')],
      registrations,
      [checkedIn('morning', 'a'), checkedIn('morning', 'a'), checkedIn('morning', 'd'),
        checkedIn('workshop', 'a'), checkedIn('workshop', 'b', 'qr')]
    )
    expect(report.registered).toBe(3)
    expect(report.uniqueCampers).toBe(2)
    expect(report.totalCheckIns).toBe(3)
    expect(report.sessions.map((row) => [row.id, row.first, row.repeat])).toEqual([
      ['morning', 1, 0], ['workshop', 1, 1],
    ])
    expect(report.hours[9]).toBe(3)
    expect(report.frequency).toEqual({ none: 1, once: 1, twoToThree: 1, fourPlus: 0 })
    expect(report.days[0]).toMatchObject({ campers: 2, checkIns: 3, sessions: 2, recorded: 2, rate: 50 })
    expect(report.people).toBeUndefined()
  })

  test('reports Dawn attendance in its own period and day totals', () => {
    const report = buildCampCheckInAnalytics(
      [session('dawn', 'dawn', '05:00')],
      registrations,
      [checkedIn('dawn', 'a')],
    )
    expect(report.periods.find((row) => row.period === 'dawn')).toMatchObject({ sessions: 1, checkIns: 1, campers: 1 })
    expect(report.days[0]).toMatchObject({ date, dawn: 1, morning: 0, afternoon: 0, evening: 0, custom: 0 })
  })

  test('distinguishes a completed session with zero check-ins from a scheduled session', () => {
    const report = buildCampCheckInAnalytics(
      [session('afternoon', 'afternoon', '13:00', 'completed'), session('evening', 'evening', '17:00')],
      registrations,
      []
    )
    expect(report.sessions.map((row) => [row.missing, row.rate])).toEqual([[3, 0], [null, null]])
    expect(report.recordedSessions).toBe(1)
  })

  test('drills down to active campers with first and last check-ins and a recorded-session denominator', () => {
    const morning = checkedIn('morning', 'a')
    const later = { ...checkedIn('dawn-next-day', 'a'), checked_in_at: Date.UTC(2026, 11, 28, 5) }
    const report = buildCampCheckInAnalytics(
      [
        session('morning', 'morning', '08:00'), session('evening', 'evening', '17:00', 'completed'),
        { ...session('dawn-next-day', 'dawn', '05:00'), date: '2026-12-28' },
        session('workshop', 'custom', '19:00'),
      ],
      registrations.map((reg) => ({ ...reg, name: `Camper ${reg.id}` })),
      [later, morning, checkedIn('morning', 'd')],
      true
    )
    expect(report.people?.map((person) => person.id)).toEqual(['a', 'b', 'c'])
    expect(report.people?.[0]).toMatchObject({
      checkIns: 2, withoutCheckIn: 1, rate: 67, firstAt: morning.checked_in_at, lastAt: later.checked_in_at,
    })
    expect(report.people?.[1]).toMatchObject({ checkIns: 0, withoutCheckIn: 3, rate: 0, firstAt: null, lastAt: null })
    expect(report.days.map((day) => [day.date, day.campers, day.recorded, day.sessions])).toEqual([
      ['2026-12-27', 1, 2, 3], ['2026-12-28', 1, 1, 1],
    ])
  })
})
