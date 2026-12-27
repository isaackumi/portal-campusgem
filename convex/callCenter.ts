/**
 * Call center: the shared queue's claims, calling sessions and WhatsApp templates. Server-only
 * (`*WithSecret`), reached through `lib/convex/call-center-bridge.ts`; the permission checks are in
 * `lib/actions/call-center.ts`.
 *
 * A mutation runs as one transaction, so `claimNextWithSecret` can look at the claims and take the
 * first free person without two callers ever getting the same one.
 */
import { v } from 'convex/values'
import { callSessionDeadline, isLiveSession, sessionChangeError } from './lib/states/callSession'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import type { Doc } from './_generated/dataModel'
import { assertServerSecret } from './lib/serverSecret'

// --- Claims ------------------------------------------------------------------------------------

/**
 * Take the next person to call: the caller's own unfinished claim if they have one in this list
 * (a reload never loses who they were on), otherwise the first candidate nobody holds. Candidates
 * come in queue order (lib/calls/queue.ts). Returns the target id, or null when nobody is free.
 */
export const claimNextWithSecret = mutation({
  args: {
    secret: v.string(),
    list_key: v.string(),
    session_id: v.optional(v.id('call_sessions')),
    caller_id: v.string(),
    candidate_ids: v.array(v.string()),
    ttl_ms: v.number(),
  },
  returns: v.union(v.string(), v.null()),
  handler: async (ctx, { secret, list_key, session_id, caller_id, candidate_ids, ttl_ms }) => {
    assertServerSecret(secret)
    const now = Date.now()
    const session = session_id
      ? await withLegacyActivity(ctx, await ctx.db.get(session_id))
      : await liveSessionDoc(ctx, list_key)
    if (!session || session.list_key !== list_key || !isLiveSession(session, now)) {
      throw new Error('This calling session has ended. Open the current session to continue.')
    }
    const mine = await ctx.db
      .query('call_claims')
      .withIndex('by_caller', (q) => q.eq('caller_id', caller_id))
      .collect()
    const held = mine.find((c) => c.list_key === list_key && c.expires_at > now && candidate_ids.includes(c.target_id))
    if (held) {
      await ctx.db.patch(held._id, { expires_at: now + ttl_ms })
      return held.target_id
    }
    // Anything else this caller held in this list is let go: one person at a time.
    for (const c of mine) if (c.list_key === list_key) await ctx.db.delete(c._id)
    for (const target_id of candidate_ids.slice(0, 500)) {
      const claim = await ctx.db
        .query('call_claims')
        .withIndex('by_list_target', (q) => q.eq('list_key', list_key).eq('target_id', target_id))
        .first()
      if (claim && claim.expires_at > now) continue
      if (claim) await ctx.db.delete(claim._id)
      await ctx.db.insert('call_claims', { list_key, session_id: session._id, target_id, caller_id, claimed_at: now, expires_at: now + ttl_ms })
      await ctx.db.patch(session._id, { last_activity_at: now })
      return target_id
    }
    return null
  },
})

/** Let a person go (an outcome was recorded, or the caller skipped them). Only the holder's claim. */
export const releaseClaimWithSecret = mutation({
  args: { secret: v.string(), list_key: v.string(), caller_id: v.string(), target_id: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret, list_key, caller_id, target_id }) => {
    assertServerSecret(secret)
    const claim = await ctx.db
      .query('call_claims')
      .withIndex('by_list_target', (q) => q.eq('list_key', list_key).eq('target_id', target_id))
      .first()
    if (claim && claim.caller_id === caller_id) await ctx.db.delete(claim._id)
    return null
  },
})

