import { ConvexError, v } from 'convex/values'
import { callOutcomeError, checkInError, isSettledConfirmation, registrationStatusChangeError, type RegistrationStatus } from './lib/states/campRegistration'
import { query, mutation, type MutationCtx } from './_generated/server'
import { requireAuth } from './lib/access'
import { assertServerSecret } from './lib/serverSecret'
import { extractBirthdayParts, memberDobIsoFromCampRegistration } from './lib/birthday'
import { allocateCampCheckInCode } from './lib/campCheckInCode'
import { sealMemberCheckIn } from './lib/rlcCheckInCode'
import { insertCampRegistrationPublic } from './lib/campRegistrationInsert'
import { campRegistrationDuplicateStatus } from './lib/campRegistrationDuplicate'
import { CAMP_DAILY_SESSION_META, CAMP_DAILY_SESSION_PERIODS, matchDailySessionPeriod, validateCampSessionTimes } from '../lib/camp/daily-sessions'
import {
  isValidGhanaPhone,
  normalizeGhanaPhone,
  phoneLookupVariants,
  sanitizePhoneInput,
} from './lib/phone'
import {
  collectImportContactWarnings,
  importPhoneDedupeKey,
  isValidImportEmail,
  resolveImportPhoneForStorage,
} from './lib/importContact'
import {
  mergeCamperDirectoryBuckets,
  type CamperDirectoryBucket,
} from './lib/personIdentity'

const directoryRoleValue = v.union(
  v.literal('admin'),
  v.literal('pastor'),
  v.literal('elder'),
  v.literal('finance_officer'),
  v.literal('campus_leader'),
  v.literal('member'),
  v.literal('visitor')
)

async function findUserDocByPhone(ctx: MutationCtx, phoneRaw: string) {
  for (const candidate of phoneLookupVariants(phoneRaw)) {
    const byPhone = await ctx.db
      .query('users')
      .withIndex('by_phone', (q) => q.eq('phone', candidate))
      .first()
    if (byPhone) return byPhone
  }
  const target = normalizeGhanaPhone(phoneRaw)
  if (!target) return null
  for (const user of await ctx.db.query('users').collect()) {
    if (user.phone && normalizeGhanaPhone(String(user.phone)) === target) return user
  }
  return null
}

/** Admin: camp years */
export const listCampYears = query({
  args: {},
  returns: v.array(v.any()),
  handler: async (ctx) => {
    await requireAuth(ctx)
    return await ctx.db.query('camp_years').order('desc').collect()
  },
})

export const activeCampYear = query({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    await requireAuth(ctx)
    return await ctx.db
      .query('camp_years')
      .withIndex('by_active', (q) => q.eq('is_active', true))
      .first()
  },
})

/** Public registration — tighten before production (rate limits, captcha). */
export const getRegistrationYearPublic = query({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const years = await ctx.db.query('camp_years').collect()
    const open = years.find((y: { registration_open?: boolean }) => y.registration_open)
    return open ?? null
  },
})

/** Public read of a single year (for deep links / server actions). */
export const getCampYearByIdPublic = query({
  args: { id: v.id('camp_years') },
  returns: v.any(),
  handler: async (ctx, { id }) => {
    return await ctx.db.get('camp_years', id)
  },
})

/** Public read by calendar year (e.g. 2026). */
export const getCampYearByYearPublic = query({
  args: { year: v.number() },
  returns: v.any(),
  handler: async (ctx, { year }) => {
    return await ctx.db
      .query('camp_years')
      .withIndex('by_year', (q) => q.eq('year', year))
      .first()
  },
})

/** Public duplicate check before camp registration submit (legacy page + forms). */
export const checkCampRegistrationDuplicatePublic = query({
  args: {
    camp_year_id: v.string(),
    phone: v.string(),
    email: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    return await campRegistrationDuplicateStatus(
      ctx,
      args.camp_year_id,
      args.phone,
      args.email
    )
  },
})

/** Public lookup for returning campers (prefill current-year registration). */
export const lookupCamperByPhonePublic = query({
  args: {
    phone: v.string(),
    camp_year_id: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, { phone, camp_year_id }) => {
    const seen = new Set<string>()
    const registrations: Array<Record<string, unknown> & { _id: string; _creationTime: number }> = []

    for (const variant of phoneLookupVariants(phone)) {
      const rows = await ctx.db
        .query('camp_registrations')
        .withIndex('by_phone', (q) => q.eq('phone', variant))
        .collect()
      for (const row of rows) {
        const id = String(row._id)
        if (seen.has(id)) continue
        seen.add(id)
        registrations.push(row as Record<string, unknown> & { _id: string; _creationTime: number })
      }
    }

    registrations.sort((a, b) => b._creationTime - a._creationTime)
    const profile = registrations[0] ?? null
    const currentYearRegistration =
      camp_year_id != null
        ? registrations.find((row) => String(row.camp_year_id) === camp_year_id) ?? null
        : null

    return {
      found: profile != null,
      previous_registrations: registrations.length,
      profile,
      current_year_registration: currentYearRegistration,
      already_registered_this_year: currentYearRegistration != null,
    }
  },
})

/**
 * Server-only: Next.js server actions call with CAMP_CONVEX_SERVER_SECRET
 * (set the same value locally and via `npx convex env set CAMP_CONVEX_SERVER_SECRET ...`).
 */
export const listRegistrationsWithSecret = query({
  args: { camp_year_id: v.string(), secret: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { camp_year_id, secret }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .order('desc')
      .collect()
  },
})

/**
 * Public self-serve registration (no auth). Matches lib/actions/camp registerCamper rules.
 */
export const registerCamperPublic = mutation({
  args: {
    camp_year_id: v.id('camp_years'),
    first_name: v.string(),
    last_name: v.string(),
    full_name: v.optional(v.string()),
    email: v.optional(v.string()),
    phone: v.string(),
    facebook_username: v.optional(v.string()),
    sex: v.union(v.literal('Male'), v.literal('Female')),
    date_of_birth: v.optional(v.string()),
    birth_month: v.optional(v.number()),
    birth_day: v.optional(v.number()),
    age_bracket: v.string(),
    address_school_work: v.string(),
    education_level: v.string(),
    highest_qualification: v.string(),
    residence: v.string(),
    times_attended: v.number(),
    has_nhis_card: v.boolean(),
    nhis_card_expiry_date: v.optional(v.string()),
    has_health_challenge: v.boolean(),
    health_challenges: v.optional(v.array(v.string())),
    other_health_challenge: v.optional(v.string()),
    parent_name: v.string(),
    parent_contact: v.string(),
    whatsapp: v.optional(v.string()),
    camp_location: v.optional(v.string()),
    registration_notes: v.optional(v.string()),
    role: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    return await insertCampRegistrationPublic(ctx, args)
  },
})

export const listRegistrations = query({
  args: { camp_year_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { camp_year_id }) => {
    await requireAuth(ctx)
    return await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .collect()
  },
})

export const getRegistration = query({
  args: { id: v.id('camp_registrations') },
  returns: v.any(),
  handler: async (ctx, { id }) => {
    await requireAuth(ctx)
    return await ctx.db.get('camp_registrations', id)
  },
})

export const getRegistrationByQr = query({
  args: { qr_code: v.string() },
  returns: v.any(),
  handler: async (ctx, { qr_code }) => {
    await requireAuth(ctx)
    return await ctx.db
      .query('camp_registrations')
      .withIndex('by_qr_code', (q) => q.eq('qr_code', qr_code))
      .first()
  },
})

function assertRoomAssignmentUnchanged(
  current: { room_id?: string; camp_year_id: string },
  patch: Record<string, unknown>
) {
  if ('room_id' in patch && patch.room_id !== current.room_id) {
    throw new Error('Use Room assignment to change a camper’s room.')
  }
  if (current.room_id && 'camp_year_id' in patch && patch.camp_year_id !== current.camp_year_id) {
    throw new Error('Remove the room assignment before moving this registration to another camp year.')
  }
}

export const updateRegistration = mutation({
  args: {
    id: v.id('camp_registrations'),
    patch: v.any(),
  },
  returns: v.id('camp_registrations'),
  handler: async (ctx, { id, patch }) => {
    await requireAuth(ctx)
    if (patch && typeof patch === 'object' && ('room_id' in patch || 'camp_year_id' in patch)) {
      const current = await ctx.db.get(id)
      if (!current) throw new Error('Registration not found.')
      assertRoomAssignmentUnchanged(current, patch)
    }
    await ctx.db.patch('camp_registrations', id, { ...patch, updated_at: Date.now() })
    return id
  },
})

export const addInteraction = mutation({
  args: {
    registration_id: v.string(),
    performed_by: v.string(),
    interaction_type: v.union(
      v.literal('call'),
      v.literal('note'),
      v.literal('status_change'),
      v.literal('sms'),
      v.literal('email')
    ),
    notes: v.optional(v.string()),
  },
  returns: v.id('camp_interactions'),
  handler: async (ctx, args) => {
    await requireAuth(ctx)
    const now = Date.now()
    return await ctx.db.insert('camp_interactions', {
      ...args,
      updated_at: now,
    })
  },
})

