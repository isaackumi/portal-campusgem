'use client'

import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, Mail, MessageSquare, Send } from 'lucide-react'
import { useBackgroundJobs } from '@/components/background-jobs'
import { useSmsPreview } from '@/components/comms/sms-preview'
import { SmsProviderBanner, type SmsProviderStatus } from '@/components/comms/sms-provider-banner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SelectItem } from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import { useToast } from '@/hooks/use-toast'
import { loadCampCommsContacts, loadCampCommsOptions, prepareCampComms, sendReviewedCampComms } from '@/lib/actions/camp-communications'
import { campCommsSearchMatches, type CampCommsDraft, type CampCommsScope } from '@/lib/camp/bulk-comms'
import { CAMP_MESSAGE_TEMPLATES, CAMP_TEMPLATE_VARIABLE_CHIPS } from '@/lib/camp/sms-templates'
import { isValidSmsPhone } from '@/lib/comms/sms-client'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import type { CampYear } from '@/lib/types'
import { AudienceSelect, CampAudienceFilters, CampAudienceList, type AudienceSettings } from './camp-comms-audience'

const defaultAudience: AudienceSettings = {
  mode: 'people', target: '', attendance: 'all', role: 'all', payment: 'all', registrationType: 'all',
}
const roomFields = new Set(['checkInCode', 'roomName', 'building', 'roomLeader', 'roommates'])

