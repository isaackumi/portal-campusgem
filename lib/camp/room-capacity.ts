import type { CampRegistration, CampRoom, CampRoomGender } from '@/lib/types'
import { displayName, groupRoomsByBuilding } from './rooms-board'

export function availableRoomBeds(room: Pick<CampRoom, 'capacity' | 'is_locked'>, used: number) {
  return room.is_locked ? 0 : Math.max(0, room.capacity - used)
}

function summarizeBeds(rooms: readonly CampRoom[], occupancy: ReadonlyMap<string, number>) {
  const totals = {
    rooms: rooms.length,
    capacity: 0,
    taken: 0,
    available: 0,
    held: 0,
    lockedRooms: 0,
    overCapacityRooms: 0,
  }

  for (const room of rooms) {
    const used = occupancy.get(room.id) ?? 0
    const capacity = Math.max(0, room.capacity)
    const available = availableRoomBeds(room, used)
    totals.capacity += capacity
    totals.taken += Math.min(capacity, used)
    totals.available += available
    if (room.is_locked) {
      totals.lockedRooms++
      totals.held += Math.max(0, capacity - used)
    }
    if (used > capacity) totals.overCapacityRooms++
  }
  return totals
}

/** Uses the same bed claims as the allocation mutations, including retained cancelled assignments. */
export function buildRoomsBoard(rooms: readonly CampRoom[], registrations: readonly CampRegistration[]) {
  const roomsById = new Map(rooms.map((room) => [room.id, room]))
  const occupancy = new Map<string, number>()
  const occupantsByRoom = new Map<string, CampRegistration[]>()
  const people: CampRegistration[] = []
  const assignedIds: string[] = []
  const waiting = { Male: 0, Female: 0, unspecified: 0 }
  let cancelledAssignments = 0

  for (const person of registrations) {
    const roomId = person.room_id && roomsById.has(person.room_id) ? person.room_id : null
    if (roomId) occupancy.set(roomId, (occupancy.get(roomId) ?? 0) + 1)
    if (person.status === 'cancelled') {
      if (roomId) cancelledAssignments++
      continue
    }
    people.push(person)
    if (!roomId) {
      waiting[person.sex ?? 'unspecified']++
      continue
    }
    assignedIds.push(person.id)
    const list = occupantsByRoom.get(roomId) ?? []
    list.push(person)
    occupantsByRoom.set(roomId, list)
  }

  occupantsByRoom.forEach((list) => list.sort((a, b) => displayName(a).localeCompare(displayName(b))))
  const groups = groupRoomsByBuilding(rooms)
  const supply: Record<CampRoomGender, number> = { Male: 0, Female: 0, Mixed: 0 }
  for (const room of rooms) {
    supply[room.gender ?? 'Mixed'] += availableRoomBeds(room, occupancy.get(room.id) ?? 0)
  }

  const beds = summarizeBeds(rooms, occupancy)
  const unassigned = people.length - assignedIds.length
  // Allocate dedicated beds first, then shared beds, then any space left for campers with unspecified sex.
  const dedicated = Math.min(waiting.Male, supply.Male) + Math.min(waiting.Female, supply.Female)
  const shared = Math.min(waiting.Male + waiting.Female - dedicated, supply.Mixed)
  const flexible = Math.min(waiting.unspecified, beds.available - dedicated - shared)
  const compatible = dedicated + shared + flexible

  return {
    people,
    assignedIds,
    roomsById,
    occupancy,
    occupantsByRoom,
    summary: {
      beds,
      registered: people.length,
      assigned: assignedIds.length,
      unassigned,
      compatible,
      shortfall: unassigned - compatible,
      cancelledAssignments,
      waiting,
      supply,
      buildings: groups.map((group) => ({
        key: group.key,
        name: group.building,
        ...summarizeBeds(group.rooms, occupancy),
      })),
    },
  }
}

export type RoomsBoardSummary = ReturnType<typeof buildRoomsBoard>['summary']