export const listInteractions = query({
  args: { registration_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { registration_id }) => {
    await requireAuth(ctx)
    return await ctx.db
      .query('camp_interactions')
      .withIndex('by_registration', (q) => q.eq('registration_id', registration_id))
      .order('desc')
      .collect()
  },
})

// --- Server-secret admin API (Next.js server actions + CAMP_CONVEX_SERVER_SECRET) ---

export const getAllCampYearsWithSecret = query({
  args: { secret: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)
    return await ctx.db.query('camp_years').order('desc').collect()
  },
})

export const createCampYearWithSecret = mutation({
  args: {
    secret: v.string(),
    year: v.number(),
    theme: v.string(),
    start_date: v.string(),
    end_date: v.string(),
    is_active: v.boolean(),
    registration_open: v.boolean(),
    flyer_image_url: v.optional(v.union(v.string(), v.null())),
    venue: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const now = Date.now()
    const id = await ctx.db.insert('camp_years', {
      year: args.year,
      theme: args.theme,
      start_date: args.start_date,
      end_date: args.end_date,
      is_active: args.is_active,
      registration_open: args.registration_open,
      flyer_image_url: args.flyer_image_url,
      venue: args.venue,
      updated_at: now,
    })

    if (args.is_active) {
      for (const y of await ctx.db.query('camp_years').collect()) {
        if (String(y._id) !== String(id)) {
          await ctx.db.patch(y._id, { is_active: false, updated_at: now })
        }
      }
    }

    return await ctx.db.get('camp_years', id)
  },
})

export const updateCampYearWithSecret = mutation({
  args: {
    secret: v.string(),
    yearId: v.id('camp_years'),
    theme: v.string(),
    start_date: v.string(),
    end_date: v.string(),
    is_active: v.boolean(),
    registration_open: v.boolean(),
    flyer_image_url: v.optional(v.union(v.string(), v.null())),
    venue: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const now = Date.now()
    await ctx.db.patch(args.yearId, {
      theme: args.theme,
      start_date: args.start_date,
      end_date: args.end_date,
      is_active: args.is_active,
      registration_open: args.registration_open,
      flyer_image_url: args.flyer_image_url,
      venue: args.venue,
      updated_at: now,
    })

    if (args.is_active) {
      for (const y of await ctx.db.query('camp_years').collect()) {
        if (String(y._id) !== String(args.yearId)) {
          await ctx.db.patch(y._id, { is_active: false, updated_at: now })
        }
      }
    }

    return await ctx.db.get('camp_years', args.yearId)
  },
})

export const toggleCampYearRegistrationWithSecret = mutation({
  args: {
    secret: v.string(),
    yearId: v.id('camp_years'),
    current_registration_open: v.boolean(),
  },
  returns: v.null(),
  handler: async (ctx, { secret, yearId, current_registration_open }) => {
    assertServerSecret(secret)
    await ctx.db.patch(yearId, {
      registration_open: !current_registration_open,
      updated_at: Date.now(),
    })
    return null
  },
})

export const setActiveCampYearWithSecret = mutation({
  args: { secret: v.string(), activeYearId: v.id('camp_years') },
  returns: v.null(),
  handler: async (ctx, { secret, activeYearId }) => {
    assertServerSecret(secret)
    const all = await ctx.db.query('camp_years').collect()
    const now = Date.now()
    for (const y of all) {
      await ctx.db.patch(y._id, {
        is_active: y._id === activeYearId,
        updated_at: now,
      })
    }
    return null
  },
})

export const deactivateCampYearWithSecret = mutation({
  args: { secret: v.string(), yearId: v.id('camp_years') },
  returns: v.any(),
  handler: async (ctx, { secret, yearId }) => {
    assertServerSecret(secret)
    const year = await ctx.db.get('camp_years', yearId)
    if (!year) throw new Error('Camp year not found.')
    await ctx.db.patch(yearId, { is_active: false, updated_at: Date.now() })
    return await ctx.db.get('camp_years', yearId)
  },
})

export const clearActiveCampYearWithSecret = mutation({
  args: { secret: v.string() },
  returns: v.null(),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)
    const now = Date.now()
    const all = await ctx.db.query('camp_years').collect()
    for (const y of all) {
      if (y.is_active) {
        await ctx.db.patch(y._id, { is_active: false, updated_at: now })
      }
    }
    return null
  },
})

export const deleteCampYearWithSecret = mutation({
  args: {
    secret: v.string(),
    yearId: v.optional(v.id('camp_years')),
    calendarYear: v.optional(v.number()),
    confirmYear: v.number(),
  },
  returns: v.object({
    deleted: v.boolean(),
    year: v.number(),
    counts: v.object({
      registrations: v.number(),
      interactions: v.number(),
      activities: v.number(),
      session_attendances: v.number(),
      communications: v.number(),
      reports: v.number(),
      forms: v.number(),
      form_fields: v.number(),
      form_responses: v.number(),
    }),
  }),
  handler: async (ctx, { secret, yearId, calendarYear, confirmYear }) => {
    assertServerSecret(secret)

    let yearDoc = yearId ? await ctx.db.get('camp_years', yearId) : null
    if (!yearDoc && calendarYear != null) {
      yearDoc = await ctx.db
        .query('camp_years')
        .withIndex('by_year', (q) => q.eq('year', calendarYear))
        .first()
    }
    if (!yearDoc) {
      throw new Error('Camp year not found.')
    }
    if (yearDoc.year !== confirmYear) {
      throw new Error(
        `Confirmation failed: type ${yearDoc.year} to confirm deletion, not ${confirmYear}.`
      )
    }

    const yearIdStr = String(yearDoc._id)
    const counts = {
      registrations: 0,
      interactions: 0,
      activities: 0,
      session_attendances: 0,
      communications: 0,
      reports: 0,
      forms: 0,
      form_fields: 0,
      form_responses: 0,
    }

    const sessionAttendances = await ctx.db
      .query('camp_session_attendances')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearIdStr))
      .collect()
    for (const row of sessionAttendances) {
      await ctx.db.delete('camp_session_attendances', row._id)
      counts.session_attendances++
    }

    const registrations = await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearIdStr))
      .collect()

    for (const registration of registrations) {
      const registrationId = String(registration._id)
      const interactions = await ctx.db
        .query('camp_interactions')
        .withIndex('by_registration', (q) => q.eq('registration_id', registrationId))
        .collect()
      for (const interaction of interactions) {
        await ctx.db.delete('camp_interactions', interaction._id)
        counts.interactions++
      }
      await ctx.db.delete('camp_registrations', registration._id)
      counts.registrations++
    }

    const activities = await ctx.db
      .query('camp_activities')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearIdStr))
      .collect()
    for (const activity of activities) {
      await ctx.db.delete('camp_activities', activity._id)
      counts.activities++
    }

    const communications = await ctx.db
      .query('camp_communications')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearIdStr))
      .collect()
    for (const communication of communications) {
      await ctx.db.delete('camp_communications', communication._id)
      counts.communications++
    }

    const reports = await ctx.db
      .query('camp_reports')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearDoc._id))
      .collect()
    for (const report of reports) {
      await ctx.db.delete(report._id)
      counts.reports++
    }

    const forms = await ctx.db
      .query('forms')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearIdStr))
      .collect()
    for (const form of forms) {
      const formIdStr = String(form._id)
      const fields = await ctx.db
        .query('form_fields')
        .withIndex('by_form', (q) => q.eq('form_id', formIdStr))
        .collect()
      for (const field of fields) {
        await ctx.db.delete('form_fields', field._id)
        counts.form_fields++
      }
      const responses = await ctx.db
        .query('form_responses')
        .withIndex('by_form', (q) => q.eq('form_id', formIdStr))
        .collect()
      for (const response of responses) {
        await ctx.db.delete('form_responses', response._id)
        counts.form_responses++
      }
      await ctx.db.delete('forms', form._id)
      counts.forms++
    }

    await ctx.db.delete('camp_years', yearDoc._id)

    return { deleted: true, year: yearDoc.year, counts }
  },
})

export const getActiveCampYearWithSecret = query({
  args: { secret: v.string() },
  returns: v.any(),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_years')
      .withIndex('by_active', (q) => q.eq('is_active', true))
      .first()
  },
})

export const bulkPatchCampRegistrationsWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_ids: v.array(v.id('camp_registrations')),
    assigned_to: v.optional(v.string()),
    follow_up_status: v.optional(
      v.union(v.literal('pending'), v.literal('in_progress'), v.literal('completed'))
    ),
  },
  returns: v.object({ updated: v.number() }),
  handler: async (ctx, { secret, registration_ids, assigned_to, follow_up_status }) => {
    assertServerSecret(secret)
    const now = Date.now()
    let updated = 0
    for (const id of registration_ids) {
      const patch: Record<string, unknown> = { updated_at: now }
      if (assigned_to !== undefined) patch.assigned_to = assigned_to
      if (follow_up_status !== undefined) patch.follow_up_status = follow_up_status
      await ctx.db.patch(id, patch)
      updated += 1
    }
    return { updated }
  },
})

const attendanceConfirmationValue = v.union(
  v.literal('unconfirmed'),
  v.literal('confirmed'),
  v.literal('maybe'),
  v.literal('declined'),
  v.literal('unreachable')
)

