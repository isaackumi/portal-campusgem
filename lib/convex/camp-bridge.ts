import 'server-only'

import { getConvexHttpClient } from '@/lib/convex/http-client'
import { api } from '@/convex/_generated/api'
import type { CampCheckInScope } from '@/lib/camp/check-in-analytics'
import type { Id } from '@/convex/_generated/dataModel'
import type {
  AppUser,
  CampCheckInAttendance,
  CampCheckInCorrection,
  CampCommunication,
  CampInteraction,
  CampRegistration,
  CampRegistrationForm,
  CampYear,
} from '@/lib/types'

/** Maps a Convex `camp_years` document to `CampYear` (public registration query). */
export function convexCampYearDocToCampYear(doc: Record<string, unknown> | null | undefined): CampYear | null {
  if (!doc || typeof doc !== 'object') return null
  const id = String(doc._id ?? '')
  if (!id) return null
  const ct = doc._creationTime as number | undefined
  const updated = doc.updated_at as number | undefined
  const iso = (t?: number) => (t != null ? new Date(t).toISOString() : '')
  return {
    id,
    year: Number(doc.year),
    theme: String(doc.theme ?? ''),
    start_date: String(doc.start_date ?? ''),
    end_date: String(doc.end_date ?? ''),
    is_active: Boolean(doc.is_active),
    registration_open: Boolean(doc.registration_open),
    flyer_image_url: doc.flyer_image_url != null ? (doc.flyer_image_url as string | null) : undefined,
    venue: doc.venue != null ? String(doc.venue) : undefined,
    auto_reminders: typeof doc.auto_reminders === 'boolean' ? doc.auto_reminders : undefined,
    created_at: iso(ct) || new Date().toISOString(),
    updated_at: iso(updated) || iso(ct) || new Date().toISOString(),
  }
}

/** Reads open-registration camp year from Convex (HTTP). */
export async function lookupCamperByPhoneFromConvex(
  phone: string,
  campYearId?: string
): Promise<{
  found: boolean
  already_registered_this_year: boolean
  previous_registrations: number
  profile: CampRegistration | null
  current_year_registration: CampRegistration | null
}> {
  let client
  try {
    client = getConvexHttpClient()
  } catch {
    return {
      found: false,
      already_registered_this_year: false,
      previous_registrations: 0,
      profile: null,
      current_year_registration: null,
    }
  }
  const result = (await client.query(api.camp.lookupCamperByPhonePublic, {
    phone,
    camp_year_id: campYearId,
  })) as {
    found: boolean
    already_registered_this_year: boolean
    previous_registrations: number
    profile: Record<string, unknown> | null
    current_year_registration: Record<string, unknown> | null
  }
  return {
    found: result.found,
    already_registered_this_year: result.already_registered_this_year,
    previous_registrations: result.previous_registrations,
    profile: convexRegistrationDocToCampRegistration(result.profile),
    current_year_registration: convexRegistrationDocToCampRegistration(result.current_year_registration),
  }
}

export async function fetchRegistrationYearFromConvex(): Promise<CampYear | null> {
  let client
  try {
    client = getConvexHttpClient()
  } catch {
    return null
  }
  const doc = (await client.query(api.camp.getRegistrationYearPublic, {})) as Record<
    string,
    unknown
  > | null
  return convexCampYearDocToCampYear(doc)
}

export async function fetchActiveCampYearFromConvex(): Promise<CampYear | null> {
  const client = getConvexHttpClient()
  const doc = (await client.query(api.camp.getActiveCampYearWithSecret, {
    secret: requireCampAdminSecret(),
  })) as Record<string, unknown> | null
  return convexCampYearDocToCampYear(doc)
}

/** Reads any camp year by id (public Convex query). */
export async function fetchCampYearByIdFromConvex(yearId: string): Promise<CampYear | null> {
  let client
  try {
    client = getConvexHttpClient()
  } catch {
    return null
  }
  const doc = (await client.query(api.camp.getCampYearByIdPublic, {
    id: yearId as Id<'camp_years'>,
  })) as Record<string, unknown> | null
  return convexCampYearDocToCampYear(doc)
}

/** Reads camp year by calendar year (public Convex query). */
export async function fetchCampYearByYearFromConvex(year: number): Promise<CampYear | null> {
  let client
  try {
    client = getConvexHttpClient()
  } catch {
    return null
  }
  const doc = (await client.query(api.camp.getCampYearByYearPublic, { year })) as Record<
    string,
    unknown
  > | null
  return convexCampYearDocToCampYear(doc)
}

/** Admin/server reads — requires matching `CAMP_CONVEX_SERVER_SECRET` in Convex env. */
export async function fetchRegistrationsFromConvex(campYearId: string): Promise<CampRegistration[]> {
  const secret = process.env.CAMP_CONVEX_SERVER_SECRET
  if (!secret) {
    throw new Error('CAMP_CONVEX_SERVER_SECRET must be set for Convex registration listing.')
  }
  const client = getConvexHttpClient()
  const docs = (await client.query(api.camp.listRegistrationsWithSecret, {
    camp_year_id: campYearId,
    secret,
  })) as Record<string, unknown>[]
  return docs
    .map((d) => convexRegistrationDocToCampRegistration(d))
    .filter((r): r is CampRegistration => r != null)
}

