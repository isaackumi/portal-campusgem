'use client'

import { useDeferredValue, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import Link from 'next/link'
import { CheckInAnalyticsPagination } from '@/components/camp/check-in-analytics-pagination'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/loading'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getCampCheckInCamperHistory } from '@/lib/actions/camp-analytics'
import {
  CAMP_CHECK_IN_PERIOD_LABELS,
  type CampAnalyticsCamper,
  type CampAnalyticsCamperCheckIn,
  type CampAnalyticsCamperFilter,
  type CampCheckInAnalytics,
  type CampCheckInScope,
} from '@/lib/camp/check-in-analytics'
import { downloadCsv, toCsv } from '@/lib/csv'
import type { CampYear } from '@/lib/types'

const PAGE_SIZE = 30
const selectClass = 'h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const dateFormatter = new Intl.DateTimeFormat('en-GH', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const timeFormatter = new Intl.DateTimeFormat('en-GH', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Accra' })

function dayLabel(date: string) {
  const time = Date.parse(date + 'T12:00:00Z')
  return Number.isFinite(time) ? dateFormatter.format(time) : 'Undated'
}

function timeLabel(time: number | null) {
  return time != null && Number.isFinite(time) ? timeFormatter.format(time) : '—'
}

function rateLabel(rate: number | null) {
  return rate == null ? '—' : `${rate}%`
}

const camperFilters: Record<CampAnalyticsCamperFilter, (camper: CampAnalyticsCamper) => boolean> = {
  all: () => true,
  present: (camper) => camper.checkIns > 0,
  'no-check-in': (camper) => camper.checkIns === 0,
  missed: (camper) => camper.withoutCheckIn > 0,
}

