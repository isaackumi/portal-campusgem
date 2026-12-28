'use client'

import { useMemo, useState } from 'react'
import { checkInError } from '@/convex/lib/states/campRegistration'
import Link from 'next/link'
import type { CampRegistration, CampSessionAttendance } from '@/lib/types'
import { campService } from '@/lib/services/camp-service'
import { recordCampCheckInOrQueue } from '@/components/camp/use-camp-offline-queue'
import { resolveCampCheckInCode } from '@/lib/camp/check-in-code'
import {
  campRegistrationDisplayName,
  searchCampRegistrationsForManualCheckIn,
} from '@/lib/camp/manual-check-in-search'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { LoadingSpinner } from '@/components/ui/loading'
import { useToast } from '@/hooks/use-toast'
import { CheckCircle2, Search, UserCheck, Users } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PhoneLink, QuickContactButtons } from '@/components/contact/phone-link'
import type { CampCheckInUndoHandler } from '@/components/camp/camp-check-in-undo-dialog'

type CampManualCheckInPanelProps = {
  campYearId: string
  registrations: CampRegistration[]
  activityId?: string
  sessionCheckedInIds?: Set<string>
  performedByUserId?: string
  checkInMethod?: 'manual' | 'arrival'
  onCheckInComplete?: (attendances: CampSessionAttendance[]) => void
  className?: string
  /** Compact mobile desk layout — big search, name/phone first. */
  simple?: boolean
  sessionLabel?: string
  /** Session check-ins saved on this phone and waiting to sync. */
  savedOfflineIds?: Set<string>
  arrivedIds?: ReadonlySet<string>
  onUndoCheckIn?: CampCheckInUndoHandler
  attendedIds?: ReadonlySet<string>
}