/** Maps Convex `camp_registrations` doc → app type. */
export function convexRegistrationDocToCampRegistration(
  doc: Record<string, unknown> | null | undefined
): CampRegistration | null {
  if (!doc || typeof doc !== 'object') return null
  const id = String(doc._id ?? '')
  if (!id) return null
  const ct = doc._creationTime as number | undefined
  const ut = doc.updated_at as number | undefined
  const iso = (t?: number) => (t != null ? new Date(t).toISOString() : '')
  return {
    id,
    camp_year_id: String(doc.camp_year_id ?? ''),
    user_id: doc.user_id != null ? String(doc.user_id) : undefined,
    full_name: String(doc.full_name ?? ''),
    first_name: doc.first_name != null ? String(doc.first_name) : undefined,
    last_name: doc.last_name != null ? String(doc.last_name) : undefined,
    email: String(doc.email ?? '').trim(),
    phone: String(doc.phone ?? ''),
    facebook_username: doc.facebook_username != null ? String(doc.facebook_username) : undefined,
    sex: doc.sex as CampRegistration['sex'],
    tshirt_size: doc.tshirt_size != null ? String(doc.tshirt_size) : undefined,
    date_of_birth: doc.date_of_birth != null ? String(doc.date_of_birth) : undefined,
    birth_month: doc.birth_month != null ? Number(doc.birth_month) : undefined,
    birth_day: doc.birth_day != null ? Number(doc.birth_day) : undefined,
    age_bracket: doc.age_bracket as CampRegistration['age_bracket'],
    address_school_work:
      doc.address_school_work != null ? String(doc.address_school_work) : undefined,
    education_level: doc.education_level as CampRegistration['education_level'],
    highest_qualification: doc.highest_qualification as CampRegistration['highest_qualification'],
    residence: doc.residence != null ? String(doc.residence) : undefined,
    times_attended: doc.times_attended != null ? Number(doc.times_attended) : undefined,
    has_nhis_card: doc.has_nhis_card != null ? Boolean(doc.has_nhis_card) : undefined,
    nhis_card_expiry_date:
      doc.nhis_card_expiry_date != null ? String(doc.nhis_card_expiry_date) : undefined,
    has_health_challenge:
      doc.has_health_challenge != null ? Boolean(doc.has_health_challenge) : undefined,
    health_challenges: Array.isArray(doc.health_challenges)
      ? (doc.health_challenges as string[])
      : undefined,
    parent_name: doc.parent_name != null ? String(doc.parent_name) : undefined,
    parent_contact: doc.parent_contact != null ? String(doc.parent_contact) : undefined,
    whatsapp: doc.whatsapp != null ? String(doc.whatsapp) : undefined,
    camp_location: doc.camp_location != null ? String(doc.camp_location) : undefined,
    registration_notes: doc.registration_notes != null ? String(doc.registration_notes) : undefined,
    payment_status: doc.payment_status as CampRegistration['payment_status'],
    payment_reference: doc.payment_reference != null ? String(doc.payment_reference) : undefined,
    payment_amount: doc.payment_amount != null ? Number(doc.payment_amount) : undefined,
    payment_date: doc.payment_date != null ? String(doc.payment_date) : undefined,
    role: String(doc.role ?? 'Participant'),
    is_new_registrant: Boolean(doc.is_new_registrant),
    status: (doc.status as CampRegistration['status']) ?? 'registered',
    assigned_to: doc.assigned_to != null ? String(doc.assigned_to) : undefined,
    follow_up_status: doc.follow_up_status as CampRegistration['follow_up_status'],
    import_warnings: Array.isArray(doc.import_warnings)
      ? (doc.import_warnings as string[])
      : undefined,
    check_in_code: doc.check_in_code != null ? String(doc.check_in_code) : undefined,
    room_id: doc.room_id != null ? String(doc.room_id) : undefined,
    attendance_confirmation: doc.attendance_confirmation as CampRegistration['attendance_confirmation'],
    confirmation_note: doc.confirmation_note != null ? String(doc.confirmation_note) : undefined,
    confirmation_updated_at:
      typeof doc.confirmation_updated_at === 'number' ? iso(doc.confirmation_updated_at) : undefined,
    confirmation_updated_by:
      doc.confirmation_updated_by != null ? String(doc.confirmation_updated_by) : undefined,
    call_attempts: doc.call_attempts != null ? Number(doc.call_attempts) : undefined,
    last_called_at: typeof doc.last_called_at === 'number' ? iso(doc.last_called_at) : undefined,
    reminder_7d_sent_at:
      typeof doc.reminder_7d_sent_at === 'number' ? iso(doc.reminder_7d_sent_at) : undefined,
    reminder_1d_sent_at:
      typeof doc.reminder_1d_sent_at === 'number' ? iso(doc.reminder_1d_sent_at) : undefined,
    qr_code: String(doc.qr_code ?? ''),
    created_at: iso(ct) || new Date().toISOString(),
    updated_at: iso(ut) || iso(ct) || new Date().toISOString(),
  }
}

