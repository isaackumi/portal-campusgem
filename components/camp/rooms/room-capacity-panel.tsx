'use client'

import type { RoomsBoardSummary } from '@/lib/camp/room-capacity'
import { Button } from '@/components/ui/button'
import { Meter, SegmentedBar } from '@/components/ui/meter'
import { cn } from '@/lib/utils'

const number = new Intl.NumberFormat('en-GH')
const segmentColors = {
  taken: 'bg-brand-600 dark:bg-brand-400',
  available: 'bg-emerald-600 dark:bg-emerald-400',
  held: 'bg-amber-500 dark:bg-amber-400',
}

const summaryAction = 'flex min-w-0 flex-col gap-2 p-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring sm:p-5'

export function RoomAllocationOverview({
  summary,
  onShowWaiting,
  onShowAvailable,
}: {
  summary: RoomsBoardSummary
  onShowWaiting: () => void
  onShowAvailable: () => void
}) {
  const { assigned, unassigned, registered, beds } = summary

  return (
    <section aria-label="Room allocation summary" className="dashboard-panel grid grid-cols-3 divide-x divide-card-edge overflow-hidden">
      <div className="flex min-w-0 flex-col gap-2 p-3 sm:p-5">
        <p className="app-stat-label">Assigned</p>
        <p className="app-stat-value max-sm:text-2xl">{number.format(assigned)}</p>
        <p className="text-xs text-muted-foreground sm:text-sm">of {number.format(registered)} campers</p>
        {registered > 0 ? (
          <Meter value={assigned} max={registered} className="mt-1 h-1.5" label="Campers with a room" />
        ) : null}
      </div>
      <button
        type="button"
        onClick={onShowWaiting}
        className={cn(summaryAction, unassigned ? 'bg-plate-lilac text-plate-ink hover:bg-plate-lilac/85' : 'hover:bg-muted')}
      >
        <p className={cn('app-stat-label', unassigned > 0 && 'text-plate-ink/80 dark:text-plate-ink/80')}>Need rooms</p>
        <p className={cn('app-stat-value max-sm:text-2xl', unassigned > 0 && 'text-plate-ink dark:text-plate-ink')}>{number.format(unassigned)}</p>
        <p className={cn('text-xs sm:text-sm', unassigned > 0 ? 'text-plate-ink/80' : 'text-muted-foreground')}>
          {summary.shortfall === 1 ? '1 needs a matching bed'
            : summary.shortfall > 1 ? `${number.format(summary.shortfall)} need matching beds` : 'View waiting campers'}
        </p>
      </button>
      <button type="button" onClick={onShowAvailable} className={cn(summaryAction, 'hover:bg-muted')}>
        <p className="app-stat-label">Beds available</p>
        <p className="app-stat-value max-sm:text-2xl">{number.format(beds.available)}</p>
        <p className="text-xs text-muted-foreground sm:text-sm">
          {beds.held ? `${number.format(beds.held)} held by locks` : `of ${number.format(beds.capacity)} beds`}
        </p>
      </button>
    </section>
  )
}