export function CampCommsComposer({ year, canSendSms, smsStatus, senderId }: {
  year: CampYear
  canSendSms: boolean
  smsStatus: SmsProviderStatus | null
  senderId?: string
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const preview = useSmsPreview()
  const { start, isRunning } = useBackgroundJobs()
  const { isBusy, run } = useSingleFlight((error) => {
    toast({ variant: 'destructive', title: 'Couldn’t prepare this send', description: error instanceof Error ? error.message : undefined })
  })
  const [audience, setAudience] = useState(defaultAudience)
  const [selection, setSelection] = useState({ all: false, ids: new Set<string>() })
  const [search, setSearch] = useState('')
  const deferredSearch = useDeferredValue(search)
  const [channel, setChannel] = useState<CampCommsDraft['channel']>('sms')
  const [body, setBody] = useState('')
  const [subject, setSubject] = useState('')
  const [registrationLink, setRegistrationLink] = useState<string>()
  const [templateId, setTemplateId] = useState('custom')
  const [dryRun, setDryRun] = useState(false)
  const [forceMock, setForceMock] = useState(false)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const { mode, target, attendance, role, payment, registrationType } = audience
  const invites = mode === 'invites'
  const sms = channel === 'sms'
  const targeted = mode === 'group' || mode === 'room'
  const readyScope = !targeted || Boolean(target)
  const scope: CampCommsScope = invites ? { campYearId: year.id, kind: 'invites' } : {
    campYearId: year.id,
    kind: 'registered',
    roomId: mode === 'room' ? target : undefined,
    groupId: mode === 'group' ? target : undefined,
    status: attendance === 'checked_in' || attendance === 'registered' ? attendance : undefined,
    sessionId: attendance !== 'all' && attendance !== 'checked_in' && attendance !== 'registered' ? attendance : undefined,
    role: role === 'all' ? undefined : role,
    payment: payment === 'all' ? undefined : payment,
    registrationType: registrationType === 'all' ? undefined : registrationType,
  }
  const options = useQuery({
    queryKey: ['camp-comms-options', year.id],
    staleTime: 60_000,
    queryFn: async () => {
      const result = await loadCampCommsOptions(year.id)
      if (result.error) throw new Error(result.error)
      return result.data
    },
  })
  const recipientQuery = useQuery({
    queryKey: ['camp-comms-contacts', scope],
    staleTime: 15_000,
    enabled: readyScope,
    queryFn: async () => {
      const result = await loadCampCommsContacts(scope)
      if (result.error) throw new Error(result.error)
      return result.data
    },
  })
  const contacts = recipientQuery.data?.contacts
  const available = useMemo(() => new Set(
    (contacts ?? []).filter((contact) => sms ? isValidSmsPhone(contact.phone) : Boolean(contact.email?.trim())).map((contact) => contact.id),
  ), [contacts, sms])
  const selected = useMemo(() => new Set(
    Array.from(available).filter((id) => selection.all !== selection.ids.has(id)),
  ), [available, selection])
  const matches = useMemo(() => (contacts ?? []).filter((contact) => campCommsSearchMatches(contact, deferredSearch)), [contacts, deferredSearch])
  const mock = forceMock || Boolean(smsStatus?.forceMock)
  const smsUnavailable = Boolean(smsStatus && !smsStatus.smsConfigured && !dryRun && !mock)
  const disabled = isBusy || isRunning || !body.trim() || !selected.size || (sms ? !canSendSms || smsUnavailable : !subject.trim())
  const targetName = options.data?.rooms.find((room) => room.id === scope.roomId)?.name ??
    options.data?.groups.find((group) => group.id === scope.groupId)?.name
  const sessionName = options.data?.sessions.find((session) => session.id === scope.sessionId)?.title
  const audienceLabel = [
    targetName || (invites ? 'Camp invitations' : 'Camp ' + year.year),
    scope.status === 'checked_in' ? 'Checked in only' : scope.status === 'registered' ? 'Not checked in yet' : sessionName,
  ].filter(Boolean).join(' · ')
  const templates = CAMP_MESSAGE_TEMPLATES.filter((template) =>
    (template.channel === 'both' || template.channel === channel) &&
    (invites ? template.id === 'registration_invite' : template.id !== 'registration_invite'),
  )

  function changeAudience(changes: Partial<AudienceSettings>) {
    const next = { ...audience, ...changes }
    setAudience(next)
    setSelection({ all: next.mode === 'room' || next.mode === 'group', ids: new Set() })
    if (changes.mode || 'target' in changes) setSearch('')
    if (changes.mode === 'invites') changeChannel('sms')
  }

  function changeChannel(next: CampCommsDraft['channel']) {
    if (next === channel) return
    setChannel(next)
    setTemplateId('custom')
  }

  function changeTemplate(id: string) {
    setTemplateId(id)
    const template = templates.find((item) => item.id === id)
    if (!template) return
    setBody(template.body)
    if (template.subject) setSubject(template.subject)
  }

  function insertField(field: string) {
    const input = bodyRef.current
    const start = input?.selectionStart ?? body.length
    const end = input?.selectionEnd ?? start
    const token = '{{' + field + '}}'
    setBody(body.slice(0, start) + token + body.slice(end))
    requestAnimationFrame(() => {
      input?.focus()
      input?.setSelectionRange(start + token.length, start + token.length)
    })
  }

  function toggleRecipient(id: string) {
    setSelection((current) => {
      const ids = new Set(current.ids)
      if (ids.has(id)) ids.delete(id)
      else ids.add(id)
      return { ...current, ids }
    })
  }

  function selectMatching() {
    const ids = new Set(selected)
    for (const contact of matches) {
      if (available.has(contact.id)) ids.add(contact.id)
    }
    setSelection({ all: false, ids })
  }

  async function review() {
    if (disabled) return
    const draft: CampCommsDraft = { channel, body, subject, registrationLink: invites ? registrationLink : undefined }
    await run('review', async () => {
      const { data, error } = await prepareCampComms(scope, Array.from(selected), draft)
      if (!bodyRef.current?.getClientRects().length) return
      if (!data) throw new Error(error ?? 'Could not prepare the messages.')
      const { messages, skipped } = data
      if (!messages.length) {
        throw new Error(skipped.length === 1 ? skipped[0] : 'None of the selected recipients can receive this message. Check their contact details and SMS opt-outs.')
      }
      const warnings = [
        ...skipped.slice(0, 4),
        ...(skipped.length > 4 ? [(skipped.length - 4) + ' more recipients skipped.'] : []),
        ...(sms && dryRun ? ['Dry run. No SMS will be delivered.'] : []),
        ...(sms && mock && !dryRun ? ['Mock provider. No SMS will be delivered.'] : []),
      ]
      const confirmed = sms ? await preview({
        title: 'Camp ' + year.year + ' SMS',
        audience: audienceLabel,
        recipients: messages.map((message) => ({ name: message.name, phone: message.destination, message: message.text })),
        warnings,
        sendLabel: dryRun ? 'Run dry run' : undefined,
      }) : window.confirm(
        'Send email to ' + messages.length + (messages.length === 1 ? ' recipient?' : ' recipients?') +
        (skipped.length ? '\n\n' + skipped.length + ' skipped.' : ''),
      )
      if (!confirmed) return

      const batchId = messages.length > 1 ? crypto.randomUUID() : undefined
      start({
        title: sms ? (dryRun ? 'Camp SMS dry run' : mock ? 'Camp SMS mock send' : 'Sending camp SMS') : 'Sending camp email',
        items: messages,
        chunkSize: sms ? 20 : 5,
        verb: sms && (dryRun || mock) ? 'simulated' : 'sent',
        runChunk: async (approved) => {
          const result = await sendReviewedCampComms({ scope, draft, approved, batchId, dryRun, forceMock: mock })
          if (!result.data) throw new Error(result.error ?? 'Could not send the messages.')
          return result.data
        },
        onComplete: () => void queryClient.invalidateQueries({ queryKey: ['camp-comms-history', year.id] }),
      })
    })
  }

  return (
    <div className="grid min-w-0 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.08fr)]">
      <section aria-labelledby="camp-comms-audience" className="dashboard-panel min-w-0 overflow-hidden">
        <header className="flex min-h-[3.75rem] items-center justify-between gap-3 border-b border-card-edge px-4 py-3 sm:px-5">
          <h2 id="camp-comms-audience" className="app-section-title">Recipients</h2>
          <span aria-live="polite" className="rounded-md bg-brand-50 px-2 py-1 text-xs font-semibold tabular-nums text-brand-800 dark:bg-brand-400/10 dark:text-brand-200">
            {selected.size} selected
          </span>
        </header>
        <CampAudienceFilters
          settings={audience}
          options={options.data ?? undefined}
          isLoading={options.isPending}
          error={options.isError}
          onRetry={() => void options.refetch()}
          onChange={changeAudience}
        />
        {!readyScope ? (
          <p className="border-t border-card-edge px-4 py-4 text-sm text-muted-foreground sm:px-5">
            {mode === 'room' ? 'Choose a room to see its campers.' : 'Choose a group to see its registered campers.'}
          </p>
        ) : recipientQuery.isPending ? (
          <p role="status" className="border-t border-card-edge px-4 py-4 text-sm text-muted-foreground sm:px-5">Loading recipients…</p>
        ) : recipientQuery.isError ? (
          <div className="space-y-2 border-t border-card-edge px-4 py-4 text-sm sm:px-5">
            <p>{recipientQuery.error.message}</p>
            <Button type="button" size="sm" variant="outline" onClick={() => void recipientQuery.refetch()}>Try again</Button>
          </div>
        ) : (
          <CampAudienceList
            channel={channel}
            contacts={matches}
            available={available}
            selected={selected}
            search={search}
            searchEmpty={Boolean(deferredSearch.trim())}
            onSearch={setSearch}
            onToggle={toggleRecipient}
            onSelectMatching={selectMatching}
            onClear={() => setSelection({ all: false, ids: new Set() })}
          />
        )}
      </section>

      <div className="min-w-0 space-y-3">
        <form
          aria-labelledby="camp-comms-message"
          className="dashboard-panel min-w-0 overflow-hidden"
          onSubmit={(event) => { event.preventDefault(); void review() }}
        >
          <header className="flex min-h-[3.75rem] flex-wrap items-center justify-between gap-2 border-b border-card-edge px-4 py-2 sm:px-5">
            <h2 id="camp-comms-message" className="app-section-title">Message</h2>
            <div aria-label="Message channel" role="group" className="flex gap-1 rounded-lg bg-muted p-1">
              <Button type="button" size="sm" variant={sms ? 'outline' : 'ghost'} aria-pressed={sms} className="h-9 gap-1.5 px-2.5" onClick={() => changeChannel('sms')}>
                <MessageSquare className="h-3.5 w-3.5" aria-hidden /> SMS
              </Button>
              <Button type="button" size="sm" variant={sms ? 'ghost' : 'outline'} disabled={invites} aria-pressed={!sms} className="h-9 gap-1.5 px-2.5" onClick={() => changeChannel('email')}>
                <Mail className="h-3.5 w-3.5" aria-hidden /> Email
              </Button>
            </div>
          </header>
          <div className="space-y-4 p-4 sm:p-5">
            <AudienceSelect label="Template" value={templateId} onChange={changeTemplate}>
              <SelectItem value="custom">Custom message</SelectItem>
              {templates.map((template) => <SelectItem key={template.id} value={template.id}>{template.label}</SelectItem>)}
            </AudienceSelect>
            {invites ? (
              <div className="space-y-1.5">
                <Label htmlFor="camp-registration-link">Registration link</Label>
                <Input
                  id="camp-registration-link"
                  type="url"
                  placeholder="https://"
                  value={registrationLink ?? recipientQuery.data?.registrationLink ?? ''}
                  onChange={(event) => setRegistrationLink(event.target.value)}
                  className="h-11"
                />
              </div>
            ) : null}
            {!sms ? (
              <div className="space-y-1.5">
                <Label htmlFor="camp-message-subject">Subject</Label>
                <Input id="camp-message-subject" value={subject} onChange={(event) => setSubject(event.target.value)} className="h-11" />
              </div>
            ) : null}
            <div className="space-y-1.5">
              <Label htmlFor="camp-message-body">{sms ? 'SMS text' : 'Email text'}</Label>
              <Textarea
                id="camp-message-body"
                ref={bodyRef}
                value={body}
                onChange={(event) => setBody(event.target.value)}
                rows={6}
                className="min-h-[9rem] resize-y text-base leading-relaxed sm:text-sm"
                placeholder={sms ? 'Write a text message…' : 'Write an email…'}
              />
            </div>
            <details>
              <summary className="w-fit cursor-pointer rounded-sm text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                Insert camp details
              </summary>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {CAMP_TEMPLATE_VARIABLE_CHIPS.filter((chip) => !invites || !roomFields.has(chip.key)).map((chip) => (
                  <Button key={chip.key} type="button" size="sm" variant="outline" className="h-9 px-2" onClick={() => insertField(chip.key)}>
                    {chip.label}
                  </Button>
                ))}
              </div>
            </details>
            {sms && (!canSendSms || smsUnavailable) ? (
              <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-400/10 dark:text-amber-200">
                {!canSendSms ? 'Your account needs permission to send SMS.' : 'SMS delivery is unavailable. The SMS provider needs to be configured.'}
              </p>
            ) : null}
          </div>
          <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-card-edge bg-muted/35 px-4 py-3 sm:px-5">
            <div className="min-w-0 text-xs leading-5 text-muted-foreground">
              <span className="break-words">{audienceLabel}</span>
              {sms && body.length ? <span className="block tabular-nums">{body.length} characters in draft</span> : null}
            </div>
            <Button type="submit" disabled={disabled} className="h-11 w-full gap-2 sm:w-auto">
              <Send className="h-4 w-4" aria-hidden />
              {isBusy ? 'Preparing…' : isRunning ? 'Send in progress' : sms ? 'Review SMS' : 'Review email'}
            </Button>
          </footer>
        </form>

        {sms && canSendSms && smsStatus?.devModeAvailable ? (
          <details>
            <summary className="flex min-h-10 cursor-pointer items-center gap-1.5 rounded-md px-1 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronDown className="h-4 w-4" aria-hidden /> SMS settings
            </summary>
            <SmsProviderBanner
              status={smsStatus}
              dryRun={dryRun}
              onDryRunChange={setDryRun}
              forceMock={forceMock}
              onForceMockChange={setForceMock}
              senderId={senderId}
            />
          </details>
        ) : null}
      </div>
    </div>
  )
}
