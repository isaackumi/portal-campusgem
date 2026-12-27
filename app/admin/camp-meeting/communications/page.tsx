'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { History, MessageSquare } from 'lucide-react'
import { BackgroundJobsTray } from '@/components/background-jobs'
import { CampAdminPageHeader } from '@/components/camp/camp-admin-page-header'
import { CampCommsComposer } from '@/components/camp/communications/camp-comms-composer'
import { CampCommsHistory } from '@/components/camp/communications/camp-comms-history'
import { useAuth } from '@/components/providers'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/loading'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { getAllCampYears } from '@/lib/actions/camp'
import { getCommsProviderStatusAction } from '@/lib/actions/comms'

export default function BulkCommunicationsPage() {
  const [yearId, setYearId] = useState('')
  const [tab, setTab] = useState('compose')
  const { can, user } = useAuth()
  const years = useQuery({
    queryKey: ['camp-comms-years'],
    staleTime: 60_000,
    queryFn: async () => {
      const result = await getAllCampYears()
      if (result.error) throw new Error(result.error)
      return result.data ?? []
    },
  })
  const year = years.data?.find((item) => item.id === yearId) ??
    years.data?.find((item) => item.is_active) ?? years.data?.[0]
  const canSendSms = can('sms.send')
  const smsStatus = useQuery({
    queryKey: ['camp-comms-provider'],
    staleTime: 60_000,
    enabled: Boolean(year && canSendSms),
    queryFn: async () => {
      const result = await getCommsProviderStatusAction()
      if (result.error) throw new Error(result.error)
      return result.data
    },
  })

  return (
    <div className="dashboard-shell min-w-0">
      <CampAdminPageHeader
        title="Bulk Communications"
        campYear={year}
        className="mb-0"
        actions={year && (years.data?.length ?? 0) > 1 ? (
          <Select value={year.id} onValueChange={setYearId}>
            <SelectTrigger aria-label="Camp year" className="sm:w-44">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {years.data?.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  Camp {item.year}{item.is_active ? ' · Active' : ''}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : undefined}
      />
      {years.isPending ? <LoadingSpinner /> : years.isError ? (
        <div className="dashboard-panel space-y-3 p-5 text-sm">
          <p>Camp years couldn’t be loaded.</p>
          <Button variant="outline" onClick={() => void years.refetch()}>Try again</Button>
        </div>
      ) : year ? (
        <Tabs value={tab} onValueChange={setTab} className="min-w-0 space-y-4">
          <TabsList aria-label="Camp communications" className="h-11">
            <TabsTrigger value="compose" className="flex-1 gap-2">
              <MessageSquare className="h-4 w-4" aria-hidden /> Compose
            </TabsTrigger>
            <TabsTrigger value="history" className="flex-1 gap-2">
              <History className="h-4 w-4" aria-hidden /> Message history
            </TabsTrigger>
          </TabsList>
          <TabsContent value="compose" forceMount className="data-[state=inactive]:hidden">
            <CampCommsComposer
              key={year.id}
              year={year}
              canSendSms={canSendSms}
              smsStatus={smsStatus.data ?? null}
              senderId={user?.id}
            />
          </TabsContent>
          <TabsContent value="history">
            <CampCommsHistory
              key={year.id}
              year={year}
              canSendSms={canSendSms}
              smsStatus={smsStatus.data ?? null}
            />
          </TabsContent>
        </Tabs>
      ) : (
        <p className="dashboard-panel p-5 text-sm text-muted-foreground">Create a camp year to start sending messages.</p>
      )}
      <BackgroundJobsTray />
    </div>
  )
}
