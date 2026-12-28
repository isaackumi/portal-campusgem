'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { campRegistrationDisplayName } from '@/lib/camp/manual-check-in-search'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import type { CampCheckInCorrection, CampRegistration } from '@/lib/types'

export type CampCheckInUndoTarget = {
  registration: CampRegistration
  checkIn: CampCheckInCorrection | { kind: 'pending' }
  queuedId?: string
  sessionLabel?: string
  sessionDate?: string
}

export type CampCheckInUndoHandler = (registration: CampRegistration, trigger: HTMLButtonElement) => void

export function CampCheckInUndoDialog({ target, onClose, onConfirm, restoreFocus }: {
  target: CampCheckInUndoTarget
  onClose: () => void
  onConfirm: () => Promise<void>
  restoreFocus: () => void
}) {
  const [error, setError] = useState<string | null>(null)
  const { isBusy, run } = useSingleFlight((cause) => {
    setError(cause instanceof Error ? cause.message : 'Could not undo the check-in.')
  })
  const name = campRegistrationDisplayName(target.registration)
  const arrival = target.checkIn.kind === 'arrival'
  const pending = target.checkIn.kind === 'pending'
  const title = arrival ? 'Undo camp arrival' : pending ? 'Discard saved check-in' : 'Undo session check-in'
  const description = arrival
    ? `${name} will return to Registered.`
    : `${name} · ${target.sessionLabel} · ${target.sessionDate}`

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !isBusy) onClose() }}>
      <DialogContent className="max-w-sm" onCloseAutoFocus={(event) => {
        event.preventDefault()
        restoreFocus()
      }}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {pending ? <p className="text-sm text-muted-foreground">This removes the check-in waiting to sync from this device.</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter className="gap-2 sm:gap-2">
          <Button type="button" variant="outline" className="h-11" disabled={isBusy} onClick={onClose}>Cancel</Button>
          <Button
            type="button"
            variant="destructive"
            className="h-11"
            disabled={isBusy}
            onClick={() => void run('undo', async () => {
              setError(null)
              await onConfirm()
              onClose()
            })}
          >
            {isBusy ? 'Saving…' : pending ? 'Discard check-in' : arrival ? 'Undo arrival' : 'Undo check-in'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
