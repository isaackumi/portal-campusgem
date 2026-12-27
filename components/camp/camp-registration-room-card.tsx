'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import type { CampRegistration, CampRegistrationRoomContext, CampRoom } from '@/lib/types'
import { campRegistrationDisplayName } from '@/lib/camp/manual-check-in-search'
import {
  formatCamperCheckInLines,
  getCamperCheckInIdentity,
} from '@/lib/camp/check-in-identity'
import { campService } from '@/lib/services/camp-service'
import { sendCampTemplateSmsToRegistrationsAction } from '@/lib/actions/camp'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { LoadingSpinner } from '@/components/ui/loading'
import { useToast } from '@/hooks/use-toast'
import { useAuth } from '@/components/providers'
import { useSmsPreview } from '@/components/comms/sms-preview'
import { confirmCampTemplateSms } from '@/components/camp/camp-sms-preview'
import { PhoneLink, QuickContactButtons } from '@/components/contact/phone-link'
import { BedDouble, Copy, Lock, MessageSquare, Users } from 'lucide-react'

type Props = {
  registration: CampRegistration
  roomContext: CampRegistrationRoomContext | null
  loading?: boolean
  canManageLeader?: boolean
  onUpdated?: () => void
}

function buildRoomShareText(
  registration: CampRegistration,
  roomContext: CampRegistrationRoomContext
): string {
  const room = roomContext.room!
  const identity = getCamperCheckInIdentity(registration)
  const leader = roomContext.occupants.find((o) => o.id === roomContext.room_leader_id)
  const mates = roomContext.occupants
    .filter((o) => o.id !== registration.id)
    .map((o) => campRegistrationDisplayName(o))
  const lines = [
    `Camp room for ${identity.name}`,
    ...formatCamperCheckInLines(identity),
    `Room: ${room.name}${room.building ? ` (${room.building})` : ''}`,
  ]
  if (leader) lines.push(`Room leader: ${campRegistrationDisplayName(leader)}`)
  if (mates.length) lines.push(`Roommates: ${mates.join(', ')}`)
  return lines.join('\n')
}

