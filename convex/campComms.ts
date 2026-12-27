import { v } from 'convex/values'
import { query, type QueryCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { assertServerSecret } from './lib/serverSecret'
import { normalizeGhanaPhone } from './lib/phone'
import { normalizePersonNameKey } from '../lib/camp/person-identity'
import { displayName } from '../lib/camp/rooms-board'

function groupContactKey(phone: string, name: string) {
  return phone + ':' + normalizePersonNameKey(name)
}

async function groupAudience(ctx: QueryCtx, groupId: Id<'groups'>, roster: Doc<'camp_registrations'>[]) {
  const group = await ctx.db.get(groupId)
  if (!group?.is_active) throw new Error('This group is unavailable.')
  const memberships = await ctx.db.query('group_memberships')
    .withIndex('by_group_id', (q) => q.eq('group_id', String(groupId))).collect()
  const users = await Promise.all(memberships.filter((row) => row.is_active).map(async (row) => {
    const memberId = ctx.db.normalizeId('members', row.member_id)
    const member = memberId ? await ctx.db.get(memberId) : null
    const userId = member ? ctx.db.normalizeId('users', member.user_id) : null
    return userId ? ctx.db.get(userId) : null
  }))
  const userIds = new Set(users.flatMap((user) => user ? [String(user._id)] : []))
  const contacts = new Set(users.flatMap((user) => user?.phone
    ? [groupContactKey(normalizeGhanaPhone(user.phone), user.full_name)]
    : []))
  const occurrences = new Map<string, number>()
  for (const registration of roster) {
    if (registration.status === 'cancelled') continue
    const phone = normalizeGhanaPhone(registration.phone)
    if (phone) occurrences.set(phone, (occurrences.get(phone) ?? 0) + 1)
  }
  return (registration: Doc<'camp_registrations'>) => {
    if (registration.user_id) return userIds.has(registration.user_id)
    const phone = normalizeGhanaPhone(registration.phone)
    return occurrences.get(phone) === 1 && contacts.has(groupContactKey(phone, displayName(registration)))
  }
}

export const optionsWithSecret = query({
  args: { secret: v.string(), yearId: v.id('camp_years') },
  handler: async (ctx, { secret, yearId }) => {
    assertServerSecret(secret)
    const year = String(yearId)
    const [rooms, groups, sessions, roster] = await Promise.all([
      ctx.db.query('camp_rooms').withIndex('by_camp_year', (q) => q.eq('camp_year_id', year)).collect(),
      ctx.db.query('groups').withIndex('by_active', (q) => q.eq('is_active', true)).collect(),
      ctx.db.query('camp_activities').withIndex('by_camp_year_date', (q) => q.eq('camp_year_id', year)).collect(),
      ctx.db.query('camp_registrations').withIndex('by_camp_year', (q) => q.eq('camp_year_id', year)).collect(),
    ])
    return {
      rooms: rooms.map(({ _id, name, building }) => ({ id: String(_id), name, building }))
        .sort((a, b) => (a.building ?? '').localeCompare(b.building ?? '') || a.name.localeCompare(b.name, undefined, { numeric: true })),
      groups: groups.map(({ _id, name }) => ({ id: String(_id), name })).sort((a, b) => a.name.localeCompare(b.name)),
      roles: Array.from(new Set(roster.filter((reg) => reg.status !== 'cancelled').map((reg) => reg.role).filter(Boolean))).sort(),
      sessions: sessions.filter((session) => session.status !== 'cancelled').map((session) => ({
        id: String(session._id), title: session.title || 'Session', date: session.date ?? '', time: session.start_time ?? '',
      })).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.title.localeCompare(b.title)),
    }
  },
})

