'use client'

import { memo, useCallback, useDeferredValue, useMemo, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Bar, BarChart, CartesianGrid, Legend, Tooltip, XAxis, YAxis } from 'recharts'
import { Download, RefreshCw } from 'lucide-react'
import { CampAdminPageHeader } from '@/components/camp/camp-admin-page-header'
import { CampCheckInAnalyticsPeople } from '@/components/camp/check-in-analytics-people'
import { CheckInAnalyticsPagination } from '@/components/camp/check-in-analytics-pagination'
import { ChartContainer } from '@/components/charts/chart-container'
import { AnalyticsChartTooltip } from '@/components/charts/chart-tooltip'
import { AnalyticsHorizontalBarChart, AnalyticsVerticalBarChart } from '@/components/charts/analytics-charts'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/loading'
import { StatCard } from '@/components/ui/stat-card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { getCampCheckInAnalytics } from '@/lib/actions/camp-analytics'
import {
  CAMP_CHECK_IN_PERIOD_LABELS,
  CAMP_CHECK_IN_PERIODS,
  campAttendancePercent,
  type CampAnalyticsCamperFilter,
  type CampCheckInAnalytics,
  type CampCheckInPeriod,
  type CampCheckInScope,
} from '@/lib/camp/check-in-analytics'
import { CHART_AXIS, CHART_GRID, chartColor, formatCompactNumber } from '@/lib/charts/theme'
import { downloadCsv, toCsv } from '@/lib/csv'
import type { CampYear } from '@/lib/types'
import { cn } from '@/lib/utils'

