'use client'

import { useState } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { updateCampSessionTimesAction } from '@/lib/actions/camp'
import { normalizeCampSessionTime, validateCampSessionTimes } from '@/lib/camp/daily-sessions'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import type { CampActivity } from '@/lib/types'

const dayFormat = new Intl.DateTimeFormat('en-GH', {
  weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC',
})

export function CampSessionTimeEditor({ activity, disabled, onOpen, onSaved }: {
  activity: CampActivity
  disabled?: boolean
  onOpen: () => void
  onSaved: (updated: CampActivity) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [error, setError] = useState<string | null>(null)
  const { run, isBusy } = useSingleFlight((error) => {
    setError(error instanceof Error ? error.message : 'Could not update the session times.')
  })
  const date = new Date(activity.date + 'T12:00:00Z')
  const day = Number.isNaN(date.valueOf()) ? activity.date : dayFormat.format(date)

  function changeOpen(next: boolean) {
    if (isBusy) return
    if (next) {
      setStart(normalizeCampSessionTime(activity.start_time) ?? '')
      setEnd(normalizeCampSessionTime(activity.end_time) ?? '')
      setError(null)
      onOpen()
    }
    setOpen(next)
  }

  async function save() {
    await run('save', async () => {
      setError(null)
      const times = validateCampSessionTimes({ start_time: start, end_time: end })
      const result = await updateCampSessionTimesAction({
        ...times,
        camp_year_id: activity.camp_year_id,
        activity_id: activity.id,
        date: activity.date,
      })
      if (!result.data) throw new Error(result.error ?? 'Could not update the session times.')
      await onSaved(result.data)
      setOpen(false)
    })
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline" className="h-10 shrink-0 gap-1.5" disabled={disabled}>
          <Pencil className="h-3.5 w-3.5" aria-hidden /> Edit times
        </Button>
      </DialogTrigger>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit session times</DialogTitle>
          <DialogDescription>{activity.title} · {day}</DialogDescription>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save() }}>
          <div className="grid grid-cols-2 gap-3">
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="camp-session-start">Start time</Label>
              <Input
                id="camp-session-start" type="time" className="h-11 min-w-0" value={start}
                onChange={(event) => { setStart(event.target.value); setError(null) }}
                required disabled={isBusy} aria-describedby={error ? 'camp-session-times-error' : undefined}
              />
            </div>
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="camp-session-end">End time</Label>
              <Input
                id="camp-session-end" type="time" className="h-11 min-w-0" value={end}
                onChange={(event) => { setEnd(event.target.value); setError(null) }}
                required disabled={isBusy} aria-invalid={error ? true : undefined}
                aria-describedby={error ? 'camp-session-times-error' : undefined}
              />
            </div>
          </div>
          {error ? <p id="camp-session-times-error" role="alert" className="text-sm text-destructive">{error}</p> : null}
          <DialogFooter className="gap-2 sm:gap-2">
            <Button type="button" variant="outline" className="h-11" onClick={() => changeOpen(false)} disabled={isBusy}>Cancel</Button>
            <Button type="submit" className="h-11" disabled={isBusy}>{isBusy ? 'Saving…' : 'Save times'}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