export function CampCheckInAnalyticsPeople({ year, report, scope, filter, onFilter, onOpenSession, onClearScope, updating }: {
  year: Pick<CampYear, 'id' | 'year'>
  report: CampCheckInAnalytics
  scope: CampCheckInScope
  filter: CampAnalyticsCamperFilter
  onFilter: (filter: CampAnalyticsCamperFilter) => void
  onOpenSession: (id: string, filter: CampAnalyticsCamperFilter) => void
  onClearScope: () => void
  updating: boolean
}) {
  const [search, setSearch] = useState('')
  const [role, setRole] = useState('')
  const [sort, setSort] = useState('name')
  const [page, setPage] = useState(0)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const trigger = useRef<HTMLButtonElement | null>(null)
  const searchInput = useRef<HTMLInputElement>(null)
  const query = useDeferredValue(search.trim().toLowerCase())
  const results = useMemo(() => {
    const rows = (report.people ?? []).filter((person) => camperFilters[filter](person)
      && (!role || role === person.role)
      && (!query || `${person.name} ${person.code}`.toLowerCase().includes(query)))
    if (sort === 'missed') rows.sort((a, b) => b.withoutCheckIn - a.withoutCheckIn || a.name.localeCompare(b.name))
    if (sort === 'attended') rows.sort((a, b) => b.checkIns - a.checkIns || a.name.localeCompare(b.name))
    return rows
  }, [report.people, filter, role, query, sort])
  const currentPage = Math.min(page, Math.max(0, Math.ceil(results.length / PAGE_SIZE) - 1))
  const start = currentPage * PAGE_SIZE
  const selected = report.people?.find((person) => person.id === selectedId)

  function exportCampers() {
    downloadCsv(`camp-${year.year}-camper-attendance.csv`, toCsv(
      ['Camper', 'Camp code', 'Role', 'Date from', 'Date through', 'Period', 'Session', 'Recorded sessions', 'Check-ins', 'Sessions without check-in', 'Attendance rate', 'First check-in (UTC)', 'Last check-in (UTC)'],
      results.map((person) => [
        person.name, person.code, person.role, scope.from, scope.to,
        scope.period ? CAMP_CHECK_IN_PERIOD_LABELS[scope.period] : 'All periods',
        scope.sessionId ? report.sessions[0]?.title : 'All sessions', report.recordedSessions,
        person.checkIns, person.withoutCheckIn, person.rate == null ? null : rateLabel(person.rate),
        person.firstAt == null ? null : new Date(person.firstAt).toISOString(), person.lastAt == null ? null : new Date(person.lastAt).toISOString(),
      ])
    ))
  }

  return (
    <Card>
      <CardHeader className="gap-2 p-4 sm:flex-row sm:items-start sm:justify-between sm:space-y-0">
        <div className="space-y-1">
          <CardTitle>Camper attendance</CardTitle>
          <CardDescription>Choose a camper to see their sessions and check-in times. {report.recordedSessions} of {report.sessions.length} sessions have check-ins or are marked completed.</CardDescription>
        </div>
        <Button type="button" variant="outline" className="h-11 shrink-0 gap-2" disabled={!results.length || query !== search.trim().toLowerCase()} onClick={exportCampers}>
          <Download className="h-4 w-4" aria-hidden /> Export campers
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 px-4 pb-4">
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-[minmax(14rem,2fr)_repeat(3,minmax(0,1fr))]">
          <div className="space-y-1.5">
            <Label htmlFor="analytics-camper">Find a camper</Label>
            <Input ref={searchInput} id="analytics-camper" type="search" value={search} placeholder="Name or camp code" className="h-11" onChange={(event) => {
              setSearch(event.target.value)
              setPage(0)
            }} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="analytics-camper-filter">Attendance</Label>
            <select id="analytics-camper-filter" className={selectClass} value={filter} onChange={(event) => {
              onFilter(event.target.value as CampAnalyticsCamperFilter)
              setPage(0)
            }}>
              <option value="all">All campers</option>
              <option value="present">With a check-in</option>
              <option value="no-check-in">No check-ins</option>
              <option value="missed">Missing from a recorded session</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="analytics-camper-role">Role</Label>
            <select id="analytics-camper-role" className={selectClass} value={role} onChange={(event) => {
              setRole(event.target.value)
              setPage(0)
            }}>
              <option value="">All roles</option>
              {report.roles.map((item) => <option key={item.role} value={item.role}>{item.role}</option>)}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="analytics-camper-sort">Sort by</Label>
            <select id="analytics-camper-sort" className={selectClass} value={sort} onChange={(event) => {
              setSort(event.target.value)
              setPage(0)
            }}>
              <option value="name">Camper name</option>
              <option value="missed">Most sessions without a check-in</option>
              <option value="attended">Most check-ins</option>
            </select>
          </div>
        </div>
        {results.length ? (
          <Table aria-label="Camper attendance results">
            <TableHeader><TableRow>
              <TableHead scope="col">Camper</TableHead>
              <TableHead scope="col" className="hidden whitespace-nowrap text-right sm:table-cell">Check-ins</TableHead>
              <TableHead scope="col" className="hidden whitespace-nowrap text-right sm:table-cell">Without check-in</TableHead>
              <TableHead scope="col" className="whitespace-nowrap text-right">Attendance rate</TableHead>
              <TableHead scope="col" className="hidden whitespace-nowrap md:table-cell">First check-in</TableHead>
              <TableHead scope="col" className="hidden whitespace-nowrap md:table-cell">Last check-in</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {results.slice(start, start + PAGE_SIZE).map((person) => (
                <TableRow key={person.id}>
                  <TableCell>
                    <button type="button" className="text-left font-semibold text-primary underline-offset-4 hover:underline" onClick={(event) => {
                      trigger.current = event.currentTarget
                      setSelectedId(person.id)
                    }}>{person.name}</button>
                    <p className="text-xs text-muted-foreground">{[person.role, person.code].filter(Boolean).join(' · ')}</p>
                    <p className="mt-1 text-xs tabular-nums text-muted-foreground sm:hidden">
                      {person.checkIns} {person.checkIns === 1 ? 'check-in' : 'check-ins'}
                      {report.recordedSessions ? ` · ${person.withoutCheckIn} without a check-in` : ''}
                    </p>
                  </TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{person.checkIns}</TableCell>
                  <TableCell className="hidden text-right tabular-nums sm:table-cell">{report.recordedSessions ? person.withoutCheckIn : '—'}</TableCell>
                  <TableCell className="text-right tabular-nums">{rateLabel(person.rate)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap md:table-cell">{timeLabel(person.firstAt)}</TableCell>
                  <TableCell className="hidden whitespace-nowrap md:table-cell">{timeLabel(person.lastAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : <p role="status" className="py-3 text-sm text-muted-foreground">No campers match these filters.</p>}
        <CheckInAnalyticsPagination page={currentPage} pageSize={PAGE_SIZE} total={results.length} unit="campers" onPageChange={setPage} />
      </CardContent>
      {selected ? (
        <CamperHistory
          key={selected.id}
          person={selected}
          year={year}
          scope={scope}
          sessions={report.sessions}
          updating={updating}
          onClearScope={onClearScope}
          onOpenSession={(id, nextFilter) => { setSelectedId(null); onOpenSession(id, nextFilter) }}
          onClose={() => setSelectedId(null)}
          onRestoreFocus={() => (trigger.current?.isConnected && !updating ? trigger.current : searchInput.current)?.focus()}
        />
      ) : null}
    </Card>
  )
}

function CamperHistory({ person, year, scope, sessions, updating, onClearScope, onOpenSession, onClose, onRestoreFocus }: {
  person: CampAnalyticsCamper
  year: Pick<CampYear, 'id' | 'year'>
  scope: CampCheckInScope
  sessions: CampCheckInAnalytics['sessions']
  updating: boolean
  onClearScope: () => void
  onOpenSession: (id: string, filter: CampAnalyticsCamperFilter) => void
  onClose: () => void
  onRestoreFocus: () => void
}) {
  const [page, setPage] = useState(0)
  const [date, setDate] = useState('')
  const [attendance, setAttendance] = useState('all')
  const queryClient = useQueryClient()
  const history = useQuery({
    queryKey: ['camp-check-in-analytics', 'history', year.id, person.id],
    queryFn: async () => {
      const result = await getCampCheckInCamperHistory(year.id, person.id)
      if (!result.data) throw new Error(result.error ?? 'Could not load this camper’s history.')
      return result.data
    },
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  })
  const bySession = useMemo(() => {
    const checkIns = new Map<string, CampAnalyticsCamperCheckIn>()
    for (const row of history.data ?? []) {
      if (!checkIns.has(row.sessionId)) checkIns.set(row.sessionId, row)
    }
    return checkIns
  }, [history.data])
  const dates = useMemo(() => Array.from(new Set(sessions.map((session) => session.date).filter(Boolean))), [sessions])
  const filteredSessions = useMemo(() => sessions.filter((session) => {
    if (date && date !== session.date) return false
    if (attendance === 'present') return bySession.has(session.id)
    if (attendance === 'missed') return session.recorded && !bySession.has(session.id)
    if (attendance === 'unrecorded') return !session.recorded && !bySession.has(session.id)
    return true
  }), [sessions, bySession, date, attendance])
  const currentPage = Math.min(page, Math.max(0, Math.ceil(filteredSessions.length / PAGE_SIZE) - 1))
  const start = currentPage * PAGE_SIZE
  const hasScope = Boolean(scope.from || scope.to || scope.period || scope.sessionId)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent className="max-w-3xl" onCloseAutoFocus={(event) => { event.preventDefault(); onRestoreFocus() }}>
        <DialogHeader className="pr-8">
          <DialogTitle>{person.name}</DialogTitle>
          <DialogDescription>Camp {year.year} · {person.role} · {person.checkIns} {person.checkIns === 1 ? 'check-in' : 'check-ins'} in this view</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" className="h-11" asChild>
            <Link href={`/admin/camp-meeting/registrations/${person.id}?year=${year.id}`}>Open registration</Link>
          </Button>
          <Button variant="outline" className="h-11" disabled={history.isFetching || updating} onClick={() => void queryClient.invalidateQueries({ queryKey: ['camp-check-in-analytics'] })}>
            Refresh history
          </Button>
          {hasScope ? (
            <Button variant="outline" className="h-11" disabled={updating} onClick={() => {
              setDate('')
              setPage(0)
              onClearScope()
            }}>Show full camp year</Button>
          ) : null}
        </div>
        {history.isError ? <p role="alert" className="text-sm text-destructive">{history.error.message}</p> : null}
        {history.isPending ? <LoadingSpinner className="mx-auto" /> : null}
        {history.data ? (
          <div aria-busy={updating} className="min-w-0">
            {updating ? <p role="status" className="pb-2 text-sm text-muted-foreground">Updating history…</p> : null}
            <div className="mb-3 grid grid-cols-2 gap-2">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="camper-history-date">Camp day</Label>
                <select id="camper-history-date" className={selectClass} value={date} onChange={(event) => {
                  setDate(event.target.value)
                  setPage(0)
                }}>
                  <option value="">All days in view</option>
                  {dates.map((day) => <option key={day} value={day}>{dayLabel(day)}</option>)}
                </select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="camper-history-status">Attendance</Label>
                <select id="camper-history-status" className={selectClass} value={attendance} onChange={(event) => {
                  setAttendance(event.target.value)
                  setPage(0)
                }}>
                  <option value="all">All sessions</option>
                  <option value="present">Checked in</option>
                  <option value="missed">No check-in</option>
                  <option value="unrecorded">Awaiting records</option>
                </select>
              </div>
            </div>
            {filteredSessions.length ? (
              <Table aria-label="Camper session history">
                <TableHeader><TableRow>
                  <TableHead scope="col">Session</TableHead>
                  <TableHead scope="col">Attendance</TableHead>
                  <TableHead scope="col" className="hidden whitespace-nowrap sm:table-cell">Checked in (Ghana time)</TableHead>
                  <TableHead scope="col" className="hidden sm:table-cell">Method</TableHead>
                </TableRow></TableHeader>
                <TableBody>
                  {filteredSessions.slice(start, start + PAGE_SIZE).map((session) => {
                    const checkIn = bySession.get(session.id)
                    const label = checkIn ? 'Checked in' : session.recorded ? 'No check-in' : 'Awaiting records'
                    return (
                      <TableRow key={session.id}>
                        <TableCell>
                          <button type="button" className="text-left font-semibold text-primary underline-offset-4 hover:underline" disabled={updating} onClick={() => onOpenSession(session.id, 'all')}>{session.title}</button>
                          <p className="text-xs text-muted-foreground">
                            {dayLabel(session.date)}{session.startTime && ` · ${session.startTime.slice(0, 5)}`}
                          </p>
                        </TableCell>
                        <TableCell>
                          <Badge variant={checkIn ? 'success' : session.recorded ? 'warning' : 'secondary'}>{label}</Badge>
                          {checkIn ? <p className="mt-1 text-xs text-muted-foreground sm:hidden">{timeLabel(checkIn.checkedInAt)} · {checkIn.method}</p> : null}
                        </TableCell>
                        <TableCell className="hidden whitespace-nowrap sm:table-cell">{timeLabel(checkIn?.checkedInAt ?? null)}</TableCell>
                        <TableCell className="hidden whitespace-nowrap sm:table-cell">{checkIn?.method ?? '—'}</TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            ) : <p className="text-sm text-muted-foreground">No sessions match these history filters.</p>}
            <CheckInAnalyticsPagination page={currentPage} pageSize={PAGE_SIZE} total={filteredSessions.length} unit="sessions" onPageChange={setPage} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
