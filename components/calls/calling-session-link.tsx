'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Radio } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { getLiveSessionInfoAction } from '@/lib/actions/call-center'
import { callSessionPath } from '@/lib/calls/invite'
import { useCallDeadline } from '@/lib/hooks/use-call-deadline'

const timeFormat = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' })
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' })

export function callSessionTime(time: number, includeDate = false) {
  return (includeDate ? dateFormat : timeFormat).format(time)
}

export function CallingSessionLink({ yearId, canStart = false }: { yearId?: string | null; canStart?: boolean }) {
  const result = useQuery({
    queryKey: ['call-session-live', yearId ?? 'active'],
    queryFn: async () => {
      const info = await getLiveSessionInfoAction(yearId)
      if (info.error) throw new Error(info.error)
      return info.data
    },
    refetchInterval: 15_000,
  })
  const active = useCallDeadline(result.data?.expiresAt)
  const live = active ? result.data : null
  if (!live && !canStart) return null

  return (
    <section aria-label="Calling session" className="dashboard-panel flex min-w-0 flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-5">
      <div className="flex min-w-0 items-start gap-3">
        <Radio className="mt-0.5 h-4 w-4 shrink-0 text-brand-700 dark:text-brand-300" aria-hidden />
        <div className="min-w-0">
          <h2 className="app-section-title break-words">{live?.title ?? 'Calling session'}</h2>
          <p className="text-sm text-muted-foreground">
            {live ? 'Live · Ends by ' + callSessionTime(live.expiresAt) : result.isError ? 'Session status unavailable' : result.isPending ? 'Checking session status…' : 'One shared queue for the team'}
          </p>
        </div>
      </div>
      <Button asChild className="h-11 w-full gap-2 sm:w-auto">
        <Link href={callSessionPath(live?.yearId ?? yearId)}>
          {live ? 'Join session' : result.isPending || result.isError ? 'Open calling session' : 'Set up session'}
          <ArrowRight className="h-4 w-4" aria-hidden />
        </Link>
      </Button>
    </section>
  )
}