const selectClassName = 'h-11 w-full min-w-0 rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const count = new Intl.NumberFormat('en-GH')
const day = new Intl.DateTimeFormat('en-GH', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const clock = new Intl.DateTimeFormat('en-GH', { hour: 'numeric', minute: '2-digit' })
const SESSIONS_PER_PAGE = 40
const DAYS_PER_PAGE = 10
const periodColor: Record<CampCheckInPeriod, string> = {
  dawn: chartColor(4),
  morning: chartColor(0),
  afternoon: chartColor(1),
  evening: chartColor(2),
  custom: chartColor(3),
}

function dateLabel(value: string) {
  const date = new Date(`${value}T12:00:00Z`)
  return Number.isNaN(date.getTime()) ? 'Undated' : day.format(date)
}

function percent(value: number | null) {
  return value == null ? '—' : `${value}%`
}

function AnalyticsPanel({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <Card className="min-w-0">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

function CheckInTrend({
  days, periods,
}: { days: CampCheckInAnalytics['days']; periods: readonly CampCheckInPeriod[] }) {
  const data = days.map((row) => ({ ...row, label: dateLabel(row.date) }))
  return (
    <AnalyticsPanel title="Check-ins by camp day" description="Each bar counts check-ins for the sessions scheduled that day.">
      <ChartContainer height={270} empty={!data.length} emptyMessage="No sessions in this range.">
        <BarChart accessibilityLayer data={data} margin={{ top: 8, right: 8, bottom: 2, left: 0 }}>
          <CartesianGrid {...CHART_GRID} />
          <XAxis dataKey="label" {...CHART_AXIS} />
          <YAxis allowDecimals={false} tickFormatter={formatCompactNumber} tick={CHART_AXIS.tick} width={42} />
          <Tooltip content={<AnalyticsChartTooltip valueFormatter={(value) => count.format(value)} />} />
          <Legend />
          {periods.map((period) => (
            <Bar key={period} dataKey={period} name={CAMP_CHECK_IN_PERIOD_LABELS[period]} fill={periodColor[period]} stackId="check-ins" maxBarSize={52} isAnimationActive={false} />
          ))}
        </BarChart>
      </ChartContainer>
    </AnalyticsPanel>
  )
}

function SessionTable({
  sessions, onSelect, onOpenCampers,
}: {
  sessions: CampCheckInAnalytics['sessions']
  onSelect: (id: string) => void
  onOpenCampers: (id: string, filter: CampAnalyticsCamperFilter) => void
}) {
  const [page, setPage] = useState(0)
  const [sort, setSort] = useState('date')
  const ranked = useMemo(() => {
    if (sort === 'rate') return [...sessions].sort((a, b) => (a.rate ?? 101) - (b.rate ?? 101))
    if (sort === 'missing') return [...sessions].sort((a, b) => (b.missing ?? -1) - (a.missing ?? -1))
    return sessions
  }, [sessions, sort])
  const lastPage = Math.max(0, Math.ceil(sessions.length / SESSIONS_PER_PAGE) - 1)
  const currentPage = Math.min(page, lastPage)
  const start = currentPage * SESSIONS_PER_PAGE
  const end = Math.min(start + SESSIONS_PER_PAGE, sessions.length)
  return (
    <AnalyticsPanel title="Session attendance" description="Select a session or open its headcounts to see who checked in and who is missing.">
      {sessions.length > 1 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Label htmlFor="analytics-session-sort">Sort sessions</Label>
          <select id="analytics-session-sort" value={sort} className={cn(selectClassName, 'w-auto')} onChange={(event) => {
            setSort(event.target.value)
            setPage(0)
          }}>
            <option value="date">Camp day and time</option>
            <option value="rate">Lowest attendance rate</option>
            <option value="missing">Most missing campers</option>
          </select>
        </div>
      ) : null}
      {sessions.length ? (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead scope="col">Session</TableHead>
              <TableHead scope="col">Date</TableHead>
              <TableHead scope="col" className="text-right">Present</TableHead>
              <TableHead scope="col" className="text-right">Missing</TableHead>
              <TableHead scope="col" className="whitespace-nowrap text-right">Attendance rate</TableHead>
              <TableHead scope="col" className="text-right">First</TableHead>
              <TableHead scope="col" className="text-right">Repeat</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ranked.slice(start, end).map((session) => (
              <TableRow key={session.id}>
                <TableCell>
                  <button type="button" className="text-left font-semibold text-primary underline-offset-4 hover:underline" onClick={() => onSelect(session.id)}>
                    {session.title}
                  </button>
                  <p className="whitespace-nowrap text-xs text-muted-foreground">{CAMP_CHECK_IN_PERIOD_LABELS[session.period]}</p>
                </TableCell>
                <TableCell className="whitespace-nowrap">{dateLabel(session.date)}{session.startTime && ` · ${session.startTime.slice(0, 5)}`}</TableCell>
                <TableCell className="text-right tabular-nums">
                  <button
                    type="button"
                    aria-label={`View ${session.present} checked-in campers for ${session.title}`}
                    onClick={() => onOpenCampers(session.id, 'present')}
                    className="font-medium text-primary underline-offset-4 hover:underline"
                  >{count.format(session.present)}</button>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {session.missing == null ? '—' : (
                    <button
                      type="button"
                      aria-label={`View ${session.missing} missing campers for ${session.title}`}
                      onClick={() => onOpenCampers(session.id, 'no-check-in')}
                      className="font-medium text-primary underline-offset-4 hover:underline"
                    >{count.format(session.missing)}</button>
                  )}
                </TableCell>
                <TableCell className="text-right tabular-nums">{percent(session.rate)}</TableCell>
                <TableCell className="text-right tabular-nums">{count.format(session.first)}</TableCell>
                <TableCell className="text-right tabular-nums">{count.format(session.repeat)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : <p className="py-2 text-sm text-muted-foreground">No sessions match these filters.</p>}
      <CheckInAnalyticsPagination page={currentPage} pageSize={SESSIONS_PER_PAGE} total={sessions.length} unit="sessions" onPageChange={setPage} />
    </AnalyticsPanel>
  )
}

function DayAttendance({ days, onOpenDay }: { days: CampCheckInAnalytics['days']; onOpenDay: (day: string) => void }) {
  const [page, setPage] = useState(0)
  const currentPage = Math.min(page, Math.max(0, Math.ceil(days.length / DAYS_PER_PAGE) - 1))
  const start = currentPage * DAYS_PER_PAGE
  return (
    <AnalyticsPanel title="Daily attendance" description="Select a date to see its sessions. Each camper counts once in the Campers column.">
      {days.length ? (
        <Table aria-label="Daily attendance">
          <TableHeader><TableRow>
            <TableHead scope="col">Camp day</TableHead>
            <TableHead scope="col" className="whitespace-nowrap text-right">Sessions recorded</TableHead>
            <TableHead scope="col" className="text-right">Campers</TableHead>
            <TableHead scope="col" className="whitespace-nowrap text-right">Check-ins</TableHead>
            <TableHead scope="col" className="whitespace-nowrap text-right">Avg. rate</TableHead>
          </TableRow></TableHeader>
          <TableBody>
            {days.slice(start, start + DAYS_PER_PAGE).map((row) => (
              <TableRow key={row.date}>
                <TableCell className="whitespace-nowrap">
                  {row.date ? <button type="button" className="text-left font-semibold text-primary underline-offset-4 hover:underline" onClick={() => onOpenDay(row.date)}>{dateLabel(row.date)}</button> : 'Undated'}
                </TableCell>
                <TableCell className="text-right tabular-nums">{row.recorded} / {row.sessions}</TableCell>
                <TableCell className="text-right tabular-nums">{count.format(row.campers)}</TableCell>
                <TableCell className="text-right tabular-nums">{count.format(row.checkIns)}</TableCell>
                <TableCell className="text-right tabular-nums">{percent(row.rate)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      ) : <p className="py-2 text-sm text-muted-foreground">No sessions match these dates.</p>}
      <CheckInAnalyticsPagination page={currentPage} pageSize={DAYS_PER_PAGE} total={days.length} unit="days" onPageChange={setPage} />
    </AnalyticsPanel>
  )
}

const CheckInReportView = memo(function CheckInReportView({ year, report, scope, onSelect, onOpenCampers, onOpenDay }: {
  year: number
  report: CampCheckInAnalytics
  scope: CampCheckInScope
  onSelect: (id: string) => void
  onOpenCampers: (id: string, filter: CampAnalyticsCamperFilter) => void
  onOpenDay: (day: string) => void
}) {
  const visiblePeriods = scope.period ? [scope.period] : CAMP_CHECK_IN_PERIODS
  const peak = report.sessions.reduce<CampCheckInAnalytics['sessions'][number] | null>((largest, row) =>
    row.present > (largest?.present ?? 0) ? row : largest, null)

  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Registered campers" value={count.format(report.registered)} sub={`Camp ${year}`} />
        <StatCard label="Unique campers present" value={count.format(report.uniqueCampers)} sub={`${percent(campAttendancePercent(report.uniqueCampers, report.registered))} of registrants`} tone="success" />
        <StatCard label="No check-ins in view" value={count.format(report.registered - report.uniqueCampers)} sub="Registered campers" tone={report.registered > report.uniqueCampers ? 'warning' : 'default'} />
        <StatCard label="Total check-ins" value={count.format(report.totalCheckIns)} sub={`${report.recordedSessions} of ${report.sessions.length} sessions recorded`} />
      </div>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <CheckInTrend days={report.days} periods={visiblePeriods} />
        <AnalyticsPanel title="Period comparison" description={peak ? `Peak of ${count.format(peak.present)} check-ins · ${peak.title} on ${dateLabel(peak.date)}` : 'Rate uses sessions with records or marked completed.'}>
          <Table className="[&_td]:px-2 [&_th]:px-2">
            <TableHeader><TableRow>
              <TableHead scope="col">Period</TableHead>
              <TableHead scope="col" className="text-right">Sessions</TableHead>
              <TableHead scope="col" className="text-right">Check-ins</TableHead>
              <TableHead scope="col" className="text-right">Campers</TableHead>
              <TableHead scope="col" className="whitespace-nowrap text-right">Avg. rate</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {report.periods.filter((item) => visiblePeriods.includes(item.period)).map((item) => (
                <TableRow key={item.period}>
                  <TableCell className="font-medium">{CAMP_CHECK_IN_PERIOD_LABELS[item.period]}</TableCell>
                  <TableCell className="text-right tabular-nums">{item.sessions}</TableCell>
                  <TableCell className="text-right tabular-nums">{count.format(item.checkIns)}</TableCell>
                  <TableCell className="text-right tabular-nums">{count.format(item.campers)}</TableCell>
                  <TableCell className="text-right tabular-nums">{percent(item.rate)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </AnalyticsPanel>
      </div>

      <DayAttendance key={`days:${JSON.stringify(scope)}`} days={report.days} onOpenDay={onOpenDay} />
      <SessionTable key={`sessions:${JSON.stringify(scope)}`} sessions={report.sessions} onSelect={onSelect} onOpenCampers={onOpenCampers} />

      <div className="grid gap-4 lg:grid-cols-2">
        <AnalyticsPanel title="Attendance frequency" description="How many sessions each registered camper checked in to.">
          <AnalyticsVerticalBarChart height={240} valueLabel="Campers" animate={false} data={[
            { name: '0 sessions', value: report.frequency.none },
            { name: '1 session', value: report.frequency.once },
            { name: '2–3 sessions', value: report.frequency.twoToThree },
            { name: '4+ sessions', value: report.frequency.fourPlus },
          ]} />
        </AnalyticsPanel>
        <AnalyticsPanel title="Check-in method" description="Recorded check-ins by the tool staff used to record them.">
          <AnalyticsHorizontalBarChart height={240} data={report.methods.filter((method) => method.value)} emptyMessage="No check-ins recorded." animate={false} />
        </AnalyticsPanel>
        <AnalyticsPanel title="Check-ins by hour" description="Time recorded at check-in, in Ghana time.">
          <AnalyticsVerticalBarChart height={255} valueLabel="Check-ins" emptyMessage="No check-ins recorded." animate={false} data={
            report.totalCheckIns
              ? report.hours.map((value, hour) => ({ name: `${String(hour).padStart(2, '0')}:00`, value }))
              : []
          } />
        </AnalyticsPanel>
        <AnalyticsPanel title="Attendance by role" description="Unique campers with at least one check-in in the selected view.">
          <Table>
            <TableHeader><TableRow>
              <TableHead scope="col">Role</TableHead>
              <TableHead scope="col" className="text-right">Registered</TableHead>
              <TableHead scope="col" className="text-right">Present</TableHead>
              <TableHead scope="col" className="text-right">Rate</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {report.roles.map((role) => (
                <TableRow key={role.role}>
                  <TableCell className="font-medium">{role.role}</TableCell>
                  <TableCell className="text-right tabular-nums">{count.format(role.registered)}</TableCell>
                  <TableCell className="text-right tabular-nums">{count.format(role.present)}</TableCell>
                  <TableCell className="text-right tabular-nums">{percent(role.rate)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </AnalyticsPanel>
      </div>
      <p className="text-xs text-muted-foreground">Rates use active registrations and recorded sessions. First and repeat check-ins are counted within the selected dates and sessions.</p>
    </>
  )
})

export function CampCheckInAnalyticsDashboard({ years, error }: { years: CampYear[]; error: string | null }) {
  const [yearId, setYearId] = useState(years.find((year) => year.is_active)?.id ?? years[0]?.id ?? '')
  const [period, setPeriod] = useState<CampCheckInPeriod | ''>('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sessionId, setSessionId] = useState('')
  const [view, setView] = useState<'overview' | 'campers'>('overview')
  const [camperFilter, setCamperFilter] = useState<CampAnalyticsCamperFilter>('all')
  const reportViews = useRef<HTMLDivElement>(null)
  const year = years.find((item) => item.id === yearId)
  const invalidDates = Boolean(from && to && from > to)
  const scope: CampCheckInScope = { yearId, from: from || undefined, to: to || undefined, period: period || undefined, sessionId: sessionId || undefined }
  const query = useQuery({
    queryKey: ['camp-check-in-analytics', scope, view],
    queryFn: async () => {
      const response = await getCampCheckInAnalytics(scope, view === 'campers')
      if (!response.data) throw new Error(response.error ?? 'Could not load check-in analytics')
      return { ...response.data, scope }
    },
    enabled: Boolean(year) && !invalidDates,
    placeholderData: (previous) => previous?.scope.yearId === yearId ? previous : undefined,
    staleTime: 15_000,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
    retry: false,
  })
  const deferredData = useDeferredValue(query.data)
  const displayed = !invalidDates && deferredData?.scope.yearId === yearId ? deferredData : undefined
  const updating = Boolean(displayed && (query.isPlaceholderData || displayed !== query.data))
  const loadingPeople = view === 'campers' && !displayed?.report.people
  const sessionOptions = useMemo(() => (query.data?.choices ?? []).map((choice) => (
    <option key={choice.id} value={choice.id}>{dateLabel(choice.date)} · {choice.title}</option>
  )), [query.data?.choices])

  const openCampers = useCallback((id: string, filter: CampAnalyticsCamperFilter) => {
    setSessionId(id)
    setCamperFilter(filter)
    setView('campers')
    reportViews.current?.focus()
  }, [])

  const openDay = useCallback((date: string) => {
    setFrom(date)
    setTo(date)
    setSessionId('')
  }, [])

  function clearScope() {
    setFrom('')
    setTo('')
    setPeriod('')
    setSessionId('')
  }

  function exportSessions() {
    if (!displayed || !year || updating) return
    downloadCsv(`camp-${year.year}-check-in-analytics.csv`, toCsv(
      ['Date', 'Start time', 'Session', 'Period', 'Present', 'Missing', 'Attendance rate', 'First in view', 'Repeat in view'],
      displayed.report.sessions.map((row) => [
        row.date, row.startTime, row.title, CAMP_CHECK_IN_PERIOD_LABELS[row.period], row.present, row.missing,
        row.rate == null ? null : percent(row.rate), row.first, row.repeat,
      ])
    ))
  }

  return (
    <div className="mx-auto max-w-[1400px]">
      <CampAdminPageHeader title="Check-in analytics" backHref="/admin/camp-meeting/scan" actions={year ? (
        <>
          <Button variant="outline" disabled={query.isFetching || invalidDates} onClick={() => void query.refetch()} className="gap-2">
            <RefreshCw className={cn('h-4 w-4', query.isFetching && 'animate-spin')} aria-hidden /> Refresh
          </Button>
          <Button variant="outline" disabled={updating || !displayed?.report.sessions.length} onClick={exportSessions} className="gap-2">
            <Download className="h-4 w-4" aria-hidden /> Export sessions
          </Button>
        </>
      ) : undefined} />

      {!year ? (
        <p className="dashboard-panel p-5 text-sm text-muted-foreground">{error || 'Set up a camp year to see check-in analytics.'}</p>
      ) : (
        <div className="space-y-4">
          <section aria-label="Analytics filters" className="dashboard-panel space-y-4 p-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="analytics-year">Camp year</Label>
                <select id="analytics-year" value={yearId} className={selectClassName} onChange={(event) => {
                  setYearId(event.target.value)
                  setFrom('')
                  setTo('')
                  setSessionId('')
                  setCamperFilter('all')
                }}>
                  {years.map((item) => <option key={item.id} value={item.id}>{item.year}{item.is_active ? ' (active)' : ''}</option>)}
                </select>
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="analytics-from">From date</Label>
                <Input id="analytics-from" type="date" value={from} className="h-11" onChange={(event) => {
                  setFrom(event.target.value)
                  setSessionId('')
                }} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="analytics-to">To date</Label>
                <Input id="analytics-to" type="date" value={to} className="h-11" onChange={(event) => {
                  setTo(event.target.value)
                  setSessionId('')
                }} />
              </div>
              <div className="min-w-0 space-y-1.5">
                <Label htmlFor="analytics-session">Session</Label>
                <select id="analytics-session" value={sessionId} className={selectClassName} disabled={invalidDates || query.isPlaceholderData} onChange={(event) => setSessionId(event.target.value)}>
                  <option value="">All sessions</option>
                  {sessionOptions}
                </select>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Session period">
              {(['', ...CAMP_CHECK_IN_PERIODS] as const).map((option) => (
                <Button
                  key={option}
                  type="button"
                  size="sm"
                  variant={period === option ? 'default' : 'outline'}
                  aria-pressed={period === option}
                  className="min-h-10"
                  onClick={() => { setPeriod(option); setSessionId('') }}
                >
                  {option ? CAMP_CHECK_IN_PERIOD_LABELS[option] : 'All periods'}
                </Button>
              ))}
            </div>
            {invalidDates ? <p role="alert" className="text-sm text-destructive">The end date must be on or after the start date.</p> : (
              <p role="status" className="text-xs text-muted-foreground">
                {loadingPeople && !query.isError ? 'Loading camper attendance…' : updating ? 'Updating report… Showing previous results.' : (
                  <>
                    {from || to ? 'Selected dates' : `All dates in Camp ${year.year}`}
                    {displayed ? ` · Updated ${clock.format(query.dataUpdatedAt)}` : ''}
                  </>
                )}
              </p>
            )}
          </section>

          <div ref={reportViews} role="group" aria-label="Report views" tabIndex={-1} className="flex scroll-mt-4 flex-wrap gap-2 focus:outline-none">
            <Button type="button" variant={view === 'overview' ? 'default' : 'outline'} className="h-11" aria-pressed={view === 'overview'} onClick={() => setView('overview')}>Overview</Button>
            <Button type="button" variant={view === 'campers' ? 'default' : 'outline'} className="h-11" aria-pressed={view === 'campers'} onClick={() => setView('campers')}>Campers</Button>
            {from || to || period || sessionId ? <Button type="button" variant="ghost" className="ml-auto h-11" onClick={clearScope}>Clear filters</Button> : null}
          </div>

          {query.isError ? <p role="alert" className="dashboard-panel p-4 text-sm text-destructive">{query.error.message}</p> : null}
          {(!displayed || loadingPeople) && !query.isError && !invalidDates ? (
            <div className="flex justify-center py-10"><LoadingSpinner /></div>
          ) : null}
          {displayed && (view === 'overview' || displayed.report.people) ? (
            <fieldset aria-label="Check-in report" aria-busy={updating} disabled={updating} className="min-w-0 space-y-4">
              {view === 'overview' ? (
                <CheckInReportView
                  year={year.year}
                  report={displayed.report}
                  scope={displayed.scope}
                  onSelect={setSessionId}
                  onOpenCampers={openCampers}
                  onOpenDay={openDay}
                />
              ) : (
                <CampCheckInAnalyticsPeople
                  key={year.id}
                  year={year}
                  report={displayed.report}
                  scope={displayed.scope}
                  filter={camperFilter}
                  onFilter={setCamperFilter}
                  onOpenSession={openCampers}
                  onClearScope={clearScope}
                  updating={updating}
                />
              )}
            </fieldset>
          ) : null}
        </div>
      )}
    </div>
  )
}