export function CampRegistrationRoomCard({
  registration,
  roomContext,
  loading = false,
  canManageLeader = true,
  onUpdated,
}: Props) {
  const { toast } = useToast()
  const { user } = useAuth()
  const [savingLeader, setSavingLeader] = useState(false)
  const [savingRoom, setSavingRoom] = useState(false)
  const [sendingSms, setSendingSms] = useState(false)
  const smsPreview = useSmsPreview()
  const [yearRooms, setYearRooms] = useState<CampRoom[]>([])
  const [roomsLoading, setRoomsLoading] = useState(true)

  const room = roomContext?.room ?? null
  const roomLocked = Boolean(room?.is_locked || yearRooms.find((option) => option.id === registration.room_id)?.is_locked)
  const occupants = roomContext?.occupants ?? []
  const leaderId = roomContext?.room_leader_id ?? null

  const leaderSelectValue = useMemo(() => leaderId ?? '__none__', [leaderId])
  const checkInIdentity = useMemo(() => getCamperCheckInIdentity(registration), [registration])
  const roomsHref = `/admin/camp-meeting/rooms?year=${registration.camp_year_id}`

  useEffect(() => {
    let cancelled = false
    void (async () => {
      setRoomsLoading(true)
      const { data, error } = await campService.getCampRooms(registration.camp_year_id)
      if (cancelled) return
      if (error) {
        setYearRooms([])
      } else {
        setYearRooms(data ?? [])
      }
      setRoomsLoading(false)
    })()
    return () => {
      cancelled = true
    }
  }, [registration.camp_year_id, registration.room_id])

  async function copyRoomDetails() {
    if (!roomContext?.room) return
    try {
      await navigator.clipboard.writeText(buildRoomShareText(registration, roomContext))
      toast({ title: 'Copied', description: 'Room details copied — paste into WhatsApp or SMS.' })
    } catch {
      toast({ variant: 'destructive', title: 'Copy failed' })
    }
  }

  async function sendRoomSms() {
    if (!user?.id || !room) return
    const check = await confirmCampTemplateSms(smsPreview, {
      title: 'Room SMS',
      camp_year_id: registration.camp_year_id,
      registration_ids: [registration.id],
      template_id: 'room_allocation',
    })
    if (!check.ok) {
      if (check.error) toast({ variant: 'destructive', title: 'Room SMS not sent', description: check.error })
      return
    }
    setSendingSms(true)
    const { data, error } = await sendCampTemplateSmsToRegistrationsAction({
      camp_year_id: registration.camp_year_id,
      sender_id: user.id,
      registration_ids: [registration.id],
      template_id: 'room_allocation',
    })
    setSendingSms(false)
    if (error || !data) {
      toast({
        variant: 'destructive',
        title: 'Room SMS failed',
        description: error ?? 'Could not send',
      })
      return
    }
    toast({
      title: data.success_count > 0 ? 'Room SMS sent' : 'Room SMS not delivered',
      variant: data.success_count > 0 ? 'default' : 'destructive',
      description:
        data.success_count > 0
          ? `Sent via ${data.provider}`
          : data.errors[0] ?? 'Check phone number',
    })
  }

  async function handleLeaderChange(value: string) {
    if (!room) return
    setSavingLeader(true)
    const { error } = await campService.setRoomLeader({
      room_id: room.id,
      registration_id: value === '__none__' ? null : value,
    })
    setSavingLeader(false)
    if (error) {
      toast({ variant: 'destructive', title: 'Could not set leader', description: error })
      return
    }
    toast({ title: 'Room leader updated' })
    onUpdated?.()
  }

  async function handleRoomAssign(value: string) {
    const roomId = value === '__none__' ? null : value
    if (roomLocked || roomId === (registration.room_id ?? null)) return
    setSavingRoom(true)
    const { error } = await campService.assignRegistrationRoom({
      registration_id: registration.id,
      room_id: roomId,
    })
    setSavingRoom(false)
    if (error) {
      toast({ variant: 'destructive', title: 'Could not assign room', description: error })
      return
    }
    toast({
      title: roomId ? 'Room assigned' : 'Room cleared',
      description: roomId
        ? yearRooms.find((r) => r.id === roomId)?.name
        : 'Camper is unassigned.',
    })
    onUpdated?.()
  }

  return (
    <Card className="border-brand-200 dark:border-brand-400/20">
      <CardHeader className="border-b border-brand-100 bg-brand-50/60 p-4 dark:border-white/10 dark:bg-brand-400/5 sm:p-6">
        <CardTitle className="flex items-center gap-2">
          <BedDouble className="h-5 w-5 text-neutral-400 dark:text-neutral-500" />
          Room assignment
        </CardTitle>
        <CardDescription>
          Rooms for this camper&apos;s camp year only. Share name, phone, code, room, and roommates.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 p-4 sm:p-6 sm:pt-4">
        {loading ? (
          <div className="flex justify-center py-6">
            <LoadingSpinner />
          </div>
        ) : (
          <>
            <div className="space-y-2">
              <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">Assign room</p>
              {roomsLoading ? (
                <div className="flex justify-center py-3">
                  <LoadingSpinner />
                </div>
              ) : yearRooms.length === 0 ? (
                <div className="rounded-lg border border-dashed border-neutral-300 bg-neutral-50 px-4 dark:border-white/10 dark:bg-white/[0.03] py-4 text-sm text-muted-foreground">
                  No rooms for this camp year yet.{' '}
                  <Link href={roomsHref} className="font-medium text-brand-700 underline dark:text-brand-300">
                    Create rooms
                  </Link>
                  .
                </div>
              ) : roomLocked ? (
                <div className="flex items-center justify-between gap-2 rounded-lg border border-border p-3">
                  <Badge variant="warning"><Lock className="h-3 w-3" aria-hidden /> Room locked</Badge>
                  <Link href={roomsHref} className="text-sm font-medium underline">Manage rooms</Link>
                </div>
              ) : (
                <Select
                  value={registration.room_id ?? '__none__'}
                  disabled={savingRoom}
                  onValueChange={(v) => void handleRoomAssign(v)}
                >
                  <SelectTrigger className="min-h-11">
                    <SelectValue placeholder="Choose a room…" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">Not assigned</SelectItem>
                    {yearRooms.map((option) => (
                      <SelectItem key={option.id} value={option.id} disabled={option.is_locked}>
                        {option.name}
                        {option.building ? ` · ${option.building}` : ''}
                        {option.gender ? ` · ${option.gender}` : ''}
                        {` · ${option.capacity} beds`}
                        {option.is_locked ? ' · Locked' : ''}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </div>

            {!room ? (
              <p className="text-sm text-muted-foreground">
                Pick a room above, or manage lodging on the{' '}
                <Link href={roomsHref} className="font-medium text-brand-700 underline dark:text-brand-300">
                  rooms page
                </Link>
                .
              </p>
            ) : (
              <>
                <div className="rounded-lg border border-neutral-200/80 bg-neutral-50 p-4 dark:border-white/10 dark:bg-white/[0.03]">
                  <p className="app-overline">
                    Check-in at desk
                  </p>
                  <div className="mt-1 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="break-words text-lg font-bold text-neutral-900 dark:text-neutral-100">{checkInIdentity.name}</p>
                      {checkInIdentity.phone ? (
                        <PhoneLink
                          phone={checkInIdentity.phone}
                          whatsapp={registration.whatsapp}
                          name={checkInIdentity.name}
                          className="text-base font-medium text-neutral-800 dark:text-neutral-200"
                        />
                      ) : null}
                    </div>
                    <QuickContactButtons phone={checkInIdentity.phone} whatsapp={registration.whatsapp} name={checkInIdentity.name} />
                  </div>
                  {checkInIdentity.code ? (
                    <p className="mt-2 font-mono text-xl font-bold tracking-wide text-brand-900 dark:text-brand-200">
                      {checkInIdentity.code}
                    </p>
                  ) : (
                    <p className="mt-2 text-sm text-muted-foreground">No GEM code assigned yet.</p>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">
                    Staff can check in by code, name, or phone.
                  </p>
                </div>

                <div className="rounded-lg border border-brand-200 bg-white p-4 dark:border-brand-400/20 dark:bg-neutral-800/60">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="app-overline text-brand-700 dark:text-brand-300">
                        Your room
                      </p>
                      <p className="mt-1 text-2xl font-bold text-neutral-900 dark:text-neutral-100">{room.name}</p>
                      {room.building ? (
                        <p className="text-sm text-muted-foreground">{room.building}</p>
                      ) : null}
                    </div>
                    <Button variant="outline" size="sm" className="min-h-11 sm:min-h-9" asChild>
                      <Link href={roomsHref}>Manage rooms</Link>
                    </Button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {room.gender ? <Badge variant="outline">{room.gender}</Badge> : null}
                    <Badge variant="secondary">
                      {occupants.length}/{room.capacity} in room
                    </Badge>
                  </div>
                  {room.notes ? (
                    <p className="mt-3 text-sm text-muted-foreground">{room.notes}</p>
                  ) : null}
                </div>

                {canManageLeader && occupants.length > 0 ? (
                  <div className="space-y-2">
                    <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">Room leader</p>
                    <Select
                      value={leaderSelectValue}
                      disabled={savingLeader}
                      onValueChange={(v) => void handleLeaderChange(v)}
                    >
                      <SelectTrigger className="min-h-11 sm:min-h-10">
                        <SelectValue placeholder="Choose room leader…" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="__none__">No leader assigned</SelectItem>
                        {occupants.map((occ) => (
                          <SelectItem key={occ.id} value={occ.id}>
                            {campRegistrationDisplayName(occ)}
                            {occ.id === registration.id ? ' (this camper)' : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                ) : null}

                <div className="space-y-2">
                  <p className="flex items-center gap-2 text-sm font-medium text-neutral-800 dark:text-neutral-200">
                    <Users className="h-4 w-4" />
                    Roommates ({occupants.length})
                  </p>
                  {occupants.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No one else in this room yet.</p>
                  ) : (
                    <ul className="space-y-2">
                      {occupants.map((occ) => {
                        const isLeader = occ.id === leaderId
                        const isSelf = occ.id === registration.id
                        return (
                          <li
                            key={occ.id}
                            className="flex min-h-11 items-center justify-between gap-2 rounded-md border border-neutral-200/80 bg-neutral-50 px-3 py-2 text-sm dark:border-white/10 dark:bg-white/[0.03]"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium">
                                {campRegistrationDisplayName(occ)}
                                {isSelf ? ' (this camper)' : ''}
                              </p>
                              <p className="text-xs text-muted-foreground">{occ.role}</p>
                            </div>
                            {isLeader ? (
                              <Badge className="shrink-0 gap-1">
                                Leader
                              </Badge>
                            ) : null}
                            {!isSelf ? (
                              <QuickContactButtons
                                phone={occ.phone}
                                whatsapp={occ.whatsapp}
                                name={campRegistrationDisplayName(occ)}
                              />
                            ) : null}
                          </li>
                        )
                      })}
                    </ul>
                  )}
                </div>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <Button
                    type="button"
                    variant="outline"
                    className="min-h-11 flex-1 cursor-pointer"
                    onClick={() => void copyRoomDetails()}
                  >
                    <Copy className="mr-2 h-4 w-4" aria-hidden />
                    Copy room details
                  </Button>
                  <Button
                    type="button"
                    className="min-h-11 flex-1 cursor-pointer"
                    disabled={sendingSms || !registration.phone?.trim()}
                    onClick={() => void sendRoomSms()}
                    aria-label="Review room allocation SMS"
                  >
                    <MessageSquare className="mr-2 h-4 w-4" aria-hidden />
                    Review & SMS room
                  </Button>
                </div>

              </>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
