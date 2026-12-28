'use client'

import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { checkInError } from '@/convex/lib/states/campRegistration'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { CameraQrScanner } from '@/components/camera-qr-scanner'
import { ensureDailyCampSessionsAction, undoCampCheckIn } from '@/lib/actions/camp'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/loading'
import {
  CheckCircle,
  XCircle,
  Users,
  Clock,
  RefreshCw,
  QrCode as QrCodeIcon,
  Hash,
  AlertTriangle,
  BarChart3,
  Sunrise,
  Sun,
  SunMedium,
  Moon,
  ChevronDown,
  ChevronUp,
  CloudOff,
  UploadCloud,
} from 'lucide-react'
import type { CampActivity, CampCheckInAttendance, CampRegistration, CampSessionAttendance, CampYear } from '@/lib/types'
import { useToast } from '@/hooks/use-toast'
import { useAuth } from '@/components/providers'
import { cn } from '@/lib/utils'
import { CampManualCheckInPanel } from '@/components/camp/camp-manual-check-in-panel'
import { CampQuickCodeCheckIn } from '@/components/camp/camp-quick-code-check-in'
import { PhoneLink, QuickContactButtons } from '@/components/contact/phone-link'
import { findCampRegistrationFromScan } from '@/lib/camp/resolve-registration-from-scan'
import {
  CAMP_DAILY_SESSION_META,
  CAMP_DAILY_SESSION_PERIODS,
  campSessionTimeLabel,
  type CampDailySessionPeriod,
  matchDailySessionPeriod,
  suggestDailySessionPeriod,
  todayIsoDate,
} from '@/lib/camp/daily-sessions'
import { formatRelativeWhen } from '@/lib/camp/relative-time'
import { recordCampCheckInOrQueue, removeQueuedCampCheckIn, useCampOfflineQueue } from '@/components/camp/use-camp-offline-queue'
import { loadCampDeskSnapshot, saveCampDeskSnapshot, type CampDeskSnapshot } from '@/lib/camp/offline-lookup-cache'
import { applyCampCheckIns, applyCampCheckInUndo, buildCampCheckInRoster } from '@/lib/camp/check-in-attendance'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import { CampCheckInRoster } from '@/components/camp/camp-check-in-roster'
import { CampCheckInUndoDialog, type CampCheckInUndoTarget } from '@/components/camp/camp-check-in-undo-dialog'
import { CampSessionTimeEditor } from '@/components/camp/camp-session-time-editor'
import { sortCampActivities } from '@/lib/camp/activity-display'

interface RecentCheckIn {
  id: string
  full_name: string
  checked_in_at: string
}

const PERIOD_ICONS: Record<CampDailySessionPeriod, typeof Sunrise> = {
  dawn: Sunrise,
  morning: SunMedium,
  afternoon: Sun,
  evening: Moon,
}

type DeskData = {
  campYear: CampYear | null
  activities: CampActivity[]
  registrations: CampRegistration[]
}

const EMPTY_ACTIVITIES: CampActivity[] = []
const EMPTY_REGISTRATIONS: CampRegistration[] = []
const ATTENDANCE_REFRESH_MS = 5_000
const DESK_REFRESH_MS = 45_000