export async function registerCamperViaConvex(formData: CampRegistrationForm): Promise<CampRegistration> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.registerCamperPublic, {
    camp_year_id: formData.camp_year_id as Id<'camp_years'>,
    first_name: formData.first_name,
    last_name: formData.last_name,
    full_name: formData.full_name,
    email: formData.email,
    phone: formData.phone,
    facebook_username: formData.facebook_username,
    sex: formData.sex,
    date_of_birth: formData.date_of_birth,
    birth_month: formData.birth_month,
    birth_day: formData.birth_day,
    age_bracket: formData.age_bracket,
    address_school_work: formData.address_school_work,
    education_level: formData.education_level,
    highest_qualification: formData.highest_qualification,
    residence: formData.residence,
    times_attended: formData.times_attended,
    has_nhis_card: formData.has_nhis_card,
    nhis_card_expiry_date: formData.nhis_card_expiry_date,
    has_health_challenge: formData.has_health_challenge,
    health_challenges: formData.health_challenges,
    other_health_challenge: formData.other_health_challenge,
    parent_name: formData.parent_name,
    parent_contact: formData.parent_contact,
    whatsapp: formData.whatsapp,
    camp_location: formData.camp_location,
    registration_notes: formData.registration_notes,
    role: formData.role,
  })) as Record<string, unknown> | null

  const mapped = convexRegistrationDocToCampRegistration(doc)
  if (!mapped) {
    throw new Error('Registration succeeded but response could not be read.')
  }
  return mapped
}

export function requireCampAdminSecret(): string {
  const s = process.env.CAMP_CONVEX_SERVER_SECRET
  if (!s) {
    throw new Error(
      'CAMP_CONVEX_SERVER_SECRET must be set for Convex camp admin operations (same value in Convex dashboard).'
    )
  }
  return s
}

export async function fetchAllCampYearsFromConvex(): Promise<CampYear[]> {
  const client = getConvexHttpClient()
  const secret = requireCampAdminSecret()
  const docs = (await client.query(api.camp.getAllCampYearsWithSecret, { secret })) as Record<
    string,
    unknown
  >[]
  return docs
    .map((d) => convexCampYearDocToCampYear(d))
    .filter((y): y is CampYear => y != null)
    .sort((a, b) => b.year - a.year)
}

export async function createCampYearInConvex(args: {
  year: number
  theme: string
  start_date: string
  end_date: string
  is_active: boolean
  registration_open: boolean
  flyer_image_url?: string | null
  venue?: string
}): Promise<CampYear> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.createCampYearWithSecret, {
    secret: requireCampAdminSecret(),
    ...args,
  })) as Record<string, unknown>
  const y = convexCampYearDocToCampYear(doc)
  if (!y) throw new Error('Failed to create camp year')
  return y
}

export async function updateCampYearInConvex(
  yearId: string,
  args: {
    theme: string
    start_date: string
    end_date: string
    is_active: boolean
    registration_open: boolean
    flyer_image_url?: string | null
    venue?: string
  }
): Promise<CampYear> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.updateCampYearWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: yearId as Id<'camp_years'>,
    ...args,
  })) as Record<string, unknown>
  const y = convexCampYearDocToCampYear(doc)
  if (!y) throw new Error('Failed to update camp year')
  return y
}

export async function toggleCampYearRegistrationInConvex(
  yearId: string,
  current_registration_open: boolean
): Promise<void> {
  const client = getConvexHttpClient()
  await client.mutation(api.camp.toggleCampYearRegistrationWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: yearId as Id<'camp_years'>,
    current_registration_open,
  })
}

export async function setActiveCampYearInConvex(activeYearId: string): Promise<void> {
  const client = getConvexHttpClient()
  await client.mutation(api.camp.setActiveCampYearWithSecret, {
    secret: requireCampAdminSecret(),
    activeYearId: activeYearId as Id<'camp_years'>,
  })
}

export async function deactivateCampYearInConvex(yearId: string): Promise<CampYear> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.deactivateCampYearWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: yearId as Id<'camp_years'>,
  })) as Record<string, unknown>
  const year = convexCampYearDocToCampYear(doc)
  if (!year) throw new Error('Failed to deactivate camp year')
  return year
}

export async function clearActiveCampYearInConvex(): Promise<void> {
  const client = getConvexHttpClient()
  await client.mutation(api.camp.clearActiveCampYearWithSecret, {
    secret: requireCampAdminSecret(),
  })
}

export type DeleteCampYearResult = {
  deleted: boolean
  year: number
  counts: {
    registrations: number
    interactions: number
    activities: number
    session_attendances: number
    communications: number
    reports: number
    forms: number
    form_fields: number
    form_responses: number
  }
}

export async function deleteCampYearInConvex(args: {
  yearId?: string
  calendarYear?: number
  confirmYear: number
}): Promise<DeleteCampYearResult> {
  const client = getConvexHttpClient()
  return (await client.mutation(api.camp.deleteCampYearWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: args.yearId ? (args.yearId as Id<'camp_years'>) : undefined,
    calendarYear: args.calendarYear,
    confirmYear: args.confirmYear,
  })) as DeleteCampYearResult
}

export async function bulkPatchRegistrationsInConvex(args: {
  registration_ids: string[]
  assigned_to?: string
  follow_up_status?: 'pending' | 'in_progress' | 'completed'
}): Promise<number> {
  const client = getConvexHttpClient()
  const result = (await client.mutation(api.camp.bulkPatchCampRegistrationsWithSecret, {
    secret: requireCampAdminSecret(),
    registration_ids: args.registration_ids as Id<'camp_registrations'>[],
    assigned_to: args.assigned_to,
    follow_up_status: args.follow_up_status,
  })) as { updated: number }
  return result.updated
}

