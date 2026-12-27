'use client'

import { useId, useState, type ReactNode } from 'react'
import { BedDouble, Search, UserRoundPlus, Users, UsersRound } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectSeparator, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { CampCommsContact, CampCommsDraft, CampCommsOptions } from '@/lib/camp/bulk-comms'
import { cn } from '@/lib/utils'

export type AudienceSettings = {
  mode: 'people' | 'group' | 'room' | 'invites'
  target: string
  attendance: string
  role: string
  payment: string
  registrationType: 'all' | 'new' | 'returning'
}

const modes = [
  { value: 'people', label: 'People', icon: Users },
  { value: 'group', label: 'Group', icon: UsersRound },
  { value: 'room', label: 'Room', icon: BedDouble },
  { value: 'invites', label: 'Invites', icon: UserRoundPlus },
] as const

export function AudienceSelect({ label, value, onChange, children }: {
  label: string
  value: string
  onChange: (value: string) => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <div className="min-w-0 space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="h-11 [&>span]:truncate">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  )
}

function sessionLabel(session: CampCommsOptions['sessions'][number]) {
  const date = session.date ? new Date(session.date + 'T00:00:00Z') : null
  const day = date && !Number.isNaN(date.valueOf())
    ? date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
    : session.date
  return [session.title, day, session.time.slice(0, 5)].filter(Boolean).join(' · ')
}

export function CampAudienceFilters({ settings, options, isLoading, error, onRetry, onChange }: {
  settings: AudienceSettings
  options?: CampCommsOptions
  isLoading: boolean
  error: boolean
  onRetry: () => void
  onChange: (settings: Partial<AudienceSettings>) => void
}) {
  const { mode, target, attendance, role, payment, registrationType } = settings
  return (
    <div className="space-y-4 px-4 py-4 sm:px-5">
      <div aria-label="Recipient type" role="group" className="grid grid-cols-2 gap-1 rounded-lg bg-muted p-1 min-[420px]:grid-cols-4">
        {modes.map(({ value, label, icon: Icon }) => (
          <button
            key={value}
            type="button"
            aria-pressed={mode === value}
            className={cn(
              'flex min-h-10 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              mode === value ? 'bg-card text-card-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => mode !== value && onChange({ mode: value, target: '' })}
          >
            <Icon className="h-4 w-4 shrink-0" aria-hidden /> {label}
          </button>
        ))}
      </div>

      {mode === 'room' || mode === 'group' ? (
        <AudienceSelect
          label={mode === 'room' ? 'Camp room' : 'Campus Gem group'}
          value={target || 'none'}
          onChange={(value) => onChange({ target: value === 'none' ? '' : value })}
        >
          <SelectItem value="none">
            {isLoading ? 'Loading…' : mode === 'room' ? 'Choose a room' : 'Choose a group'}
          </SelectItem>
          {mode === 'room' ? options?.rooms.map((room) => (
            <SelectItem key={room.id} value={room.id}>
              {room.building ? room.building + ' · ' : ''}{room.name}
            </SelectItem>
          )) : options?.groups.map((group) => (
            <SelectItem key={group.id} value={group.id}>{group.name}</SelectItem>
          ))}
        </AudienceSelect>
      ) : null}
      {mode !== 'invites' ? (
        <>
          <AudienceSelect label="Check-in status" value={attendance} onChange={(value) => onChange({ attendance: value })}>
            <SelectItem value="all">Any check-in status</SelectItem>
            <SelectItem value="checked_in">Checked in only</SelectItem>
            <SelectItem value="registered">Not checked in yet</SelectItem>
            {options?.sessions.length ? (
              <>
                <SelectSeparator />
                <SelectGroup>
                  <SelectLabel>Checked into a session</SelectLabel>
                  {options.sessions.map((session) => (
                    <SelectItem key={session.id} value={session.id}>{sessionLabel(session)}</SelectItem>
                  ))}
                </SelectGroup>
              </>
            ) : null}
          </AudienceSelect>
          {error ? (
            <p className="text-sm text-muted-foreground">
              Groups, rooms and sessions couldn’t be loaded.{' '}
              <button type="button" className="font-medium underline" onClick={onRetry}>Try again</button>
            </p>
          ) : null}
          <details>
            <summary className="w-fit cursor-pointer rounded-sm text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              More filters
            </summary>
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <AudienceSelect label="Camp role" value={role} onChange={(value) => onChange({ role: value })}>
                <SelectItem value="all">Any role</SelectItem>
                {options?.roles.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}
              </AudienceSelect>
              <AudienceSelect label="Payment" value={payment} onChange={(value) => onChange({ payment: value })}>
                <SelectItem value="all">Any payment status</SelectItem>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="paid">Paid</SelectItem>
                <SelectItem value="confirmed">Confirmed</SelectItem>
              </AudienceSelect>
              <AudienceSelect
                label="Registration type"
                value={registrationType}
                onChange={(value) => onChange({ registrationType: value as AudienceSettings['registrationType'] })}
              >
                <SelectItem value="all">Any type</SelectItem>
                <SelectItem value="new">New</SelectItem>
                <SelectItem value="returning">Returning</SelectItem>
              </AudienceSelect>
            </div>
          </details>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Members and past campers without a registration for this year.</p>
      )}
    </div>
  )
}

type AudienceListProps = {
  channel: CampCommsDraft['channel']
  contacts: CampCommsContact[]
  available: Set<string>
  selected: Set<string>
  search: string
  onSearch: (value: string) => void
  onToggle: (id: string) => void
  onSelectMatching: () => void
  onClear: () => void
  searchEmpty: boolean
}

export function CampAudienceList({
  channel, contacts, available, selected, search, onSearch, onToggle, onSelectMatching, onClear, searchEmpty,
}: AudienceListProps) {
  const [limit, setLimit] = useState(50)
  const matched = contacts.filter((contact) => available.has(contact.id)).length

  function rows(people: CampCommsContact[]) {
    return people.map((contact) => {
      const enabled = available.has(contact.id)
      const checked = selected.has(contact.id)
      const address = channel === 'sms' ? contact.phone : contact.email
      return (
        <li key={contact.id}>
          <label className={cn(
            'flex min-h-12 items-center gap-3 border-b border-card-edge px-4 py-2 sm:px-5',
            checked ? 'bg-brand-50 dark:bg-brand-400/10' : 'hover:bg-muted/60',
            enabled ? 'cursor-pointer' : 'text-muted-foreground',
          )}>
            <Checkbox checked={checked} disabled={!enabled} onCheckedChange={() => onToggle(contact.id)} />
            <span className="min-w-0 flex-1">
              <span className="block break-words text-sm font-medium leading-5">{contact.name}</span>
              <span className="block break-all text-xs leading-5 text-muted-foreground">
                {enabled ? address : channel === 'sms' ? 'No valid mobile number' : 'No email address'}
                {contact.roomName ? ' · ' + contact.roomName : ''}
              </span>
            </span>
            {contact.status === 'checked_in' ? <Badge variant="success" className="shrink-0">Checked in</Badge> : null}
          </label>
        </li>
      )
    })
  }

  return (
    <>
      <div className="space-y-2 border-y border-card-edge px-4 py-3 sm:px-5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <Input
            aria-label="Search recipients"
            placeholder="Search name, phone or room"
            value={search}
            onChange={(event) => { onSearch(event.target.value); setLimit(50) }}
            className="h-11 pl-9"
          />
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <span aria-live="polite" className="text-xs tabular-nums text-muted-foreground">
            {contacts.length} {contacts.length === 1 ? 'match' : 'matches'}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" variant="ghost" type="button" className="h-9 px-2"
              disabled={!matched || contacts.every((contact) => !available.has(contact.id) || selected.has(contact.id))}
              onClick={onSelectMatching}>
              {search.trim() ? 'Select matches' : 'Select all'}
            </Button>
            {selected.size > 0 ? (
              <Button size="sm" variant="ghost" type="button" className="h-9 px-2" onClick={onClear}>Clear selection</Button>
            ) : null}
          </div>
        </div>
      </div>
      {contacts.length ? (
        <div className="max-h-[22rem] overflow-y-auto">
          <ul aria-label="Camp recipients">{rows(contacts.slice(0, limit))}</ul>
          {contacts.length > limit ? (
            <div className="p-3 sm:px-5">
              <Button type="button" size="sm" variant="outline" onClick={() => setLimit(limit + 50)}>Show more recipients</Button>
            </div>
          ) : null}
        </div>
      ) : (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          {searchEmpty ? 'No recipients match your search.' : 'No recipients match this audience.'}
        </p>
      )}
    </>
  )
}