/** Who holds whom right now in a list (expired claims left out). */
export const listClaimsWithSecret = query({
  args: { secret: v.string(), list_key: v.string(), now: v.optional(v.number()) },
  returns: v.array(v.object({
    target_id: v.string(), caller_id: v.string(), claimed_at: v.number(), session_id: v.optional(v.id('call_sessions')),
  })),
  handler: async (ctx, { secret, list_key, now = Date.now() }) => {
    assertServerSecret(secret)
    const claims = await ctx.db
      .query('call_claims')
      .withIndex('by_list', (q) => q.eq('list_key', list_key))
      .collect()
    return claims
      .filter((c) => c.expires_at > now)
      .map((c) => ({ target_id: c.target_id, caller_id: c.caller_id, claimed_at: c.claimed_at, session_id: c.session_id }))
  },
})

// --- Sessions ----------------------------------------------------------------------------------

const sessionShape = v.object({
  id: v.string(),
  list_key: v.string(),
  title: v.string(),
  segment: v.string(),
  started_by: v.string(),
  started_at: v.number(),
  ended_at: v.optional(v.number()),
  end_reason: v.optional(v.union(v.literal('manual'), v.literal('inactivity'), v.literal('time_limit'))),
  expires_at: v.number(),
  status: v.string(),
  same_gender: v.optional(v.boolean()),
  created: v.optional(v.boolean()),
})

type SessionDoc = Doc<'call_sessions'>

async function withLegacyActivity(ctx: QueryCtx | MutationCtx, doc: SessionDoc | null) {
  if (!doc || doc.status !== 'live' || doc.last_activity_at !== undefined) return doc
  const lastCall = await ctx.db.query('call_session_outcomes')
    .withIndex('by_session', (q) => q.eq('session_id', doc._id)).order('desc').first()
  return { ...doc, last_activity_at: Math.max(doc.started_at, lastCall?.at ?? 0) }
}

async function liveSessionDoc(ctx: QueryCtx | MutationCtx, listKey: string) {
  const doc = await ctx.db.query('call_sessions')
    .withIndex('by_list_status', (q) => q.eq('list_key', listKey).eq('status', 'live')).first()
  return withLegacyActivity(ctx, doc)
}

function expiredSession(doc: SessionDoc) {
  const { at, reason } = callSessionDeadline(doc)
  return { status: 'ended' as const, ended_at: at, end_reason: reason }
}

function sessionOut(doc: SessionDoc) {
  return {
    id: doc._id as string,
    list_key: doc.list_key,
    title: doc.title,
    segment: doc.segment,
    started_by: doc.started_by,
    started_at: doc.started_at,
    ...(doc.ended_at !== undefined ? { ended_at: doc.ended_at } : {}),
    end_reason: doc.end_reason,
    expires_at: callSessionDeadline(doc).at,
    status: doc.status,
    ...(doc.same_gender !== undefined ? { same_gender: doc.same_gender } : {}),
  }
}

/** The live session for a list, if one is running. */
export const getLiveSessionWithSecret = query({
  args: { secret: v.string(), list_key: v.string(), now: v.optional(v.number()) },
  returns: v.union(sessionShape, v.null()),
  handler: async (ctx, { secret, list_key, now = Date.now() }) => {
    assertServerSecret(secret)
    const live = await liveSessionDoc(ctx, list_key)
    return live && isLiveSession(live, now) ? sessionOut(live) : null
  },
})

export const getSessionOverviewWithSecret = query({
  args: { secret: v.string(), list_key: v.string(), now: v.number() },
  returns: v.object({ live: v.union(sessionShape, v.null()), lastEnded: v.union(sessionShape, v.null()) }),
  handler: async (ctx, { secret, list_key, now }) => {
    assertServerSecret(secret)
    const [candidate, lastEnded] = await Promise.all([
      liveSessionDoc(ctx, list_key),
      ctx.db.query('call_sessions')
        .withIndex('by_list_status', (q) => q.eq('list_key', list_key).eq('status', 'ended')).order('desc').first(),
    ])
    if (candidate && !isLiveSession(candidate, now)) {
      return { live: null, lastEnded: sessionOut({ ...candidate, ...expiredSession(candidate) }) }
    }
    return { live: candidate ? sessionOut(candidate) : null, lastEnded: lastEnded ? sessionOut(lastEnded) : null }
  },
})