export async function setCallAssignmentsInConvex(
  assignments: Array<{ registration_id: string; assigned_to: string | null }>
): Promise<number> {
  const client = getConvexHttpClient()
  const result = (await client.mutation(api.camp.setCallAssignmentsWithSecret, {
    secret: requireCampAdminSecret(),
    assignments: assignments.map((a) => ({
      registration_id: a.registration_id as Id<'camp_registrations'>,
      assigned_to: a.assigned_to,
    })),
  })) as { updated: number }
  return result.updated
}

export async function recordCallOutcomeInConvex(args: {
  registration_id: string
  outcome: import('@/lib/types').CampAttendanceConfirmation
  note?: string
  performed_by: string
  count_attempt?: boolean
  /** Self-reported through the tap-to-confirm link. */
  via_link?: boolean
  session_id?: string
  started_at?: number
}): Promise<CampRegistration> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.recordCallOutcomeWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: args.registration_id as Id<'camp_registrations'>,
    outcome: args.outcome,
    note: args.note,
    performed_by: args.performed_by,
    count_attempt: args.count_attempt,
    via_link: args.via_link,
    session_id: args.session_id,
    started_at: args.started_at,
  })) as Record<string, unknown>
  const r = convexRegistrationDocToCampRegistration(doc)
  if (!r) throw new Error('Could not save the call outcome')
  return r
}

/**
 * Tap-to-confirm tokens for these registrations, creating any that are missing.
 * Returns registration id -> token.
 */
export async function ensureConfirmTokensInConvex(registrationIds: string[]): Promise<Map<string, string>> {
  const { generateConfirmToken } = await import('@/lib/camp/confirm-link')
  const client = getConvexHttpClient()
  const map = new Map<string, string>()
  const ids = Array.from(new Set(registrationIds.filter(Boolean)))
  for (let i = 0; i < ids.length; i += 100) {
    const rows = (await client.mutation(api.camp.ensureConfirmTokensWithSecret, {
      secret: requireCampAdminSecret(),
      items: ids.slice(i, i + 100).map((id) => ({
        registration_id: id as Id<'camp_registrations'>,
        token: generateConfirmToken(),
      })),
    })) as Array<{ registration_id: string; token: string }>
    for (const row of rows) map.set(row.registration_id, row.token)
  }
  return map
}

export type ConfirmLinkContext = {
  registration_id: string
  first_name: string | null
  full_name: string
  checked_in: boolean
  self_answer: import('@/lib/types').CampAttendanceConfirmation | null
  camp: { year: number; theme: string; start_date: string; end_date: string; venue: string | null }
}

export async function fetchConfirmLinkContextFromConvex(token: string): Promise<ConfirmLinkContext | null> {
  const client = getConvexHttpClient()
  return (await client.query(api.camp.getConfirmLinkContextWithSecret, {
    secret: requireCampAdminSecret(),
    token,
  })) as ConfirmLinkContext | null
}

export async function markRemindersSentInConvex(
  registrationIds: string[],
  stage: '7d' | '1d',
  sentAt = Date.now()
): Promise<number> {
  const client = getConvexHttpClient()
  let updated = 0
  for (let i = 0; i < registrationIds.length; i += 200) {
    const res = (await client.mutation(api.camp.markRemindersSentWithSecret, {
      secret: requireCampAdminSecret(),
      registration_ids: registrationIds.slice(i, i + 200) as Id<'camp_registrations'>[],
      stage,
      sent_at: sentAt,
    })) as { updated: number }
    updated += res.updated
  }
  return updated
}

export async function setCampYearAutoRemindersInConvex(yearId: string, enabled: boolean): Promise<void> {
  const client = getConvexHttpClient()
  await client.mutation(api.camp.setCampYearAutoRemindersWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: yearId as Id<'camp_years'>,
    enabled,
  })
}

export async function fetchRegistrationFromConvex(id: string): Promise<CampRegistration | null> {
  const client = getConvexHttpClient()
  const doc = (await client.query(api.camp.getRegistrationWithSecret, {
    secret: requireCampAdminSecret(),
    id: id as Id<'camp_registrations'>,
  })) as Record<string, unknown> | null
  return convexRegistrationDocToCampRegistration(doc)
}

export async function fetchInteractionsFromConvex(registrationId: string): Promise<CampInteraction[]> {
  const client = getConvexHttpClient()
  const docs = (await client.query(api.camp.listInteractionsWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: registrationId,
  })) as Record<string, unknown>[]
  return docs
    .map((d) => convexInteractionDocToCampInteraction(d))
    .filter((i): i is CampInteraction => i != null)
}

export async function patchRegistrationInConvex(
  id: string,
  patch: Partial<CampRegistration> & Record<string, unknown>
): Promise<CampRegistration> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.patchCampRegistrationWithSecret, {
    secret: requireCampAdminSecret(),
    id: id as Id<'camp_registrations'>,
    patch,
  })) as Record<string, unknown>
  const r = convexRegistrationDocToCampRegistration(doc)
  if (!r) throw new Error('Update failed')
  return r
}

