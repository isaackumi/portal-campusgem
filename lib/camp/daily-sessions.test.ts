import { describe, expect, test } from 'bun:test'
import { matchDailySessionPeriod, suggestDailySessionPeriod, validateCampSessionTimes, type CampDailySessionPeriod } from './daily-sessions'

function at(hours: number, minutes = 0): Date {
  return new Date(2026, 8, 18, hours, minutes, 0, 0)
}

describe('suggestDailySessionPeriod', () => {
  test('dawn runs until its scheduled end', () => {
    expect(suggestDailySessionPeriod(at(5))).toBe('dawn')
    expect(suggestDailySessionPeriod(at(6, 29))).toBe('dawn')
    expect(suggestDailySessionPeriod(at(6, 30))).toBe('morning')
  })

  test('morning until noon', () => {
    expect(suggestDailySessionPeriod(at(8))).toBe('morning')
    expect(suggestDailySessionPeriod(at(11, 59))).toBe('morning')
  })

  test('afternoon from noon until 5pm', () => {
    expect(suggestDailySessionPeriod(at(12))).toBe('afternoon')
    expect(suggestDailySessionPeriod(at(14))).toBe('afternoon')
    expect(suggestDailySessionPeriod(at(16, 59))).toBe('afternoon')
  })

  test('evening from 5pm', () => {
    expect(suggestDailySessionPeriod(at(17))).toBe('evening')
    expect(suggestDailySessionPeriod(at(20))).toBe('evening')
  })

  test('uses edited times and picks the most recently started session during an overlap', () => {
    const schedule = new Map<CampDailySessionPeriod, { start_time: string; end_time: string }>([
      ['dawn', { start_time: '05:00', end_time: '08:00' }],
      ['morning', { start_time: '07:30', end_time: '11:00' }],
      ['afternoon', { start_time: '12:30', end_time: '17:30' }],
    ])
    expect(suggestDailySessionPeriod(at(7, 29), schedule)).toBe('dawn')
    expect(suggestDailySessionPeriod(at(7, 30), schedule)).toBe('morning')
    expect(suggestDailySessionPeriod(at(11), schedule)).toBe('afternoon')
  })
})

describe('session time edits', () => {
  test('normalizes stored times and rejects reversed or invalid ranges', () => {
    expect(validateCampSessionTimes({ start_time: '5:30:00', end_time: '06:45' })).toEqual({
      start_time: '05:30', end_time: '06:45',
    })
    expect(() => validateCampSessionTimes({ start_time: '06:00', end_time: '06:00' })).toThrow('End time')
    expect(() => validateCampSessionTimes({ start_time: '24:00', end_time: '07:00' })).toThrow('Enter')
  })

  test('keeps custom and edited daily sessions in their saved periods', () => {
    expect(matchDailySessionPeriod({ title: 'Dawn session', start_time: '06:00' })).toBe('dawn')
    expect(matchDailySessionPeriod({ title: 'Session', start_time: '05:00' })).toBe(null)
    expect(matchDailySessionPeriod({ title: 'Session', start_time: '09:30', metadata: { daily_period: 'morning' } })).toBe('morning')
    expect(matchDailySessionPeriod({ title: 'Dawn', start_time: '05:00', metadata: { daily_period: 'custom' } })).toBe(null)
  })
})
