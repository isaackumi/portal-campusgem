'use client'

import { Suspense, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, Clock3, MapPin, Phone, PhoneIncoming, SkipForward, UserPlus } from 'lucide-react'
import { useAuth } from '@/components/providers'
import { AccessDenied } from '@/components/auth/access-denied'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/loading'
import { Meter } from '@/components/ui/meter'
import { useToast } from '@/hooks/use-toast'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import { useCallDeadline } from '@/lib/hooks/use-call-deadline'
import { telHref } from '@/lib/contact-links'
import { callOutcomeMeta, type CallOutcome } from '@/lib/camp/call-campaign'
import { CALL_SEGMENTS, isCallSegment, type CallSegment } from '@/lib/calls/queue'
import {
  endCallSessionAction,
  getSessionStateAction,
  keepCallSessionOpenAction,
  nextCallAction,
  recordSessionCallAction,
  setRegistrantNumberAction,
  setSessionSegmentAction,
  skipCallAction,
  startCallSessionAction,
  type CallTarget,
  type SessionState,
} from '@/lib/actions/call-center'
import { OutcomeBadge } from '@/components/camp/call-outcome'
import { CallFeedbackPanel } from '@/components/calls/call-feedback'
import { WhatsAppButton } from '@/components/calls/whatsapp-button'
import { useAfterCallPrompt } from '@/components/calls/use-after-call-prompt'
import { InviteTeamDialog } from '@/components/calls/invite-team-dialog'
import { FindPersonDialog, UpdateCallDialog } from '@/components/calls/update-call-dialog'
import { TshirtSizePicker } from '@/components/calls/tshirt-size-picker'
import { callSessionTime } from '@/components/calls/calling-session-link'

type Outcome = Exclude<CallOutcome, 'unconfirmed'>

function skipKey(sessionId: string) {
  return 'camp-calls-skipped:' + sessionId
}

function readSkipped(sessionId: string): string[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem(skipKey(sessionId)) ?? '[]')
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
  } catch {
    return []
  }
}

function CallProgress({ data }: { data: SessionState }) {
  const { total, confirmed, declined, open } = data.progress
  return (
    <section aria-labelledby="session-progress" className="dashboard-panel space-y-4 p-4 sm:p-5">
      <h2 id="session-progress" className="app-section-title">Camp {data.year?.year} calling progress</h2>
      <dl className="grid grid-cols-2 gap-3">
        <div>
          <dt className="app-stat-label">Confirmed coming</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{confirmed}<span className="ml-1 text-sm font-normal text-muted-foreground">of {total}</span></dd>
        </div>
        <div>
          <dt className="app-stat-label">Still to reach</dt>
          <dd className="mt-1 text-xl font-semibold tabular-nums">{open}</dd>
        </div>
      </dl>
      <Meter value={confirmed + declined} max={Math.max(1, total)} tone="brand" label="Definite answers" />
    </section>
  )
}