export function CampManualCheckInPanel({
  campYearId,
  registrations,
  activityId,
  sessionCheckedInIds,
  performedByUserId,
  checkInMethod = 'manual',
  onCheckInComplete,
  className,
  simple = false,
  sessionLabel,
  savedOfflineIds,
  arrivedIds,
  onUndoCheckIn,
  attendedIds,
}: CampManualCheckInPanelProps) {
  const { toast } = useToast()
  const [query, setQuery] = useState('')
  const [checkingId, setCheckingId] = useState<string | null>(null)
  const [bulkChecking, setBulkChecking] = useState(false)

  const { results, mode } = useMemo(
    () => searchCampRegistrationsForManualCheckIn(registrations, query),
    [registrations, query]
  )

  // Cancelled registrations are never checked in (they must be reinstated first).
  const pendingResults = results.filter((reg) => reg.status !== 'cancelled' && !isCheckedInForContext(reg))

  function isCheckedInForContext(reg: CampRegistration): boolean {
    if (activityId) return Boolean(sessionCheckedInIds?.has(reg.id))
    return arrivedIds?.has(reg.id) ?? reg.status === 'checked_in'
  }

  async function checkInOne(reg: CampRegistration) {
    const refused = checkInError(reg.status)
    if (refused) {
      toast({ variant: 'destructive', title: `${campRegistrationDisplayName(reg)} cancelled`, description: refused })
      return
    }
    if (isCheckedInForContext(reg)) {
      toast({
        title: activityId ? 'Already in this session' : 'Already checked in',
        description: `${campRegistrationDisplayName(reg)} is already in.`,
      })
      return
    }

    if (activityId && !performedByUserId) {
      toast({
        variant: 'destructive',
        title: 'Sign in required',
        description: 'You must be signed in to record session check-ins.',
      })
      return
    }

    setCheckingId(reg.id)
    let queued = false
    const confirmed: CampSessionAttendance[] = []
    try {
      if (activityId && performedByUserId) {
        const outcome = await recordCampCheckInOrQueue({
          activity_id: activityId,
          registration_id: reg.id,
          performed_by: performedByUserId,
          check_in_method: checkInMethod === 'arrival' ? 'arrival' : 'manual',
          camp_year_id: campYearId,
          name: campRegistrationDisplayName(reg),
        })
        queued = outcome.kind === 'queued' || outcome.kind === 'already_queued'
        if ('attendance' in outcome && outcome.attendance) confirmed.push(outcome.attendance)
      } else {
        const { error } = await campService.updateRegistration(reg.id, {
          status: 'checked_in',
        })
        if (error) throw new Error(error)

        if (performedByUserId) {
          await campService.addInteraction({
            registration_id: reg.id,
            performed_by: performedByUserId,
            interaction_type: 'status_change',
            notes:
              checkInMethod === 'arrival'
                ? 'Camp arrival check-in (manual desk)'
                : 'Checked in via manual check-in',
          })
        }
      }

      toast({
        title: queued ? 'Saved on this phone, will sync' : 'Checked in',
        description: campRegistrationDisplayName(reg),
      })
      onCheckInComplete?.(confirmed)
    } catch (err: unknown) {
      toast({
        variant: 'destructive',
        title: 'Check-in failed',
        description: err instanceof Error ? err.message : 'Please try again.',
      })
    } finally {
      setCheckingId(null)
    }
  }

  async function checkInAllPending() {
    if (pendingResults.length === 0) return
    setBulkChecking(true)
    let ok = 0
    const confirmed: CampSessionAttendance[] = []
    for (const reg of pendingResults) {
      try {
        if (activityId && performedByUserId) {
          const outcome = await recordCampCheckInOrQueue({
            activity_id: activityId,
            registration_id: reg.id,
            performed_by: performedByUserId,
            check_in_method: checkInMethod === 'arrival' ? 'arrival' : 'manual',
            camp_year_id: campYearId,
            name: campRegistrationDisplayName(reg),
          })
          if ('attendance' in outcome && outcome.attendance) confirmed.push(outcome.attendance)
        } else {
          const { error } = await campService.updateRegistration(reg.id, {
            status: 'checked_in',
          })
          if (error) throw new Error(error)
          if (performedByUserId) {
            await campService.addInteraction({
              registration_id: reg.id,
              performed_by: performedByUserId,
              interaction_type: 'status_change',
              notes: 'Checked in via manual check-in (group)',
            })
          }
        }
        ok++
      } catch {
        // continue with rest
      }
    }
    setBulkChecking(false)
    toast({
      title: ok === pendingResults.length ? 'Group check-in complete' : 'Partial check-in',
      description: `${ok} of ${pendingResults.length} checked in.`,
      variant: ok === pendingResults.length ? 'default' : 'destructive',
    })
    onCheckInComplete?.(confirmed)
  }

  return (
    <Card className={cn(simple && 'shadow-none', className)}>
      {!simple ? (
        <CardHeader className="border-b border-neutral-200/80 bg-neutral-50 p-4 dark:border-white/10 dark:bg-white/[0.03] sm:p-6">
          <CardTitle className="flex items-center gap-2 text-lg">
            <UserCheck className="h-5 w-5" />
            {checkInMethod === 'arrival' ? 'Arrival desk' : 'Manual search'}
          </CardTitle>
          <CardDescription>
            {checkInMethod === 'arrival'
              ? 'Mark campers as arrived at camp — search by name, phone, guardian, or GEM code.'
              : 'Check in by camp code (e.g. GEM-26-K7M3), name, phone, guardian phone, or QR text.'}
            {activityId
              ? ' Applies to the selected session.'
              : checkInMethod === 'arrival'
                ? ' Updates overall camp arrival status.'
                : ' Each registrant has their own code — one guardian number may list several people.'}
          </CardDescription>
        </CardHeader>
      ) : null}
      <CardContent className="space-y-4 p-4 sm:p-6 sm:pt-4">
        {simple ? (
          <div className="space-y-1">
            <p className="text-base font-semibold text-neutral-900 dark:text-neutral-100">Find camper</p>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">
              Search by <strong>name</strong> or <strong>phone</strong>
              {sessionLabel ? (
                <>
                  {' '}
                  · checking into <strong>{sessionLabel}</strong>
                </>
              ) : null}
            </p>
          </div>
        ) : null}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              simple
                ? 'Name or phone number…'
                : 'Camp code (GEM-26-XXXX), name, or phone…'
            }
            className={cn('pl-10 text-base', simple ? 'h-14 min-h-14 text-lg' : 'h-11 min-h-11')}
            inputMode="search"
            autoComplete="off"
            autoFocus={simple}
          />
        </div>

        {query.trim().length >= 2 ? (
          <>
            {mode === 'code' && results.length === 1 ? (
              <p className="rounded-lg border border-neutral-200 bg-neutral-50/80 px-3 py-2 text-sm text-neutral-900 dark:border-white/10 dark:bg-white/[0.03] dark:text-neutral-100">
                Matched camp code{' '}
                <span className="font-mono font-semibold">{resolveCampCheckInCode(results[0]!)}</span>
              </p>
            ) : null}

            {mode === 'phone' && results.length > 1 ? (
              <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-neutral-50/80 p-3 text-sm text-neutral-900 dark:border-white/10 dark:bg-white/[0.03] dark:text-neutral-100 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-2">
                  <Users className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    <strong>{results.length} people</strong> share this contact number — check in
                    each person who arrived.
                  </span>
                </div>
                {pendingResults.length > 1 ? (
                  <Button
                    size="sm"
                    className="min-h-11 w-full shrink-0 sm:min-h-9 sm:w-auto"
                    disabled={bulkChecking}
                    onClick={() => void checkInAllPending()}
                  >
                    {bulkChecking ? (
                      <LoadingSpinner className="mr-2 h-4 w-4" />
                    ) : (
                      <CheckCircle2 className="mr-2 h-4 w-4" />
                    )}
                    Check in all ({pendingResults.length})
                  </Button>
                ) : null}
              </div>
            ) : null}

            {results.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No registrations match. Try guardian phone or the camper&apos;s name.
              </p>
            ) : (
              <ul className="max-h-[min(420px,50vh)] space-y-2 overflow-y-auto">
                {results.map((reg) => {
                  const name = campRegistrationDisplayName(reg)
                  const checkedIn = isCheckedInForContext(reg)
                  const arrived = arrivedIds?.has(reg.id) ?? reg.status === 'checked_in'
                  const cancelled = reg.status === 'cancelled'
                  const canUndo = checkedIn && !cancelled && (activityId || !attendedIds?.has(reg.id))
                  const guardian =
                    reg.parent_contact?.trim() &&
                    reg.parent_contact.trim() !== 'N/A' &&
                    reg.parent_contact !== reg.phone
                      ? reg.parent_contact
                      : null
                  const campCode = resolveCampCheckInCode(reg)

                  return (
                    <li
                      key={reg.id}
                      className={cn(
                        'flex flex-col gap-3 rounded-lg border p-3 sm:flex-row sm:items-center sm:justify-between',
                        arrived
                          ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-400/20 dark:bg-emerald-400/5'
                          : 'border-neutral-200 bg-white dark:border-white/10 dark:bg-neutral-800/60'
                      )}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-start gap-2">
                          <div className="min-w-0 flex-1 space-y-1.5">
                            <p className="break-words font-semibold text-neutral-900 dark:text-neutral-100">{name}</p>
                            <div className="flex flex-wrap gap-1.5">
                              <Badge variant={cancelled ? 'destructive' : arrived ? 'success' : 'secondary'}>
                                {cancelled ? 'Cancelled' : arrived ? 'Arrived at camp' : 'No arrival recorded'}
                              </Badge>
                              {activityId && !cancelled ? (
                                <Badge variant={savedOfflineIds?.has(reg.id) ? 'warning' : 'outline'}>
                                  {savedOfflineIds?.has(reg.id) ? 'Pending sync' : checkedIn ? 'In this session' : 'Not in this session'}
                                </Badge>
                              ) : null}
                            </div>
                          </div>
                          <QuickContactButtons phone={reg.phone || guardian} whatsapp={reg.whatsapp} name={name} />
                        </div>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
                          {reg.role}
                          {campCode ? (
                            <span className="font-mono font-semibold text-brand-800 dark:text-brand-300">
                              Code: {campCode}
                            </span>
                          ) : null}
                          {reg.phone?.trim() ? (
                            <span>
                              Camper: <PhoneLink phone={reg.phone} whatsapp={reg.whatsapp} name={name} />
                            </span>
                          ) : null}
                          {guardian ? (
                            <span>
                              Guardian:{' '}
                              <PhoneLink
                                phone={guardian}
                                name={reg.parent_name && reg.parent_name !== 'N/A' ? reg.parent_name : `${name}'s guardian`}
                              />
                            </span>
                          ) : null}
                          {reg.parent_name?.trim() && reg.parent_name !== 'N/A' ? (
                            <span>Guardian name: {reg.parent_name}</span>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" asChild>
                          <Link href={`/admin/camp-meeting/registrations/${reg.id}?year=${campYearId}`}>
                            View
                          </Link>
                        </Button>
                        {canUndo && onUndoCheckIn ? (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="min-h-11"
                            aria-label={`${activityId ? 'Undo check-in' : 'Undo arrival'} for ${name}`}
                            disabled={Boolean(checkingId) || bulkChecking}
                            onClick={(event) => onUndoCheckIn(reg, event.currentTarget)}
                          >
                            {activityId ? 'Undo check-in' : 'Undo arrival'}
                          </Button>
                        ) : !checkedIn && !cancelled ? (
                          <Button
                            size="sm"
                            className={cn('min-h-11 flex-1 sm:min-h-9 sm:min-w-[7rem] sm:flex-none', simple && 'min-h-12 text-base sm:min-h-12 sm:min-w-[8.5rem]')}
                            disabled={Boolean(checkingId) || bulkChecking}
                            onClick={() => void checkInOne(reg)}
                          >
                            {checkingId === reg.id ? <LoadingSpinner className="h-4 w-4" /> : activityId ? 'Check in' : 'Mark arrived'}
                          </Button>
                        ) : null}
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </>
        ) : (
          <p className="text-center text-sm text-muted-foreground py-4">
            Type at least 2 characters to search.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