/** Start a session for a list (or return the one already live, so two managers can't start two). */
export const startSessionWithSecret = mutation({
  args: { secret: v.string(), list_key: v.string(), title: v.string(), segment: v.string(), started_by: v.string(), same_gender: v.optional(v.boolean()) },
  returns: sessionShape,
  handler: async (ctx, { secret, list_key, title, segment, started_by, same_gender }) => {
    assertServerSecret(secret)
    const now = Date.now()
    const live = await liveSessionDoc(ctx, list_key)
    if (live && isLiveSession(live, now)) return { ...sessionOut(live), created: false }
    if (live) await ctx.db.patch(live._id, expiredSession(live))
    const id = await ctx.db.insert('call_sessions', {
      list_key,
      title: title.slice(0, 80),
      segment,
      started_by,
      started_at: now,
      last_activity_at: now,
      status: 'live',
      ...(same_gender !== undefined ? { same_gender } : {}),
    })
    const doc = await ctx.db.get(id)
    if (!doc) throw new Error('Could not start the session')
    return { ...sessionOut(doc), created: true }
  },
})

/** Change who the live session works through (all / new / returning), and the gender rule. */
export const setSessionSegmentWithSecret = mutation({
  args: { secret: v.string(), session_id: v.id('call_sessions'), segment: v.string(), same_gender: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { secret, session_id, segment, same_gender }) => {
    assertServerSecret(secret)
    const now = Date.now()
    const refused = sessionChangeError(await withLegacyActivity(ctx, await ctx.db.get(session_id)), now)
    if (refused) throw new Error(refused)
    await ctx.db.patch(session_id, { segment, last_activity_at: now, ...(same_gender !== undefined ? { same_gender } : {}) })
    return null
  },
})

/**
 * End a session: nobody new is handed out. Claims are left to run out on their own, so someone in
 * the middle of a call can still save what the person said.
 */
export const endSessionWithSecret = mutation({
  args: { secret: v.string(), session_id: v.id('call_sessions') },
  returns: v.null(),
  handler: async (ctx, { secret, session_id }) => {
    assertServerSecret(secret)
    const session = await ctx.db.get(session_id)
    if (!session || session.status === 'ended') return null
    const now = Date.now()
    const withActivity = await withLegacyActivity(ctx, session)
    await ctx.db.patch(session_id, withActivity && !isLiveSession(withActivity, now)
      ? expiredSession(withActivity)
      : { status: 'ended', ended_at: now, end_reason: 'manual' })
    return null
  },
})

export const keepSessionOpenWithSecret = mutation({
  args: { secret: v.string(), session_id: v.id('call_sessions') },
  returns: v.null(),
  handler: async (ctx, { secret, session_id }) => {
    assertServerSecret(secret)
    const now = Date.now()
    const refused = sessionChangeError(await withLegacyActivity(ctx, await ctx.db.get(session_id)), now)
    if (refused) throw new Error(refused)
    await ctx.db.patch(session_id, { last_activity_at: now })
    return null
  },
})

/** Persist expired sessions even when every caller has closed the app. */
export const expireStaleSessions = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now()
    const sessions = await ctx.db.query('call_sessions').withIndex('by_status', (q) => q.eq('status', 'live')).collect()
    await Promise.all(sessions.map(async (doc) => {
      const session = await withLegacyActivity(ctx, doc)
      if (session && !isLiveSession(session, now)) await ctx.db.patch(session._id, expiredSession(session))
    }))
  },
})

/** I'm here: join the session, or say so again (the board shows who was seen lately). */
export const heartbeatWithSecret = mutation({
  args: { secret: v.string(), session_id: v.id('call_sessions'), user_id: v.string(), name: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret, session_id, user_id, name }) => {
    assertServerSecret(secret)
    const now = Date.now()
    if (!isLiveSession(await withLegacyActivity(ctx, await ctx.db.get(session_id)), now)) return null
    const row = await ctx.db
      .query('call_session_people')
      .withIndex('by_session_user', (q) => q.eq('session_id', session_id).eq('user_id', user_id))
      .first()
    // Presence tracks who is viewing the session. Calling activity controls expiry.
    if (row && (now - row.last_seen >= 30_000 || row.name !== name)) await ctx.db.patch(row._id, { last_seen: now, name })
    else if (row) return null
    else await ctx.db.insert('call_session_people', { session_id, user_id, name, joined_at: now, last_seen: now })
    return null
  },
})

