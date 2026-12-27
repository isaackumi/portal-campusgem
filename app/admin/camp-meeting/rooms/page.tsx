'use client'

import { Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { BarChart3, ChevronDown, Lock, MessageSquare, Plus, RefreshCw, Search, Shuffle, X } from 'lucide-react'
import { getAllCampYears, getCampRoomBoard, sendCampTemplateSmsToRegistrationsAction } from '@/lib/actions/camp'
import { campService } from '@/lib/services/camp-service'
import type { CampRegistration, CampRoom, CampRoomGender, CampYear } from '@/lib/types'
import { displayName, genderLabel, groupRoomsByBuilding, personMatches, roomMatches } from '@/lib/camp/rooms-board'
import { availableRoomBeds, buildRoomsBoard } from '@/lib/camp/room-capacity'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'
import { CampAdminPageHeader } from '@/components/camp/camp-admin-page-header'
import { RoomTile } from '@/components/camp/rooms/room-tile'
import { RoomAllocationOverview, RoomCapacityAnalytics } from '@/components/camp/rooms/room-capacity-panel'
import { AddPeopleDialog, PickRoomDialog } from '@/components/camp/rooms/room-pickers'
import { RoomFormDialog, type RoomDraft } from '@/components/camp/rooms/room-form-dialog'
import { useSmsPreview } from '@/components/comms/sms-preview'
import { confirmCampTemplateSms } from '@/components/camp/camp-sms-preview'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { LoadingSpinner } from '@/components/ui/loading'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useToast } from '@/hooks/use-toast'
import { useAuth } from '@/components/providers'
import { cn } from '@/lib/utils'

type View = 'rooms' | 'people' | 'analytics'
type PeopleScope = 'unassigned' | 'assigned' | 'all'
type RoomFilter = 'all' | 'available' | 'full' | 'locked'
type RoomType = CampRoomGender | 'all'
type PeopleGroup = 'all' | 'Male' | 'Female' | 'unspecified'
type RoomBoard = { rooms: CampRoom[]; registrations: CampRegistration[] }

const EMPTY_YEARS: CampYear[] = []
const EMPTY_BOARD: RoomBoard = { rooms: [], registrations: [] }
const ROOM_TYPES = ['Male', 'Female', 'Mixed'] as const
const SELECT_CLASS = 'h-10 min-w-0 w-full rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3'
const PEOPLE_PAGE_SIZE = 80

function SearchInput({ value, onChange, placeholder }: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  return (
    <div className="relative min-w-0">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
      <Input
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-10 pl-9 pr-9"
      />
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="absolute right-0.5 top-0.5 h-9 w-9 text-muted-foreground"
          aria-label={`Clear ${placeholder.toLowerCase()}`}
          onClick={() => {
            onChange('')
            inputRef.current?.focus()
          }}
        >
          <X className="h-4 w-4" aria-hidden />
        </Button>
      ) : null}
    </div>
  )
}

function RoomBoardMessage({ children }: { children: React.ReactNode }) {
  return <div className="dashboard-panel flex flex-col items-start gap-3 p-5 text-sm text-muted-foreground sm:p-6">{children}</div>
}

