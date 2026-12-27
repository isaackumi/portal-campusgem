'use server'

import { guard } from '@/lib/auth/action-guard'
import { hasPermission } from '@/lib/auth/roles'
import { logActivity } from '@/lib/activity/log'
import { getCampUnregisteredAudienceAction, sendCampBulkSmsAction } from '@/lib/actions/camp'
import { getPublishedCampFormForYear } from '@/lib/actions/forms'
import { fetchCampYearByIdFromConvex } from '@/lib/convex/camp-bridge'
import { fetchCampCommsHistoryRow, fetchCampCommsOptions, fetchCampCommsRecipients } from '@/lib/convex/camp-comms-bridge'
import { CONFIRM_LINK_PLACEHOLDER, personalizeCampMessage } from '@/lib/camp/sms-templates'
import {
  campCommsRecipientName,
  canResendCampMessage,
  type CampCommsContact,
  type CampCommsDraft,
  type CampCommsOptions,
  type CampCommsScope,
  type PreparedCampMessage,
} from '@/lib/camp/bulk-comms'
import { isOptedOut, loadSmsOptOutSet } from '@/lib/comms/opt-out'
import { getSmsProviderStatus, isValidSmsPhone, normalizeSmsPhone } from '@/lib/comms/sms-client'
import { smsNumberLookup } from '@/lib/comms/sms-reroute'
import { siteOrigin } from '@/lib/site-url'
import type { AppUser, CampCommunication } from '@/lib/types'

type ActionResult<T> = { data: T; error: null } | { data: null; error: string }

function fail(error: unknown, fallback: string): { data: null; error: string } {
  return { data: null, error: error instanceof Error ? error.message : fallback }
}

function canSend(user: AppUser | null, channel: CampCommsDraft['channel']): user is AppUser {
  return Boolean(user && (channel === 'email' || hasPermission(user.role, 'sms.send', user.permissions)))
}

async function resolveContacts(scope: CampCommsScope, ids?: string[], includeRoommates = false): Promise<{
  contacts: CampCommsContact[]
  registrationLink?: string
}> {
  if (scope.kind !== 'invites') {
    return { contacts: await fetchCampCommsRecipients(scope, ids, includeRoommates) }
  }
  const { data, error } = await getCampUnregisteredAudienceAction(scope.campYearId)
  if (!data || error) throw new Error(error ?? 'Could not load the invitation list.')
  const selected = ids ? new Set(ids) : null
  return {
    contacts: data.rows.filter((row) => !selected || selected.has(row.id)).map((row) => ({
      id: row.id, name: row.full_name, firstName: row.first_name, lastName: row.last_name,
      phone: row.phone, email: row.email, source: row.source,
    })),
    registrationLink: campRegistrationUrl(data.registration_path, scope.campYearId),
  }
}

function campRegistrationUrl(path: string, campYearId: string) {
  const url = new URL(path, siteOrigin())
  if (url.pathname === '/camp-meeting/register') url.searchParams.set('yearId', campYearId)
  return url.href
}

export async function loadCampCommsOptions(campYearId: string): Promise<ActionResult<CampCommsOptions>> {
  await guard('camp.manage')
  try {
    return { data: await fetchCampCommsOptions(campYearId), error: null }
  } catch (error) {
    return fail(error, 'Could not load the camp audiences.')
  }
}

export async function loadCampCommsContacts(scope: CampCommsScope): Promise<ActionResult<Awaited<ReturnType<typeof resolveContacts>>>> {
  await guard('camp.manage')
  try {
    return { data: await resolveContacts(scope), error: null }
  } catch (error) {
    return fail(error, 'Could not load the recipients.')
  }
}

type CampMessagePlan = { messages: PreparedCampMessage[]; skipped: string[] }

function unchangedPhone(phone: string) {
  return phone
}