/**
 * Give each registration its own caller (or clear it with `assigned_to: null`).
 * The Next action decides the split (one caller, round-robin, a group's members).
 */
export const setCallAssignmentsWithSecret = mutation({
  args: {
    secret: v.string(),
    assignments: v.array(
      v.object({
        registration_id: v.id('camp_registrations'),
        assigned_to: v.union(v.string(), v.null()),
      })
    ),
  },
  returns: v.object({ updated: v.number() }),
  handler: async (ctx, { secret, assignments }) => {
    assertServerSecret(secret)
    const now = Date.now()
    let updated = 0
    for (const { registration_id, assigned_to } of assignments) {
      const reg = await ctx.db.get(registration_id)
      if (!reg) continue
      await ctx.db.patch(registration_id, {
        assigned_to: assigned_to ?? undefined,
        follow_up_status: assigned_to ? reg.follow_up_status ?? 'pending' : reg.follow_up_status,
        updated_at: now,
      })
      updated += 1
    }
    return { updated }
  },
})

const OUTCOME_LABELS: Record<string, string> = {
  unconfirmed: 'Not confirmed',
  confirmed: 'Confirmed attending',
  maybe: 'Not sure yet',
  declined: 'Not coming',
  unreachable: 'No answer',
}

/** Record one confirmation call: outcome, attempt count, note, and an interaction row. */
export const recordCallOutcomeWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_id: v.id('camp_registrations'),
    outcome: attendanceConfirmationValue,
    note: v.optional(v.string()),
    performed_by: v.string(),
    /** False when correcting a status without having placed a call. */
    count_attempt: v.optional(v.boolean()),
    /** Answer given by the registrant through their tap-to-confirm link. */
    via_link: v.optional(v.boolean()),
    /** The calling session it was made in, and when the caller got this person. */
    session_id: v.optional(v.string()),
    started_at: v.optional(v.number()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const reg = await ctx.db.get(args.registration_id)
    if (!reg) throw new Error('Registration not found')
    const refused = callOutcomeError(reg.status)
    if (refused) throw new Error(refused)
    const now = Date.now()
    const countAttempt = args.via_link ? false : args.count_attempt !== false
    const note = args.note?.trim() || undefined
    const settled = isSettledConfirmation(args.outcome)
    await ctx.db.patch(args.registration_id, {
      attendance_confirmation: args.outcome,
      confirmation_note: note ?? reg.confirmation_note,
      confirmation_updated_at: now,
      confirmation_updated_by: args.performed_by,
      call_attempts: (reg.call_attempts ?? 0) + (countAttempt ? 1 : 0),
      last_called_at: countAttempt ? now : reg.last_called_at,
      follow_up_status: settled ? 'completed' : 'in_progress',
      updated_at: now,
    })
    await ctx.db.insert('camp_interactions', {
      registration_id: args.registration_id,
      performed_by: args.performed_by,
      interaction_type: countAttempt ? 'call' : 'status_change',
      notes: [
        args.via_link
          ? `${LINK_OUTCOME_LABELS[args.outcome] ?? args.outcome} via link`
          : OUTCOME_LABELS[args.outcome] ?? args.outcome,
        note,
      ]
        .filter(Boolean)
        .join(' — '),
      outcome: args.outcome,
      ...(args.session_id ? { session_id: args.session_id } : {}),
      ...(args.started_at && args.started_at < now ? { started_at: args.started_at } : {}),
      ...(args.via_link ? { via_link: true } : {}),
      updated_at: now,
    })
    return await ctx.db.get(args.registration_id)
  },
})

const LINK_OUTCOME_LABELS: Record<string, string> = {
  confirmed: 'Confirmed',
  maybe: 'Not sure yet',
  declined: 'Not coming',
}

/**
 * Give each registration a tap-to-confirm token, keeping any it already has.
 * Tokens are generated by the server (Node crypto) and passed in.
 */
export const ensureConfirmTokensWithSecret = mutation({
  args: {
    secret: v.string(),
    items: v.array(v.object({ registration_id: v.id('camp_registrations'), token: v.string() })),
  },
  returns: v.array(v.object({ registration_id: v.string(), token: v.string() })),
  handler: async (ctx, { secret, items }) => {
    assertServerSecret(secret)
    const out: Array<{ registration_id: string; token: string }> = []
    for (const item of items) {
      const reg = await ctx.db.get(item.registration_id)
      if (!reg) continue
      if (reg.confirm_token) {
        out.push({ registration_id: reg._id, token: reg.confirm_token })
        continue
      }
      const clash = await ctx.db
        .query('camp_registrations')
        .withIndex('by_confirm_token', (q) => q.eq('confirm_token', item.token))
        .first()
      if (clash) throw new Error('Confirm token collision; retry')
      await ctx.db.patch(reg._id, { confirm_token: item.token })
      out.push({ registration_id: reg._id, token: item.token })
    }
    return out
  },
})

/**
 * What the public `/c/<token>` page may show: first name and the camp, nothing else.
 * `self_answer` is only the registrant's own earlier answer through the link.
 */
export const getConfirmLinkContextWithSecret = query({
  args: { secret: v.string(), token: v.string() },
  returns: v.any(),
  handler: async (ctx, { secret, token }) => {
    assertServerSecret(secret)
    const reg = await ctx.db
      .query('camp_registrations')
      .withIndex('by_confirm_token', (q) => q.eq('confirm_token', token))
      .first()
    if (!reg || reg.status === 'cancelled') return null
    const yearId = ctx.db.normalizeId('camp_years', reg.camp_year_id)
    const year = yearId ? await ctx.db.get(yearId) : null
    if (!year) return null
    const selfAnswered = reg.confirmation_updated_by === 'self'
    return {
      registration_id: reg._id,
      first_name: reg.first_name ?? null,
      full_name: reg.full_name,
      checked_in: reg.status === 'checked_in',
      self_answer: selfAnswered ? reg.attendance_confirmation ?? null : null,
      camp: {
        year: year.year,
        theme: year.theme,
        start_date: year.start_date,
        end_date: year.end_date,
        venue: year.venue ?? null,
      },
    }
  },
})

/** Mark reminders as sent so the daily cron never repeats them. */
export const markRemindersSentWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_ids: v.array(v.id('camp_registrations')),
    stage: v.union(v.literal('7d'), v.literal('1d')),
    sent_at: v.number(),
  },
  returns: v.object({ updated: v.number() }),
  handler: async (ctx, { secret, registration_ids, stage, sent_at }) => {
    assertServerSecret(secret)
    let updated = 0
    for (const id of registration_ids) {
      const reg = await ctx.db.get(id)
      if (!reg) continue
      await ctx.db.patch(id, stage === '7d' ? { reminder_7d_sent_at: sent_at } : { reminder_1d_sent_at: sent_at })
      updated += 1
    }
    return { updated }
  },
})

export const setCampYearAutoRemindersWithSecret = mutation({
  args: { secret: v.string(), yearId: v.id('camp_years'), enabled: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { secret, yearId, enabled }) => {
    assertServerSecret(secret)
    await ctx.db.patch(yearId, { auto_reminders: enabled, updated_at: Date.now() })
    return null
  },
})

export const getRegistrationWithSecret = query({
  args: { secret: v.string(), id: v.id('camp_registrations') },
  returns: v.any(),
  handler: async (ctx, { secret, id }) => {
    assertServerSecret(secret)
    return await ctx.db.get('camp_registrations', id)
  },
})

export const patchCampRegistrationWithSecret = mutation({
  args: { secret: v.string(), id: v.id('camp_registrations'), patch: v.any() },
  returns: v.any(),
  handler: async (ctx, { secret, id, patch }) => {
    assertServerSecret(secret)
    // `null` means "clear this field": Convex removes fields patched to undefined.
    const next: Record<string, unknown> = {}
    for (const [key, value] of Object.entries((patch ?? {}) as Record<string, unknown>)) {
      if (key === '_id' || key === '_creationTime' || key === 'arrived_from_session') continue
      next[key] = value === null ? undefined : value
    }
    if (typeof next.status === 'string' || 'room_id' in next || 'camp_year_id' in next) {
      const current = await ctx.db.get(id)
      if (!current) throw new Error('Registration not found')
      assertRoomAssignmentUnchanged(current, next)
      if (typeof next.status === 'string') {
        const refused = registrationStatusChangeError(current.status, next.status as RegistrationStatus)
        if (refused) throw new Error(refused)
        next.arrived_from_session = undefined
      }
    }
    await ctx.db.patch(id, { ...next, updated_at: Date.now() })
    return await ctx.db.get('camp_registrations', id)
  },
})

/**
 * Create or link a Convex user + member from a camp registration so they can sign in by phone.
 * Requires month/day (or full ISO date on the registration); year defaults to 2000 on the stored DOB when omitted.
 */
