'use client'

import { Button } from '@/components/ui/button'

const formatCount = new Intl.NumberFormat('en-GH')

export function CheckInAnalyticsPagination({ page, pageSize, total, unit, onPageChange }: {
  page: number
  pageSize: number
  total: number
  unit: string
  onPageChange: (page: number) => void
}) {
  if (total <= pageSize) return null
  const start = page * pageSize + 1
  const end = Math.min((page + 1) * pageSize, total)
  return (
    <div role="group" aria-label={`${unit} pages`} className="mt-3 flex flex-wrap items-center justify-between gap-2">
      <p className="text-sm tabular-nums text-muted-foreground" aria-live="polite">
        {formatCount.format(start)}–{formatCount.format(end)} of {formatCount.format(total)} {unit}
      </p>
      <div className="flex gap-2">
        <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={page === 0} onClick={() => onPageChange(page - 1)}>Previous</Button>
        <Button type="button" variant="outline" size="sm" className="min-h-11" disabled={end === total} onClick={() => onPageChange(page + 1)}>Next</Button>
      </div>
    </div>
  )
}
