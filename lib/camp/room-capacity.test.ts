import { describe, expect, it } from 'bun:test'
import type { CampRegistration, CampRoom } from '@/lib/types'
import { buildRoomsBoard } from './room-capacity'

function room(id: string, options: Partial<CampRoom> = {}): CampRoom {
  return {
    id, name: id, camp_year_id: 'camp', building: 'North', capacity: 2,
    created_at: '', updated_at: '', ...options,
  }
}

function camper(id: string, options: Partial<CampRegistration> = {}): CampRegistration {
  return {
    id, full_name: id, camp_year_id: 'camp', email: '', phone: '', role: 'Participant',
    status: 'registered', is_new_registrant: false, qr_code: '{}', created_at: '', updated_at: '',
    ...options,
  }
}

describe('room board capacity', () => {
  it('counts locked vacancies and retained cancelled assignments without adding cancelled campers to the roster', () => {
    const board = buildRoomsBoard(
      [room('N1'), room('S1', { building: 'South', is_locked: true, capacity: 4 })],
      [
        camper('Placed', { room_id: 'N1' }),
        camper('Cancelled', { room_id: 'N1', status: 'cancelled' }),
        camper('Locked occupant', { room_id: 'S1' }),
        camper('Waiting', { room_id: 'missing-room' }),
      ]
    )

    expect(board.summary).toMatchObject({
      registered: 3, assigned: 2, unassigned: 1, cancelledAssignments: 1, compatible: 0, shortfall: 1,
      beds: { capacity: 6, taken: 3, available: 0, held: 3, lockedRooms: 1 },
    })
    expect(board.occupantsByRoom.get('N1')?.map((person) => person.id)).toEqual(['Placed'])
    expect(board.occupancy.get('N1')).toBe(2)
  })

  it('does not let an over-capacity room erase available beds in another building', () => {
    const board = buildRoomsBoard(
      [room('N1', { capacity: 1 }), room('S1', { building: 'South' })],
      [camper('A', { room_id: 'N1' }), camper('B', { room_id: 'N1' }), camper('C')]
    )
    expect(board.summary.beds).toMatchObject({ capacity: 3, taken: 1, available: 2, overCapacityRooms: 1 })
    expect(board.summary.buildings[1]).toMatchObject({ name: 'South', available: 2 })
    expect(board.summary.shortfall).toBe(0)
  })

  it('shares mixed beds across known groups once and uses leftover beds for unspecified campers', () => {
    const board = buildRoomsBoard(
      [room('Men', { gender: 'Male', capacity: 4 }), room('Mixed', { capacity: 1 }), room('Women', { gender: 'Female', is_locked: true })],
      [camper('F1', { sex: 'Female' }), camper('F2', { sex: 'Female' }), camper('M', { sex: 'Male' }), camper('U')]
    )
    expect(board.summary.supply).toEqual({ Male: 4, Female: 0, Mixed: 1 })
    expect(board.summary.waiting).toEqual({ Male: 1, Female: 2, unspecified: 1 })
    expect(board.summary.beds.available).toBe(5)
    expect(board.summary.compatible).toBe(3)
    expect(board.summary.shortfall).toBe(1)
  })
})