/** Note an outcome made during a session, for the board. */
export const recordSessionOutcomeWithSecret = mutation({
  args: {
    secret: v.string(),
    session_id: v.id('call_sessions'),
    caller_id: v.string(),
    target_id: v.string(),
    target_name: v.string(),
    outcome: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const session = await withLegacyActivity(ctx, await ctx.db.get(args.session_id))
    if (!session) return null
    const now = Date.now()
    await ctx.db.insert('call_session_outcomes', {
      session_id: args.session_id,
      caller_id: args.caller_id,
      target_id: args.target_id,
      target_name: args.target_name.slice(0, 120),
      outcome: args.outcome,
      at: now,
    })
    if (isLiveSession(session, now)) await ctx.db.patch(session._id, { last_activity_at: now })
    return null
  },
})

/** Everything the board shows for a session: who is in it, and the outcomes so far. */
export const getSessionBoardWithSecret = query({
  args: { secret: v.string(), session_id: v.id('call_sessions') },
  returns: v.object({
    people: v.array(v.object({ user_id: v.string(), name: v.string(), joined_at: v.number(), last_seen: v.number() })),
    outcomes: v.array(
      v.object({ caller_id: v.string(), target_id: v.string(), target_name: v.string(), outcome: v.string(), at: v.number() })
    ),
  }),
  handler: async (ctx, { secret, session_id }) => {
    assertServerSecret(secret)
    const people = await ctx.db
      .query('call_session_people')
      .withIndex('by_session', (q) => q.eq('session_id', session_id))
      .collect()
    const outcomes = await ctx.db
      .query('call_session_outcomes')
      .withIndex('by_session', (q) => q.eq('session_id', session_id))
      .collect()
    return {
      people: people.map((p) => ({ user_id: p.user_id, name: p.name, joined_at: p.joined_at, last_seen: p.last_seen })),
      outcomes: outcomes.map((o) => ({ caller_id: o.caller_id, target_id: o.target_id, target_name: o.target_name, outcome: o.outcome, at: o.at })),
    }
  },
})

// --- Templates ---------------------------------------------------------------------------------

const templateShape = v.object({
  key: v.string(),
  name: v.string(),
  body: v.string(),
  audience: v.union(v.literal('camp'), v.literal('members'), v.literal('any')),
  position: v.number(),
  archived: v.optional(v.boolean()),
  channel: v.optional(v.string()),
  owner_id: v.optional(v.string()),
})

/** Templates managers have saved (the app's defaults live in code). */
export const listTemplatesWithSecret = query({
  args: { secret: v.string() },
  returns: v.array(templateShape),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)
    const rows = await ctx.db.query('message_templates').collect()
    return rows.map((r) => ({
      key: r.key,
      name: r.name,
      body: r.body,
      audience: r.audience,
      position: r.position,
      ...(r.archived !== undefined ? { archived: r.archived } : {}),
      ...(r.channel ? { channel: r.channel } : {}),
      ...(r.owner_id ? { owner_id: r.owner_id } : {}),
    }))
  },
})

/** Save a template by key (a default's key replaces that default). */
export const saveTemplateWithSecret = mutation({
  args: { secret: v.string(), template: templateShape, updated_by: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret, template, updated_by }) => {
    assertServerSecret(secret)
    const row = await ctx.db
      .query('message_templates')
      .withIndex('by_key', (q) => q.eq('key', template.key))
      .first()
    const doc = { ...template, updated_by, updated_at: Date.now() }
    if (row) await ctx.db.patch(row._id, doc)
    else await ctx.db.insert('message_templates', doc)
    return null
  },
})

