'use client'

import { useDeferredValue, useId, useMemo, useRef, useState } from 'react'
import { ChevronDown, UserCheck } from 'lucide-react'
import type { CampActivity, CampRegistration, CampYear } from '@/lib/types'
import type { buildCampCheckInRoster } from '@/lib/camp/check-in-attendance'
import { campRegistrationDisplayName } from '@/lib/camp/manual-check-in-search'
import { personMatches } from '@/lib/camp/rooms-board'
import { cn } from '@/lib/utils'
import { PhoneLink, QuickContactButtons } from '@/components/contact/phone-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { CampCheckInUndoHandler } from '@/components/camp/camp-check-in-undo-dialog'

const PAGE_SIZE = 40
const VIEWS = [
  {
    id: 'present', label: 'Checked in', title: 'Checked in this session',
    color: 'text-emerald-700 dark:text-emerald-400', empty: 'No campers have checked in to this session yet.',
  },
  {
    id: 'missing', label: 'Not checked in', title: 'Not checked in this session',
    color: 'text-red-700 dark:text-red-400', empty: 'Everyone registered has checked in to this session.',
  },
  {
    id: 'never', label: 'Never checked in', title: 'Never checked in to a session',
    color: 'text-amber-700 dark:text-amber-300', empty: 'Everyone registered has attended a session.',
  },
] as const
const ARRIVALS = { id: 'arrived', title: 'Arrived at camp', empty: 'No arrivals recorded yet.' } as const
type RosterView = typeof VIEWS[number]['id'] | typeof ARRIVALS.id

export function CampCheckInRoster({
  roster,
  year,
  session,
  sessionLabel,
  attendanceUnavailable,
  onUndoSession,
  onUndoArrival,
}: {
  roster: ReturnType<typeof buildCampCheckInRoster>
  year: Pick<CampYear, 'id' | 'year'>
  session?: Pick<CampActivity, 'id' | 'date'>
  sessionLabel: string
  attendanceUnavailable?: string
  onUndoSession: CampCheckInUndoHandler
  onUndoArrival: CampCheckInUndoHandler
}) {
  const [open, setOpen] = useState<RosterView | null>(null)
  const panelId = useId()
  const view = open === 'arrived' ? ARRIVALS : VIEWS.find((item) => item.id === open)
  const sessionUnavailable = session ? attendanceUnavailable : 'Select a session.'
  const sessionView = open === 'present' || open === 'missing'
  const sessionDescription = session ? `${sessionLabel} · ${session.date}` : 'Selected session'
  const description = sessionView ? sessionDescription : open === 'never' ? `All sessions in ${year.year}` : `Camp ${year.year}`
  const unavailable = sessionView ? sessionUnavailable : open === 'never' ? attendanceUnavailable : undefined

  return (
    <div>
      <div
        role="group"
        aria-label="Attendance rosters"
        data-tour="scan-stats"
        className="dashboard-panel grid grid-cols-3 divide-x divide-card-edge overflow-hidden"
      >
        {VIEWS.map((item) => {
          const expanded = item.id === open
          const unavailable = item.id === 'never' ? attendanceUnavailable : sessionUnavailable
          const count = roster[item.id].length
          const countLabel = unavailable ? 'count unavailable' : `${count} ${count === 1 ? 'camper' : 'campers'}`
          return (
            <button
              key={item.id}
              id={item.id === 'present' ? 'camp-present-roster-control' : undefined}
              type="button"
              aria-label={`${item.title}, ${countLabel}`}
              aria-expanded={expanded}
              aria-controls={panelId}
              onClick={() => setOpen((current) => current === item.id ? null : item.id)}
              className={cn(
                'flex min-w-0 flex-col border-b-2 px-2.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:px-4',
                expanded ? 'border-primary bg-muted/60' : 'border-transparent hover:bg-muted/40'
              )}
            >
              <span className="mb-1 flex items-center justify-between gap-1">
                <span className={cn('app-stat-value', item.color)}>{unavailable ? '—' : count}</span>
                <ChevronDown aria-hidden className={cn('h-3.5 w-3.5 shrink-0 text-muted-foreground', expanded && 'rotate-180')} />
              </span>
              <span className="app-stat-label block leading-tight">{item.label}</span>
            </button>
          )
        })}
      </div>

      <Button
        id="camp-arrival-roster-control"
        type="button"
        variant="outline"
        aria-expanded={open === 'arrived'}
        aria-controls={panelId}
        className={cn('mt-2 flex h-11 w-full gap-2', open === 'arrived' && 'border-primary bg-muted/60')}
        onClick={() => setOpen((current) => current === 'arrived' ? null : 'arrived')}
      >
        <UserCheck className="h-4 w-4 text-emerald-700 dark:text-emerald-400" aria-hidden />
        <span className="mr-auto">Arrived at camp</span>
        <span className="tabular-nums">{roster.arrived.length} / {roster.activeCount}</span>
        <ChevronDown className={cn('h-3.5 w-3.5 text-muted-foreground', open === 'arrived' && 'rotate-180')} aria-hidden />
      </Button>

      <div id={panelId} hidden={!view} className="mt-2">
        {view ? (
          <RosterList
            key={`${year.id}/${view.id}/${sessionView ? session?.id ?? '' : ''}`}
            title={view.title}
            description={description}
            unavailable={unavailable}
            empty={roster.activeCount ? view.empty : 'No active registrations.'}
            registrations={roster[view.id]}
            checkedInAtCamp={view.id === 'missing' ? roster.missingCheckedInAtCamp : undefined}
            pendingIds={view.id === 'present' || view.id === 'arrived' ? roster.queuedIds : undefined}
            arrivals={view.id === 'missing' || view.id === 'never' ? roster.arrivedIds : undefined}
            onUndo={view.id === 'present' ? onUndoSession : view.id === 'arrived' ? onUndoArrival : undefined}
            undoLabel={view.id === 'arrived' ? 'Undo arrival' : 'Undo check-in'}
            undoBlockedIds={view.id === 'arrived' ? roster.attendedIds : undefined}
          />
        ) : null}
      </div>
    </div>
  )
}