export async function promoteCampRegistrantInConvex(args: {
  registration_id: string
  role: 'admin' | 'pastor' | 'elder' | 'finance_officer' | 'member' | 'visitor'
  birth_month?: number
  birth_day?: number
  birth_year?: number
}): Promise<{ user: AppUser | null; registration: CampRegistration | null }> {
  const client = getConvexHttpClient()
  const result = (await client.mutation(api.camp.promoteCampRegistrantWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: args.registration_id as Id<'camp_registrations'>,
    role: args.role,
    birth_month: args.birth_month,
    birth_day: args.birth_day,
    birth_year: args.birth_year,
  })) as {
    user: Record<string, unknown> | null
    registration: Record<string, unknown> | null
  }
  const { convexUserDocToAppUser } = await import('@/lib/convex/core-bridge')
  return {
    // Mapped so the session secret (auth_uid) never leaves the server.
    user: convexUserDocToAppUser(result.user),
    registration: convexRegistrationDocToCampRegistration(result.registration),
  }
}

export function convexInteractionDocToCampInteraction(
  doc: Record<string, unknown> | null | undefined
): CampInteraction | null {
  if (!doc || typeof doc !== 'object') return null
  const ct = doc._creationTime as number | undefined
  return {
    id: String(doc._id ?? ''),
    registration_id: String(doc.registration_id ?? ''),
    performed_by: String(doc.performed_by ?? ''),
    interaction_type: doc.interaction_type as CampInteraction['interaction_type'],
    notes: doc.notes != null ? String(doc.notes) : undefined,
    created_at:
      ct != null ? new Date(ct).toISOString() : new Date().toISOString(),
  }
}

export async function addInteractionInConvex(
  interaction: Partial<CampInteraction> & { registration_id: string; performed_by: string }
): Promise<CampInteraction> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.addCampInteractionWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: interaction.registration_id,
    performed_by: interaction.performed_by,
    interaction_type: interaction.interaction_type ?? 'note',
    notes: interaction.notes,
  })) as Record<string, unknown>
  const i = convexInteractionDocToCampInteraction(doc)
  if (!i) throw new Error('Failed to add interaction')
  return i
}

export async function fetchCampActivitiesFromConvex(campYearId: string): Promise<unknown[]> {
  const client = getConvexHttpClient()
  return (await client.query(api.camp.listCampActivitiesWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId,
  })) as unknown[]
}

export async function createCampActivityInConvex(
  campYearId: string,
  activity: Record<string, unknown>
): Promise<unknown> {
  const client = getConvexHttpClient()
  return await client.mutation(api.camp.createCampActivityWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId,
    activity,
  })
}

export async function updateCampActivityInConvex(
  id: string,
  patch: Record<string, unknown>
): Promise<unknown> {
  const client = getConvexHttpClient()
  return await client.mutation(api.camp.updateCampActivityWithSecret, {
    secret: requireCampAdminSecret(),
    id: id as Id<'camp_activities'>,
    patch,
  })
}

export async function updateCampSessionTimesInConvex(input: {
  camp_year_id: string
  activity_id: string
  date: string
  start_time: string
  end_time: string
}) {
  return await getConvexHttpClient().mutation(api.camp.updateCampSessionTimesWithSecret, {
    ...input,
    secret: requireCampAdminSecret(),
    camp_year_id: input.camp_year_id as Id<'camp_years'>,
    activity_id: input.activity_id as Id<'camp_activities'>,
  })
}

export async function deleteCampActivityInConvex(id: string): Promise<void> {
  const client = getConvexHttpClient()
  await client.mutation(api.camp.deleteCampActivityWithSecret, {
    secret: requireCampAdminSecret(),
    id: id as Id<'camp_activities'>,
  })
}

export function convexCommunicationDocToCampCommunication(
  doc: Record<string, unknown> | null | undefined
): CampCommunication | null {
  if (!doc || typeof doc !== 'object') return null
  const id = String(doc._id ?? '')
  if (!id) return null
  const ct = doc._creationTime as number | undefined
  const iso = (t?: number) => (t != null ? new Date(t).toISOString() : undefined)
  return {
    id,
    camp_year_id: String(doc.camp_year_id ?? ''),
    communication_type: doc.communication_type as CampCommunication['communication_type'],
    sender_id: doc.sender_id != null ? String(doc.sender_id) : undefined,
    recipient_type: doc.recipient_type as CampCommunication['recipient_type'],
    recipient_registration_id:
      doc.recipient_registration_id != null ? String(doc.recipient_registration_id) : undefined,
    recipient_email: doc.recipient_email != null ? String(doc.recipient_email) : undefined,
    recipient_phone: doc.recipient_phone != null ? String(doc.recipient_phone) : undefined,
    subject: doc.subject != null ? String(doc.subject) : undefined,
    message_body: String(doc.message_body ?? ''),
    filter_criteria: doc.filter_criteria as CampCommunication['filter_criteria'],
    status: (doc.status as CampCommunication['status']) ?? 'pending',
    provider_message_id:
      doc.provider_message_id != null ? String(doc.provider_message_id) : undefined,
    error_message: doc.error_message != null ? String(doc.error_message) : undefined,
    metadata: doc.metadata as Record<string, unknown> | undefined,
    created_at: iso(ct) ?? new Date().toISOString(),
    sent_at: iso(doc.sent_at as number | undefined),
    delivered_at: iso(doc.delivered_at as number | undefined),
  }
}

export async function fetchCampCommunicationsFromConvex(
  campYearId: string
): Promise<CampCommunication[]> {
  const client = getConvexHttpClient()
  const docs = (await client.query(api.camp.listCampCommunicationsWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId,
  })) as Record<string, unknown>[]
  return docs
    .map((d) => convexCommunicationDocToCampCommunication(d))
    .filter((c): c is CampCommunication => c != null)
}

