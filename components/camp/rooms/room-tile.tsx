'use client'

import Link from 'next/link'
import { useId, useState } from 'react'
import { MessageSquare, MoreHorizontal, Pencil, Plus, Trash2, UserMinus, ArrowRightLeft, UserCheck, ExternalLink, Lock, Unlock, ChevronDown } from 'lucide-react'
import type { CampRegistration, CampRoom } from '@/lib/types'
import { displayName, genderLabel } from '@/lib/camp/rooms-board'
import { availableRoomBeds } from '@/lib/camp/room-capacity'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Meter } from '@/components/ui/meter'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'

const genderTone: Record<string, string> = {
  Male: 'bg-sky-50 text-sky-800 ring-sky-600/20 dark:bg-sky-400/10 dark:text-sky-300 dark:ring-sky-400/20',
  Female: 'bg-rose-50 text-rose-800 ring-rose-600/20 dark:bg-rose-400/10 dark:text-rose-300 dark:ring-rose-400/20',
  Mixed: 'bg-neutral-100 text-neutral-700 ring-neutral-500/20 dark:bg-white/[0.06] dark:text-neutral-300 dark:ring-white/10',
}

export function GenderChip({ gender, className }: { gender?: string | null; className?: string }) {
  const g = gender === 'Male' || gender === 'Female' ? gender : 'Mixed'
  return (
    <span className={cn('inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset', genderTone[g], className)}>
      {genderLabel(g)}
    </span>
  )
}

