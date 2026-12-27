'use client'

import { useRef, useState } from 'react'
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query'
import { RefreshCw } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { CampAdminPageHeader } from '@/components/camp/camp-admin-page-header'
import { ShareCampReportForm } from './share-report-form'
import { PhoneLink } from '@/components/contact/phone-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/loading'
import { listCampReports, setCampReportStatus } from '@/lib/actions/camp-reports'
import {
  CAMP_REPORT_DETAILS,
  CAMP_REPORT_TYPES,
  campReportPath,
  isCampReportType,
  type CampReport,
  type CampReportStatus,
  type CampReportType,
} from '@/lib/camp/reports'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import { cn } from '@/lib/utils'

const selectClassName = 'h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const reportDate = new Intl.DateTimeFormat('en-GH', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Accra',
})

function subject(report: CampReport) {
  if (report.room_number) return `Room ${report.room_number}`
  return report.item || report.location || CAMP_REPORT_TYPES[report.type]
}

export function CampReportsInbox({
  years, initialYear, origin, canText, loadError,
}: {
  years: number[]
  initialYear: number
  origin: string
  canText: boolean
  loadError: string | null
}) {
  const { toast } = useToast()
  const queryClient = useQueryClient()
  const [year, setYear] = useState(initialYear)
  const [status, setStatus] = useState<CampReportStatus | 'all'>('open')
  const [type, setType] = useState<CampReportType | ''>('')
  const [selectedId, setSelectedId] = useState<string>()
  const detail = useRef<HTMLElement>(null)
  const { isBusy, run } = useSingleFlight(() => toast({ title: 'Could not update report', variant: 'destructive' }))

  const enabled = years.includes(year)
  const query = useInfiniteQuery({
    queryKey: ['camp-reports', year, status, type],
    queryFn: async ({ pageParam }) => {
      const result = await listCampReports({
        year, status: status === 'all' ? undefined : status, type: type || undefined, cursor: pageParam,
      })
      if (!result.data) throw new Error(result.error ?? 'Could not load reports')
      return result.data
    },
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.cursor,
    enabled,
    refetchOnWindowFocus: true,
    refetchInterval: 30_000,
  })
  const reports = query.data?.pages.flatMap((page) => page.rows) ?? []
  const selected = reports.find((report) => report.id === selectedId) ?? reports[0]

  async function toggleStatus(report: CampReport) {
    const next = report.status === 'open' ? 'resolved' : 'open'
    await run(report.id, async () => {
      const result = await setCampReportStatus(year, report.id, next)
      if (result.error) {
        toast({ title: 'Could not update report', description: result.error, variant: 'destructive' })
        return
      }
      await queryClient.invalidateQueries({ queryKey: ['camp-reports', year] })
      toast({ title: next === 'resolved' ? 'Report resolved' : 'Report reopened' })
    })
  }

  function select(id: string) {
    setSelectedId(id)
    if (window.matchMedia('(max-width: 1023px)').matches) {
      requestAnimationFrame(() => detail.current?.focus())
    }
  }

  return (
    <div className="mx-auto max-w-6xl">
      <CampAdminPageHeader title="Camp reports" actions={enabled ? (
        <Button variant="outline" className="gap-2" disabled={query.isFetching} onClick={() => void query.refetch()}>
          <RefreshCw className={cn('h-4 w-4', query.isFetching && 'animate-spin')} aria-hidden />
          Refresh
        </Button>
      ) : undefined} />
      <div className="space-y-4">
        <div className="max-w-xs space-y-1.5">
          <Label htmlFor="report-year">Camp year</Label>
          <select id="report-year" value={year} onChange={(event) => {
            setYear(Number(event.target.value))
            setSelectedId(undefined)
          }} className={selectClassName} disabled={!years.length}>
            {Array.from(new Set([...years, initialYear])).sort((a, b) => b - a).map((option) => (
              <option key={option} value={option}>{option}</option>
            ))}
          </select>
        </div>

        {loadError || !enabled ? (
          <div className="dashboard-panel p-5 text-sm text-muted-foreground">
            {loadError || `Camp ${year} hasn’t been set up yet.`}
          </div>
        ) : (
          <>
            <ShareCampReportForm key={year} year={year} url={new URL(campReportPath(year), origin).href} canText={canText} />
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(17rem,0.9fr)_minmax(0,1.4fr)]">
              <section className="dashboard-panel min-w-0 overflow-hidden" aria-label="Reports">
                <div className="grid grid-cols-2 gap-3 border-b border-border p-4">
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="report-status">Status</Label>
                    <select id="report-status" value={status} className={selectClassName} onChange={(event) =>
                      setStatus(event.target.value as CampReportStatus | 'all')
                    }>
                      <option value="open">Open</option>
                      <option value="resolved">Resolved</option>
                      <option value="all">All statuses</option>
                    </select>
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor="report-filter">Issue type</Label>
                    <select id="report-filter" value={type} className={selectClassName} onChange={(event) =>
                      setType(isCampReportType(event.target.value) ? event.target.value : '')
                    }>
                      <option value="">All issue types</option>
                      {Object.entries(CAMP_REPORT_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                    </select>
                  </div>
                </div>

                {query.isPending ? (
                  <div className="flex justify-center p-6"><LoadingSpinner /></div>
                ) : query.isError && !reports.length ? (
                  <p role="alert" className="p-5 text-sm text-destructive">Could not load reports. Use Refresh to try again.</p>
                ) : reports.length === 0 ? (
                  <p className="p-5 text-sm text-muted-foreground">No reports match these filters.</p>
                ) : (
                  <ul className="max-h-96 divide-y divide-border overflow-y-auto lg:max-h-[36rem]">
                    {reports.map((report) => (
                      <li key={report.id}>
                        <button
                          type="button"
                          aria-pressed={selected?.id === report.id}
                          className={cn(
                            'flex w-full items-center justify-between gap-2 p-4 text-left hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring',
                            selected?.id === report.id && 'bg-muted'
                          )}
                          onClick={() => select(report.id)}
                        >
                          <span className="min-w-0">
                            <span className="block truncate text-sm font-semibold">{subject(report)}</span>
                            <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                              {CAMP_REPORT_TYPES[report.type]} · {reportDate.format(report.submitted_at)}
                            </span>
                          </span>
                          <Badge variant={report.status === 'resolved' ? 'success' : 'outline'}>
                            {report.status === 'resolved' ? 'Resolved' : 'Open'}
                          </Badge>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {query.hasNextPage ? (
                  <div className="border-t border-border p-3">
                    <Button variant="outline" className="min-h-11 w-full" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                      {query.isFetchingNextPage ? 'Loading…' : 'Load more'}
                    </Button>
                  </div>
                ) : null}
              </section>

              {selected ? (
                <section ref={detail} tabIndex={-1} aria-label="Report details" className="dashboard-panel min-w-0 scroll-mt-4 space-y-5 p-5 focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="app-section-title break-words">{subject(selected)}</h2>
                      <p className="mt-1 text-sm text-muted-foreground">{CAMP_REPORT_TYPES[selected.type]} · {reportDate.format(selected.submitted_at)}</p>
                    </div>
                    <Button size="sm" variant={selected.status === 'resolved' ? 'outline' : 'default'} disabled={isBusy} onClick={() => void toggleStatus(selected)}>
                      {selected.status === 'resolved' ? 'Reopen report' : 'Mark resolved'}
                    </Button>
                  </div>

                  <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                    {CAMP_REPORT_DETAILS[selected.type].filter((field) => selected[field.key]).map((field) => (
                      <div key={field.key} className="min-w-0">
                        <dt className="text-xs text-muted-foreground">{field.label}</dt>
                        <dd className="break-words text-sm font-medium">{selected[field.key]}</dd>
                      </div>
                    ))}
                    {selected.reporter_name || selected.reporter_phone ? (
                      <div className="min-w-0">
                        <dt className="text-xs text-muted-foreground">Reported by</dt>
                        <dd className="flex flex-wrap items-center gap-x-2 break-words text-sm font-medium">
                          {selected.reporter_name}
                          {selected.reporter_phone ? <PhoneLink phone={selected.reporter_phone} /> : null}
                        </dd>
                      </div>
                    ) : null}
                  </dl>
                  <p className="whitespace-pre-wrap break-words border-t border-border pt-4 text-sm leading-relaxed">{selected.description}</p>
                </section>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