async function makePlan(scope: CampCommsScope, ids: string[], draft: CampCommsDraft): Promise<CampMessagePlan> {
  if (!ids.length) throw new Error('Choose at least one recipient.')
  if (!draft.body.trim()) throw new Error('Enter a message.')
  const sms = draft.channel === 'sms'
  if (!sms && !draft.subject?.trim()) throw new Error('Enter an email subject.')
  if (!sms && scope.kind === 'invites') throw new Error('Camp invitations are sent by SMS.')
  if (CONFIRM_LINK_PLACEHOLDER.test(draft.body)) {
    throw new Error('Use the Call center to send personal attendance confirmation links.')
  }
  const templates = [draft.body, draft.subject ?? ''].join('\n')
  const [year, audience, optedOut, preferredPhone] = await Promise.all([
    fetchCampYearByIdFromConvex(scope.campYearId),
    resolveContacts(scope, ids, /\{\{\s*(?:roomLeader|room_leader|roommates|leaderPart)\s*\}\}/.test(templates)),
    sms ? loadSmsOptOutSet() : new Set<string>(),
    sms ? smsNumberLookup().catch(() => unchangedPhone) : unchangedPhone,
  ])
  if (!year) throw new Error('Camp year not found.')

  let registrationLink = draft.registrationLink?.trim() || audience.registrationLink
  if (!registrationLink && /\{\{\s*(?:registrationLink|registration_link)\s*\}\}/.test(templates)) {
    const { data } = await getPublishedCampFormForYear(scope.campYearId)
    registrationLink = campRegistrationUrl(data?.slug ? `/f/${data.slug}` : '/camp-meeting/register', scope.campYearId)
  }
  if (registrationLink) {
    let parsed: URL
    try {
      parsed = new URL(registrationLink)
    } catch {
      throw new Error('Enter a valid registration link.')
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw new Error('Enter a valid registration link.')
  }

  const messages: PreparedCampMessage[] = []
  const skipped: string[] = []
  const contacts = new Map(audience.contacts.map((contact) => [contact.id, contact]))
  const seen = new Set<string>()
  for (const id of Array.from(new Set(ids))) {
    const contact = contacts.get(id)
    if (!contact) {
      skipped.push('A selected recipient no longer matches this audience.')
      continue
    }
    const phone = sms && contact.phone ? preferredPhone(contact.phone) : ''
    const destination = sms && isValidSmsPhone(phone)
      ? normalizeSmsPhone(phone)
      : sms ? '' : contact.email?.trim() ?? ''
    if (!destination || (sms && (isOptedOut(optedOut, destination) || isOptedOut(optedOut, contact.phone)))) {
      const reason = destination ? 'SMS opt-out' : sms ? 'No valid mobile number' : 'No email address'
      skipped.push(`${contact.name} · ${reason}`)
      continue
    }
    const variables = {
      fullName: contact.name, firstName: contact.firstName, lastName: contact.lastName,
      phone: contact.phone, email: contact.email, role: contact.role, campYear: year.year,
      theme: year.theme, venue: year.venue, startDate: year.start_date, endDate: year.end_date,
      checkInCode: contact.code, roomName: contact.roomName, building: contact.building,
      roomLeader: contact.roomLeader, roommates: contact.roommates, registrationLink,
    }
    const text = personalizeCampMessage(draft.body, variables).trim()
    const subject = !sms && draft.subject ? personalizeCampMessage(draft.subject, variables).trim() : undefined
    if (!text || (!sms && !subject)) {
      skipped.push(`${contact.name} · The message is empty after filling in the details`)
      continue
    }
    const key = JSON.stringify([destination.toLowerCase(), subject, text])
    if (seen.has(key)) {
      skipped.push(`${contact.name} · Same number and message already selected`)
      continue
    }
    seen.add(key)
    messages.push({ id, name: contact.name, destination, text, subject })
  }
  return { messages, skipped }
}

export async function prepareCampComms(
  scope: CampCommsScope, ids: string[], draft: CampCommsDraft
): Promise<ActionResult<CampMessagePlan>> {
  const user = await guard('camp.manage')
  if (!canSend(user, draft.channel)) return { data: null, error: 'You need permission to send SMS.' }
  try {
    return { data: await makePlan(scope, ids, draft), error: null }
  } catch (error) {
    return fail(error, 'Could not prepare the messages.')
  }
}

export async function sendReviewedCampComms(input: {
  scope: CampCommsScope
  draft: CampCommsDraft
  approved: PreparedCampMessage[]
  batchId?: string
  dryRun?: boolean
  forceMock?: boolean
}): Promise<ActionResult<{ ok: number; failed: number; errors: string[] }>> {
  const user = await guard('camp.manage')
  if (!canSend(user, input.draft.channel)) return { data: null, error: 'You need permission to send SMS.' }
  const { scope, draft, approved } = input
  try {
    const approvedById = new Map(approved.map((message) => [message.id, message]))
    const plan = await makePlan(scope, Array.from(approvedById.keys()), draft)
    const errors = [...plan.skipped]
    const ready = plan.messages.filter((message) => {
      const reviewed = approvedById.get(message.id)
      const unchanged = reviewed && reviewed.destination === message.destination && reviewed.text === message.text && reviewed.subject === message.subject
      if (!unchanged) errors.push(`${message.name} · Details changed after review`)
      return unchanged
    })
    if (!ready.length) return { data: { ok: 0, failed: approved.length, errors }, error: null }

    if (draft.channel === 'sms') {
      const result = await sendCampBulkSmsAction({
        camp_year_id: scope.campYearId,
        sender_id: user.id,
        batch_id: input.batchId,
        message_template: draft.body,
        recipients: ready.map((message) => ({
          id: message.id,
          full_name: message.name,
          phone: message.destination,
          rendered_message: message.text,
          invite_only: scope.kind === 'invites',
        })),
        respect_opt_outs: true,
        dry_run: input.dryRun,
        force_mock: input.forceMock,
        filter_criteria: {
          audience: scope.kind,
          room_id: scope.roomId,
          group_id: scope.groupId,
          session_id: scope.sessionId,
          check_in_status: scope.status,
          role: scope.role,
          payment: scope.payment,
          registration_type: scope.registrationType,
        },
      })
      if (!result.data) return { data: null, error: result.error ?? 'Could not send the SMS.' }
      errors.push(...result.data.errors)
      return { data: { ok: result.data.success_count, failed: approved.length - result.data.success_count, errors }, error: null }
    }

    const { EmailService } = await import('@/lib/services/email-service')
    const emailService = new EmailService()
    let ok = 0
    for (const message of ready) {
      const result = await emailService.sendEmail({
        to: message.destination, subject: message.subject!, text: message.text,
        camp_year_id: scope.campYearId, sender_id: user.id, recipient_registration_id: message.id,
      })
      if (result.success) ok++
      else errors.push(`${message.name} · ${result.error ?? 'Email failed'}`)
    }
    await logActivity({
      category: 'camp', action: 'camp.bulk_email', summary: `Sent ${ok} camp emails`,
      outcome: ok ? 'ok' : 'failed',
      details: { camp_year_id: scope.campYearId, batch_id: input.batchId, count: ok },
    })
    return { data: { ok, failed: approved.length - ok, errors }, error: null }
  } catch (error) {
    return fail(error, 'Could not send the messages.')
  }
}

async function getReplay(campYearId: string, id: string, user: AppUser): Promise<{
  message: CampCommunication
  destination: string
}> {
  const message = await fetchCampCommsHistoryRow(campYearId, id)
  if (!message || !canResendCampMessage(message)) throw new Error('This message isn’t available to resend.')
  if (!canSend(user, message.communication_type)) throw new Error('You need permission to send SMS.')
  if (message.communication_type === 'email') return { message, destination: message.recipient_email! }

  const [preferredPhone, optedOut] = await Promise.all([
    smsNumberLookup().catch(() => unchangedPhone),
    loadSmsOptOutSet(),
  ])
  const phone = message.recipient_phone!
  const destination = normalizeSmsPhone(preferredPhone(phone))
  if (!isValidSmsPhone(destination)) throw new Error('This message has no valid mobile number.')
  if (isOptedOut(optedOut, phone) || isOptedOut(optedOut, destination)) throw new Error('This recipient opted out of SMS.')
  return { message, destination }
}

export async function prepareCampHistoryResend(campYearId: string, id: string): Promise<ActionResult<PreparedCampMessage>> {
  const user = await guard('camp.manage')
  if (!user) return { data: null, error: 'Sign in to resend a message.' }
  try {
    const { message, destination } = await getReplay(campYearId, id, user)
    return {
      data: { id, destination, name: campCommsRecipientName(message), text: message.message_body, subject: message.subject },
      error: null,
    }
  } catch (error) {
    return fail(error, 'Could not prepare this resend.')
  }
}

export async function resendCampHistoryMessage(
  campYearId: string, id: string, reviewedDestination: string,
): Promise<ActionResult<{ success: true }>> {
  const user = await guard('camp.manage')
  if (!user) return { data: null, error: 'Sign in to resend a message.' }
  try {
    const { message, destination } = await getReplay(campYearId, id, user)
    if (destination !== reviewedDestination) throw new Error('The destination changed after review. Review the message again.')
    if (message.communication_type === 'sms') {
      const result = await sendCampBulkSmsAction({
        camp_year_id: campYearId,
        sender_id: user.id,
        message_template: message.message_body,
        recipients: [{
          id: message.recipient_registration_id ?? message.id,
          full_name: campCommsRecipientName(message),
          phone: destination,
          rendered_message: message.message_body,
          invite_only: !message.recipient_registration_id,
        }],
        respect_opt_outs: true,
        force_mock: getSmsProviderStatus().forceMock,
        filter_criteria: { resend_of: message.id, original_status: message.status },
      })
      if (!result.data?.success_count) return { data: null, error: result.error ?? result.data?.errors[0] ?? 'Could not resend the SMS.' }
    } else {
      const { EmailService } = await import('@/lib/services/email-service')
      const result = await new EmailService().sendEmail({
        to: destination, subject: message.subject!, text: message.message_body,
        camp_year_id: campYearId, sender_id: user.id, recipient_registration_id: message.recipient_registration_id,
      })
      if (!result.success) return { data: null, error: result.error ?? 'Could not resend the email.' }
      await logActivity({ category: 'camp', action: 'camp.resend_email', summary: 'Resent a camp email', details: { resend_of: id } })
    }
    return { data: { success: true }, error: null }
  } catch (error) {
    return fail(error, 'Could not resend the message.')
  }
}