export async function logCampCommunicationInConvex(
  communication: Omit<CampCommunication, 'id' | 'created_at'> & {
    sent_at?: string
    delivered_at?: string
  }
): Promise<CampCommunication> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.logCampCommunicationWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: communication.camp_year_id,
    communication_type: communication.communication_type,
    sender_id: communication.sender_id,
    recipient_type: communication.recipient_type,
    recipient_registration_id: communication.recipient_registration_id,
    recipient_email: communication.recipient_email,
    recipient_phone: communication.recipient_phone,
    subject: communication.subject,
    message_body: communication.message_body,
    filter_criteria: communication.filter_criteria,
    status: communication.status,
    provider_message_id: communication.provider_message_id,
    error_message: communication.error_message,
    metadata: communication.metadata,
    sent_at: communication.sent_at ? Date.parse(communication.sent_at) : undefined,
    delivered_at: communication.delivered_at ? Date.parse(communication.delivered_at) : undefined,
  })) as Record<string, unknown>
  const mapped = convexCommunicationDocToCampCommunication(doc)
  if (!mapped) throw new Error('Failed to log communication')
  return mapped
}

export async function importCampRegistrationsInConvex(
  campYearId: string,
  rows: Partial<CampRegistrationForm>[]
): Promise<{
  successful: number
  failed: number
  skipped: number
  warned: number
  errors: Array<{ row: number; errors: string[] }>
  skipped_rows: Array<{ row: number; reason: string }>
}> {
  const client = getConvexHttpClient()
  return (await client.mutation(api.camp.importCampRegistrationsWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId as Id<'camp_years'>,
    rows,
  })) as {
    successful: number
    failed: number
    skipped: number
    warned: number
    errors: Array<{ row: number; errors: string[] }>
    skipped_rows: Array<{ row: number; reason: string }>
  }
}

export async function fetchCamperDirectoryFromConvex(): Promise<import('@/lib/types').CampCamperDirectoryRow[]> {
  const client = getConvexHttpClient()
  return (await client.query(api.camp.listCamperDirectoryWithSecret, {
    secret: requireCampAdminSecret(),
  })) as import('@/lib/types').CampCamperDirectoryRow[]
}

export async function mergeCampDirectoryContactsInConvex(args: {
  canonicalPhone: string
  registrationIds: string[]
}): Promise<{ merged: number; skipped: number; conflicts: Array<{ registration_id: string; reason: string }> }> {
  const client = getConvexHttpClient()
  return (await client.mutation(api.camp.mergeCampDirectoryContactsWithSecret, {
    secret: requireCampAdminSecret(),
    canonical_phone: args.canonicalPhone,
    registration_ids: args.registrationIds,
  })) as { merged: number; skipped: number; conflicts: Array<{ registration_id: string; reason: string }> }
}

export function convexActivityDocToCampActivity(
  doc: Record<string, unknown> | null | undefined
): import('@/lib/types').CampActivity | null {
  if (!doc || typeof doc !== 'object') return null
  const id = String(doc._id ?? '')
  if (!id) return null
  const ct = doc._creationTime as number | undefined
  const ut = doc.updated_at as number | undefined
  const iso = (t?: number) => (t != null ? new Date(t).toISOString() : '')
  return {
    id,
    camp_year_id: String(doc.camp_year_id ?? ''),
    title: String(doc.title ?? 'Session'),
    description: doc.description != null ? String(doc.description) : undefined,
    activity_type: (doc.activity_type as import('@/lib/types').CampActivity['activity_type']) ?? 'session',
    date: String(doc.date ?? ''),
    start_time: String(doc.start_time ?? ''),
    end_time: String(doc.end_time ?? ''),
    location: doc.location != null ? String(doc.location) : undefined,
    venue: doc.venue != null ? String(doc.venue) : undefined,
    capacity: doc.capacity != null ? Number(doc.capacity) : undefined,
    assigned_staff: doc.assigned_staff != null ? String(doc.assigned_staff) : undefined,
    status: (doc.status as import('@/lib/types').CampActivity['status']) ?? 'scheduled',
    attendance_count: doc.attendance_count != null ? Number(doc.attendance_count) : 0,
    notes: doc.notes != null ? String(doc.notes) : undefined,
    metadata: doc.metadata as Record<string, unknown> | undefined,
    created_at: iso(ct) || new Date().toISOString(),
    updated_at: iso(ut) || iso(ct) || new Date().toISOString(),
    created_by: doc.created_by != null ? String(doc.created_by) : undefined,
  }
}

export function convexSessionAttendanceDocToCampSessionAttendance(
  doc: Record<string, unknown> | null | undefined
): import('@/lib/types').CampSessionAttendance | null {
  if (!doc || typeof doc !== 'object') return null
  const id = String(doc._id ?? '')
  if (!id) return null
  const checkedAt = doc.checked_in_at as number | undefined
  return {
    id,
    camp_year_id: String(doc.camp_year_id ?? ''),
    activity_id: String(doc.activity_id ?? ''),
    registration_id: String(doc.registration_id ?? ''),
    checked_in_by: String(doc.checked_in_by ?? ''),
    checked_in_at:
      checkedAt != null ? new Date(checkedAt).toISOString() : new Date().toISOString(),
    check_in_method:
      doc.check_in_method === 'qr' ||
      doc.check_in_method === 'manual' ||
      doc.check_in_method === 'code' ||
      doc.check_in_method === 'arrival'
        ? doc.check_in_method
        : undefined,
  }
}