export function RoomCapacityAnalytics({
  summary,
  onShowBuilding,
  onShowLocked,
  onShowWaiting,
}: {
  summary: RoomsBoardSummary
  onShowBuilding: (key: string) => void
  onShowLocked: () => void
  onShowWaiting: () => void
}) {
  const { beds, buildings, supply, waiting } = summary
  const maxBeds = Math.max(1, ...buildings.map((building) => building.capacity))

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <section aria-labelledby="room-capacity-title" className="dashboard-panel min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-edge px-4 py-3.5 sm:px-5">
          <h2 id="room-capacity-title" className="app-section-title">Capacity by building</h2>
          {beds.lockedRooms > 0 ? (
            <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={onShowLocked}>
              {beds.lockedRooms} locked {beds.lockedRooms === 1 ? 'room' : 'rooms'}
            </Button>
          ) : null}
        </div>
        {buildings.length ? (
          <div className="space-y-4 p-4 sm:p-5">
            <SegmentedBar
              label="Beds across all buildings"
              segments={[
                { key: 'taken', label: 'Taken', value: beds.taken, className: segmentColors.taken },
                { key: 'available', label: 'Available', value: beds.available, className: segmentColors.available },
                { key: 'held', label: 'Held by locks', value: beds.held, className: segmentColors.held },
              ]}
            />
            <ul className="divide-y divide-card-edge border-t border-card-edge">
              {buildings.map((building) => (
                <li key={building.key}>
                  <button
                    type="button"
                    onClick={() => onShowBuilding(building.key)}
                    aria-label={`View rooms in ${building.name}`}
                    className="group flex w-full min-w-0 flex-col gap-2 rounded-sm px-1 py-3 text-left hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span className="flex w-full items-baseline justify-between gap-3">
                      <span className="min-w-0 break-words text-sm font-semibold group-hover:text-brand-700 dark:group-hover:text-brand-300">{building.name}</span>
                      <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{number.format(building.capacity)} beds</span>
                    </span>
                    <span
                      role="img"
                      aria-label={`${building.name}, ${building.taken} taken, ${building.available} available, ${building.held} held by locks`}
                      className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
                    >
                      {(['taken', 'available', 'held'] as const).map((key) => (
                        <span key={key} className={segmentColors[key]} style={{ width: `${building[key] / maxBeds * 100}%` }} />
                      ))}
                    </span>
                    <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs tabular-nums text-muted-foreground">
                      <span>{building.taken} taken</span>
                      <span>{building.available} available</span>
                      {building.held > 0 ? <span>{building.held} held by locks</span> : null}
                      {building.overCapacityRooms > 0 ? (
                        <span className="text-red-700 dark:text-red-300">{building.overCapacityRooms} {building.overCapacityRooms === 1 ? 'room' : 'rooms'} over capacity</span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {summary.cancelledAssignments > 0 ? (
              <p className="text-xs text-muted-foreground">
                {summary.cancelledAssignments} {summary.cancelledAssignments === 1 ? 'cancelled registration still claims a bed' : 'cancelled registrations still claim beds'}.
              </p>
            ) : null}
          </div>
        ) : <p className="p-5 text-sm text-muted-foreground">Add rooms to compare building capacity.</p>}
      </section>

      <section aria-labelledby="room-demand-title" className="dashboard-panel min-w-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-edge px-4 py-3.5 sm:px-5">
          <h2 id="room-demand-title" className="app-section-title">Waiting campers</h2>
          {summary.unassigned > 0 ? (
            <Button type="button" size="sm" variant="outline" className="min-h-9" onClick={onShowWaiting}>View waiting list</Button>
          ) : null}
        </div>
        <div className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-2 gap-4">
            <div className="min-w-0">
              <h3 className="app-stat-label mb-2">Waiting</h3>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2"><dt>Men</dt><dd className="font-semibold tabular-nums">{waiting.Male}</dd></div>
                <div className="flex justify-between gap-2"><dt>Women</dt><dd className="font-semibold tabular-nums">{waiting.Female}</dd></div>
                <div className="flex justify-between gap-2"><dt>Unspecified</dt><dd className="font-semibold tabular-nums">{waiting.unspecified}</dd></div>
              </dl>
            </div>
            <div className="min-w-0 border-l border-card-edge pl-4">
              <h3 className="app-stat-label mb-2">Available beds</h3>
              <dl className="space-y-2 text-sm">
                <div className="flex justify-between gap-2"><dt>Men</dt><dd className="font-semibold tabular-nums">{supply.Male}</dd></div>
                <div className="flex justify-between gap-2"><dt>Women</dt><dd className="font-semibold tabular-nums">{supply.Female}</dd></div>
                <div className="flex justify-between gap-2"><dt>Mixed</dt><dd className="font-semibold tabular-nums">{supply.Mixed}</dd></div>
              </dl>
            </div>
          </div>
          {summary.unassigned > 0 ? (
            <div className="space-y-1 border-t border-card-edge pt-3 text-sm">
              <p className="font-medium">Matching beds for {summary.compatible} of {summary.unassigned} waiting</p>
              {summary.shortfall ? (
                <p className="text-amber-800 dark:text-amber-300">{summary.shortfall} {summary.shortfall === 1 ? 'camper needs' : 'campers need'} additional space in a compatible room.</p>
              ) : null}
              {supply.Mixed > 0 ? <p className="text-xs text-muted-foreground">Mixed beds can serve any camper.</p> : null}
            </div>
          ) : null}
        </div>
      </section>
    </div>
  )
}