function CallBoard({ board, myId }: { board: NonNullable<SessionState['board']>; myId: string }) {
  return (
    <section aria-labelledby="session-board" className="dashboard-panel overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-card-edge px-4 py-3">
        <h2 id="session-board" className="app-section-title">Callers online</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{board.present.length} online · {board.calls} calls</span>
      </header>
      {board.present.length ? (
        <ul className="max-h-72 divide-y divide-card-edge overflow-y-auto">
          {board.present.map((caller) => (
            <li key={caller.user_id} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2">
              <div className="min-w-0">
                <p className="break-words text-sm font-medium">{caller.user_id === myId ? 'You' : caller.name}</p>
                <p className="break-words text-xs text-muted-foreground">{caller.on ? 'Calling ' + caller.on : 'Between calls'}</p>
              </div>
              <span className="shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                {caller.calls} {caller.calls === 1 ? 'call' : 'calls'}
                <span className="block text-emerald-700 dark:text-emerald-300">{caller.confirmed} coming</span>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="px-4 py-3 text-sm text-muted-foreground">No callers are online.</p>}
      {board.recent.length > 0 ? (
        <div className="border-t border-card-edge px-4 py-3">
          <h3 className="app-section-title">Recent outcomes</h3>
          <ul className="mt-2 grid max-h-64 gap-2 overflow-y-auto">
            {board.recent.map((item, index) => (
              <li key={item.at + '-' + index} className="text-sm">
                <span className="font-medium">{item.name}</span>
                <span className="block break-words text-xs text-muted-foreground">
                  {callOutcomeMeta(item.outcome as CallOutcome).label} · {item.caller} · {callSessionTime(item.at)}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  )
}

function Session({ yearParam }: { yearParam: string | null }) {
  const { can, loading: authLoading } = useAuth()
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const { busy, run } = useSingleFlight((error) =>
    toast({ variant: 'destructive', title: 'Call Center', description: error instanceof Error ? error.message : 'Try again.' }),
  )
  const [finishedQueue, setFinishedQueue] = useState<string | null>(null)
  const [segment, setSegment] = useState<CallSegment>('all')
  const [sameGender, setSameGender] = useState(true)
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [inviteOpen, setInviteOpen] = useState(false)
  const [updating, setUpdating] = useState<CallTarget | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const after = useAfterCallPrompt<CallTarget>()
  const queryKey = ['call-session', yearParam ?? 'active'] as const

  const state = useQuery({
    queryKey,
    enabled: can('camp.calls'),
    queryFn: async () => {
      const result = await getSessionStateAction(yearParam)
      if (!result.data) throw new Error(result.error ?? 'Could not load the session')
      return result.data
    },
    refetchInterval: (query) => query.state.data?.session ? 8_000 : 15_000,
    refetchIntervalInBackground: false,
  })
  const data = state.data
  const beforeDeadline = useCallDeadline(data?.session?.expires_at)
  const live = beforeDeadline ? data?.session : null
  const current = data?.current ?? null
  const yearId = data?.year?.id
  const activeClaim = Boolean(live && data?.currentSessionId === live.id)
  const disabled = busy !== null

  async function setCurrent(target: CallTarget | null, sessionId: string | null) {
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData<SessionState>(queryKey, (previous) => (
      previous ? { ...previous, current: target, currentSessionId: sessionId } : previous
    ))
  }

  async function refresh() {
    await Promise.all([
      state.refetch(),
      queryClient.invalidateQueries({ queryKey: ['call-session-live'] }),
    ])
  }

  async function next() {
    if (!live) return
    const sessionId = live.id
    const result = await run('next', () => nextCallAction({ yearId, sessionId, skip: readSkipped(sessionId) }))
    if (!result) return
    if (result.error) {
      toast({ variant: 'destructive', title: 'Couldn’t load the next camper', description: result.error })
      void refresh()
      return
    }
    await setCurrent(result.data, result.data ? sessionId : null)
    setFinishedQueue(result.done ? sessionId : null)
  }

  async function record(target: CallTarget, outcome: Outcome, note: string) {
    const movesQueue = target.id === current?.id
    const result = await run('save', () => recordSessionCallAction({ yearId, registrationId: target.id, outcome, note }))
    if (!result) return
    if (result.error) {
      toast({ variant: 'destructive', title: 'Couldn’t save the call', description: result.error })
      return
    }
    after.dismiss()
    setUpdating(null)
    if (movesQueue) await setCurrent(null, null)
    toast({ title: callOutcomeMeta(outcome).label, description: target.full_name })
    void queryClient.invalidateQueries({ queryKey: ['call-board'] })
    const refreshed = await state.refetch()
    if (movesQueue && activeClaim && live?.id === refreshed.data?.session?.id) await next()
  }

  async function skip(target: CallTarget) {
    const result = await run('skip', () => skipCallAction({ yearId, registrationId: target.id }))
    if (!result) return
    if (result.error) {
      toast({ variant: 'destructive', title: 'Couldn’t release the call', description: result.error })
      return
    }
    if (live && activeClaim) {
      try {
        const skipped = Array.from(new Set([...readSkipped(live.id), target.id]))
        sessionStorage.setItem(skipKey(live.id), JSON.stringify(skipped.slice(-200)))
      } catch {
        // Storage can be unavailable in private browsing.
      }
    }
    await setCurrent(null, null)
    if (activeClaim) await next()
    else void state.refetch()
  }

  async function updateNumber(target: CallTarget, phone: string) {
    const result = await setRegistrantNumberAction({ registrationId: target.id, phone })
    if (result.error) return result.error
    const updated = { ...target, phone: result.phone ?? target.phone }
    if (current?.id === target.id) await setCurrent(updated, data?.currentSessionId ?? null)
    if (updating?.id === target.id) setUpdating(updated)
    toast({ title: 'New SMS number saved' })
    return null
  }

  async function manage(action: 'start' | 'end' | 'keep' | 'settings', group = live?.segment, gender = live?.sameGender) {
    const result = await run(action, async () => {
      if (action === 'start') return startCallSessionAction({ yearId, segment, sameGender })
      if (!live) return { error: 'The session has ended.' }
      if (action === 'end') return endCallSessionAction({ sessionId: live.id })
      if (action === 'keep') return keepCallSessionOpenAction(live.id)
      return setSessionSegmentAction({ sessionId: live.id, segment: group ?? live.segment, sameGender: gender })
    })
    if (!result) return
    if (result.error) {
      toast({ variant: 'destructive', title: 'Couldn’t update the session', description: result.error })
      await refresh()
      return
    }
    if (action === 'end') {
      setConfirmEnd(false)
      setInviteOpen(false)
      toast({ title: 'Calling session ended' })
    }
    await refresh()
    if (action === 'start' && 'created' in result && result.created) setInviteOpen(true)
  }

  if (authLoading || (state.isPending && can('camp.calls'))) return <div className="grid min-h-[45vh] place-items-center"><LoadingSpinner /></div>
  if (!can('camp.calls')) return <AccessDenied permission="camp.calls" />
  if (!data) return (
    <div className="dashboard-panel mx-auto max-w-md space-y-3 p-5">
      <h1 className="app-section-title">Couldn’t open the calling session</h1>
      <p className="text-sm text-muted-foreground">{state.error?.message}</p>
      <Button variant="outline" onClick={() => void state.refetch()}>Try again</Button>
    </div>
  )

  const back = data.canManage
    ? '/admin/camp-meeting/calls' + (yearId ? '?year=' + encodeURIComponent(yearId) : '')
    : '/admin/camp-meeting/calls/mine'
  const board = data.board
  const group = CALL_SEGMENTS.find((item) => item.id === live?.segment)?.label ?? 'Everyone'
  const previous = data.session && !live
    ? { title: data.session.title, endedAt: data.session.expires_at, reason: undefined }
    : data.lastEnded
  const reason = previous?.reason === 'inactivity' ? 'Ended after 30 minutes without calling activity'
    : previous?.reason === 'time_limit' ? 'Reached the four-hour limit' : 'Ended'
  const queueUnavailable = live?.id === finishedQueue

  return (
    <div className="dashboard-shell pb-12">
      <header className="space-y-3">
        <Link href={back} className="-ml-2 inline-flex min-h-10 items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <ArrowLeft className="h-4 w-4" aria-hidden /> {data.canManage ? 'Call Center' : 'My calls'}
        </Link>
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 space-y-2">
            <h1 className="app-page-title break-words">{live?.title ?? 'Calling session'}</h1>
            {live ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Badge variant="success">Live</Badge>
                <span className="inline-flex items-center gap-1.5"><Clock3 className="h-4 w-4" aria-hidden /> Ends by {callSessionTime(live.expires_at)}</span>
                {live.started_by_name ? <span>· Started by {live.started_by_name}</span> : null}
              </div>
            ) : null}
          </div>
          {live ? (
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <Button variant="outline" className="h-11 flex-1 gap-2" onClick={() => setInviteOpen(true)}><UserPlus className="h-4 w-4" aria-hidden /> Invite team</Button>
              {data.canManage ? <Button variant="outline" className="h-11 flex-1" onClick={() => setConfirmEnd(true)}>End session</Button> : null}
            </div>
          ) : null}
        </div>
        {state.isRefetchError ? (
          <p role="status" className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
            Couldn’t refresh the session. <button type="button" className="font-medium underline" onClick={() => void refresh()}>Retry</button>
          </p>
        ) : null}
      </header>

      {!live && previous ? (
        <div role="status" className="dashboard-panel px-4 py-3 text-sm sm:px-5">
          <p className="font-medium">{previous.title}</p>
          <p className="text-muted-foreground">{reason} · {callSessionTime(previous.endedAt, true)}</p>
        </div>
      ) : null}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(17.5rem,0.55fr)]">
        <div className="min-w-0 space-y-4">
          {current ? (
            <article className="dashboard-panel overflow-hidden">
              <header className="space-y-2 border-b border-card-edge bg-brand-50 p-4 dark:bg-brand-400/10 sm:p-5">
                {!activeClaim ? <p className="text-sm font-medium text-brand-900 dark:text-brand-200">Finish the call you had in progress.</p> : null}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <h2 className="min-w-0 break-words text-xl font-semibold tracking-tight sm:text-2xl">{current.full_name}</h2>
                  <OutcomeBadge outcome={current.attendance_confirmation ?? 'unconfirmed'} />
                </div>
                <p className="break-all font-mono text-base tabular-nums">{current.phone}</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                  <span>{current.is_new_registrant ? 'First camp' : 'Returning camper'}</span>
                  <span>{current.call_attempts ? 'Previous calls ' + current.call_attempts : 'First call'}</span>
                  {current.residence ? <span className="inline-flex items-center gap-1.5"><MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />{current.residence}</span> : null}
                </div>
                {current.confirmation_note ? <p className="break-words text-sm text-muted-foreground">Previous note · {current.confirmation_note}</p> : null}
              </header>
              <div className="space-y-4 p-4 sm:p-5">
                <div className="grid grid-cols-2 gap-2">
                  {telHref(current.phone) ? (
                    <Button asChild className="h-12 gap-2"><a href={telHref(current.phone)!} onClick={() => after.calling(current)}><Phone className="h-4 w-4" aria-hidden /> Call</a></Button>
                  ) : null}
                  <WhatsAppButton person={current} className="h-12" />
                </div>
                <TshirtSizePicker key={current.id} registrationId={current.id} initial={current.tshirt_size} />
                <div className="border-t border-card-edge pt-4">
                  <h3 className="app-section-title mb-2">Record outcome</h3>
                  <CallFeedbackPanel key={current.id} saving={disabled} onRecord={(outcome, note) => record(current, outcome, note)} onNewNumber={(phone) => updateNumber(current, phone)} />
                </div>
                <Button variant="ghost" className="h-11 w-full gap-2" disabled={disabled} onClick={() => void skip(current)}>
                  <SkipForward className="h-4 w-4" aria-hidden /> {activeClaim ? 'Skip for now' : 'Release call'}
                </Button>
              </div>
            </article>
          ) : live ? (
            <section className="dashboard-panel grid gap-4 p-4 sm:p-5">
              <div className="min-w-0">
                <h2 className="app-section-title">{queueUnavailable ? 'No camper available right now' : 'Take the next call'}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {queueUnavailable ? 'Some campers may be on another caller’s list or waiting for a callback.' : group + ' · ' + data.remaining[live.segment] + ' still to reach'}
                </p>
              </div>
              <Button className="h-12 gap-2 sm:w-fit" disabled={disabled} onClick={() => void next()}>
                {busy === 'next' ? 'Finding a camper…' : queueUnavailable ? 'Check again' : 'Next person'} <ArrowRight className="h-4 w-4" aria-hidden />
              </Button>
            </section>
          ) : data.canManage && data.year ? (
            <form className="dashboard-panel space-y-4 p-4 sm:p-5" onSubmit={(event) => { event.preventDefault(); void manage('start') }}>
              <h2 className="app-section-title">Set up the session</h2>
              <fieldset className="grid gap-2" disabled={disabled}>
                <legend className="mb-2 text-sm font-medium">Who to call</legend>
                {CALL_SEGMENTS.map((item) => (
                  <label key={item.id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-card-edge px-3 py-2 has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50 dark:has-[:checked]:bg-brand-400/10">
                    <input type="radio" name="session-group" value={item.id} checked={segment === item.id} onChange={() => setSegment(item.id)} className="accent-brand-600" />
                    <span className="flex-1 text-sm font-medium">{item.label}</span>
                    <span className="text-sm tabular-nums text-muted-foreground">{data.remaining[item.id]} to reach</span>
                  </label>
                ))}
              </fieldset>
              <label className="flex min-h-10 items-center gap-2 text-sm">
                <Checkbox checked={sameGender} onCheckedChange={(value) => setSameGender(value === true)} /> Prefer matching caller and camper by gender
              </label>
              <p className="text-sm leading-5 text-muted-foreground">Ends after 30 minutes without calling activity or four hours total.</p>
              <Button type="submit" className="h-11 w-full sm:w-auto" disabled={disabled || !data.remaining[segment]}>{busy === 'start' ? 'Starting…' : 'Start session'}</Button>
            </form>
          ) : (
            <section className="dashboard-panel space-y-3 p-4 sm:p-5">
              <h2 className="app-section-title">{data.year ? 'No calling session is live' : 'Create a camp year to start calling'}</h2>
              <Button asChild variant="outline" className="h-11"><Link href={back}>{data.canManage ? 'Back to Call Center' : 'Open my calls'}</Link></Button>
            </section>
          )}

          {live || current ? (
            <section aria-labelledby="session-yours" className="dashboard-panel">
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-card-edge px-4 py-3 sm:px-5">
                <h2 id="session-yours" className="app-section-title">Your calls this session</h2>
                <Button variant="outline" className="h-10 gap-2" onClick={() => setFindOpen(true)}><PhoneIncoming className="h-4 w-4" aria-hidden /> Called back?</Button>
              </header>
              <ul className="divide-y divide-card-edge">
                {(board?.mine ?? []).map(({ target, at }) => (
                  <li key={target.id}>
                    <button type="button" className="flex w-full flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-5" onClick={() => setUpdating(target)}>
                      <span className="min-w-0 flex-1">
                        <span className="block break-words text-sm font-medium">{target.full_name}</span>
                        <span className="block text-xs text-muted-foreground">{callSessionTime(at)}</span>
                      </span>
                      <OutcomeBadge outcome={target.attendance_confirmation ?? 'unconfirmed'} />
                    </button>
                  </li>
                ))}
              </ul>
              {!board?.mine.length ? <p className="px-4 py-3 text-sm text-muted-foreground sm:px-5">Recorded calls will appear here.</p> : null}
            </section>
          ) : null}
        </div>

        <aside aria-label="Session details" className="grid min-w-0 gap-4">
          {live && board ? <CallBoard board={board} myId={data.me.id} /> : null}
          <CallProgress data={data} />
          {live && data.canManage ? (
            <section className="dashboard-panel space-y-4 p-4 sm:p-5">
              <h2 className="app-section-title">Session settings</h2>
              <div className="space-y-1.5">
                <label htmlFor="call-session-group" className="text-sm font-medium">Who to call</label>
                <select id="call-session-group" className="h-11 w-full rounded-lg border border-input bg-card px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  value={live.segment} disabled={disabled}
                  onChange={(event) => { if (isCallSegment(event.target.value)) void manage('settings', event.target.value) }}>
                  {CALL_SEGMENTS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                </select>
              </div>
              <label className="flex min-h-8 items-center gap-2 text-sm">
                <Checkbox checked={live.sameGender} disabled={disabled} onCheckedChange={(value) => void manage('settings', live.segment, value === true)} /> Prefer matching by gender
              </label>
              <div className="space-y-2 border-t border-card-edge pt-3">
                <Button variant="outline" className="h-11 w-full" disabled={disabled} onClick={() => void manage('keep')}>Keep session open</Button>
                <p className="text-xs leading-5 text-muted-foreground">Adds 30 minutes from now, up to four hours from the start.</p>
              </div>
            </section>
          ) : null}
        </aside>
      </div>

      <InviteTeamDialog open={inviteOpen && Boolean(live)} onOpenChange={setInviteOpen} yearId={yearId} />
      <FindPersonDialog open={findOpen} onOpenChange={setFindOpen} yearId={yearId}
        onPick={(target) => { setFindOpen(false); setUpdating(target) }} />
      <UpdateCallDialog target={updating} saving={disabled} onClose={() => setUpdating(null)} onRecord={(target, outcome, note) => void record(target, outcome, note)} onNewNumber={updateNumber} />
      <Dialog open={Boolean(after.prompt)} onOpenChange={(open) => { if (!open) after.dismiss() }}>
        <DialogContent>
          {after.prompt ? (
            <>
              <DialogHeader>
                <DialogTitle>How did it go with {after.prompt.full_name}?</DialogTitle>
                <DialogDescription>Record the camper’s response.</DialogDescription>
              </DialogHeader>
              <CallFeedbackPanel saving={disabled} onRecord={(outcome, note) => after.prompt ? record(after.prompt, outcome, note) : undefined}
                onNewNumber={(phone) => after.prompt ? updateNumber(after.prompt, phone) : Promise.resolve(null)} />
            </>
          ) : null}
        </DialogContent>
      </Dialog>
      <Dialog open={confirmEnd && Boolean(live)} onOpenChange={setConfirmEnd}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>End the session for everyone?</DialogTitle>
            <DialogDescription>Callers can finish and save calls they already started. The queue will stop handing out new calls.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button variant="outline" className="h-11" onClick={() => setConfirmEnd(false)}>Keep going</Button>
            <Button variant="destructive" className="h-11" onClick={() => void manage('end')} disabled={disabled}>{busy === 'end' ? 'Ending…' : 'End session'}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function ScopedSession() {
  const year = useSearchParams().get('year')
  return <Session key={year ?? 'active'} yearParam={year} />
}

export default function CallSessionPage() {
  return (
    <Suspense fallback={<div className="grid min-h-[45vh] place-items-center"><LoadingSpinner /></div>}>
      <ScopedSession />
    </Suspense>
  )
}