export async function recordCampSessionCheckInInConvex(args: {
  activity_id: string
  registration_id: string
  performed_by: string
  check_in_method?: import('@/lib/types').CampSessionAttendance['check_in_method']
  /** Offline check-ins: when it was tapped (ms). Server clamps it. */
  checked_in_at?: number
}): Promise<{
  already_checked_in: boolean
  attendance: import('@/lib/types').CampSessionAttendance | null
  registration: CampRegistration | null
}> {
  const client = getConvexHttpClient()
  const result = (await client.mutation(api.camp.recordCampSessionCheckInWithSecret, {
    secret: requireCampAdminSecret(),
    activity_id: args.activity_id,
    registration_id: args.registration_id as Id<'camp_registrations'>,
    performed_by: args.performed_by,
    check_in_method: args.check_in_method,
    checked_in_at: args.checked_in_at,
  })) as {
    already_checked_in: boolean
    attendance: Record<string, unknown> | null
    registration: Record<string, unknown> | null
  }
  return {
    already_checked_in: Boolean(result.already_checked_in),
    attendance: convexSessionAttendanceDocToCampSessionAttendance(result.attendance),
    registration: convexRegistrationDocToCampRegistration(result.registration),
  }
}

export async function fetchCampSessionAttendancesForActivityFromConvex(
  activityId: string
): Promise<import('@/lib/types').CampSessionAttendance[]> {
  const client = getConvexHttpClient()
  const docs = (await client.query(api.camp.listCampSessionAttendancesForActivityWithSecret, {
    secret: requireCampAdminSecret(),
    activity_id: activityId,
  })) as Record<string, unknown>[]
  return docs
    .map((d) => convexSessionAttendanceDocToCampSessionAttendance(d))
    .filter((a): a is import('@/lib/types').CampSessionAttendance => a != null)
}

export async function undoCampCheckInInConvex(args: {
  camp_year_id: string
  registration_id: string
  performed_by: string
  check_in: CampCheckInCorrection
}) {
  const checkIn = args.check_in
  const result = await getConvexHttpClient().mutation(api.camp.undoCampCheckInWithSecret, {
    ...args,
    secret: requireCampAdminSecret(),
    registration_id: args.registration_id as Id<'camp_registrations'>,
    check_in: checkIn.kind === 'arrival' ? checkIn : {
      kind: 'session',
      activity_id: checkIn.activity_id as Id<'camp_activities'>,
      attendance_id: checkIn.attendance_id as Id<'camp_session_attendances'>,
    },
  })
  const registration = convexRegistrationDocToCampRegistration(result.registration)
  if (!registration) throw new Error('Camper registration not found.')
  return { ...result, registration }
}

export async function ensureDailyCampSessionsInConvex(campYearId: string, date: string) {
  return getConvexHttpClient().mutation(api.camp.ensureDailyCampSessionsWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId as Id<'camp_years'>,
    date,
  })
}

export async function fetchCampCheckInAttendanceFromConvex(
  campYearId: string,
  activityId?: string
): Promise<CampCheckInAttendance> {
  const snapshot = await getConvexHttpClient().query(api.camp.getCampCheckInAttendanceWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId,
    activity_id: activityId,
  })
  return {
    ...snapshot,
    recent: snapshot.recent
      .map((doc) => convexSessionAttendanceDocToCampSessionAttendance(doc))
      .filter((row): row is CampCheckInAttendance['recent'][number] => row != null),
  }
}

export function fetchCampCheckInAnalyticsFromConvex(scope: CampCheckInScope, includePeople: boolean) {
  return getConvexHttpClient().query(api.campAttendanceAnalytics.getWithSecret, {
    ...scope,
    yearId: scope.yearId as Id<'camp_years'>,
    ...(includePeople ? { includePeople } : {}),
    secret: requireCampAdminSecret(),
  })
}

export function fetchCampCheckInCamperHistoryFromConvex(yearId: string, registrationId: string) {
  return getConvexHttpClient().query(api.campAttendanceAnalytics.getCamperCheckInsWithSecret, {
    yearId: yearId as Id<'camp_years'>,
    registrationId: registrationId as Id<'camp_registrations'>,
    secret: requireCampAdminSecret(),
  })
}

export function convexCampRoomDocToCampRoom(
  doc: Record<string, unknown> | null | undefined
): import('@/lib/types').CampRoom | null {
  if (!doc || typeof doc !== 'object') return null
  const id = String(doc._id ?? '')
  if (!id) return null
  const ct = doc._creationTime as number | undefined
  const ut = doc.updated_at as number | undefined
  const iso = (t?: number) => (t != null ? new Date(t).toISOString() : '')
  return {
    id,
    camp_year_id: String(doc.camp_year_id ?? ''),
    name: String(doc.name ?? ''),
    building: doc.building != null ? String(doc.building) : undefined,
    capacity: Number(doc.capacity ?? 1),
    gender:
      doc.gender === 'Male' || doc.gender === 'Female' || doc.gender === 'Mixed'
        ? doc.gender
        : undefined,
    notes: doc.notes != null ? String(doc.notes) : undefined,
    room_leader_id: doc.room_leader_id != null ? String(doc.room_leader_id) : undefined,
    is_locked: doc.is_locked === true,
    created_at: iso(ct) || new Date().toISOString(),
    updated_at: iso(ut) || iso(ct) || new Date().toISOString(),
  }
}

