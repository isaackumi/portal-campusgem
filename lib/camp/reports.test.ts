import { describe, expect, test } from 'bun:test'
import { campReportPath, parseCampCalendarYear, validateCampReport } from './reports'

describe('camp report form', () => {
  test('keeps the public path scoped to a single calendar year', () => {
    expect(campReportPath(2026)).toBe('/camp/2026/report')
    expect(parseCampCalendarYear('2027')).toBe(2027)
    expect(parseCampCalendarYear('2026?year=2027')).toBeNull()
  })

  test('requires a room number and drops unrelated item fields', () => {
    expect(validateCampReport({ type: 'room', description: 'The fan stopped.' }).data).toBeNull()
    expect(validateCampReport({
      type: 'room', description: ' The fan stopped. ', room_number: ' B12 ', item: 'A wallet',
    }).data).toEqual({ type: 'room', description: 'The fan stopped.', room_number: 'B12' })
  })

  test('asks the finder for a location and leaves it optional for a lost item', () => {
    const report = { item: 'Wallet', description: 'A blue wallet.' }
    expect(validateCampReport({ ...report, type: 'found_item' }).data).toBeNull()
    expect(validateCampReport({ ...report, type: 'found_item', location: 'Dining hall' }).error).toBeNull()
    expect(validateCampReport({ ...report, type: 'lost_item' }).error).toBeNull()
  })
})