/** Put a default back as the app ships it (removes the saved copy). */
export const resetTemplateWithSecret = mutation({
  args: { secret: v.string(), key: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret, key }) => {
    assertServerSecret(secret)
    const row = await ctx.db
      .query('message_templates')
      .withIndex('by_key', (q) => q.eq('key', key))
      .first()
    if (row) await ctx.db.delete(row._id)
    return null
  },
})

// --- SMS number changes ------------------------------------------------------------------------

/** Every number change (small: one row per changed number). */
export const listNumberChangesWithSecret = query({
  args: { secret: v.string() },
  returns: v.array(v.object({ from_phone: v.string(), to_phone: v.string() })),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)
    const rows = await ctx.db.query('sms_number_changes').collect()
    return rows.map((r) => ({ from_phone: r.from_phone, to_phone: r.to_phone }))
  },
})

/** Texts to `from_phone` go to `to_phone` from now on (keys are 233… digits). */
export const setNumberChangeWithSecret = mutation({
  args: { secret: v.string(), from_phone: v.string(), to_phone: v.string(), set_by: v.string(), context: v.optional(v.string()) },
  returns: v.null(),
  handler: async (ctx, { secret, from_phone, to_phone, set_by, context }) => {
    assertServerSecret(secret)
    if (!from_phone || !to_phone) throw new Error('Both numbers are needed.')
    const row = await ctx.db
      .query('sms_number_changes')
      .withIndex('by_from', (q) => q.eq('from_phone', from_phone))
      .first()
    // Back to the original number: no change to keep.
    if (from_phone === to_phone) {
      if (row) await ctx.db.delete(row._id)
      return null
    }
    const doc = { from_phone, to_phone, set_by, set_at: Date.now(), ...(context ? { context } : {}) }
    if (row) await ctx.db.patch(row._id, doc)
    else await ctx.db.insert('sms_number_changes', doc)
    // A new number that had itself been moved elsewhere is now in use again: drop that old move.
    const back = await ctx.db
      .query('sms_number_changes')
      .withIndex('by_from', (q) => q.eq('from_phone', to_phone))
      .first()
    if (back) await ctx.db.delete(back._id)
    return null
  },
})

// --- Call team ---------------------------------------------------------------------------------

const teamShape = v.object({
  user_id: v.string(),
  gender: v.optional(v.union(v.literal('Male'), v.literal('Female'))),
  takes: v.union(v.literal('all'), v.literal('new'), v.literal('returning')),
  max: v.optional(v.number()),
  active: v.boolean(),
})

export const listCallTeamWithSecret = query({
  args: { secret: v.string() },
  returns: v.array(teamShape),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)
    const rows = await ctx.db.query('call_team').collect()
    return rows.map((r) => ({
      user_id: r.user_id,
      takes: r.takes,
      active: r.active,
      ...(r.gender ? { gender: r.gender } : {}),
      ...(r.max !== undefined ? { max: r.max } : {}),
    }))
  },
})

/** Add someone to the call team, or change how they're given calls. */
export const saveCallTeamMemberWithSecret = mutation({
  args: { secret: v.string(), member: teamShape, added_by: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret, member, added_by }) => {
    assertServerSecret(secret)
    const row = await ctx.db
      .query('call_team')
      .withIndex('by_user', (q) => q.eq('user_id', member.user_id))
      .first()
    const doc = {
      user_id: member.user_id,
      takes: member.takes,
      active: member.active,
      gender: member.gender,
      max: member.max,
    }
    // A patch clears gender or max when they come back empty; a new row simply leaves them out.
    if (row) await ctx.db.patch(row._id, doc)
    else
      await ctx.db.insert('call_team', {
        user_id: member.user_id,
        takes: member.takes,
        active: member.active,
        ...(member.gender ? { gender: member.gender } : {}),
        ...(member.max !== undefined ? { max: member.max } : {}),
        added_by,
        added_at: Date.now(),
      })
    return null
  },
})