function CampRoomsPageContent() {
  const { toast } = useToast()
  const smsPreview = useSmsPreview()
  const { user, can } = useAuth()
  const canManage = can('camp.manage')
  const canText = can('sms.send')
  const router = useRouter()
  const yearIdParam = useSearchParams().get('year')
  const queryClient = useQueryClient()

  const yearsQuery = useQuery({
    queryKey: ['camp-room-years'],
    queryFn: async () => {
      const { data, error } = await getAllCampYears()
      if (!data || error) throw new Error(error ?? 'Could not load camp years.')
      return [...data].sort((a, b) => b.year - a.year)
    },
    staleTime: 60_000,
  })
  const years = yearsQuery.data ?? EMPTY_YEARS
  const activeYear = years.find((year) => year.is_active)
  const campYear = years.find((year) => year.id === yearIdParam) ?? activeYear ?? years[0]
  const yearId = campYear?.id

  const roomsKey = ['camp-room-board', yearId] as const
  const boardQuery = useQuery({
    queryKey: roomsKey,
    enabled: Boolean(yearId),
    queryFn: async () => {
      const { data, error } = await getCampRoomBoard(yearId!)
      if (!data || error) throw new Error(error ?? 'Could not load rooms.')
      return data
    },
    staleTime: 15_000,
    refetchOnWindowFocus: false,
  })
  const { rooms, registrations } = boardQuery.data ?? EMPTY_BOARD
  const { people, assignedIds, roomsById, occupancy, occupantsByRoom, summary } = useMemo(
    () => buildRoomsBoard(rooms, registrations),
    [rooms, registrations]
  )

  const [view, setView] = useState<View>('rooms')
  const [peopleQuery, setPeopleQuery] = useState('')
  const [scope, setScope] = useState<PeopleScope>('unassigned')
  const [peopleSex, setPeopleSex] = useState<PeopleGroup>('all')
  const [peopleLimit, setPeopleLimit] = useState(PEOPLE_PAGE_SIZE)
  const [selected, setSelected] = useState<string[]>([])
  const [roomQuery, setRoomQuery] = useState('')
  const [roomFilter, setRoomFilter] = useState<RoomFilter>('all')
  const [roomType, setRoomType] = useState<RoomType>('all')
  const [buildingFilter, setBuildingFilter] = useState<string | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [editingRoom, setEditingRoom] = useState<CampRoom | null>(null)
  const [pickFor, setPickFor] = useState<string[]>([])
  const [addTo, setAddTo] = useState<string | null>(null)
  const boardRef = useRef<HTMLDivElement>(null)
  const campersRef = useRef<HTMLElement>(null)
  const dialogTrigger = useRef<HTMLElement | null>(null)

  const { busy: roomAction, run: runRoomAction } = useSingleFlight((error) =>
    toast({
      variant: 'destructive',
      title: 'Could not save room changes',
      description: error instanceof Error ? error.message : undefined,
    })
  )
  const { isBusy: texting, run: runRoomText } = useSingleFlight((error) =>
    toast({ variant: 'destructive', title: 'Could not text room details', description: error instanceof Error ? error.message : undefined })
  )

  useEffect(() => {
    setSelected([])
    setPickFor([])
    setAddTo(null)
    setFormOpen(false)
    setEditingRoom(null)
    setBuildingFilter(null)
  }, [yearId])

  const committedPeopleQuery = useDeferredValue(peopleQuery)
  const committedRoomQuery = useDeferredValue(roomQuery)
  const peopleList = useMemo(() => people
    .filter((person) => {
      const assigned = Boolean(person.room_id && roomsById.has(person.room_id))
      if (scope === 'unassigned' && assigned) return false
      if (scope === 'assigned' && !assigned) return false
      if (peopleSex !== 'all' && (person.sex ?? 'unspecified') !== peopleSex) return false
      return personMatches(person, committedPeopleQuery)
    })
    .sort((a, b) => displayName(a).localeCompare(displayName(b))),
  [people, roomsById, scope, peopleSex, committedPeopleQuery])

  const roomGroups = useMemo(() => groupRoomsByBuilding(rooms.filter((room) => {
    if (buildingFilter != null && (room.building?.trim() ?? '') !== buildingFilter) return false
    if (roomType !== 'all' && (room.gender ?? 'Mixed') !== roomType) return false
    const used = occupancy.get(room.id) ?? 0
    if (roomFilter === 'available' && availableRoomBeds(room, used) === 0) return false
    if (roomFilter === 'full' && used < room.capacity) return false
    if (roomFilter === 'locked' && !room.is_locked) return false
    return roomMatches(room, committedRoomQuery)
  })), [rooms, buildingFilter, roomType, roomFilter, occupancy, committedRoomQuery])

  function updateBoard(update: (board: RoomBoard) => RoomBoard) {
    queryClient.setQueryData<RoomBoard>(roomsKey, (current) => current ? update(current) : current)
  }

  async function saveRoomAction(action: string, perform: () => Promise<void>) {
    if (!yearId) return
    await runRoomAction(action, async () => {
      await queryClient.cancelQueries({ queryKey: roomsKey, exact: true })
      await perform()
    })
  }

  async function assign(regIds: string[], roomId: string | null) {
    const ids = new Set(regIds)
    const moving = people.filter((person) => ids.has(person.id) && (person.room_id ?? null) !== roomId)
    if (!moving.length) return
    const currentAssignment = new Map(moving.map((person) => [person.id, person.room_id]))
    const currentRooms = moving.map((person) => person.room_id)
    const lockedRoom = [roomId, ...currentRooms].map((id) => id ? roomsById.get(id) : undefined).find((room) => room?.is_locked)
    if (lockedRoom) {
      toast({ variant: 'destructive', title: 'Room locked', description: `Unlock ${lockedRoom.name} to change assignments.` })
      return
    }

    await saveRoomAction('assign', async () => {
      updateBoard((board) => ({
        ...board,
        registrations: board.registrations.map((person) => currentAssignment.has(person.id)
          ? { ...person, room_id: roomId ?? undefined }
          : person),
      }))
      const failures = new Map<string, string>()
      for (const person of moving) {
        const { error } = await campService.assignRegistrationRoom({ registration_id: person.id, room_id: roomId })
        if (error) failures.set(person.id, error)
      }
      updateBoard((board) => ({
        registrations: board.registrations.map((person) => failures.has(person.id)
          ? { ...person, room_id: currentAssignment.get(person.id) }
          : person),
        rooms: board.rooms.map((room) => room.room_leader_id && currentAssignment.get(room.room_leader_id) === room.id && !failures.has(room.room_leader_id)
          ? { ...room, room_leader_id: undefined }
          : room),
      }))
      setSelected((previous) => previous.filter((id) => !ids.has(id) || failures.has(id)))
      const saved = moving.length - failures.size
      const destination = roomId ? roomsById.get(roomId)?.name : null
      if (failures.size) {
        toast({
          variant: 'destructive',
          title: saved ? `Saved ${saved} of ${moving.length} assignments` : 'Could not change assignments',
          description: failures.values().next().value,
        })
        await queryClient.invalidateQueries({ queryKey: roomsKey, exact: true })
      } else {
        toast({ title: destination ? `${saved} assigned to ${destination}` : `${saved} taken out of their room` })
      }
    })
  }

  async function toggleRoomLock(room: CampRoom) {
    await saveRoomAction('lock', async () => {
      const { data, error } = await campService.updateRoom(room.id, { is_locked: !room.is_locked })
      if (!data || error) throw new Error(error ?? 'Could not change the room lock.')
      updateBoard((board) => ({ ...board, rooms: board.rooms.map((entry) => entry.id === room.id ? data : entry) }))
      toast({ title: `${data.name} ${data.is_locked ? 'locked' : 'unlocked'}` })
    })
  }

  async function setLeader(room: CampRoom, person: CampRegistration | null) {
    await saveRoomAction('leader', async () => {
      const { data, error } = await campService.setRoomLeader({
        room_id: room.id,
        registration_id: person?.id ?? null,
      })
      if (!data || error) throw new Error(error ?? 'Could not change the room leader.')
      updateBoard((board) => ({ ...board, rooms: board.rooms.map((entry) => entry.id === room.id ? data : entry) }))
      toast({ title: person ? `${displayName(person)} leads ${room.name}` : 'Room leader cleared' })
    })
  }

  async function saveRooms(drafts: RoomDraft[]) {
    if (!campYear || drafts.length === 0) return
    await saveRoomAction('save', async () => {
      if (editingRoom) {
        const { error } = await campService.updateRoom(editingRoom.id, drafts[0]!)
        if (error) throw new Error(error)
        toast({ title: `${drafts[0]!.name} saved` })
      } else {
        let made = 0
        let firstError: string | null = null
        for (const draft of drafts) {
          const { error } = await campService.createRoom({ camp_year_id: campYear.id, ...draft })
          if (error) firstError ??= error
          else made++
        }
        if (made === 0 && firstError) throw new Error(firstError)
        toast(firstError
          ? { variant: 'destructive', title: `Added ${made} of ${drafts.length} rooms`, description: firstError }
          : { title: made === 1 ? `${drafts[0]!.name} added` : `${made} rooms added` })
      }
      setFormOpen(false)
      setEditingRoom(null)
      await queryClient.invalidateQueries({ queryKey: roomsKey, exact: true })
    })
  }

  async function deleteRoom(room: CampRoom) {
    const used = occupancy.get(room.id) ?? 0
    const affected = used ? ` This clears ${used} ${used === 1 ? 'assignment' : 'assignments'}.` : ''
    if (!window.confirm(`Delete ${room.name}?${affected}`)) return
    await saveRoomAction('delete', async () => {
      const { data, error } = await campService.deleteRoom(room.id)
      if (!data || error) throw new Error(error ?? 'Could not delete the room.')
      toast({ title: `${room.name} deleted` })
      await queryClient.invalidateQueries({ queryKey: roomsKey, exact: true })
    })
  }

  async function autoAssign() {
    if (!campYear) return
    if (!window.confirm('Fill available rooms for waiting campers? Existing assignments stay in place.')) return
    await saveRoomAction('auto', async () => {
      const { data, error } = await campService.randomAssignRooms({
        camp_year_id: campYear.id,
        respect_gender: true,
        only_unassigned: true,
      })
      if (!data || error) throw new Error(error ?? 'Could not fill rooms.')
      toast({
        title: `${data.assigned} assigned`,
        description: data.skipped > 0 ? `${data.skipped} still need a compatible room.` : undefined,
      })
      await queryClient.invalidateQueries({ queryKey: roomsKey, exact: true })
    })
  }

  async function textRoom(registrationIds: string[], label: string) {
    if (!campYear || !user || !registrationIds.length) return
    await runRoomText('text', async () => {
      const check = await confirmCampTemplateSms(smsPreview, {
        title: `Room details · ${label}`,
        camp_year_id: campYear.id,
        registration_ids: registrationIds,
        template_id: 'room_allocation',
      })
      if (check.error) throw new Error(check.error)
      if (!check.ok) return
      const { data, error } = await sendCampTemplateSmsToRegistrationsAction({
        camp_year_id: campYear.id,
        sender_id: user.id,
        registration_ids: registrationIds,
        template_id: 'room_allocation',
      })
      if (!data || error) throw new Error(error ?? 'Could not send room details.')
      toast({
        title: data.success_count ? `Sent ${data.success_count} room ${data.success_count === 1 ? 'text' : 'texts'}` : 'No room texts sent',
        variant: data.success_count ? 'default' : 'destructive',
        description: data.skipped_count || data.error_count ? `${data.skipped_count} skipped, ${data.error_count} failed` : undefined,
      })
    })
  }

  function showRooms(filter: RoomFilter = 'all', building: string | null = null) {
    setRoomFilter(filter)
    setBuildingFilter(building)
    setRoomQuery('')
    setRoomType('all')
    setView('rooms')
    requestAnimationFrame(() => boardRef.current?.focus())
  }

  function showWaiting() {
    setScope('unassigned')
    setPeopleQuery('')
    setPeopleSex('all')
    setPeopleLimit(PEOPLE_PAGE_SIZE)
    setSelected([])
    setView(window.matchMedia('(min-width: 1024px)').matches ? 'rooms' : 'people')
    requestAnimationFrame(() => campersRef.current?.focus())
  }

  function openRoomForm(room: CampRoom | null = null) {
    rememberDialogTrigger()
    setEditingRoom(room)
    setFormOpen(true)
  }

  function rememberDialogTrigger() {
    dialogTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
  }

  function restoreDialogFocus(event: Event) {
    event.preventDefault()
    const trigger = dialogTrigger.current
    if (trigger?.isConnected && !trigger.hasAttribute('disabled') && trigger.getClientRects().length) {
      trigger.focus()
    } else {
      const fallback = view === 'people' ? campersRef.current : boardRef.current
      fallback?.focus({ preventScroll: true })
    }
  }

  function openRoomPicker(ids: string[]) {
    rememberDialogTrigger()
    setPickFor(ids)
  }

  const roomWritesPending = Boolean(roomAction)
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people])
  const selectedSet = new Set(selected)
  const selectedPeople = selected.flatMap((id) => {
    const person = peopleById.get(id)
    return person ? [person] : []
  })
  const pickedPeople = pickFor.flatMap((id) => {
    const person = peopleById.get(id)
    return person ? [person] : []
  })
  const lockedSelection = selectedPeople.some((person) => person.room_id && roomsById.get(person.room_id)?.is_locked)
  const addToRoom = addTo ? roomsById.get(addTo) ?? null : null
  const visibleRooms = roomGroups.reduce((count, group) => count + group.rooms.length, 0)

  return (
    <div className="mx-auto max-w-[1400px] space-y-4 sm:space-y-5">
      <CampAdminPageHeader title="Rooms" className="mb-0" actions={campYear ? (
        <>
          <Select value={campYear.id} onValueChange={(id) => router.push(`/admin/camp-meeting/rooms?year=${id}`)}>
            <SelectTrigger className="h-10 w-28" aria-label="Camp year"><SelectValue>{campYear.year}</SelectValue></SelectTrigger>
            <SelectContent>
              {years.map((year) => <SelectItem key={year.id} value={year.id}>{year.year}{year.id === activeYear?.id ? ' (current)' : ''}</SelectItem>)}
            </SelectContent>
          </Select>
          {canManage ? (
            <Button className="h-10 gap-1.5" disabled={roomWritesPending || !boardQuery.data} onClick={() => openRoomForm()}>
              <Plus className="h-4 w-4" aria-hidden /> Add rooms
            </Button>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="outline" className="h-10 gap-1.5">More <ChevronDown className="h-4 w-4" aria-hidden /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-60">
              {canManage ? (
                <DropdownMenuItem className="min-h-10 gap-2" disabled={roomWritesPending || summary.compatible === 0} onSelect={() => void autoAssign()}>
                  <Shuffle className="h-4 w-4" aria-hidden /> Fill rooms automatically
                </DropdownMenuItem>
              ) : null}
              {canText ? (
                <DropdownMenuItem className="min-h-10 gap-2" disabled={texting || roomWritesPending || !assignedIds.length} onSelect={() => void textRoom(assignedIds, 'everyone with a room')}>
                  <MessageSquare className="h-4 w-4" aria-hidden /> Text room assignments
                </DropdownMenuItem>
              ) : null}
              {canManage || canText ? <DropdownMenuSeparator /> : null}
              <DropdownMenuItem className="min-h-10 gap-2" disabled={boardQuery.isFetching || roomWritesPending} onSelect={() => void boardQuery.refetch()}>
                <RefreshCw className="h-4 w-4" aria-hidden /> Refresh rooms
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      ) : undefined} />

      {yearsQuery.isPending || (campYear && boardQuery.isPending) ? (
        <div className="flex min-h-52 items-center justify-center" role="status"><LoadingSpinner /></div>
      ) : !campYear ? (
        <RoomBoardMessage>
          <p>{yearsQuery.isError ? 'Could not load camp years.' : 'Set up a camp year to allocate rooms.'}</p>
          {yearsQuery.isError ? <Button variant="outline" onClick={() => void yearsQuery.refetch()}>Retry</Button> : (
            <Button variant="outline" asChild><Link href="/admin/camp-meeting/years">Manage camp years</Link></Button>
          )}
        </RoomBoardMessage>
      ) : !boardQuery.data ? (
        <RoomBoardMessage>
          <p role="alert">Could not load rooms for Camp {campYear.year}.</p>
          <Button variant="outline" onClick={() => void boardQuery.refetch()}>Retry</Button>
        </RoomBoardMessage>
      ) : (
        <>
          {activeYear && campYear.id !== activeYear.id ? (
            <p className="text-sm text-muted-foreground">
              Viewing Camp {campYear.year}.
              <Link href={`/admin/camp-meeting/rooms?year=${activeYear.id}`} className="ml-2 font-medium text-brand-700 underline dark:text-brand-300">Go to Camp {activeYear.year}</Link>
            </p>
          ) : null}
          {boardQuery.isError ? <p role="alert" className="text-sm text-amber-800 dark:text-amber-300">Refresh failed. Showing the last loaded room assignments.</p> : null}

          <RoomAllocationOverview summary={summary} onShowWaiting={showWaiting} onShowAvailable={() => showRooms('available')} />

          <div ref={boardRef} tabIndex={-1} className="space-y-4 scroll-mt-4 focus:outline-none">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-card-edge">
              <div role="group" aria-label="Room page view" className="flex min-w-0 gap-0.5 sm:gap-2">
                {([
                  { key: 'rooms', label: 'Board' },
                  { key: 'people', label: 'Campers' },
                  { key: 'analytics', label: 'Analytics' },
                ] as const).map(({ key, label }) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={view === key}
                    onClick={() => setView(key)}
                    className={cn(
                      'flex min-h-11 items-center gap-1.5 border-b-2 px-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:px-3',
                      (view === key || (view === 'people' && key === 'rooms'))
                        ? 'border-brand-600 text-brand-700 dark:border-brand-400 dark:text-brand-300'
                        : 'border-transparent text-muted-foreground hover:text-foreground',
                      key === 'people' && 'lg:hidden',
                      view === 'people' && key === 'rooms' && 'max-lg:border-transparent max-lg:text-muted-foreground'
                    )}
                  >
                    {key === 'analytics' ? <BarChart3 className="h-4 w-4" aria-hidden /> : null}
                    {label}
                  </button>
                ))}
              </div>
              <p className="pr-1 text-xs text-muted-foreground" role="status">
                {roomWritesPending ? 'Saving changes…' : boardQuery.isFetching ? 'Refreshing…' : `Camp ${campYear.year}`}
              </p>
            </div>

            {view === 'analytics' ? (
              <RoomCapacityAnalytics
                summary={summary}
                onShowBuilding={(building) => showRooms('all', building)}
                onShowLocked={() => showRooms('locked')}
                onShowWaiting={showWaiting}
              />
            ) : null}

            <div className={cn(
              'grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(280px,340px)] xl:gap-5',
              view === 'analytics' && 'hidden'
            )}>
              <section aria-label="Room board" className={cn('min-w-0 space-y-4', view === 'people' && 'hidden lg:block')}>
                <div className="dashboard-panel grid grid-cols-2 gap-2 p-3 sm:grid-cols-3">
                  <div className="col-span-2 sm:col-span-3">
                    <SearchInput value={roomQuery} onChange={setRoomQuery} placeholder="Search rooms or buildings" />
                  </div>
                  <select
                    aria-label="Building"
                    value={buildingFilter === null ? '' : `building:${buildingFilter}`}
                    onChange={(event) => setBuildingFilter(event.target.value ? event.target.value.slice('building:'.length) : null)}
                    className={cn(SELECT_CLASS, 'col-span-2 sm:col-span-1')}
                  >
                    <option value="">All buildings</option>
                    {summary.buildings.map((building) => <option key={building.key} value={`building:${building.key}`}>{building.name}</option>)}
                  </select>
                  <select aria-label="Room status" value={roomFilter} onChange={(event) => setRoomFilter(event.target.value as RoomFilter)} className={SELECT_CLASS}>
                    <option value="all">All statuses</option>
                    <option value="available">Has beds available</option>
                    <option value="full">Full</option>
                    <option value="locked">Locked ({summary.beds.lockedRooms})</option>
                  </select>
                  <select aria-label="Room type" value={roomType} onChange={(event) => setRoomType(event.target.value as RoomType)} className={SELECT_CLASS}>
                    <option value="all">All room types</option>
                    {ROOM_TYPES.map((type) => <option key={type} value={type}>{genderLabel(type)}</option>)}
                  </select>
                </div>

                {rooms.length === 0 ? (
                  <RoomBoardMessage>
                    <p>No rooms have been added for Camp {campYear.year}.</p>
                    {canManage ? <Button variant="outline" disabled={roomWritesPending} onClick={() => openRoomForm()}>Add rooms</Button> : null}
                  </RoomBoardMessage>
                ) : visibleRooms === 0 ? (
                  <RoomBoardMessage>
                    <p>No rooms match these filters.</p>
                    <Button variant="outline" onClick={() => showRooms()}>Clear filters</Button>
                  </RoomBoardMessage>
                ) : roomGroups.map((group) => {
                  const free = group.rooms.reduce((count, room) => count + availableRoomBeds(room, occupancy.get(room.id) ?? 0), 0)
                  return (
                    <div key={group.key} className="space-y-2">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 px-1">
                        <h2 className="app-section-title break-words">{group.building}</h2>
                        <p className="text-xs text-muted-foreground">
                          {group.rooms.length} {group.rooms.length === 1 ? 'room' : 'rooms'} · {free} {free === 1 ? 'bed' : 'beds'} available
                        </p>
                      </div>
                      <div className="grid items-start gap-3 sm:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2">
                        {group.rooms.map((room) => {
                          const occupants = occupantsByRoom.get(room.id) ?? []
                          return (
                            <RoomTile
                              key={room.id}
                              room={room}
                              occupants={occupants}
                              used={occupancy.get(room.id) ?? 0}
                              yearId={campYear.id}
                              busy={roomWritesPending}
                              canManage={canManage}
                              onAddPeople={() => {
                                rememberDialogTrigger()
                                setAddTo(room.id)
                              }}
                              onRemove={(person) => void assign([person.id], null)}
                              onMove={(person) => openRoomPicker([person.id])}
                              onSetLeader={(person) => void setLeader(room, person)}
                              onEdit={() => openRoomForm(room)}
                              onToggleLock={() => void toggleRoomLock(room)}
                              onDelete={() => void deleteRoom(room)}
                              onSms={canText ? () => void textRoom(occupants.map((person) => person.id), room.name) : undefined}
                            />
                          )
                        })}
                      </div>
                    </div>
                  )
                })}
              </section>

              <section
                ref={campersRef}
                tabIndex={-1}
                aria-labelledby="room-campers-heading"
                className={cn(
                  'dashboard-panel flex min-w-0 flex-col scroll-mt-4 overflow-hidden focus-visible:ring-2 focus-visible:ring-ring lg:sticky lg:top-4 lg:max-h-[calc(100dvh-7rem)]',
                  view !== 'people' && 'hidden lg:flex'
                )}
              >
                <div className="space-y-2.5 border-b border-card-edge p-3.5">
                  <h2 id="room-campers-heading" className="app-section-title">Campers</h2>
                  <SearchInput value={peopleQuery} onChange={(value) => {
                    setPeopleQuery(value)
                    setPeopleLimit(PEOPLE_PAGE_SIZE)
                  }} placeholder="Search campers" />
                  <div className="grid grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-2">
                    <select aria-label="Camper assignment status" value={scope} className={SELECT_CLASS} onChange={(event) => {
                      setScope(event.target.value as PeopleScope)
                      setSelected([])
                      setPeopleLimit(PEOPLE_PAGE_SIZE)
                    }}>
                      <option value="unassigned">Waiting ({summary.unassigned})</option>
                      <option value="assigned">Assigned ({summary.assigned})</option>
                      <option value="all">All campers</option>
                    </select>
                    <select aria-label="Camper group" value={peopleSex} className={SELECT_CLASS} onChange={(event) => {
                      setPeopleSex(event.target.value as PeopleGroup)
                      setPeopleLimit(PEOPLE_PAGE_SIZE)
                    }}>
                      <option value="all">All groups</option>
                      <option value="Male">Men</option>
                      <option value="Female">Women</option>
                      <option value="unspecified">Unspecified</option>
                    </select>
                  </div>
                </div>

                {canManage && selectedPeople.length > 0 ? (
                  <div className="space-y-1.5 border-b border-card-edge bg-muted/60 p-3 text-sm">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="mr-auto font-medium">{selectedPeople.length} selected</span>
                      <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={() => setSelected([])}>Clear</Button>
                      <Button type="button" size="sm" className="min-h-9" disabled={roomWritesPending || !rooms.length || lockedSelection} onClick={() => openRoomPicker(selectedPeople.map((person) => person.id))}>
                        Assign room
                      </Button>
                      {selectedPeople.some((person) => person.room_id) ? (
                        <Button type="button" variant="outline" size="sm" className="min-h-9" disabled={roomWritesPending || lockedSelection} onClick={() => void assign(selected, null)}>
                          Take out
                        </Button>
                      ) : null}
                    </div>
                    {lockedSelection ? <p className="text-xs text-muted-foreground">Unlock the selected campers’ rooms before moving them.</p> : null}
                  </div>
                ) : null}

                <ul className="min-h-0 flex-1 divide-y divide-card-edge lg:overflow-y-auto">
                  {peopleList.length === 0 ? (
                    <li className="p-4 text-sm text-muted-foreground">
                      {scope === 'unassigned' && !summary.unassigned && people.length ? 'Everyone has a room.' : 'No campers match these filters.'}
                    </li>
                  ) : peopleList.slice(0, peopleLimit).map((person) => {
                    const room = person.room_id ? roomsById.get(person.room_id) : null
                    const checked = selectedSet.has(person.id)
                    const name = displayName(person)
                    return (
                      <li key={person.id} className={cn('flex min-h-14 items-center gap-2.5 px-3.5 py-2', checked && 'bg-brand-50 dark:bg-brand-400/10')}>
                        {canManage ? (
                          <Checkbox checked={checked} onCheckedChange={(value) =>
                            setSelected((previous) => value ? [...previous, person.id] : previous.filter((id) => id !== person.id))
                          } aria-label={`Select ${name}`} />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium" title={name}>{name}</p>
                          <p className="truncate text-xs text-muted-foreground">
                            {[person.sex, person.address_school_work || person.residence || person.role].filter(Boolean).join(' · ')}
                          </p>
                        </div>
                        {room?.is_locked ? (
                          <Badge variant="warning" className="max-w-[7rem] gap-1" title={`${room.name} is locked`}>
                            <Lock className="h-3 w-3 shrink-0" aria-hidden /><span className="truncate">{room.name}</span>
                          </Badge>
                        ) : canManage ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="min-h-9 max-w-[7rem] shrink-0"
                            disabled={roomWritesPending || rooms.length === 0}
                            onClick={() => openRoomPicker([person.id])}
                            aria-label={room ? `Change room for ${name}` : `Assign a room to ${name}`}
                          >
                            <span className="truncate">{room?.name ?? 'Place'}</span>
                          </Button>
                        ) : <span className="max-w-[7rem] truncate text-xs text-muted-foreground">{room?.name ?? 'Waiting'}</span>}
                      </li>
                    )
                  })}
                  {peopleList.length > peopleLimit ? (
                    <li className="p-2.5">
                      <Button variant="ghost" size="sm" className="min-h-9 w-full" onClick={() => setPeopleLimit((limit) => limit + PEOPLE_PAGE_SIZE)}>
                        Show more campers ({peopleList.length - peopleLimit})
                      </Button>
                    </li>
                  ) : null}
                </ul>
              </section>
            </div>

            <RoomFormDialog
              open={formOpen}
              onOpenChange={(open) => {
                setFormOpen(open)
                if (!open) setEditingRoom(null)
              }}
              editing={editingRoom}
              existingNames={rooms.map((room) => room.name)}
              buildings={summary.buildings.flatMap((building) => building.key ? [building.key] : [])}
              saving={roomAction === 'save'}
              onSave={(drafts) => void saveRooms(drafts)}
              onCloseAutoFocus={restoreDialogFocus}
            />
            <PickRoomDialog
              open={pickedPeople.length > 0}
              onOpenChange={(open) => { if (!open) setPickFor([]) }}
              people={pickedPeople}
              rooms={rooms}
              occupancy={occupancy}
              onCloseAutoFocus={restoreDialogFocus}
              onPick={(roomId) => {
                setPickFor([])
                void assign(pickFor, roomId)
              }}
            />
            <AddPeopleDialog
              open={Boolean(addToRoom)}
              onOpenChange={(open) => { if (!open) setAddTo(null) }}
              room={addToRoom}
              freeBeds={addToRoom ? availableRoomBeds(addToRoom, occupancy.get(addToRoom.id) ?? 0) : 0}
              people={people}
              roomsById={roomsById}
              onCloseAutoFocus={restoreDialogFocus}
              onAdd={(ids) => {
                setAddTo(null)
                if (addTo) void assign(ids, addTo)
              }}
            />
          </div>
        </>
      )}
    </div>
  )
}

export default function CampRoomsPage() {
  return (
    <Suspense fallback={<div className="flex min-h-52 items-center justify-center" role="status"><LoadingSpinner /></div>}>
      <CampRoomsPageContent />
    </Suspense>
  )
}