function RosterList({
  title,
  description,
  empty,
  unavailable,
  registrations,
  checkedInAtCamp,
  pendingIds,
  arrivals,
  onUndo,
  undoLabel,
  undoBlockedIds,
}: {
  title: string
  description: string
  empty: string
  unavailable?: string
  registrations: CampRegistration[]
  checkedInAtCamp?: CampRegistration[]
  pendingIds?: ReadonlySet<string>
  arrivals?: ReadonlySet<string>
  onUndo?: CampCheckInUndoHandler
  undoLabel: string
  undoBlockedIds?: ReadonlySet<string>
}) {
  const titleId = useId()
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search.trim())
  const [campOnly, setCampOnly] = useState(false)
  const [page, setPage] = useState(0)
  const listRef = useRef<HTMLUListElement>(null)
  const candidates = campOnly && checkedInAtCamp ? checkedInAtCamp : registrations
  const results = useMemo(() => query ? candidates.filter((reg) => personMatches(reg, query)) : candidates, [candidates, query])
  const lastPage = Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * PAGE_SIZE
  const end = Math.min(start + PAGE_SIZE, results.length)

  function goToPage(nextPage: number) {
    setPage(nextPage)
    if (listRef.current) listRef.current.scrollTop = 0
  }

  return (
    <Card role="region" aria-labelledby={titleId}>
      <CardHeader className="p-4 pb-3">
        <CardTitle id={titleId}>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 px-4 pb-4">
        {unavailable || registrations.length === 0 ? (
          <p role="status" className="py-2 text-sm text-muted-foreground">{unavailable || empty}</p>
        ) : (
          <>
            <div className="grid gap-2 sm:flex">
              <Input
                type="search"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  goToPage(0)
                }}
                placeholder="Find by name or phone"
                aria-label={`Search ${title.toLowerCase()}`}
                className="h-11 min-w-0"
              />
              {checkedInAtCamp ? (
                <select
                  aria-label="Filter missing campers"
                  value={campOnly ? 'at-camp' : 'all'}
                  onChange={(event) => {
                    setCampOnly(event.target.value === 'at-camp')
                    goToPage(0)
                  }}
                  className="h-11 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <option value="all">All missing campers</option>
                  <option value="at-camp">Checked in at camp</option>
                </select>
              ) : null}
            </div>
            {results.length ? (
              <ul
                ref={listRef}
                aria-label={`${title} roster`}
                tabIndex={0}
                className="max-h-80 divide-y divide-border overflow-y-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
              >
                {results.slice(start, end).map((reg) => {
                  const name = campRegistrationDisplayName(reg)
                  return (
                    <li key={reg.id} className="flex min-h-11 flex-wrap items-center gap-2 py-2">
                      <div className="min-w-[8rem] flex-1">
                        <p className="break-words text-sm font-medium">{name}</p>
                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                          {reg.role}
                          {reg.phone ? <PhoneLink phone={reg.phone} whatsapp={reg.whatsapp} name={name} /> : null}
                          {pendingIds?.has(reg.id) ? <Badge variant="warning">Pending sync</Badge> : null}
                          {arrivals?.has(reg.id) ? <Badge variant="success">Arrived at camp</Badge> : null}
                        </div>
                      </div>
                      <div className="ml-auto flex items-center gap-2">
                        <QuickContactButtons phone={reg.phone} whatsapp={reg.whatsapp} name={name} />
                        {onUndo && !undoBlockedIds?.has(reg.id) ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="min-h-11"
                            aria-label={`${undoLabel} for ${name}`}
                            onClick={(event) => onUndo(reg, event.currentTarget)}
                          >
                            {undoLabel}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            ) : (
              <p role="status" className="py-2 text-sm text-muted-foreground">
                {candidates.length ? 'No matching campers.' : 'No missing campers have checked in at camp.'}
              </p>
            )}
            {lastPage > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">{start + 1}–{end} of {results.length} campers</p>
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={currentPage === 0} onClick={() => goToPage(currentPage - 1)}>Previous</Button>
                  <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={currentPage === lastPage} onClick={() => goToPage(currentPage + 1)}>Next</Button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  )
}