export const removeCallTeamMemberWithSecret = mutation({
  args: { secret: v.string(), user_id: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret, user_id }) => {
    assertServerSecret(secret)
    const row = await ctx.db
      .query('call_team')
      .withIndex('by_user', (q) => q.eq('user_id', user_id))
      .first()
    if (row) await ctx.db.delete(row._id)
    return null
  },
})

// --- History -------------------------------------------------------------------------------------

/** Old call rows kept only a label in `notes` ("Confirmed attending — …"); read the outcome back. */
const LABEL_TO_OUTCOME: Array<[string, string]> = [
  ['Confirmed attending', 'confirmed'],
  ['Confirmed', 'confirmed'],
  ['Not sure yet', 'maybe'],
  ['Not coming', 'declined'],
  ['No answer', 'unreachable'],
  ['Not confirmed', 'unconfirmed'],
]

function readOutcome(notes: string | undefined): { outcome: string | null; note: string | null; viaLink: boolean } {
  const text = (notes ?? '').trim()
  for (const [label, outcome] of LABEL_TO_OUTCOME) {
    if (text === label || text.startsWith(`${label} — `) || text.startsWith(`${label} via link`)) {
      const viaLink = text.startsWith(`${label} via link`)
      const rest = text.slice((viaLink ? `${label} via link` : label).length).replace(/^ — /, '').trim()
      return { outcome, note: rest || null, viaLink }
    }
  }
  return { outcome: null, note: text || null, viaLink: false }
}

/**
 * Every call made for one camp year (from each registration's interactions, so calls made before
 * sessions existed are included), every calling session, and the callers' names.
 */
export const callHistoryWithSecret = query({
  args: { secret: v.string(), camp_year_id: v.string(), list_key: v.string() },
  returns: v.any(),
  handler: async (ctx, { secret, camp_year_id, list_key }) => {
    assertServerSecret(secret)
    const regs = await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .collect()
    const calls: Array<Record<string, unknown>> = []
    for (const reg of regs) {
      const rows = await ctx.db
        .query('camp_interactions')
        .withIndex('by_registration', (q) => q.eq('registration_id', String(reg._id)))
        .collect()
      for (const r of rows) {
        if (r.interaction_type !== 'call' && r.interaction_type !== 'status_change') continue
        const parsed = readOutcome(r.notes)
        const viaLink = Boolean(r.via_link) || parsed.viaLink || r.performed_by === 'self'
        calls.push({
          id: String(r._id),
          registration_id: String(reg._id),
          name: reg.full_name,
          phone: reg.phone ?? null,
          caller_id: viaLink ? null : r.performed_by,
          kind: viaLink ? 'link' : r.interaction_type === 'call' ? 'call' : 'change',
          outcome: r.outcome ?? parsed.outcome,
          note: parsed.note,
          at: r.updated_at ?? r._creationTime,
          session_id: r.session_id ?? null,
          started_at: r.started_at ?? null,
        })
      }
    }
    const sessions = await ctx.db
      .query('call_sessions')
      .withIndex('by_list_status', (q) => q.eq('list_key', list_key))
      .collect()
    const sessionInfo = []
    for (const s of sessions) {
      const people = await ctx.db
        .query('call_session_people')
        .withIndex('by_session', (q) => q.eq('session_id', s._id))
        .collect()
      sessionInfo.push({
        id: String(s._id),
        title: s.title,
        started_at: s.started_at,
        ended_at: s.ended_at ?? null,
        status: s.status,
        people: people.map((p) => p.user_id),
      })
    }
    const callerIds = Array.from(new Set(calls.map((c) => c.caller_id).filter((id): id is string => typeof id === 'string')))
    const callers: Record<string, string> = {}
    for (const id of callerIds) {
      const uid = ctx.db.normalizeId('users', id)
      const user = uid ? await ctx.db.get(uid) : null
      if (user) callers[id] = user.full_name
    }
    return { calls, sessions: sessionInfo, callers }
  },
})
