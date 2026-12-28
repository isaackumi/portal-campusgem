import { describe, expect, it } from 'bun:test'
import type { CampCheckInAttendance, CampRegistration, CampSessionAttendance } from '@/lib/types'
import { applyCampCheckIns, applyCampCheckInUndo, buildCampCheckInRoster } from './check-in-attendance'
import type { QueuedCampCheckIn } from './offline-checkin-queue'

const snapshot: CampCheckInAttendance = {
  session_registration_ids: ['present'],
  session_attendance_ids: { present: 'attendance-one' },
  attended_registration_ids: ['present', 'prior'],
  recent: [],
}

function registration(id: string, status: CampRegistration['status'] = 'registered'): CampRegistration {
  return { id, full_name: id, status } as CampRegistration
}

function queued(
  registrationId: string,
  status: QueuedCampCheckIn['status'],
  campYearId = 'current-year',
  activityId = 'current-session'
): QueuedCampCheckIn {
  return {
    client_uuid: registrationId,
    registration_id: registrationId,
    activity_id: activityId,
    camp_year_id: campYearId,
    check_in_method: 'manual',
    checked_in_at: 1000,
    attempts: 0,
    status,
  }
}

describe('camp check-in follow-up', () => {
  it('lists checked-in campers and separates camp arrivals from session attendance', () => {
    const roster = buildCampCheckInRoster(
      [
        registration('present', 'checked_in'),
        registration('prior', 'checked_in'),
        registration('arrival-only', 'checked_in'),
        registration('new'),
        registration('cancelled', 'cancelled'),
      ],
      {
        ...snapshot,
        session_registration_ids: [...snapshot.session_registration_ids, 'cancelled'],
        attended_registration_ids: [...snapshot.attended_registration_ids, 'cancelled'],
      }, [], 'current-year', 'current-session', new Set()
    )

    expect(roster.present.map((row) => row.id)).toEqual(['present'])
    expect(roster.arrived.map((row) => row.id)).toEqual(['arrival-only', 'present', 'prior'])
    expect(roster.missing.map((row) => row.id)).toEqual(['arrival-only', 'new', 'prior'])
    expect(roster.missingCheckedInAtCamp.map((row) => row.id)).toEqual(['arrival-only', 'prior'])
    expect(roster.never.map((row) => row.id)).toEqual(['arrival-only', 'new'])
  })

  it('counts pending offline check-ins for this year and ignores failed or other-year entries', () => {
    const roster = buildCampCheckInRoster(
      ['queued', 'other-session', 'failed', 'old-year'].map((id) => registration(id)),
      snapshot,
      [
        queued('queued', 'pending'),
        queued('other-session', 'pending', 'current-year', 'earlier-session'),
        queued('failed', 'failed'),
        queued('old-year', 'pending', 'earlier-year'),
      ],
      'current-year', 'current-session', new Set()
    )

    expect(roster.present.map((row) => row.id)).toEqual(['queued'])
    expect(roster.missing.map((row) => row.id)).toEqual(['failed', 'old-year', 'other-session'])
    expect(roster.missingCheckedInAtCamp.map((row) => row.id)).toEqual(['other-session'])
    expect(roster.never.map((row) => row.id)).toEqual(['failed', 'old-year'])
  })

  it('applies a confirmed check-in to the year and only the session where it happened', () => {
    const checkIn: CampSessionAttendance = {
      id: 'new-attendance',
      activity_id: 'another-session',
      camp_year_id: 'current-year',
      registration_id: 'arrival-only',
      checked_in_by: 'desk',
      checked_in_at: '2026-12-27T14:00:00.000Z',
    }

    const otherSession = applyCampCheckIns(snapshot, [checkIn], 'current-session')
    expect(otherSession.attended_registration_ids).toContain('arrival-only')
    expect(otherSession.session_registration_ids).toEqual(['present'])
    expect(otherSession.recent).toEqual([])
    const sameSession = applyCampCheckIns(snapshot, [checkIn], 'another-session')
    expect(sameSession.session_registration_ids).toContain('arrival-only')
    expect(sameSession.session_attendance_ids?.['arrival-only']).toBe('new-attendance')
    expect(sameSession.recent).toEqual([checkIn])
  })

  it('undoes the selected check-in and keeps a camper’s other session attendance', () => {
    const correction = { kind: 'session', activity_id: 'current-session', attendance_id: 'attendance-one' } as const
    const undone = applyCampCheckInUndo(snapshot, 'present', correction, true, 'current-session')

    expect(undone.session_registration_ids).toEqual([])
    expect(undone.session_attendance_ids).toEqual({})
    expect(undone.attended_registration_ids).toContain('present')
    expect(applyCampCheckInUndo(snapshot, 'present', correction, false, 'current-session').attended_registration_ids).toEqual(['prior'])
    const replaced = { ...snapshot, session_attendance_ids: { present: 'newer' } }
    expect(applyCampCheckInUndo(replaced, 'present', correction, false, 'current-session')).toBe(replaced)
  })
})