export function RoomTile({
  room,
  occupants,
  used,
  yearId,
  busy,
  canManage,
  onAddPeople,
  onRemove,
  onMove,
  onSetLeader,
  onEdit,
  onToggleLock,
  onDelete,
  onSms,
}: {
  room: CampRoom
  occupants: CampRegistration[]
  used: number
  yearId: string
  busy?: boolean
  canManage: boolean
  onAddPeople: () => void
  onRemove: (reg: CampRegistration) => void
  onMove: (reg: CampRegistration) => void
  onSetLeader: (reg: CampRegistration | null) => void
  onEdit: () => void
  onToggleLock: () => void
  onDelete: () => void
  onSms?: () => void
}) {
  const [expanded, setExpanded] = useState(false)
  const rosterId = useId()
  const available = availableRoomBeds(room, used)
  const overCapacity = used > room.capacity
  const full = used >= room.capacity
  const held = room.is_locked ? Math.max(0, room.capacity - used) : 0
  const cancelled = used - occupants.length
  const leader = occupants.find((reg) => reg.id === room.room_leader_id)

  return (
    <article
      className={cn('dashboard-panel flex min-w-0 flex-col overflow-hidden', busy && 'opacity-70')}
      aria-label={`${room.name}, ${used} of ${room.capacity} beds taken${room.is_locked ? ', locked' : ''}`}
      aria-busy={busy}
    >
      <div className="space-y-3.5 px-4 pb-3.5 pt-4">
        <header className="flex items-start justify-between gap-2">
          <div className="min-w-0 space-y-1.5">
            <h3 className="app-card-title truncate" title={room.name}>{room.name}</h3>
            <div className="flex flex-wrap items-center gap-1.5">
              <GenderChip gender={room.gender} />
              {room.is_locked ? (
                <Badge variant="warning" className="px-1.5 py-0">
                  <Lock className="h-3 w-3" aria-hidden /> Locked
                </Badge>
              ) : null}
              {overCapacity ? <Badge variant="danger" className="px-1.5 py-0">Over capacity</Badge>
                : full ? <Badge variant="secondary" className="px-1.5 py-0">Full</Badge> : null}
            </div>
          </div>
          {canManage || onSms ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="-mr-1 -mt-1 h-10 w-10 shrink-0" disabled={busy} aria-label={`${room.name} actions`}>
                  <MoreHorizontal className="h-4 w-4" aria-hidden />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-52">
                {canManage ? (
                  <>
                    <DropdownMenuItem className="min-h-10 gap-2" onSelect={onToggleLock}>
                      {room.is_locked ? <Unlock className="h-4 w-4" aria-hidden /> : <Lock className="h-4 w-4" aria-hidden />}
                      {room.is_locked ? 'Unlock room' : 'Lock room'}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-10 gap-2" onSelect={onEdit}>
                      <Pencil className="h-4 w-4" aria-hidden /> Edit room
                    </DropdownMenuItem>
                  </>
                ) : null}
                {onSms ? (
                  <DropdownMenuItem className="min-h-10 gap-2" disabled={occupants.length === 0} onSelect={onSms}>
                    <MessageSquare className="h-4 w-4" aria-hidden /> Text room details
                  </DropdownMenuItem>
                ) : null}
                {canManage ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="min-h-10 gap-2 text-red-600 focus:text-red-700 dark:text-red-400" disabled={room.is_locked} onSelect={onDelete}>
                      <Trash2 className="h-4 w-4" aria-hidden /> Delete room
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
        </header>

        <div className="space-y-1.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-xs tabular-nums">
            <span className="font-medium">{used} of {room.capacity} beds taken</span>
            <span className={available ? 'text-emerald-700 dark:text-emerald-300' : 'text-muted-foreground'}>
              {held ? `${held} held by lock` : available > 0 ? `${available} available` : null}
            </span>
          </div>
          <Meter
            className="h-1.5"
            value={Math.min(used, room.capacity)}
            max={room.capacity}
            tone={overCapacity ? 'danger' : room.is_locked ? 'neutral' : 'brand'}
            label={`Beds taken in ${room.name}`}
          />
          {cancelled > 0 ? <p className="text-xs text-muted-foreground">{cancelled} tied to cancelled {cancelled === 1 ? 'registration' : 'registrations'}</p> : null}
          {leader ? (
            <p className="truncate text-xs text-muted-foreground" title={displayName(leader)}>Leader · {displayName(leader)}</p>
          ) : null}
        </div>
      </div>

      <div className="mt-auto flex min-w-0 flex-wrap items-center justify-between gap-x-1 gap-y-1 border-t border-card-edge px-3 py-1.5">
        {occupants.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-9 gap-1.5 px-2"
            aria-label={`Roster for ${room.name}`}
            aria-expanded={expanded}
            aria-controls={rosterId}
            onClick={() => setExpanded((open) => !open)}
          >
            Roster ({occupants.length})
            <ChevronDown className={cn('h-4 w-4 motion-safe:transition-transform', expanded && 'rotate-180')} aria-hidden />
          </Button>
        ) : <span className="px-2 py-2 text-xs text-muted-foreground">No campers assigned</span>}
        {available > 0 && canManage ? (
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onAddPeople} className="min-h-9 gap-1.5 px-2 text-brand-700 dark:text-brand-300">
            <Plus className="h-4 w-4" aria-hidden /> Add people
          </Button>
        ) : null}
      </div>

      {room.notes ? <p className="truncate border-t border-card-edge px-4 py-2 text-xs text-muted-foreground" title={room.notes}>{room.notes}</p> : null}

      <ul id={rosterId} hidden={!expanded || !occupants.length} className="border-t border-card-edge px-2 py-2">
        {expanded ? occupants.map((reg) => {
          const name = displayName(reg)
          const isLeader = reg.id === leader?.id
          return (
            <li key={reg.id}>
              {canManage ? (
                <DropdownMenu>
                  <DropdownMenuTrigger disabled={busy} className="flex min-h-10 w-full items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="min-w-0 flex-1 truncate">{name}</span>
                    {isLeader ? <Badge variant="secondary" className="shrink-0 px-1.5 py-0">Leader</Badge> : null}
                    {reg.status === 'checked_in' ? <span className="shrink-0 text-xs text-emerald-700 dark:text-emerald-300">Arrived</span> : null}
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-56">
                    <DropdownMenuLabel className="truncate text-xs font-normal text-muted-foreground">{name}</DropdownMenuLabel>
                    <DropdownMenuItem className="min-h-10 gap-2" onSelect={() => onSetLeader(isLeader ? null : reg)}>
                      <UserCheck className="h-4 w-4" aria-hidden /> {isLeader ? 'Remove as room leader' : 'Make room leader'}
                    </DropdownMenuItem>
                    <DropdownMenuItem className="min-h-10 gap-2" disabled={room.is_locked} onSelect={() => onMove(reg)}>
                      <ArrowRightLeft className="h-4 w-4" aria-hidden /> Move to another room
                    </DropdownMenuItem>
                    <DropdownMenuItem asChild className="min-h-10 gap-2">
                      <Link href={`/admin/camp-meeting/registrations/${reg.id}?year=${yearId}`}>
                        <ExternalLink className="h-4 w-4" aria-hidden /> Open registration
                      </Link>
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem className="min-h-10 gap-2" disabled={room.is_locked} onSelect={() => onRemove(reg)}>
                      <UserMinus className="h-4 w-4" aria-hidden /> Take out of room
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : <p className="truncate px-2 py-2 text-sm">{name}</p>}
            </li>
          )
        }) : null}
      </ul>
    </article>
  )
}
