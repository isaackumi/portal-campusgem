'use client'

import { useDeferredValue, useState } from 'react'
import type { CampRegistration } from '@/lib/types'
import { campRegistrationDisplayName } from '@/lib/camp/manual-check-in-search'
import { personMatches } from '@/lib/camp/rooms-board'
import { PhoneLink, QuickContactButtons } from '@/components/contact/phone-link'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'

const PAGE_SIZE = 40

export function CampCheckInFollowUp({
  id,
  title,
  description,
  empty,
  unavailable,
  registrations,
}: {
  id: string
  title: string
  description: string
  empty: string
  unavailable?: string
  registrations: CampRegistration[]
}) {
  const [search, setSearch] = useState('')
  const query = useDeferredValue(search)
  const [limit, setLimit] = useState(PAGE_SIZE)
  const results = query ? registrations.filter((reg) => personMatches(reg, query)) : registrations

  return (
    <Card id={id} className="scroll-mt-4">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-start justify-between gap-2 text-base">
          {title}
          {!unavailable ? <Badge variant="secondary">{registrations.length}</Badge> : null}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2">
        {unavailable || registrations.length === 0 ? (
          <p className="py-3 text-sm text-muted-foreground">{unavailable || empty}</p>
        ) : (
          <>
            <Input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value)
                setLimit(PAGE_SIZE)
              }}
              placeholder="Find a camper"
              aria-label={`Search ${title.toLowerCase()}`}
              className="h-10"
            />
            {results.length ? (
              <ul className="max-h-80 divide-y divide-border overflow-y-auto">
                {results.slice(0, limit).map((reg) => {
                  const name = campRegistrationDisplayName(reg)
                  return (
                    <li key={reg.id} className="flex min-h-11 items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{name}</p>
                        <p className="truncate text-xs text-muted-foreground">
                          {reg.role}
                          {reg.phone ? ' · ' : ''}
                          {reg.phone ? <PhoneLink phone={reg.phone} whatsapp={reg.whatsapp} name={name} /> : null}
                        </p>
                      </div>
                      <QuickContactButtons phone={reg.phone} whatsapp={reg.whatsapp} name={name} />
                    </li>
                  )
                })}
                {results.length > limit ? (
                  <li className="pt-2">
                    <Button variant="ghost" size="sm" className="w-full" onClick={() => setLimit(limit + PAGE_SIZE)}>
                      Show {Math.min(results.length - limit, PAGE_SIZE)} more
                    </Button>
                  </li>
                ) : null}
              </ul>
            ) : (
              <p className="py-3 text-sm text-muted-foreground">No matching campers.</p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  )
}