export const recipientsWithSecret = query({
  args: {
    secret: v.string(),
    yearId: v.id('camp_years'),
    ids: v.optional(v.array(v.string())),
    roomId: v.optional(v.id('camp_rooms')),
    groupId: v.optional(v.id('groups')),
    sessionId: v.optional(v.id('camp_activities')),
    status: v.optional(v.union(v.literal('checked_in'), v.literal('registered'))),
    role: v.optional(v.string()),
    payment: v.optional(v.string()),
    registrationType: v.optional(v.union(v.literal('new'), v.literal('returning'))),
    includeRoommates: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const yearId = String(args.yearId)
    const selected = args.ids ? new Set(args.ids) : null
    const [year, rooms, roster] = await Promise.all([
      ctx.db.get(args.yearId),
      ctx.db.query('camp_rooms').withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearId)).collect(),
      selected && !args.groupId
        ? Promise.all(Array.from(selected, async (id) => {
          const regId = ctx.db.normalizeId('camp_registrations', id)
          return regId ? ctx.db.get(regId) : null
        }))
        : ctx.db.query('camp_registrations').withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearId)).collect(),
    ])
    if (!year) throw new Error('Camp year not found.')
    const yearRoster = roster.filter((reg): reg is Doc<'camp_registrations'> => reg?.camp_year_id === yearId)
    const roomMap = new Map(rooms.map((room) => [String(room._id), room]))
    if (args.roomId && !roomMap.has(String(args.roomId))) throw new Error('This room is unavailable for the selected camp year.')

    const inGroup = args.groupId ? await groupAudience(ctx, args.groupId, yearRoster) : null
    let sessionIds: Set<string> | null = null
    if (args.sessionId) {
      const session = await ctx.db.get(args.sessionId)
      if (session?.camp_year_id !== yearId || session.status === 'cancelled') {
        throw new Error('This session is unavailable for the selected camp year.')
      }
      const attendance = await ctx.db.query('camp_session_attendances')
        .withIndex('by_activity', (q) => q.eq('activity_id', String(args.sessionId))).collect()
      sessionIds = new Set(attendance.filter((row) => row.camp_year_id === yearId).map((row) => row.registration_id))
    }

    const contacts = yearRoster.filter((reg) =>
      reg.status !== 'cancelled' &&
      (!selected || selected.has(String(reg._id))) &&
      (!args.roomId || reg.room_id === String(args.roomId)) &&
      (!inGroup || inGroup(reg)) &&
      (!sessionIds || sessionIds.has(String(reg._id))) &&
      (!args.status || reg.status === args.status) &&
      (!args.role || reg.role === args.role) &&
      (!args.payment || reg.payment_status === args.payment) &&
      (!args.registrationType || (args.registrationType === 'new') === reg.is_new_registrant)
    )

    const roomOccupants = new Map<string, Doc<'camp_registrations'>[]>()
    if (args.includeRoommates) {
      const occupiedRoomIds = new Set(contacts.flatMap((reg) => reg.room_id && roomMap.has(reg.room_id) ? [reg.room_id] : []))
      await Promise.all(Array.from(occupiedRoomIds, async (id) => {
        const list = await ctx.db.query('camp_registrations').withIndex('by_room', (q) => q.eq('room_id', id)).collect()
        roomOccupants.set(id, list.filter((reg) => reg.camp_year_id === yearId && reg.status !== 'cancelled'))
      }))
    }
    return contacts.map((reg) => {
      const room = reg.room_id ? roomMap.get(reg.room_id) : undefined
      const occupants = room ? roomOccupants.get(String(room._id)) : undefined
      const leader = occupants?.find((person) => String(person._id) === room?.room_leader_id)
      return {
        id: String(reg._id), name: displayName(reg), firstName: reg.first_name, lastName: reg.last_name,
        phone: reg.phone, email: reg.email, role: reg.role, status: reg.status, code: reg.check_in_code || reg.qr_code,
        roomName: room?.name, building: room?.building,
        roomLeader: leader ? displayName(leader) : undefined,
        roommates: occupants?.filter((person) => person._id !== reg._id).map(displayName).join(', '),
      }
    }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  },
})

export const historyRowWithSecret = query({
  args: { secret: v.string(), yearId: v.string(), id: v.id('camp_communications') },
  handler: async (ctx, { secret, yearId, id }) => {
    assertServerSecret(secret)
    const message = await ctx.db.get(id)
    return message?.camp_year_id === yearId ? message : null
  },
})
