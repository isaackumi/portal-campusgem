'use client'

import { useDeferredValue, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { RotateCcw, Search } from 'lucide-react'
import { useSmsPreview } from '@/components/comms/sms-preview'
import { commsMetaBadge, type SmsProviderStatus } from '@/components/comms/sms-provider-banner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { SelectItem } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { prepareCampHistoryResend, resendCampHistoryMessage } from '@/lib/actions/camp-communications'
import { getCampCommunications } from '@/lib/actions/camp'
import { campCommsRecipientName, canResendCampMessage } from '@/lib/camp/bulk-comms'
import { normalizeSmsPhone } from '@/lib/comms/sms-client'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import type { CampCommunication, CampYear } from '@/lib/types'
import { AudienceSelect } from './camp-comms-audience'

const statuses = ['sent', 'delivered', 'failed', 'bounced', 'pending'] as const
const dateFormat = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Accra' })

function deliveryLabel(message: CampCommunication) {
  const { provider, dryRun, test } = commsMetaBadge(message.metadata)
  if (message.status === 'sent' || message.status === 'delivered') {
    if (dryRun) return 'Dry run'
    if (provider === 'mock') return 'Mock'
    if (test) return 'Test'
  }
  return message.status
}

function formatDate(message: CampCommunication) {
  const time = new Date(message.sent_at || message.created_at)
  return Number.isNaN(time.valueOf()) ? '' : dateFormat.format(time)
}

export function CampCommsHistory({ year, canSendSms, smsStatus }: {
  year: CampYear
  canSendSms: boolean
  smsStatus: SmsProviderStatus | null
}) {
  const { toast } = useToast()
  const preview = useSmsPreview()
  const queryClient = useQueryClient()
  const { busy, run } = useSingleFlight((error) => {
    toast({ variant: 'destructive', title: 'Couldn’t resend the message', description: error instanceof Error ? error.message : undefined })
  })
  const [viewing, setViewing] = useState<CampCommunication | null>(null)
  const [query, setQuery] = useState('')
  const search = useDeferredValue(query.trim().toLowerCase())
  const [channel, setChannel] = useState('sms')
  const [status, setStatus] = useState('all')
  const [period, setPeriod] = useState('all')
  const [limit, setLimit] = useState(30)
  const history = useQuery({
    queryKey: ['camp-comms-history', year.id],
    queryFn: async () => {
      const result = await getCampCommunications(year.id)
      if (result.error) throw new Error(result.error)
      return result.data ?? []
    },
  })
  const smsAvailable = canSendSms && (!smsStatus || smsStatus.smsConfigured || smsStatus.forceMock)
  const now = Date.now()
  const today = new Date(now).toISOString().slice(0, 10)
  const start = period === 'today' ? Date.parse(today) : period === 'all' ? 0 : now - Number(period) * 86_400_000
  const results = history.data?.filter((message) => {
    if (channel !== 'all' && message.communication_type !== channel) return false
    if (status !== 'all' && message.status !== status) return false
    if (start && Date.parse(message.sent_at || message.created_at) < start) return false
    if (!search) return true
    return [
      campCommsRecipientName(message), message.recipient_phone, message.recipient_email, message.subject,
      message.message_body, message.error_message, message.metadata?.batch_id,
    ].some((value) => typeof value === 'string' && value.toLowerCase().includes(search))
  }) ?? []

  async function resend(message: CampCommunication) {
    const sms = message.communication_type === 'sms'
    await run(message.id, async () => {
      const prepared = await prepareCampHistoryResend(year.id, message.id)
      if (!prepared.data) throw new Error(prepared.error ?? 'Could not prepare the resend.')
      const { name, destination, text } = prepared.data
      const { provider, dryRun } = commsMetaBadge(message.metadata)
      const warnings = [
        ...(smsStatus?.forceMock ? ['Mock provider. No SMS will be delivered.'] : []),
        ...(!smsStatus?.forceMock && (dryRun || provider === 'mock') ? ['The original was a test. Confirming will send a live SMS.'] : []),
        ...(sms && normalizeSmsPhone(message.recipient_phone ?? '') !== destination ? ['This camper has an updated SMS number. Review the number shown.'] : []),
      ]
      const confirmed = sms ? await preview({
        title: 'Resend SMS',
        recipients: [{ name, phone: destination, message: text }],
        warnings,
        sendLabel: 'Resend SMS',
      }) : window.confirm('Resend this email to ' + destination + '?')
      if (!confirmed) return
      const result = await resendCampHistoryMessage(year.id, message.id, destination)
      await queryClient.invalidateQueries({ queryKey: ['camp-comms-history', year.id] })
      if (!result.data) throw new Error(result.error ?? 'Could not resend the message.')
      toast({ title: sms ? smsStatus?.forceMock ? 'Mock resend recorded' : 'SMS resent' : 'Email resent', description: name })
    })
  }

  return (
    <section aria-labelledby="camp-message-history" className="dashboard-panel min-w-0 overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-card-edge px-4 py-4 sm:px-5">
        <h2 id="camp-message-history" className="app-section-title">Camp {year.year} messages</h2>
        <Button type="button" size="sm" variant="outline" className="h-9 gap-2"
          disabled={history.isFetching} onClick={() => void history.refetch()}>
          <RotateCcw className="h-3.5 w-3.5" aria-hidden /> Refresh
        </Button>
      </header>

      <div className="grid items-end gap-3 border-b border-card-edge p-4 sm:grid-cols-3 sm:px-5 lg:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
        <div className="relative sm:col-span-3 lg:col-span-1">
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input aria-label="Search history" placeholder="Find a message, name or number" value={query}
            onChange={(event) => { setQuery(event.target.value); setLimit(30) }} className="h-11 pl-9" />
        </div>
        <AudienceSelect label="Channel" value={channel} onChange={(value) => { setChannel(value); setLimit(30) }}>
          <SelectItem value="sms">SMS</SelectItem>
          <SelectItem value="email">Email</SelectItem>
          <SelectItem value="all">All channels</SelectItem>
        </AudienceSelect>
        <AudienceSelect label="Delivery status" value={status} onChange={(value) => { setStatus(value); setLimit(30) }}>
          <SelectItem value="all">Any status</SelectItem>
          {statuses.map((item) => <SelectItem key={item} value={item} className="capitalize">{item}</SelectItem>)}
        </AudienceSelect>
        <AudienceSelect label="Date sent" value={period} onChange={(value) => { setPeriod(value); setLimit(30) }}>
          <SelectItem value="all">Any date</SelectItem>
          <SelectItem value="today">Today</SelectItem>
          <SelectItem value="7">Last 7 days</SelectItem>
          <SelectItem value="30">Last 30 days</SelectItem>
        </AudienceSelect>
      </div>

      {history.isPending ? (
        <p role="status" className="p-5 text-sm text-muted-foreground">Loading messages…</p>
      ) : history.isError ? (
        <div className="space-y-3 p-5 text-sm">
          <p>Message history couldn’t be loaded.</p>
          <Button variant="outline" onClick={() => void history.refetch()}>Try again</Button>
        </div>
      ) : !results.length ? (
        <p className="p-5 text-sm text-muted-foreground">
          {history.data?.length ? 'No messages match your filters.' : 'Messages you send for this camp year will appear here.'}
        </p>
      ) : (
        <>
          <ul aria-label="Sent camp messages" className="divide-y divide-card-edge">
            {results.slice(0, limit).map((message) => {
              const sms = message.communication_type === 'sms'
              const address = sms ? message.recipient_phone : message.recipient_email
              const name = campCommsRecipientName(message)
              const when = formatDate(message)
              const failed = message.status === 'failed' || message.status === 'bounced'
              return (
                <li key={message.id}
                  className="grid min-w-0 gap-2.5 px-4 py-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.7fr)_9.5rem_8rem] xl:items-start">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-semibold">{name}</p>
                    {address && address !== name ? <p className="break-all text-xs leading-5 text-muted-foreground">{address}</p> : null}
                  </div>
                  <button type="button" onClick={() => setViewing(message)}
                    aria-label={'Read message to ' + name}
                    className="row-start-2 min-w-0 rounded-sm text-left text-sm hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:text-brand-300 sm:col-start-1 xl:row-start-auto xl:col-start-auto">
                    {!sms && message.subject ? <span className="block break-words font-medium">{message.subject}</span> : null}
                    <span className="line-clamp-2 break-words">{message.message_body}</span>
                    {message.error_message ? <span className="mt-1 line-clamp-1 text-xs text-destructive">{message.error_message}</span> : null}
                  </button>
                  <div className="flex flex-wrap items-center gap-1.5 sm:col-start-1 xl:col-start-auto">
                    <Badge variant={failed ? 'destructive' : 'secondary'} className="capitalize">{deliveryLabel(message)}</Badge>
                    {when ? <time className="text-xs text-muted-foreground" dateTime={message.sent_at || message.created_at}>{when}</time> : null}
                  </div>
                  {canResendCampMessage(message) && (!sms || smsAvailable) ? (
                    <Button type="button" size="sm" variant="outline" className="h-10 w-fit gap-1.5 sm:col-start-2 sm:row-start-1 xl:row-start-auto xl:col-start-auto"
                      disabled={busy !== null} onClick={() => void resend(message)}>
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden />
                      {busy === message.id ? 'Preparing…' : sms ? 'Resend SMS' : 'Resend email'}
                    </Button>
                  ) : null}
                </li>
              )
            })}
          </ul>
          {results.length > limit ? (
            <div className="border-t border-card-edge p-4 sm:px-5">
              <Button type="button" size="sm" variant="outline" onClick={() => setLimit(limit + 30)}>Show more</Button>
            </div>
          ) : null}
        </>
      )}

      <Dialog open={Boolean(viewing)} onOpenChange={(open) => { if (!open) setViewing(null) }}>
        {viewing ? (
          <DialogContent className="max-h-[90dvh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{viewing.subject || (viewing.communication_type === 'sms' ? 'SMS message' : 'Email message')}</DialogTitle>
              <DialogDescription>{campCommsRecipientName(viewing)} · {formatDate(viewing)}</DialogDescription>
            </DialogHeader>
            <p className="whitespace-pre-wrap break-words text-sm">{viewing.message_body}</p>
            {viewing.error_message ? <p className="break-words text-sm text-destructive">{viewing.error_message}</p> : null}
          </DialogContent>
        ) : null}
      </Dialog>
    </section>
  )
}