export async function fetchCampRoomsFromConvex(campYearId: string): Promise<import('@/lib/types').CampRoom[]> {
  const client = getConvexHttpClient()
  const docs = (await client.query(api.camp.listCampRoomsWithSecret, {
    secret: requireCampAdminSecret(),
    camp_year_id: campYearId,
  })) as Record<string, unknown>[]
  return docs
    .map((d) => convexCampRoomDocToCampRoom(d))
    .filter((r): r is import('@/lib/types').CampRoom => r != null)
}

export async function createCampRoomInConvex(args: {
  camp_year_id: string
  name: string
  building?: string
  capacity: number
  gender?: import('@/lib/types').CampRoomGender
  notes?: string
}): Promise<import('@/lib/types').CampRoom> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.createCampRoomWithSecret, {
    secret: requireCampAdminSecret(),
    ...args,
  })) as Record<string, unknown>
  const room = convexCampRoomDocToCampRoom(doc)
  if (!room) throw new Error('Failed to create room')
  return room
}

export async function updateCampRoomInConvex(
  id: string,
  patch: {
    name?: string
    building?: string
    capacity?: number
    gender?: import('@/lib/types').CampRoomGender | null
    notes?: string
    is_locked?: boolean
  }
): Promise<import('@/lib/types').CampRoom> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.updateCampRoomWithSecret, {
    secret: requireCampAdminSecret(),
    id: id as Id<'camp_rooms'>,
    name: patch.name,
    building: patch.building,
    capacity: patch.capacity,
    gender: patch.gender === null ? undefined : patch.gender,
    notes: patch.notes,
    is_locked: patch.is_locked,
  })) as Record<string, unknown>
  const room = convexCampRoomDocToCampRoom(doc)
  if (!room) throw new Error('Failed to update room')
  return room
}

export async function deleteCampRoomInConvex(id: string): Promise<{ deleted: boolean; unassigned: number }> {
  const client = getConvexHttpClient()
  return (await client.mutation(api.camp.deleteCampRoomWithSecret, {
    secret: requireCampAdminSecret(),
    id: id as Id<'camp_rooms'>,
  })) as { deleted: boolean; unassigned: number }
}

export async function assignCampRegistrationRoomInConvex(args: {
  registration_id: string
  room_id: string | null
}): Promise<CampRegistration> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.assignCampRegistrationRoomWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: args.registration_id as Id<'camp_registrations'>,
    room_id: args.room_id ? (args.room_id as Id<'camp_rooms'>) : null,
  })) as Record<string, unknown>
  const reg = convexRegistrationDocToCampRegistration(doc)
  if (!reg) throw new Error('Failed to assign room')
  return reg
}

export async function randomAssignCampRoomsInConvex(args: {
  camp_year_id: string
  respect_gender?: boolean
  only_unassigned?: boolean
}): Promise<{ assigned: number; skipped: number }> {
  const client = getConvexHttpClient()
  return (await client.mutation(api.camp.randomAssignCampRoomsWithSecret, {
    secret: requireCampAdminSecret(),
    ...args,
  })) as { assigned: number; skipped: number }
}

export async function fetchCampRegistrationRoomContextFromConvex(
  registrationId: string
): Promise<import('@/lib/types').CampRegistrationRoomContext> {
  const client = getConvexHttpClient()
  const result = (await client.query(api.camp.getCampRegistrationRoomContextWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: registrationId as Id<'camp_registrations'>,
  })) as {
    room: Record<string, unknown> | null
    occupants: Array<Record<string, unknown>>
    room_leader_id: string | null
  }

  return {
    room: convexCampRoomDocToCampRoom(result.room),
    occupants: (result.occupants ?? [])
      .map((d) => convexRegistrationDocToCampRegistration(d))
      .filter((r): r is CampRegistration => r != null),
    room_leader_id: result.room_leader_id ?? null,
  }
}

export async function setCampRoomLeaderInConvex(args: {
  room_id: string
  registration_id: string | null
}): Promise<import('@/lib/types').CampRoom> {
  const client = getConvexHttpClient()
  const doc = (await client.mutation(api.camp.setCampRoomLeaderWithSecret, {
    secret: requireCampAdminSecret(),
    room_id: args.room_id as Id<'camp_rooms'>,
    registration_id: args.registration_id
      ? (args.registration_id as Id<'camp_registrations'>)
      : null,
  })) as Record<string, unknown>
  const room = convexCampRoomDocToCampRoom(doc)
  if (!room) throw new Error('Failed to set room leader')
  return room
}

/** T-shirt size on a registration (and the linked profile). Returns whether a profile was updated. */
export async function setRegistrationTshirtSizeInConvex(registrationId: string, size: string | null): Promise<{ profile: boolean }> {
  const client = getConvexHttpClient()
  return (await client.mutation(api.camp.setRegistrationTshirtSizeWithSecret, {
    secret: requireCampAdminSecret(),
    registration_id: registrationId as Id<'camp_registrations'>,
    size,
  })) as { profile: boolean }
}
