import { normalizeSmsPhone, isValidSmsPhone } from '@/lib/comms/sms-client'
import type { CampCommunication } from '@/lib/types'

export type CampCommsScope = {
  campYearId: string
  kind: 'registered' | 'invites'
  roomId?: string
  groupId?: string
  sessionId?: string
  status?: 'checked_in' | 'registered'
  role?: string
  payment?: string
  registrationType?: 'new' | 'returning'
}

export type CampCommsContact = {
  id: string
  name: string
  firstName?: string
  lastName?: string
  phone?: string
  email?: string
  role?: string
  status?: string
  code?: string
  roomName?: string
  building?: string
  roomLeader?: string
  roommates?: string
  source?: 'member' | 'past_camper'
}

export type CampCommsOptions = {
  rooms: { id: string; name: string; building?: string }[]
  groups: { id: string; name: string }[]
  sessions: { id: string; title: string; date: string; time: string }[]
  roles: string[]
}

export type CampCommsDraft = {
  channel: 'sms' | 'email'
  body: string
  subject?: string
  registrationLink?: string
}

export type PreparedCampMessage = {
  id: string
  name: string
  destination: string
  text: string
  subject?: string
}

export function campCommsRecipientName(message: CampCommunication) {
  const logged = message.metadata?.recipient_name
  return message.recipient_registration?.full_name || (typeof logged === 'string' ? logged : '') ||
    message.recipient_phone || message.recipient_email || 'Recipient'
}

export function canResendCampMessage(message: CampCommunication) {
  return message.status !== 'pending' && Boolean(message.message_body?.trim()) && (
    message.communication_type === 'sms'
      ? isValidSmsPhone(message.recipient_phone)
      : Boolean(message.recipient_email?.trim() && message.subject?.trim())
  )
}

export function campCommsSearchMatches(contact: CampCommsContact, query: string) {
  const term = query.trim().toLowerCase()
  if (!term) return true
  const text = [contact.name, contact.email, contact.phone, contact.roomName, contact.building]
    .filter(Boolean).join(' ').toLowerCase()
  return text.includes(term) || (isValidSmsPhone(term) && normalizeSmsPhone(term) === normalizeSmsPhone(contact.phone ?? ''))
}