class DeskRequestError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function fetchDeskData<T>(params: URLSearchParams, signal: AbortSignal): Promise<T> {
  const response = await fetch(`/api/camp/check-in?${params}`, { signal, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    throw new DeskRequestError(body?.error ?? 'Could not load camp check-in data.', response.status)
  }
  return response.json()
}

export default function CampScannerPage() {
  const router = useRouter()
  const { toast } = useToast()
  const { user, can, loading: authLoading } = useAuth()
  const queryClient = useQueryClient()
  const canManageCamp = can('camp.manage')
  const [sessionDate, setSessionDate] = useState(todayIsoDate)
  const [periodOverride, setPeriodOverride] = useState<CampDailySessionPeriod | null>(null)
  const [customActivityId, setCustomActivityId] = useState('')
  const [showMoreTools, setShowMoreTools] = useState(false)
  const [moreTool, setMoreTool] = useState<'code' | 'qr' | 'arrival'>('code')
  const [clock, setClock] = useState(() => new Date())
  const [undoTarget, setUndoTarget] = useState<CampCheckInUndoTarget | null>(null)
  const undoTrigger = useRef<HTMLButtonElement | null>(null)
  const [scanResult, setScanResult] = useState<{
    success: boolean
    message: string
    data?: CampRegistration
  } | null>(null)
  const [scanPaused, setScanPaused] = useState(false)
  const lastScannedRef = useRef<string | null>(null)
  const scanBusyRef = useRef(false)
  const scanTimersRef = useRef<number[]>([])
  const [cachedDesk, setCachedDesk] = useState<CampDeskSnapshot | null | undefined>(undefined)
  const preparedDateRef = useRef<string | null>(null)
  const { isBusy: ensuringSessions, run: runSessionPreparation } = useSingleFlight()

  const refreshAttendance = useCallback(async (confirmed: CampSessionAttendance[] = []) => {
    const queryKey = ['camp-check-in', 'attendance', user?.id]
    await queryClient.cancelQueries({ queryKey })
    if (confirmed.length) {
      for (const [key, snapshot] of queryClient.getQueriesData<CampCheckInAttendance>({ queryKey })) {
        if (!snapshot) continue
        queryClient.setQueryData(key, applyCampCheckIns(
          snapshot,
          confirmed.filter((row) => row.camp_year_id === key[3]),
          String(key[4] ?? '')
        ))
      }
    }
    await queryClient.invalidateQueries({ queryKey })
  }, [queryClient, user?.id])

  const offline = useCampOfflineQueue({
    autoSync: canManageCamp,
    onSynced: (summary) => {
      if (summary.synced > 0) {
        toast({
          title: 'Synced',
          description: `${summary.synced} check-in${summary.synced === 1 ? ' is' : 's are'} now on the server.`,
        })
        void refreshAttendance()
      }
      if (summary.failed > 0) {
        toast({
          variant: 'destructive',
          title: 'Some check-ins could not sync',
          description: `${summary.failed} need attention. See the list on this page.`,
        })
      }
    },
  })

  const deskQuery = useQuery({
    queryKey: ['camp-check-in', 'desk', user?.id],
    queryFn: ({ signal }) => fetchDeskData<DeskData>(new URLSearchParams(), signal),
    enabled: canManageCamp && offline.online,
    staleTime: 15_000,
    refetchInterval: DESK_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    retry: false,
  })
  const refetchDesk = deskQuery.refetch
  const accessDenied = !canManageCamp || (deskQuery.error instanceof DeskRequestError && deskQuery.error.status === 401)
  const desk = accessDenied ? null : deskQuery.data ?? cachedDesk
  const campYear = desk?.campYear ?? null
  const activities = desk?.activities ?? EMPTY_ACTIVITIES
  const registrations = desk?.registrations ?? EMPTY_REGISTRATIONS
  const cachedAt = desk && !deskQuery.data ? cachedDesk?.saved_at ?? null : null

  useEffect(() => {
    if (accessDenied || deskQuery.data || (offline.online && !deskQuery.isError)) return
    let current = true
    void loadCampDeskSnapshot().then((snapshot) => {
      if (current) setCachedDesk(snapshot)
    })
    return () => {
      current = false
    }
  }, [accessDenied, deskQuery.data, deskQuery.isError, offline.online])

  useEffect(() => {
    if (accessDenied || !deskQuery.data?.campYear) return
    void saveCampDeskSnapshot({
      campYear: deskQuery.data.campYear,
      activities: deskQuery.data.activities,
      registrations: deskQuery.data.registrations,
    })
  }, [accessDenied, deskQuery.data])

  const dailySessionsForDate = useMemo(() => {
    const byPeriod = new Map<CampDailySessionPeriod, CampActivity>()
    for (const activity of activities) {
      if (activity.date !== sessionDate) continue
      const period = matchDailySessionPeriod(activity)
      if (period && !byPeriod.has(period)) byPeriod.set(period, activity)
    }
    return byPeriod
  }, [activities, sessionDate])

  const customSessions = useMemo(() => activities.filter((activity) =>
    activity.date === sessionDate && activity.status !== 'cancelled' && !matchDailySessionPeriod(activity)
  ), [activities, sessionDate])
  const customActivity = customSessions.find((activity) => activity.id === customActivityId)
  const suggestedPeriod = suggestDailySessionPeriod(clock, dailySessionsForDate)
  const preferredDailySession = dailySessionsForDate.get(periodOverride ?? suggestedPeriod)
  const selectedActivity = customActivity ?? (
    preferredDailySession?.status !== 'cancelled' ? preferredDailySession : undefined
  ) ?? CAMP_DAILY_SESSION_PERIODS.map((period) => dailySessionsForDate.get(period))
    .find((activity) => activity && activity.status !== 'cancelled')
  const selectedActivityId = selectedActivity?.id ?? ''
  const selectedPeriod = selectedActivity ? matchDailySessionPeriod(selectedActivity) : null
  const campYearId = campYear?.id

  const attendanceQuery = useQuery({
    queryKey: ['camp-check-in', 'attendance', user?.id, campYearId, selectedActivityId],
    queryFn: ({ signal }) => {
      const params = new URLSearchParams({ year: campYearId! })
      if (selectedActivityId) params.set('session', selectedActivityId)
      return fetchDeskData<CampCheckInAttendance>(params, signal)
    },
    enabled: !accessDenied && offline.online && Boolean(campYearId),
    refetchInterval: (query) => query.state.error instanceof DeskRequestError && query.state.error.status === 401
      ? false
      : ATTENDANCE_REFRESH_MS,
    refetchOnWindowFocus: true,
    refetchOnReconnect: 'always',
    retry: false,
  })

  const campActivityIds = useMemo(() => new Set(activities.map((activity) => activity.id)), [activities])
  const roster = useMemo(
    () => buildCampCheckInRoster(registrations, attendanceQuery.data, offline.queue, campYearId, selectedActivityId, campActivityIds),
    [registrations, attendanceQuery.data, offline.queue, campYearId, selectedActivityId, campActivityIds]
  )
  const { sessionCheckedInIds, queuedIds } = roster

  const prepareSessions = useCallback(async (yearId: string, date: string, notify = false) => {
    await runSessionPreparation(date, async () => {
      const { data, error } = await ensureDailyCampSessionsAction({ camp_year_id: yearId, date })
        .catch(() => ({ data: null, error: 'Could not reach the server.' }))
      if (error) {
        if (notify) toast({ variant: 'destructive', title: 'Could not prepare sessions', description: error })
        return
      }
      if (notify && data?.created) toast({ title: 'Daily sessions ready' })
      await refetchDesk()
    })
  }, [refetchDesk, runSessionPreparation, toast])

  useEffect(() => {
    if (!campYearId || accessDenied || !offline.online || !deskQuery.data || ensuringSessions) return
    if (dailySessionsForDate.size === CAMP_DAILY_SESSION_PERIODS.length) return
    const key = `${campYearId}/${sessionDate}`
    if (preparedDateRef.current === key) return
    preparedDateRef.current = key
    void prepareSessions(campYearId, sessionDate)
  }, [campYearId, accessDenied, dailySessionsForDate, deskQuery.data, ensuringSessions, offline.online, prepareSessions, sessionDate])

  const refreshCheckInData = useCallback(() => {
    void refetchDesk()
    void refreshAttendance()
  }, [refetchDesk, refreshAttendance])

  function selectPeriod(period: CampDailySessionPeriod) {
    const activity = dailySessionsForDate.get(period)
    if (!activity || activity.status === 'cancelled') return
    setCustomActivityId('')
    setPeriodOverride(period)
    if (period !== suggestedPeriod) {
      toast({
        title: `Switched to ${CAMP_DAILY_SESSION_META[period].label}`,
        description: `Clock suggests ${CAMP_DAILY_SESSION_META[suggestedPeriod].label} right now. Double-check before marking people present.`,
      })
    }
  }

  async function sessionTimesSaved(updated: CampActivity) {
    const queryKey = ['camp-check-in', 'desk', user?.id]
    await queryClient.cancelQueries({ queryKey, exact: true })
    queryClient.setQueryData<DeskData>(queryKey, (current) => {
      if (!current || current.campYear?.id !== updated.camp_year_id) return current
      return {
        ...current,
        activities: sortCampActivities(current.activities.map((activity) => activity.id === updated.id ? updated : activity)),
      }
    })
    void queryClient.invalidateQueries({ queryKey: ['camp-check-in-analytics'] })
    toast({ title: 'Session times saved' })
  }

  useEffect(() => {
    const timer = window.setInterval(() => setClock(new Date()), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => () => {
    for (const t of scanTimersRef.current) window.clearTimeout(t)
  }, [])

  function playBeep(type: 'success' | 'error' | 'warning' = 'success') {
    try {
      const audioContext = new (window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext!)()
      const oscillator = audioContext.createOscillator()
      const gainNode = audioContext.createGain()
      oscillator.connect(gainNode)
      gainNode.connect(audioContext.destination)
      oscillator.frequency.value = type === 'success' ? 800 : type === 'error' ? 400 : 600
      oscillator.type = 'sine'
      gainNode.gain.setValueAtTime(0.3, audioContext.currentTime)
      gainNode.gain.exponentialRampToValueAtTime(0.01, audioContext.currentTime + 0.2)
      oscillator.start(audioContext.currentTime)
      oscillator.stop(audioContext.currentTime + 0.2)
    } catch {
      // ignore
    }
  }

  async function onScanSuccess(decodedText: string) {
    // One scan at a time: ignore anything read while a check-in is still being saved, and the
    // same code read again within a few seconds.
    if (scanBusyRef.current || lastScannedRef.current === decodedText) return
    scanBusyRef.current = true
    lastScannedRef.current = decodedText
    for (const t of scanTimersRef.current) window.clearTimeout(t)
    scanTimersRef.current = []

    setScanPaused(true)

    if (!selectedActivityId) {
      setScanResult({
        success: false,
        message: 'Select a camp session before scanning.',
      })
      playBeep('error')
    } else if (!user?.id) {
      setScanResult({ success: false, message: 'Sign in required to record check-ins.' })
      playBeep('error')
    } else {
      try {
        const registration = findCampRegistrationFromScan(registrations, decodedText)

        if (!registration) {
          setScanResult({
            success: false,
            message: 'Invalid QR code. Participant not found for this camp year.',
          })
          playBeep('error')
        } else if (checkInError(registration.status)) {
          setScanResult({ success: false, message: checkInError(registration.status)!, data: registration })
          playBeep('error')
        } else if (sessionCheckedInIds.has(registration.id)) {
          setScanResult({
            success: true,
            message: 'Already checked in to this session',
            data: registration,
          })
          playBeep('warning')
        } else {
          const outcome = await recordCampCheckInOrQueue({
            activity_id: selectedActivityId,
            registration_id: registration.id,
            performed_by: user.id,
            check_in_method: 'qr',
            camp_year_id: registration.camp_year_id,
            name: registration.full_name || `${registration.first_name ?? ''} ${registration.last_name ?? ''}`.trim(),
          })

          if (outcome.kind === 'queued' || outcome.kind === 'already_queued') {
            setScanResult({
              success: true,
              message: 'Saved on this phone, will sync',
              data: registration,
            })
            playBeep(outcome.kind === 'queued' ? 'success' : 'warning')
          } else {
            const updatedRegistration = (outcome.registration ?? registration) as CampRegistration
            void refreshAttendance(outcome.attendance ? [outcome.attendance] : [])
            setScanResult({
              success: true,
              message: outcome.kind === 'already'
                ? 'Already checked in to this session'
                : 'Session check-in successful!',
              data: updatedRegistration,
            })
            playBeep(outcome.kind === 'already' ? 'warning' : 'success')
          }
        }
      } catch (err: unknown) {
        setScanResult({
          success: false,
          message: err instanceof Error ? err.message : 'System error during check-in.',
        })
        playBeep('error')
      }
    }

    scanBusyRef.current = false
    scanTimersRef.current = [
      window.setTimeout(() => {
        lastScannedRef.current = null
      }, 3000),
      window.setTimeout(() => {
        setScanResult(null)
        setScanPaused(false)
      }, 2500),
    ]
  }

  const recentCheckIns = useMemo((): RecentCheckIn[] => {
    const regById = new Map(registrations.map((r) => [r.id, r]))
    return (attendanceQuery.data?.recent ?? [])
      .map((attendance) => {
        const reg = regById.get(attendance.registration_id)
        if (!reg || reg.status === 'cancelled') return null
        return {
          id: attendance.id,
          full_name: reg.full_name || `${reg.first_name} ${reg.last_name}`,
          checked_in_at: attendance.checked_in_at,
        }
      })
      .filter((row): row is RecentCheckIn => row != null)
  }, [attendanceQuery.data?.recent, registrations])

  const sessionLabel = selectedPeriod
    ? CAMP_DAILY_SESSION_META[selectedPeriod].label
    : selectedActivity?.title ?? 'Session'

  function requestSessionUndo(registration: CampRegistration, trigger: HTMLButtonElement) {
    if (!selectedActivity) return
    const attendanceId = attendanceQuery.data?.session_attendance_ids?.[registration.id]
    const queued = offline.pending.find((item) =>
      item.activity_id === selectedActivity.id && item.registration_id === registration.id
    )
    if (!attendanceId && !queued) {
      toast({ variant: 'destructive', title: 'Check-in details are unavailable', description: 'Refresh the hub and try again.' })
      return
    }
    undoTrigger.current = trigger
    setUndoTarget({
      registration,
      sessionLabel,
      sessionDate: selectedActivity.date,
      queuedId: queued?.client_uuid,
      checkIn: attendanceId ? { kind: 'session', activity_id: selectedActivity.id, attendance_id: attendanceId } : { kind: 'pending' },
    })
  }

  function requestArrivalUndo(registration: CampRegistration, trigger: HTMLButtonElement) {
    undoTrigger.current = trigger
    setUndoTarget({ registration, checkIn: { kind: 'arrival', updated_at: Date.parse(registration.updated_at) } })
  }

  async function confirmUndo(target: CampCheckInUndoTarget) {
    const { checkIn, registration, queuedId } = target
    if (checkIn.kind === 'pending') {
      if (!queuedId) throw new Error('This saved check-in is unavailable.')
      removeQueuedCampCheckIn(queuedId)
      toast({ title: 'Saved check-in discarded' })
      return
    }
    if (!offline.online) throw new Error('Reconnect to undo a synced check-in.')
    const { data, error } = await undoCampCheckIn({
      camp_year_id: registration.camp_year_id,
      registration_id: registration.id,
      check_in: checkIn,
    })
    if (!data) {
      refreshCheckInData()
      throw new Error(error ?? 'Could not undo the check-in.')
    }

    const deskKey = ['camp-check-in', 'desk', user?.id]
    const attendanceKey = ['camp-check-in', 'attendance', user?.id, registration.camp_year_id]
    await Promise.all([queryClient.cancelQueries({ queryKey: deskKey }), queryClient.cancelQueries({ queryKey: attendanceKey })])
    queryClient.setQueryData<DeskData>(deskKey, (cached) => {
      if (!cached || cached.campYear?.id !== registration.camp_year_id) return cached
      return {
        ...cached,
        registrations: cached.registrations.map((reg) =>
          reg.id === registration.id && reg.updated_at <= data.registration.updated_at ? data.registration : reg
        ),
      }
    })
    if (checkIn.kind === 'session') {
      if (queuedId) removeQueuedCampCheckIn(queuedId, true)
      for (const [key, snapshot] of queryClient.getQueriesData<CampCheckInAttendance>({ queryKey: attendanceKey })) {
        if (!snapshot) continue
        queryClient.setQueryData(key, applyCampCheckInUndo(snapshot, registration.id, checkIn, data.has_session_attendance, String(key[4] ?? '')))
      }
      void queryClient.invalidateQueries({ queryKey: ['camp-check-in-analytics'] })
    }
    void queryClient.invalidateQueries({ queryKey: attendanceKey })
    void queryClient.invalidateQueries({ queryKey: deskKey })
    toast({ title: checkIn.kind === 'session' ? 'Session check-in undone' : 'Camp arrival undone' })
  }

  const outsideUsualHours = periodOverride != null && selectedPeriod != null && selectedPeriod !== suggestedPeriod
  const attendanceUnavailable = attendanceQuery.data
    ? undefined
    : !offline.online
      ? 'Attendance is unavailable offline.'
      : attendanceQuery.isError
        ? 'Could not load attendance. Use Refresh to try again.'
        : 'Loading attendance…'
  const sessionUnavailable = selectedActivityId ? attendanceUnavailable : 'Select a session.'
  const live = offline.online && Boolean(attendanceQuery.data) && !attendanceQuery.isError && !deskQuery.isError
  const attendanceDenied = attendanceQuery.error instanceof DeskRequestError && attendanceQuery.error.status === 401

  if (authLoading || (!desk && canManageCamp && (deskQuery.isLoading || (!offline.online && cachedDesk === undefined)))) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <LoadingSpinner />
      </div>
    )
  }

  if (!campYear || attendanceDenied) {
    return (
      <div className="mx-auto max-w-lg">
        <Card>
          <CardContent className="py-12 text-center">
            <p className="mb-4 text-muted-foreground">
              {accessDenied || attendanceDenied
                ? 'Camp staff access is required to open the check-in hub.'
                : !offline.online
                  ? 'Connect once to save the camper list for offline check-in.'
                  : deskQuery.isError
                    ? 'Could not load the camp check-in hub.'
                    : 'No active camp year found.'}
            </p>
            {deskQuery.isError && !accessDenied ? (
              <Button onClick={() => void refetchDesk()}>Try again</Button>
            ) : desk && !campYear ? (
              <Button onClick={() => router.push('/admin/camp-meeting/years')}>Manage camp years</Button>
            ) : null}
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div>
      <div className="mx-auto max-w-lg space-y-4 pb-6 sm:max-w-2xl">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="app-page-title flex flex-wrap items-center gap-2">
              Camp check-in
              {offline.pending.length > 0 ? (
                <Badge variant="warning" aria-label={`${offline.pending.length} check-ins waiting to sync`}>
                  <UploadCloud className="h-3.5 w-3.5" aria-hidden />
                  {offline.pending.length} to sync
                </Badge>
              ) : null}
            </h1>
            <p className="app-page-description">{campYear.year} · {roster.activeCount} registered</p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" className="h-11 gap-2" asChild>
              <Link href="/admin/camp-meeting/scan/analytics">
                <BarChart3 className="h-4 w-4" aria-hidden /> Analytics
              </Link>
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Refresh sessions and check-ins"
              className="h-11 w-11"
              disabled={!offline.online || ensuringSessions}
              onClick={() => {
                if (dailySessionsForDate.size < CAMP_DAILY_SESSION_PERIODS.length) {
                  void prepareSessions(campYear.id, sessionDate, true)
                  void refreshAttendance()
                } else {
                  refreshCheckInData()
                }
              }}
            >
              <RefreshCw className={cn('h-4 w-4', ensuringSessions && 'animate-spin')} />
            </Button>
          </div>
        </div>

        {!offline.online || cachedAt != null || offline.pending.length > 0 || offline.failed.length > 0 ? (
          <div
            role="status"
            className={cn(
              'rounded-xl border px-3 py-3 text-sm',
              offline.failed.length > 0
                ? 'border-red-200 bg-red-50 text-red-900 dark:border-red-400/20 dark:bg-red-400/10 dark:text-red-200'
                : 'border-amber-200 bg-amber-50 text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200'
            )}
          >
            <div className="flex items-start gap-2">
              <CloudOff className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <div className="min-w-0 flex-1 space-y-1">
                {!offline.online ? (
                  <p>
                    <strong>Offline.</strong> Keep checking people in: each one is saved on this phone and syncs
                    when the connection is back.
                  </p>
                ) : null}
                {cachedAt != null ? (
                  <p>
                    Using the camper list saved on this phone at{' '}
                    {new Date(cachedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.
                  </p>
                ) : null}
                {offline.pending.length > 0 ? (
                  <p>
                    <strong>{offline.pending.length}</strong> check-in{offline.pending.length === 1 ? '' : 's'} saved on
                    this phone, will sync automatically.
                  </p>
                ) : null}
                {offline.failed.length > 0 ? (
                  <div>
                    <p>
                      <strong>{offline.failed.length}</strong> could not sync:
                    </p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-5">
                      {offline.failed.slice(0, 10).map((item) => (
                        <li key={item.client_uuid}>
                          {item.name || item.registration_id}: {item.last_error ?? 'Rejected by the server'}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              {offline.pending.length > 0 ? (
                <Button
                  size="sm"
                  className="min-h-11 sm:min-h-9"
                  disabled={offline.syncing || !offline.online}
                  onClick={() =>
                    void offline.sync().then((s) => {
                      if (s.error) toast({ variant: 'destructive', title: 'Not synced yet', description: s.error })
                    })
                  }
                >
                  <RefreshCw className={cn('mr-2 h-4 w-4', offline.syncing && 'animate-spin')} />
                  Sync now
                </Button>
              ) : null}
              {offline.failed.length > 0 ? (
                <Button size="sm" variant="outline" className="min-h-11 sm:min-h-9" onClick={offline.dismissFailed}>
                  Dismiss failed
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="dashboard-panel p-4" data-tour="scan-session">
          <div className="mb-3 flex items-center justify-between gap-2">
            <label htmlFor="session-date" className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
              Camp day
            </label>
            <Input
              id="session-date"
              type="date"
              value={sessionDate}
              onChange={(e) => {
                setPeriodOverride(null)
                setCustomActivityId('')
                setSessionDate(e.target.value || todayIsoDate())
              }}
              className="h-11 w-[10.5rem] sm:h-10"
            />
          </div>

          <div role="group" aria-label="Daily sessions" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {CAMP_DAILY_SESSION_PERIODS.map((period) => {
              const meta = CAMP_DAILY_SESSION_META[period]
              const activity = dailySessionsForDate.get(period)
              const Icon = PERIOD_ICONS[period]
              const isSelected = selectedActivityId === activity?.id
              const isSuggested = period === suggestedPeriod
              const unavailable = !activity || activity.status === 'cancelled'
              const times = activity ? campSessionTimeLabel(activity) : campSessionTimeLabel(meta)
              return (
                <button
                  key={period}
                  type="button"
                  disabled={unavailable}
                  aria-pressed={isSelected}
                  onClick={() => selectPeriod(period)}
                  className={cn(
                    'min-w-0 rounded-xl border-2 p-2.5 text-left transition-colors sm:p-3',
                    isSelected
                      ? 'border-brand-700 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-500'
                      : isSuggested
                        ? 'border-emerald-400 bg-emerald-50 dark:border-emerald-400/40 dark:bg-emerald-400/10'
                        : 'border-neutral-200 bg-white dark:border-white/10 dark:bg-neutral-800/60',
                    unavailable && 'opacity-50'
                  )}
                >
                  <Icon className={cn('mb-1 h-4 w-4', isSelected ? 'text-white' : 'text-neutral-700 dark:text-neutral-300')} />
                  <div className={cn('truncate text-sm font-semibold', isSelected ? 'text-white' : 'text-neutral-900 dark:text-neutral-100')}>
                    {meta.label}
                  </div>
                  <div className={cn('text-xs tabular-nums', isSelected ? 'text-brand-100' : 'text-neutral-500 dark:text-neutral-400')}>
                    {activity?.status === 'cancelled' ? 'Cancelled' : times || 'Set times'}
                  </div>
                </button>
              )
            })}
          </div>

          {customSessions.length ? (
            <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
              <label htmlFor="custom-session" className="shrink-0 text-sm font-medium">Custom session</label>
              <select
                id="custom-session"
                className="h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm sm:h-10"
                value={customActivity?.id ?? ''}
                onChange={(event) => setCustomActivityId(event.target.value)}
              >
                <option value="">Choose a custom session</option>
                {customSessions.map((activity) => (
                  <option key={activity.id} value={activity.id}>
                    {[activity.title, campSessionTimeLabel(activity)].filter(Boolean).join(' · ')}
                  </option>
                ))}
              </select>
            </div>
          ) : null}

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 text-sm text-muted-foreground" aria-live="polite">
              {selectedActivity ? (
                <>Checking into <strong className="font-semibold text-foreground">{sessionLabel}</strong></>
              ) : ensuringSessions ? 'Preparing sessions…' : 'Select a session to check in.'}
            </p>
            <div className="flex flex-wrap gap-2">
              {(periodOverride || customActivity) && dailySessionsForDate.size > 0 ? (
                <Button type="button" size="sm" variant="ghost" className="h-10" onClick={() => {
                  setPeriodOverride(null)
                  setCustomActivityId('')
                  setClock(new Date())
                }}>
                  Use suggested session
                </Button>
              ) : null}
              {selectedActivity ? (
                <CampSessionTimeEditor
                  key={selectedActivity.id}
                  activity={selectedActivity}
                  disabled={!offline.online || !deskQuery.data}
                  onOpen={() => { if (selectedPeriod) setPeriodOverride(selectedPeriod) }}
                  onSaved={sessionTimesSaved}
                />
              ) : null}
            </div>
          </div>

          {outsideUsualHours ? (
            <div className="mt-3 flex gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-950 dark:border-amber-400/20 dark:bg-amber-400/10 dark:text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                The schedule suggests <strong>{CAMP_DAILY_SESSION_META[suggestedPeriod].label}</strong> now.
              </span>
            </div>
          ) : null}
        </div>

        <div className="flex items-center justify-between gap-3">
          <h2 className="app-section-title">Attendance</h2>
          <Badge role="status" variant={live ? 'success' : 'secondary'}>
            {live ? 'Live · every 5 sec' : !offline.online ? 'Offline' : attendanceQuery.isError || deskQuery.isError ? 'Updates delayed' : 'Connecting…'}
          </Badge>
        </div>
        <CampCheckInRoster
          roster={roster}
          year={campYear}
          session={selectedActivity}
          sessionLabel={sessionLabel}
          attendanceUnavailable={attendanceUnavailable}
          onUndoSession={requestSessionUndo}
          onUndoArrival={requestArrivalUndo}
        />

        {selectedActivity ? (
          <div data-tour="scan-manual">
            <CampManualCheckInPanel
              simple
              campYearId={campYear.id}
              registrations={registrations}
              activityId={selectedActivityId}
              sessionCheckedInIds={sessionCheckedInIds}
              performedByUserId={user?.id}
              checkInMethod="manual"
              sessionLabel={sessionLabel}
              savedOfflineIds={queuedIds}
              arrivedIds={roster.arrivedIds}
              onUndoCheckIn={requestSessionUndo}
              onCheckInComplete={(confirmed) => void refreshAttendance(confirmed)}
            />
          </div>
        ) : null}

        <button
          type="button"
          data-tour="scan-more"
          className="flex min-h-11 w-full items-center justify-between rounded-xl border border-neutral-200 bg-white px-4 py-3 text-sm font-medium text-neutral-700 dark:border-white/10 dark:bg-neutral-800/60 dark:text-neutral-200"
          onClick={() => setShowMoreTools((v) => !v)}
        >
          <span>More tools (code, QR, arrival)</span>
          {showMoreTools ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>

        {showMoreTools ? (
          <div className="space-y-3 rounded-2xl border border-neutral-200 bg-white p-3 dark:border-white/10 dark:bg-neutral-800/60">
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'code' as const, label: 'Code', icon: Hash },
                  { id: 'qr' as const, label: 'QR', icon: QrCodeIcon },
                  { id: 'arrival' as const, label: 'Arrival', icon: Users },
                ] as const
              ).map((tool) => (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => setMoreTool(tool.id)}
                  className={cn(
                    'flex min-h-11 items-center justify-center gap-1.5 rounded-lg border text-sm font-medium',
                    moreTool === tool.id
                      ? 'border-brand-700 bg-brand-600 text-white dark:border-brand-400 dark:bg-brand-500'
                      : 'border-neutral-200 bg-neutral-50 text-neutral-700 dark:border-white/10 dark:bg-white/[0.03] dark:text-neutral-300'
                  )}
                >
                  <tool.icon className="h-4 w-4" />
                  {tool.label}
                </button>
              ))}
            </div>

            {moreTool === 'code' ? (
              selectedActivity ? (
                <CampQuickCodeCheckIn
                  registrations={registrations}
                  activityId={selectedActivityId}
                  sessionCheckedInIds={sessionCheckedInIds}
                  arrivedIds={roster.arrivedIds}
                  performedByUserId={user?.id}
                  onCheckInComplete={(confirmed) => void refreshAttendance(confirmed)}
                />
              ) : <p className="p-3 text-sm text-muted-foreground">Select a session first.</p>
            ) : null}

            {moreTool === 'qr' ? (
              <Card className="border">
                <CardHeader className="pb-2">
                  <CardTitle className="text-base">QR scanner</CardTitle>
                  <CardDescription>
                    {selectedActivityId
                      ? `Scanning for ${sessionLabel}`
                      : 'Select a session first'}
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {!selectedActivityId ? (
                    <p className="py-8 text-center text-sm text-neutral-500 dark:text-neutral-400">Select a session first.</p>
                  ) : (
                    <CameraQrScanner
                      onScan={(text) => void onScanSuccess(text)}
                      paused={scanPaused}
                      hint="Point the camera at the camper’s QR code"
                    />
                  )}
                  {scanResult ? (
                    <div
                      className={cn(
                        'mt-4 rounded-lg border-2 p-3',
                        scanResult.success
                          ? 'border-emerald-500 bg-emerald-50 dark:border-emerald-400/40 dark:bg-emerald-400/10'
                          : 'border-red-500 bg-red-50 dark:border-red-400/40 dark:bg-red-400/10'
                      )}
                    >
                      <div className="flex items-start gap-2">
                        {scanResult.success ? (
                          <CheckCircle className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <XCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600 dark:text-red-400" />
                        )}
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-neutral-900 dark:text-neutral-100">{scanResult.message}</p>
                          {scanResult.data ? (
                            <>
                              <p className="text-sm text-neutral-700 dark:text-neutral-300">
                                {scanResult.data.full_name ||
                                  `${scanResult.data.first_name} ${scanResult.data.last_name}`}
                              </p>
                              {roster.arrivedIds.has(scanResult.data.id) ? <Badge variant="success">Arrived at camp</Badge> : null}
                              {scanResult.data.phone ? (
                                <PhoneLink
                                  phone={scanResult.data.phone}
                                  whatsapp={scanResult.data.whatsapp}
                                  name={scanResult.data.full_name}
                                  className="text-sm text-neutral-600 dark:text-neutral-400"
                                />
                              ) : null}
                            </>
                          ) : null}
                        </div>
                        {scanResult.data ? (
                          <QuickContactButtons
                            phone={scanResult.data.phone}
                            whatsapp={scanResult.data.whatsapp}
                            name={scanResult.data.full_name}
                          />
                        ) : null}
                      </div>
                    </div>
                  ) : null}
                </CardContent>
              </Card>
            ) : null}

            {moreTool === 'arrival' ? (
              <CampManualCheckInPanel
                campYearId={campYear.id}
                registrations={registrations}
                performedByUserId={user?.id}
                checkInMethod="arrival"
                arrivedIds={roster.arrivedIds}
                attendedIds={roster.attendedIds}
                onUndoCheckIn={requestArrivalUndo}
                onCheckInComplete={() => void refetchDesk()}
              />
            ) : null}
          </div>
        ) : null}

        {undoTarget ? (
          <CampCheckInUndoDialog
            target={undoTarget}
            onClose={() => setUndoTarget(null)}
            onConfirm={() => confirmUndo(undoTarget)}
            restoreFocus={() => {
              const trigger = undoTrigger.current
              if (trigger?.isConnected && !trigger.disabled) trigger.focus()
              else document.getElementById(undoTarget.checkIn.kind === 'arrival'
                ? 'camp-arrival-roster-control' : 'camp-present-roster-control')?.focus()
            }}
          />
        ) : null}

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-base">
              <Clock className="h-4 w-4" aria-hidden /> Recent check-ins
            </CardTitle>
            <CardDescription>{sessionLabel}</CardDescription>
          </CardHeader>
          <CardContent>
            {sessionUnavailable || recentCheckIns.length === 0 ? (
              <p className="py-3 text-sm text-muted-foreground">{sessionUnavailable || 'No session check-ins yet.'}</p>
            ) : (
              <ul className="max-h-64 divide-y divide-border overflow-y-auto">
                {recentCheckIns.map((checkIn) => {
                  const when = formatRelativeWhen(checkIn.checked_in_at)
                  return (
                    <li key={checkIn.id} className="flex items-center justify-between gap-2 py-2">
                      <p className="truncate text-sm font-medium">{checkIn.full_name}</p>
                      <p className="shrink-0 text-xs text-muted-foreground" title={when.absolute}>
                        {when.absoluteTime}
                        {when.relative ? ` · ${when.relative}` : ''}
                      </p>
                    </li>
                  )
                })}
              </ul>
            )}
          </CardContent>
        </Card>

        <p className="text-center text-sm text-neutral-500 dark:text-neutral-400">
          <Link href="/admin/camp-meeting/activities" className="inline-flex min-h-11 items-center underline">
            Manage sessions
          </Link>
          {' · '}
          <Link href="/admin/camp-meeting/rooms" className="inline-flex min-h-11 items-center underline">
            Rooms
          </Link>
        </p>
      </div>
    </div>
  )
}