export const promoteCampRegistrantWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_id: v.id('camp_registrations'),
    role: directoryRoleValue,
    birth_month: v.optional(v.number()),
    birth_day: v.optional(v.number()),
    birth_year: v.optional(v.number()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const reg = await ctx.db.get(args.registration_id)
    if (!reg) throw new Error('Registration not found')

    const phone = normalizeGhanaPhone(String(reg.phone ?? ''))
    if (!phone) throw new Error('Registration has no valid phone number for login.')

    const dob = memberDobIsoFromCampRegistration(reg, {
      birth_month: args.birth_month,
      birth_day: args.birth_day,
      birth_year: args.birth_year,
    })
    if (!dob) {
      throw new Error(
        'Add month and day of birth on the registration (or a full YYYY-MM-DD date) before promoting to the directory.'
      )
    }

    const fullName =
      String(reg.full_name ?? '').trim() ||
      `${String(reg.first_name ?? '').trim()} ${String(reg.last_name ?? '').trim()}`.trim()
    const nameParts = fullName.split(/\s+/).filter(Boolean)
    const firstName =
      String(reg.first_name ?? '').trim() || (nameParts[0] ?? fullName)
    const lastName =
      String(reg.last_name ?? '').trim() ||
      (nameParts.length > 1 ? nameParts.slice(1).join(' ') : firstName)

    const emailRaw = String(reg.email ?? '').trim()
    const email = emailRaw && emailRaw !== ' ' ? emailRaw : undefined

    const joinYear = new Date().getFullYear()
    const digits = phone.replace(/\D/g, '').slice(-4).padStart(4, '0')
    const membershipId = `CG${digits}${joinYear}`.toUpperCase()

    const newAuthUid = (): string => {
      const c = globalThis.crypto as Crypto | undefined
      if (c?.randomUUID) return `cgms-${c.randomUUID()}`
      return `cgms-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
    }

    const gender =
      reg.sex === 'Male' ? ('male' as const) : reg.sex === 'Female' ? ('female' as const) : undefined

    let user = await findUserDocByPhone(ctx, String(reg.phone ?? ''))
    const now = Date.now()

    if (!user) {
      const userId = await ctx.db.insert('users', {
        full_name: fullName,
        first_name: firstName,
        last_name: lastName,
        phone,
        email,
        role: args.role,
        membership_id: membershipId,
        auth_uid: newAuthUid(),
        join_year: joinYear,
        updated_at: now,
      })
      user = await ctx.db.get(userId)
      if (!user) throw new Error('Failed to create user')
      const memberId = await ctx.db.insert('members', {
        user_id: String(userId),
        dob,
        gender,
        emergency_contacts: [],
        documents: [],
        status: 'active',
        updated_at: now,
      })
      await sealMemberCheckIn(ctx, memberId, fullName)
    } else {
      const uid = String(user._id)
      const patchUser: Record<string, unknown> = {
        full_name: fullName,
        first_name: firstName || user.first_name,
        last_name: lastName || user.last_name,
        phone,
        role: args.role,
        updated_at: now,
      }
      if (email !== undefined) patchUser.email = email
      if (!user.auth_uid) patchUser.auth_uid = newAuthUid()
      await ctx.db.patch(user._id, patchUser)
      user = await ctx.db.get(user._id)
      if (!user) throw new Error('User update failed')

      const member = await ctx.db
        .query('members')
        .withIndex('by_user_id', (q) => q.eq('user_id', uid))
        .first()
      if (!member) {
        const memberId = await ctx.db.insert('members', {
          user_id: uid,
          dob,
          gender,
          emergency_contacts: [],
          documents: [],
          status: 'active',
          updated_at: now,
        })
        await sealMemberCheckIn(ctx, memberId, fullName)
      } else {
        const memberPatch: Record<string, unknown> = { updated_at: now, dob }
        if (gender && !member.gender) memberPatch.gender = gender
        await ctx.db.patch(member._id, memberPatch)
      }
    }

    await ctx.db.patch(args.registration_id, {
      user_id: String(user._id),
      updated_at: Date.now(),
    })

    return {
      user: await ctx.db.get(user._id),
      registration: await ctx.db.get(args.registration_id),
    }
  },
})

export const listInteractionsWithSecret = query({
  args: { secret: v.string(), registration_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret, registration_id }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_interactions')
      .withIndex('by_registration', (q) => q.eq('registration_id', registration_id))
      .order('desc')
      .collect()
  },
})

export const addCampInteractionWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_id: v.string(),
    performed_by: v.string(),
    interaction_type: v.union(
      v.literal('call'),
      v.literal('note'),
      v.literal('status_change'),
      v.literal('sms'),
      v.literal('email')
    ),
    notes: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const now = Date.now()
    const iid = await ctx.db.insert('camp_interactions', {
      registration_id: args.registration_id,
      performed_by: args.performed_by,
      interaction_type: args.interaction_type,
      notes: args.notes,
      updated_at: now,
    })
    return await ctx.db.get('camp_interactions', iid)
  },
})

export const listCampActivitiesWithSecret = query({
  args: { secret: v.string(), camp_year_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret, camp_year_id }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_activities')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .collect()
  },
})

export const getCampActivityWithSecret = query({
  args: { secret: v.string(), id: v.id('camp_activities') },
  returns: v.any(),
  handler: async (ctx, { secret, id }) => {
    assertServerSecret(secret)
    return await ctx.db.get('camp_activities', id)
  },
})

/** Fields a camp activity may store; anything else the app sends (id, created_at, joined data) is dropped. */
const CAMP_ACTIVITY_STRING_FIELDS = [
  'title', 'date', 'start_time', 'end_time', 'location', 'description', 'activity_type',
  'venue', 'assigned_staff', 'status', 'notes', 'created_by',
] as const
const CAMP_ACTIVITY_NUMBER_FIELDS = ['capacity', 'attendance_count'] as const

function campActivityFields(input: unknown, forPatch: boolean): Record<string, unknown> {
  const src = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const key of CAMP_ACTIVITY_STRING_FIELDS) {
    if (!(key in src)) continue
    const value = src[key]
    if (value == null || value === '') {
      if (forPatch) out[key] = undefined
    } else out[key] = String(value)
  }
  for (const key of CAMP_ACTIVITY_NUMBER_FIELDS) {
    if (!(key in src)) continue
    const n = Number(src[key])
    if (src[key] == null || src[key] === '' || !Number.isFinite(n)) {
      if (forPatch) out[key] = undefined
    } else out[key] = n
  }
  if ('metadata' in src) out.metadata = src.metadata ?? undefined
  return out
}

export const createCampActivityWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.string(),
    activity: v.any(),
  },
  returns: v.any(),
  handler: async (ctx, { secret, camp_year_id, activity }) => {
    assertServerSecret(secret)
    const now = Date.now()
    const aid = await ctx.db.insert('camp_activities', {
      ...campActivityFields(activity, false),
      camp_year_id,
      updated_at: now,
    })
    return await ctx.db.get('camp_activities', aid)
  },
})

export const ensureDailyCampSessionsWithSecret = mutation({
  args: { secret: v.string(), camp_year_id: v.id('camp_years'), date: v.string() },
  returns: v.object({
    date: v.string(),
    created: v.number(),
    sessions: v.array(v.object({ id: v.string(), period: v.string(), title: v.string() })),
  }),
  handler: async (ctx, { secret, camp_year_id, date }) => {
    assertServerSecret(secret)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error('Choose a valid camp day.')
    if (!(await ctx.db.get(camp_year_id))) throw new Error('Camp year not found.')
    const yearId = String(camp_year_id)
    const dayActivities = await ctx.db
      .query('camp_activities')
      .withIndex('by_camp_year_date', (q) => q.eq('camp_year_id', yearId).eq('date', date))
      .collect()

    let created = 0
    const sessions = []
    for (const period of CAMP_DAILY_SESSION_PERIODS) {
      const existing = dayActivities.find((activity) => matchDailySessionPeriod(activity) === period)
      if (existing) {
        sessions.push({ id: String(existing._id), period, title: existing.title ?? 'Session' })
        continue
      }
      const { title, start_time, end_time } = CAMP_DAILY_SESSION_META[period]
      const id = await ctx.db.insert('camp_activities', {
        camp_year_id: yearId,
        title,
        date,
        start_time,
        end_time,
        description: 'Daily camp presence check. Record who is on site for this session as attendance evidence.',
        activity_type: 'session',
        status: 'scheduled',
        attendance_count: 0,
        metadata: { daily_period: period, evidence: true },
        updated_at: Date.now(),
      })
      sessions.push({ id: String(id), period, title })
      created++
    }
    return { date, created, sessions }
  },
})

export const updateCampActivityWithSecret = mutation({
  args: { secret: v.string(), id: v.id('camp_activities'), patch: v.any() },
  returns: v.any(),
  handler: async (ctx, { secret, id, patch }) => {
    assertServerSecret(secret)
    await ctx.db.patch(id, { ...campActivityFields(patch, true), updated_at: Date.now() })
    return await ctx.db.get('camp_activities', id)
  },
})

export const updateCampSessionTimesWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.id('camp_years'),
    activity_id: v.id('camp_activities'),
    date: v.string(),
    start_time: v.string(),
    end_time: v.string(),
  },
  handler: async (ctx, { secret, camp_year_id, activity_id, date, start_time, end_time }) => {
    assertServerSecret(secret)
    const activity = await ctx.db.get(activity_id)
    if (!activity || activity.camp_year_id !== String(camp_year_id) || activity.date !== date || activity.status === 'cancelled') {
      throw new Error('This session is unavailable for the selected camp day.')
    }
    const times = validateCampSessionTimes({ start_time, end_time })
    const metadata = activity.metadata
    const priorMetadata = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? metadata : {}
    await ctx.db.patch(activity_id, {
      ...times,
      // Keep legacy session identity stable when its time moves away from the defaults.
      metadata: { ...priorMetadata, daily_period: matchDailySessionPeriod(activity) ?? 'custom' },
      updated_at: Date.now(),
    })
    return await ctx.db.get(activity_id)
  },
})

export const deleteCampActivityWithSecret = mutation({
  args: { secret: v.string(), id: v.id('camp_activities') },
  returns: v.null(),
  handler: async (ctx, { secret, id }) => {
    assertServerSecret(secret)
    const activityId = String(id)
    const attendances = await ctx.db
      .query('camp_session_attendances')
      .withIndex('by_activity', (q) => q.eq('activity_id', activityId))
      .collect()
    for (const row of attendances) {
      await ctx.db.delete('camp_session_attendances', row._id)
    }
    await ctx.db.delete('camp_activities', id)
    return null
  },
})

export const listCampSessionAttendancesForActivityWithSecret = query({
  args: { secret: v.string(), activity_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret, activity_id }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_session_attendances')
      .withIndex('by_activity', (q) => q.eq('activity_id', activity_id))
      .order('desc')
      .collect()
  },
})

export const getCampCheckInAttendanceWithSecret = query({
  args: { secret: v.string(), camp_year_id: v.string(), activity_id: v.optional(v.string()) },
  returns: v.object({
    session_registration_ids: v.array(v.string()),
    session_attendance_ids: v.record(v.string(), v.id('camp_session_attendances')),
    attended_registration_ids: v.array(v.string()),
    recent: v.array(v.any()),
  }),
  handler: async (ctx, { secret, camp_year_id, activity_id }) => {
    assertServerSecret(secret)
    const attendances = await ctx.db
      .query('camp_session_attendances')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .collect()
    const session = attendances.filter((row) => row.activity_id === activity_id)
    return {
      session_registration_ids: Array.from(new Set(session.map((row) => row.registration_id))),
      session_attendance_ids: Object.fromEntries(session.map((row) => [row.registration_id, row._id])),
      attended_registration_ids: Array.from(new Set(attendances.map((row) => row.registration_id))),
      recent: session.sort((a, b) => b.checked_in_at - a.checked_in_at).slice(0, 12),
    }
  },
})

export const recordCampSessionCheckInWithSecret = mutation({
  args: {
    secret: v.string(),
    activity_id: v.string(),
    registration_id: v.id('camp_registrations'),
    performed_by: v.string(),
    check_in_method: v.optional(
      v.union(v.literal('qr'), v.literal('manual'), v.literal('code'), v.literal('arrival'))
    ),
    /** Offline desk check-ins synced later keep the time they were tapped (clamped to the last 7 days). */
    checked_in_at: v.optional(v.number()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)

    const activity = await ctx.db.get('camp_activities', args.activity_id as import('./_generated/dataModel').Id<'camp_activities'>)
    if (!activity) {
      throw new Error('Session not found. Choose a valid camp session.')
    }

    const reg = await ctx.db.get(args.registration_id)
    if (!reg) {
      throw new Error('Registration not found.')
    }
    if (reg.camp_year_id !== activity.camp_year_id) {
      throw new Error('This camper is not registered for this camp year.')
    }
    const refused = checkInError(reg.status)
    if (refused) throw new Error(refused)

    const existing = await ctx.db
      .query('camp_session_attendances')
      .withIndex('by_activity_registration', (q) =>
        q.eq('activity_id', args.activity_id).eq('registration_id', String(args.registration_id))
      )
      .first()

    if (existing) {
      return {
        already_checked_in: true,
        attendance: existing,
        registration: reg,
        activity,
      }
    }

    const now = Date.now()
    const tappedAt =
      args.checked_in_at != null && Number.isFinite(args.checked_in_at)
        ? Math.min(now, Math.max(args.checked_in_at, now - 7 * 24 * 60 * 60 * 1000))
        : now
    if (args.checked_in_at != null) {
      const correction = await ctx.db.query('camp_interactions')
        .withIndex('by_registration_session', (q) =>
          q.eq('registration_id', String(args.registration_id)).eq('session_id', args.activity_id)
        )
        .order('desc')
        .first()
      if (correction?.reversed_attendance_id && tappedAt <= correction.updated_at) {
        throw new ConvexError('This check-in was undone. Record a new check-in if the camper is present.')
      }
    }
    const attendanceId = await ctx.db.insert('camp_session_attendances', {
      camp_year_id: reg.camp_year_id,
      activity_id: args.activity_id,
      registration_id: String(args.registration_id),
      checked_in_by: args.performed_by,
      checked_in_at: tappedAt,
      check_in_method: args.check_in_method,
    })

    if (reg.status === 'registered') {
      await ctx.db.patch(args.registration_id, { status: 'checked_in', arrived_from_session: true, updated_at: now })
    }

    const sessionLabel = activity.title?.trim() || 'Camp session'
    await ctx.db.insert('camp_interactions', {
      registration_id: String(args.registration_id),
      performed_by: args.performed_by,
      interaction_type: 'status_change',
      notes: `Session check-in: ${sessionLabel}`,
      updated_at: now,
    })

    const attendance = await ctx.db.get(attendanceId)
    const registration = await ctx.db.get(args.registration_id)
    return {
      already_checked_in: false,
      attendance,
      registration,
      activity,
    }
  },
})

export const undoCampCheckInWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.string(),
    registration_id: v.id('camp_registrations'),
    performed_by: v.string(),
    check_in: v.union(
      v.object({ kind: v.literal('arrival'), updated_at: v.number() }),
      v.object({
        kind: v.literal('session'),
        activity_id: v.id('camp_activities'),
        attendance_id: v.id('camp_session_attendances'),
      })
    ),
  },
  handler: async (ctx, { secret, camp_year_id, registration_id, performed_by, check_in }) => {
    assertServerSecret(secret)
    const registration = await ctx.db.get(registration_id)
    if (!registration || registration.camp_year_id !== camp_year_id) {
      throw new ConvexError('Camper registration not found for this camp year.')
    }

    let notes: string | undefined
    if (check_in.kind === 'session') {
      const activity = await ctx.db.get(check_in.activity_id)
      if (!activity || activity.camp_year_id !== camp_year_id) throw new ConvexError('Session not found for this camp year.')

      const records = await ctx.db.query('camp_session_attendances')
        .withIndex('by_activity_registration', (q) =>
          q.eq('activity_id', check_in.activity_id).eq('registration_id', registration_id)
        )
        .filter((q) => q.eq(q.field('camp_year_id'), camp_year_id))
        .order('desc')
        .collect()
      if (records.length && records[0]._id !== check_in.attendance_id) {
        throw new ConvexError('This session check-in changed. Close this confirmation and try again.')
      }
      if (records.length) {
        for (const record of records) await ctx.db.delete(record._id)
        notes = `Undid session check-in: ${activity.title?.trim() || 'Camp session'}`
      }
    }

    const otherAttendance = await ctx.db.query('camp_session_attendances')
      .withIndex('by_registration', (q) => q.eq('registration_id', registration_id))
      .filter((q) => q.eq(q.field('camp_year_id'), camp_year_id))
      .first()

    if (check_in.kind === 'arrival') {
      if (otherAttendance) throw new ConvexError('This camper has session attendance. Correct the session check-in first.')
      if (registration.status === 'checked_in') {
        if (registration.updated_at !== check_in.updated_at) throw new ConvexError('This arrival record changed. Close this confirmation and try again.')
        notes = 'Undid camp arrival'
      }
    }

    if (!notes) return { changed: false, registration, has_session_attendance: Boolean(otherAttendance) }

    const now = Date.now()
    const clearArrival = !otherAttendance && registration.status === 'checked_in' &&
      (check_in.kind === 'arrival' || registration.arrived_from_session)
    if (clearArrival) {
      const refused = registrationStatusChangeError(registration.status, 'registered')
      if (refused) throw new Error(refused)
      await ctx.db.patch(registration_id, { status: 'registered', arrived_from_session: undefined, updated_at: now })
    }
    await ctx.db.insert('camp_interactions', {
      registration_id,
      performed_by,
      interaction_type: 'status_change',
      notes,
      session_id: check_in.kind === 'session' ? check_in.activity_id : undefined,
      reversed_attendance_id: check_in.kind === 'session' ? check_in.attendance_id : undefined,
      updated_at: now,
    })
    return {
      changed: true,
      registration: clearArrival ? (await ctx.db.get(registration_id))! : registration,
      has_session_attendance: Boolean(otherAttendance),
    }
  },
})

export const listCampCommunicationsWithSecret = query({
  args: { secret: v.string(), camp_year_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret, camp_year_id }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_communications')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .order('desc')
      .collect()
  },
})

export const logCampCommunicationWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.string(),
    communication_type: v.union(v.literal('email'), v.literal('sms')),
    sender_id: v.optional(v.string()),
    recipient_type: v.union(v.literal('individual'), v.literal('bulk')),
    recipient_registration_id: v.optional(v.string()),
    recipient_email: v.optional(v.string()),
    recipient_phone: v.optional(v.string()),
    subject: v.optional(v.string()),
    message_body: v.string(),
    filter_criteria: v.optional(v.any()),
    status: v.union(
      v.literal('pending'),
      v.literal('sent'),
      v.literal('delivered'),
      v.literal('failed'),
      v.literal('bounced')
    ),
    provider_message_id: v.optional(v.string()),
    error_message: v.optional(v.string()),
    metadata: v.optional(v.any()),
    sent_at: v.optional(v.number()),
    delivered_at: v.optional(v.number()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const now = Date.now()
    const id = await ctx.db.insert('camp_communications', {
      camp_year_id: args.camp_year_id,
      communication_type: args.communication_type,
      sender_id: args.sender_id,
      recipient_type: args.recipient_type,
      recipient_registration_id: args.recipient_registration_id,
      recipient_email: args.recipient_email,
      recipient_phone: args.recipient_phone,
      subject: args.subject,
      message_body: args.message_body,
      filter_criteria: args.filter_criteria,
      status: args.status,
      provider_message_id: args.provider_message_id,
      error_message: args.error_message,
      metadata: args.metadata,
      sent_at: args.sent_at ?? now,
      delivered_at: args.delivered_at,
      updated_at: now,
    })

    await ctx.db.insert('communications', {
      module: 'camp',
      channel: args.communication_type,
      audience_type: args.recipient_type === 'bulk' ? 'bulk' : 'individual',
      sender_id: args.sender_id,
      recipient_name: args.recipient_email ?? args.recipient_phone,
      recipient_email: args.recipient_email,
      recipient_phone: args.recipient_phone,
      recipient_entity_type: args.recipient_registration_id ? 'registration' : undefined,
      recipient_entity_id: args.recipient_registration_id,
      subject: args.subject,
      message_body: args.message_body,
      filter_criteria: args.filter_criteria,
      status: args.status,
      provider_message_id: args.provider_message_id,
      error_message: args.error_message,
      metadata: { ...(args.metadata ?? {}), camp_year_id: args.camp_year_id, camp_communication_id: id },
      sent_at: args.sent_at ?? now,
      delivered_at: args.delivered_at,
      updated_at: now,
    })

    return await ctx.db.get('camp_communications', id)
  },
})

async function findRegistrationByPhoneForYear(
  ctx: MutationCtx,
  campYearId: string,
  phone: string
) {
  for (const variant of phoneLookupVariants(phone)) {
    const existing = await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year_phone', (q) =>
        q.eq('camp_year_id', campYearId).eq('phone', variant)
      )
      .first()
    if (existing) return existing
  }
  return null
}

async function loadExistingPhonesForYear(
  ctx: MutationCtx,
  campYearId: string
): Promise<Set<string>> {
  const phones = new Set<string>()
  let cursor: string | null = null

  for (;;) {
    const page = await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', campYearId))
      .paginate({ numItems: 250, cursor })

    for (const registration of page.page) {
      for (const variant of phoneLookupVariants(registration.phone)) {
        phones.add(variant)
      }
    }

    if (page.isDone) break
    cursor = page.continueCursor
  }

  return phones
}

function isPhoneAlreadyRegistered(phones: Set<string>, phone: string): boolean {
  for (const variant of phoneLookupVariants(phone)) {
    if (phones.has(variant)) return true
  }
  return false
}

function rememberPhone(phones: Set<string>, phone: string): void {
  for (const variant of phoneLookupVariants(phone)) {
    phones.add(variant)
  }
}

export const importCampRegistrationsWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.id('camp_years'),
    rows: v.array(v.any()),
  },
  returns: v.object({
    successful: v.number(),
    failed: v.number(),
    skipped: v.number(),
    warned: v.number(),
    errors: v.array(v.object({ row: v.number(), errors: v.array(v.string()) })),
    skipped_rows: v.array(v.object({ row: v.number(), reason: v.string() })),
  }),
  handler: async (ctx, { secret, camp_year_id, rows }) => {
    assertServerSecret(secret)
    const year = await ctx.db.get('camp_years', camp_year_id)
    if (!year) {
      throw new Error('Camp year not found.')
    }

    const yearIdStr = String(camp_year_id)
    let successful = 0
    let failed = 0
    let skipped = 0
    let warned = 0
    const errors: Array<{ row: number; errors: string[] }> = []
    const skippedRows: Array<{ row: number; reason: string }> = []
    const seenPhonesThisBatch = new Set<string>()
    const existingPhones = await loadExistingPhonesForYear(ctx, yearIdStr)

    for (let index = 0; index < rows.length; index++) {
      const row = rows[index] as Record<string, unknown>
      const sourceRow = Number(row.source_row ?? index + 1)
      const rowErrors: string[] = []
      const firstName = String(row.first_name ?? '').trim()
      const lastName = String(row.last_name ?? '').trim()
      const fullName =
        String(row.full_name ?? '').trim() ||
        `${firstName} ${lastName}`.trim() ||
        firstName ||
        lastName
      const rawPhone = sanitizePhoneInput(row.phone ?? row.parent_contact ?? '')
      const phone = resolveImportPhoneForStorage(rawPhone, sourceRow)
      const phoneDedupeKey = importPhoneDedupeKey(rawPhone, sourceRow)
      const emailNorm = String(row.email ?? '').trim()
      const birthday =
        row.birth_month != null && row.birth_day != null
          ? { birth_month: Number(row.birth_month), birth_day: Number(row.birth_day) }
          : extractBirthdayParts(row.date_of_birth)

      if (!fullName) {
        rowErrors.push('Name is required (first_name, last_name, or full_name)')
      }

      if (rowErrors.length > 0) {
        failed++
        errors.push({ row: sourceRow, errors: rowErrors })
        continue
      }

      const clientWarnings = Array.isArray(row.import_warnings)
        ? (row.import_warnings as string[]).filter((w) => typeof w === 'string' && w.trim())
        : []
      const importWarnings = Array.from(
        new Set([...clientWarnings, ...collectImportContactWarnings(rawPhone, emailNorm)])
      )
      if (importWarnings.length > 0) {
        warned++
      }

      if (seenPhonesThisBatch.has(phoneDedupeKey)) {
        skipped++
        skippedRows.push({
          row: sourceRow,
          reason: 'Duplicate phone number in this import file',
        })
        continue
      }

      if (rawPhone && isValidGhanaPhone(rawPhone) && isPhoneAlreadyRegistered(existingPhones, phone)) {
        skipped++
        skippedRows.push({
          row: sourceRow,
          reason: 'Phone number already registered for this camp year',
        })
        continue
      }

      if (emailNorm.length > 0 && isValidImportEmail(emailNorm)) {
        const existingEmail = await ctx.db
          .query('camp_registrations')
          .withIndex('by_camp_year_email', (q) =>
            q.eq('camp_year_id', yearIdStr).eq('email', emailNorm)
          )
          .first()
        if (existingEmail) {
          skipped++
          skippedRows.push({
            row: sourceRow,
            reason: 'Email already registered for this camp year',
          })
          continue
        }
      }

      seenPhonesThisBatch.add(phoneDedupeKey)
      if (rawPhone && isValidGhanaPhone(rawPhone)) {
        rememberPhone(existingPhones, phone)
      }

      const timesAttended = Number(row.times_attended ?? 0)
      const role = row.role != null ? String(row.role) : 'Participant'
      const checkInCode = await allocateCampCheckInCode(ctx, yearIdStr, year.year)
      const now = Date.now()
      const regId = await ctx.db.insert('camp_registrations', {
        camp_year_id: yearIdStr,
        full_name: fullName,
        first_name: firstName || undefined,
        last_name: lastName || undefined,
        email: emailNorm.length > 0 ? emailNorm : ' ',
        phone,
        facebook_username:
          row.facebook_username != null ? String(row.facebook_username) : undefined,
        sex: (row.sex as 'Male' | 'Female' | undefined) ?? 'Male',
        date_of_birth: row.date_of_birth != null ? String(row.date_of_birth) : undefined,
        birth_month: birthday.birth_month,
        birth_day: birthday.birth_day,
        age_bracket:
          (row.age_bracket as
            | '1-12'
            | '13-19'
            | '20-29'
            | '30-39'
            | '40-49'
            | '50+'
            | undefined) ?? '13-19',
        address_school_work:
          row.address_school_work != null ? String(row.address_school_work) : ' ',
        education_level: row.education_level != null ? String(row.education_level) : 'JHS 1',
        highest_qualification:
          row.highest_qualification != null ? String(row.highest_qualification) : 'JHS',
        residence: row.residence != null ? String(row.residence) : ' ',
        times_attended: Number.isFinite(timesAttended) ? timesAttended : 0,
        has_nhis_card: row.has_nhis_card != null ? Boolean(row.has_nhis_card) : false,
        nhis_card_expiry_date:
          row.nhis_card_expiry_date != null ? String(row.nhis_card_expiry_date) : undefined,
        has_health_challenge:
          row.has_health_challenge != null ? Boolean(row.has_health_challenge) : false,
        health_challenges: Array.isArray(row.health_challenges)
          ? (row.health_challenges as string[])
          : undefined,
        parent_name: row.parent_name != null ? String(row.parent_name) : ' ',
        parent_contact: row.parent_contact != null ? String(row.parent_contact) : ' ',
        role,
        is_new_registrant: timesAttended === 0,
        status: 'registered',
        payment_status: 'pending',
        payment_amount: 30.0,
        follow_up_status: 'pending',
        import_warnings: importWarnings.length > 0 ? importWarnings : undefined,
        check_in_code: checkInCode,
        qr_code: checkInCode,
        updated_at: now,
      })

      const qrPayload = JSON.stringify({
        id: regId,
        name: fullName,
        role,
        year: year.year,
        code: checkInCode,
        check_in_code: checkInCode,
      })
      await ctx.db.patch('camp_registrations', regId, {
        qr_code: qrPayload,
        check_in_code: checkInCode,
        updated_at: Date.now(),
      })
      successful++
    }

    return { successful, failed, skipped, warned, errors, skipped_rows: skippedRows }
  },
})

export const listCamperDirectoryWithSecret = query({
  args: { secret: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret }) => {
    assertServerSecret(secret)

    const campYears = await ctx.db.query('camp_years').collect()
    const yearById = new Map(campYears.map((year) => [String(year._id), year.year]))

    type YearChip = {
      year_id: string
      year: number
      status: string
      registration_id: string
    }

    const buckets = new Map<string, CamperDirectoryBucket>()
    let cursor: string | null = null

    for (;;) {
      const page = await ctx.db.query('camp_registrations').paginate({ numItems: 500, cursor })
      for (const registration of page.page) {
        const normalized = normalizeGhanaPhone(registration.phone)
        const phoneKey = normalized || `missing:${String(registration._id)}`
        const existing = buckets.get(phoneKey)
        const yearId = String(registration.camp_year_id)
        const yearChip: YearChip = {
          year_id: yearId,
          year: yearById.get(yearId) ?? 0,
          status: registration.status,
          registration_id: String(registration._id),
        }

        if (!existing) {
          buckets.set(phoneKey, {
            phone_key: phoneKey,
            full_name: registration.full_name,
            first_name: registration.first_name,
            last_name: registration.last_name,
            email: registration.email,
            phone: registration.phone,
            years: [yearChip],
            registration_count: 1,
          })
          continue
        }

        existing.registration_count += 1
        if (!existing.years.some((item) => item.year_id === yearId)) {
          existing.years.push(yearChip)
        }
        existing.full_name = registration.full_name || existing.full_name
        existing.first_name = registration.first_name ?? existing.first_name
        existing.last_name = registration.last_name ?? existing.last_name
        existing.email = registration.email || existing.email
        existing.phone = registration.phone || existing.phone
      }

      if (page.isDone) break
      cursor = page.continueCursor
    }

    const users = await ctx.db.query('users').collect()
    const userByPhone = new Map<string, (typeof users)[number]>()
    for (const user of users) {
      if (!user.phone) continue
      userByPhone.set(normalizeGhanaPhone(user.phone), user)
    }

    const members = await ctx.db.query('members').collect()
    const memberByUserId = new Map(members.map((m) => [m.user_id, m]))

    const mergedBuckets = mergeCamperDirectoryBuckets(buckets)

    return mergedBuckets
      .map((bucket) => {
        const user = userByPhone.get(bucket.phone_key)
        const member = user ? memberByUserId.get(String(user._id)) : undefined
        return {
          ...bucket,
          years: bucket.years.sort((a, b) => b.year - a.year),
          user_id: user ? String(user._id) : undefined,
          user_role: user?.role,
          member_id: member ? String(member._id) : undefined,
          rlc_roles: member?.rlc_roles,
          rlc_congregation: member?.congregation,
        }
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name))
  },
})

/** Reassign registrations from duplicate directory contacts onto one canonical phone. */
export const mergeCampDirectoryContactsWithSecret = mutation({
  args: {
    secret: v.string(),
    canonical_phone: v.string(),
    registration_ids: v.array(v.string()),
  },
  returns: v.object({
    merged: v.number(),
    skipped: v.number(),
    conflicts: v.array(v.object({ registration_id: v.string(), reason: v.string() })),
  }),
  handler: async (ctx, { secret, canonical_phone, registration_ids }) => {
    assertServerSecret(secret)
    const canonical =
      normalizeGhanaPhone(canonical_phone) ||
      sanitizePhoneInput(canonical_phone)
    if (!canonical) {
      throw new Error('Choose a valid canonical phone number.')
    }

    let merged = 0
    let skipped = 0
    const conflicts: Array<{ registration_id: string; reason: string }> = []

    for (const registrationId of registration_ids) {
      const reg = await ctx.db.get(
        'camp_registrations',
        registrationId as import('./_generated/dataModel').Id<'camp_registrations'>
      )
      if (!reg) {
        skipped++
        continue
      }

      const yearId = String(reg.camp_year_id)
      const existing = await findRegistrationByPhoneForYear(ctx, yearId, canonical)
      if (existing && String(existing._id) !== registrationId) {
        conflicts.push({
          registration_id: registrationId,
          reason: `${reg.full_name} already has a registration for this camp year on the canonical phone.`,
        })
        continue
      }

      const currentPhone = normalizeGhanaPhone(String(reg.phone ?? ''))
      if (currentPhone === canonical) {
        skipped++
        continue
      }

      await ctx.db.patch(reg._id, {
        phone: canonical,
        updated_at: Date.now(),
      })
      merged++
    }

    return { merged, skipped, conflicts }
  },
})

/** Assign GEM-XX-XXXX codes to registrations that predate the check_in_code field. */
export const backfillCampCheckInCodesWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.string(),
  },
  returns: v.object({ updated: v.number() }),
  handler: async (ctx, { secret, camp_year_id }) => {
    assertServerSecret(secret)
    const yearIdStr = camp_year_id.trim()
    const year = await ctx.db.get('camp_years', yearIdStr as import('./_generated/dataModel').Id<'camp_years'>)
    if (!year) throw new Error('Camp year not found')

    const regs = await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', yearIdStr))
      .collect()

    let updated = 0
    for (const reg of regs) {
      if (reg.check_in_code?.trim()) continue
      const checkInCode = await allocateCampCheckInCode(ctx, yearIdStr, year.year)
      const qrPayload = JSON.stringify({
        id: reg._id,
        name: reg.full_name,
        role: reg.role,
        year: year.year,
        code: checkInCode,
        check_in_code: checkInCode,
      })
      await ctx.db.patch(reg._id, {
        check_in_code: checkInCode,
        qr_code: qrPayload,
        updated_at: Date.now(),
      })
      updated++
    }
    return { updated }
  },
})

const campRoomGender = v.optional(
  v.union(v.literal('Male'), v.literal('Female'), v.literal('Mixed'))
)

export const listCampRoomsWithSecret = query({
  args: { secret: v.string(), camp_year_id: v.string() },
  returns: v.array(v.any()),
  handler: async (ctx, { secret, camp_year_id }) => {
    assertServerSecret(secret)
    return await ctx.db
      .query('camp_rooms')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp_year_id))
      .collect()
  },
})

export const createCampRoomWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.string(),
    name: v.string(),
    building: v.optional(v.string()),
    capacity: v.number(),
    gender: campRoomGender,
    notes: v.optional(v.string()),
  },
  returns: v.any(),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const name = args.name.trim()
    if (!name) throw new Error('Room name is required.')
    const capacity = Math.max(1, Math.floor(args.capacity))
    const now = Date.now()
    const id = await ctx.db.insert('camp_rooms', {
      camp_year_id: args.camp_year_id,
      name,
      building: args.building?.trim() || undefined,
      capacity,
      gender: args.gender,
      notes: args.notes?.trim() || undefined,
      updated_at: now,
    })
    return await ctx.db.get('camp_rooms', id)
  },
})

export const updateCampRoomWithSecret = mutation({
  args: {
    secret: v.string(),
    id: v.id('camp_rooms'),
    name: v.optional(v.string()),
    building: v.optional(v.string()),
    capacity: v.optional(v.number()),
    gender: campRoomGender,
    notes: v.optional(v.string()),
    is_locked: v.optional(v.boolean()),
  },
  returns: v.any(),
  handler: async (ctx, { secret, id, ...updates }) => {
    assertServerSecret(secret)
    const existing = await ctx.db.get('camp_rooms', id)
    if (!existing) throw new Error('Room not found.')
    const patch: Record<string, unknown> = { updated_at: Date.now() }
    if (updates.name != null) {
      const name = updates.name.trim()
      if (!name) throw new Error('Room name is required.')
      patch.name = name
    }
    if (updates.building != null) patch.building = updates.building.trim() || undefined
    if (updates.capacity != null) patch.capacity = Math.max(1, Math.floor(updates.capacity))
    if (updates.gender !== undefined) patch.gender = updates.gender
    if (updates.notes != null) patch.notes = updates.notes.trim() || undefined
    if (updates.is_locked !== undefined) patch.is_locked = updates.is_locked
    await ctx.db.patch('camp_rooms', id, patch)
    return await ctx.db.get('camp_rooms', id)
  },
})

export const deleteCampRoomWithSecret = mutation({
  args: { secret: v.string(), id: v.id('camp_rooms') },
  returns: v.object({ deleted: v.boolean(), unassigned: v.number() }),
  handler: async (ctx, { secret, id }) => {
    assertServerSecret(secret)
    const room = await ctx.db.get('camp_rooms', id)
    if (!room) throw new Error('Room not found.')
    if (room.is_locked) throw new Error(`Unlock ${room.name} before deleting it.`)
    const roomId = String(id)
    const occupants = await ctx.db
      .query('camp_registrations')
      .withIndex('by_room', (q) => q.eq('room_id', roomId))
      .collect()
    let unassigned = 0
    const now = Date.now()
    for (const reg of occupants) {
      await ctx.db.patch(reg._id, { room_id: undefined, updated_at: now })
      unassigned++
    }
    await ctx.db.delete('camp_rooms', id)
    return { deleted: true, unassigned }
  },
})

export const assignCampRegistrationRoomWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_id: v.id('camp_registrations'),
    room_id: v.union(v.id('camp_rooms'), v.null()),
  },
  returns: v.any(),
  handler: async (ctx, { secret, registration_id, room_id }) => {
    assertServerSecret(secret)
    const reg = await ctx.db.get(registration_id)
    if (!reg) throw new Error('Registration not found.')
    const destinationId = room_id ? String(room_id) : undefined
    if (reg.room_id === destinationId) return reg

    const previousRoomId = reg.room_id ? ctx.db.normalizeId('camp_rooms', reg.room_id) : null
    const previousRoom = previousRoomId ? await ctx.db.get(previousRoomId) : null
    if (previousRoom?.is_locked) throw new Error(`Unlock ${previousRoom.name} before moving campers out.`)

    if (room_id) {
      const room = await ctx.db.get('camp_rooms', room_id)
      if (!room) throw new Error('Room not found.')
      if (room.camp_year_id !== reg.camp_year_id) {
        throw new Error('Room belongs to a different camp year.')
      }
      if (room.is_locked) throw new Error(`Unlock ${room.name} before assigning campers to it.`)
      const occupants = await ctx.db
        .query('camp_registrations')
        .withIndex('by_room', (q) => q.eq('room_id', String(room_id)))
        .collect()
      if (occupants.length >= room.capacity) {
        throw new Error(`${room.name} is full (${room.capacity} beds).`)
      }
      if (
        room.gender &&
        room.gender !== 'Mixed' &&
        reg.sex &&
        reg.sex !== room.gender
      ) {
        throw new Error(`${room.name} is for ${room.gender} campers only.`)
      }
    }

    const now = Date.now()
    await ctx.db.patch(registration_id, {
      room_id: destinationId,
      updated_at: now,
    })

    if (previousRoom?.room_leader_id === String(registration_id)) {
      await ctx.db.patch(previousRoom._id, { room_leader_id: undefined, updated_at: now })
    }

    return await ctx.db.get('camp_registrations', registration_id)
  },
})

function shuffleInPlace<T>(items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[items[i], items[j]] = [items[j]!, items[i]!]
  }
  return items
}

export const randomAssignCampRoomsWithSecret = mutation({
  args: {
    secret: v.string(),
    camp_year_id: v.string(),
    respect_gender: v.optional(v.boolean()),
    only_unassigned: v.optional(v.boolean()),
  },
  returns: v.object({ assigned: v.number(), skipped: v.number() }),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const respectGender = args.respect_gender ?? true
    const onlyUnassigned = args.only_unassigned ?? true

    const rooms = await ctx.db
      .query('camp_rooms')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', args.camp_year_id))
      .collect()
    if (rooms.length === 0) throw new Error('Create rooms before running random assignment.')
    const unlockedRooms = rooms.filter((room) => !room.is_locked)
    const lockedIds = new Set(rooms.filter((room) => room.is_locked).map((room) => String(room._id)))

    const registrations = await ctx.db
      .query('camp_registrations')
      .withIndex('by_camp_year', (q) => q.eq('camp_year_id', args.camp_year_id))
      .collect()

    const eligible = registrations.filter((reg) => {
      if (reg.status === 'cancelled') return false
      if (onlyUnassigned && reg.room_id) return false
      if (reg.room_id && lockedIds.has(reg.room_id)) return false
      return true
    })

    shuffleInPlace(eligible)

    const occupancy = new Map<string, number>()
    for (const reg of registrations) {
      if (reg.room_id) occupancy.set(reg.room_id, (occupancy.get(reg.room_id) ?? 0) + 1)
    }

    let assigned = 0
    let skipped = 0
    const now = Date.now()

    for (const reg of eligible) {
      const candidates = unlockedRooms.filter((room) => {
        const roomId = String(room._id)
        const used = occupancy.get(roomId) ?? 0
        if (used >= room.capacity) return false
        if (!respectGender || !room.gender || room.gender === 'Mixed') return true
        if (!reg.sex) return true
        return reg.sex === room.gender
      })

      if (candidates.length === 0) {
        skipped++
        continue
      }

      candidates.sort((a, b) => {
        const aUsed = occupancy.get(String(a._id)) ?? 0
        const bUsed = occupancy.get(String(b._id)) ?? 0
        return aUsed - bUsed
      })

      const room = candidates[0]!
      const roomId = String(room._id)
      await ctx.db.patch(reg._id, { room_id: roomId, updated_at: now })
      occupancy.set(roomId, (occupancy.get(roomId) ?? 0) + 1)
      assigned++
    }

    return { assigned, skipped }
  },
})

export const getCampRegistrationRoomContextWithSecret = query({
  args: { secret: v.string(), registration_id: v.id('camp_registrations') },
  returns: v.any(),
  handler: async (ctx, { secret, registration_id }) => {
    assertServerSecret(secret)
    const reg = await ctx.db.get('camp_registrations', registration_id)
    if (!reg?.room_id) {
      return { room: null, occupants: [], room_leader_id: null }
    }

    const room = await ctx.db.get(
      'camp_rooms',
      reg.room_id as import('./_generated/dataModel').Id<'camp_rooms'>
    )
    if (!room) {
      return { room: null, occupants: [], room_leader_id: null }
    }

    const roomRegistrations = await ctx.db
      .query('camp_registrations')
      .withIndex('by_room', (q) => q.eq('room_id', reg.room_id))
      .collect()

    const occupants = roomRegistrations
      .filter((row) => row.camp_year_id === reg.camp_year_id && row.status !== 'cancelled')
      .sort((a, b) => a.full_name.localeCompare(b.full_name))

    return {
      room,
      occupants,
      room_leader_id: room.room_leader_id ?? null,
    }
  },
})

export const setCampRoomLeaderWithSecret = mutation({
  args: {
    secret: v.string(),
    room_id: v.id('camp_rooms'),
    registration_id: v.union(v.id('camp_registrations'), v.null()),
  },
  returns: v.any(),
  handler: async (ctx, { secret, room_id, registration_id }) => {
    assertServerSecret(secret)
    const room = await ctx.db.get('camp_rooms', room_id)
    if (!room) throw new Error('Room not found.')

    if (registration_id) {
      const reg = await ctx.db.get('camp_registrations', registration_id)
      if (!reg) throw new Error('Registration not found.')
      if (reg.room_id !== String(room_id)) {
        throw new Error('Room leader must be assigned to this room.')
      }
      if (reg.status === 'cancelled') {
        throw new Error('Cannot set a cancelled registration as room leader.')
      }
    }

    await ctx.db.patch('camp_rooms', room_id, {
      room_leader_id: registration_id ? String(registration_id) : undefined,
      updated_at: Date.now(),
    })
    return await ctx.db.get('camp_rooms', room_id)
  },
})

/**
 * T-shirt size asked on a confirmation call: saved on the registration and, when the registration is
 * linked to a person, on their profile too (following merged duplicates). `null` clears it.
 */
export const setRegistrationTshirtSizeWithSecret = mutation({
  args: {
    secret: v.string(),
    registration_id: v.id('camp_registrations'),
    size: v.union(v.string(), v.null()),
  },
  returns: v.object({ profile: v.boolean() }),
  handler: async (ctx, args) => {
    assertServerSecret(args.secret)
    const reg = await ctx.db.get(args.registration_id)
    if (!reg) throw new Error('Registration not found')
    const size = args.size?.trim().toUpperCase() || undefined
    if (size && !/^(XS|S|M|L|XL|XXL|3XL|4XL)$/.test(size)) throw new Error('Choose a size from XS to 4XL.')
    const now = Date.now()
    await ctx.db.patch(reg._id, { tshirt_size: size, updated_at: now })
    let profile = false
    const uid = reg.user_id ? ctx.db.normalizeId('users', reg.user_id) : null
    let user = uid ? await ctx.db.get(uid) : null
    for (let i = 0; user?.merged_into && i < 5; i++) user = await ctx.db.get(user.merged_into)
    if (user) {
      await ctx.db.patch(user._id, { tshirt_size: size, updated_at: now })
      profile = true
    }
    return { profile }
  },
})
