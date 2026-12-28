'use client'

import type { ReactElement } from 'react'
import { ResponsiveContainer } from 'recharts'
import { cn } from '@/lib/utils'

type ChartContainerProps = {
  children?: ReactElement
  height?: number
  className?: string
  empty?: boolean
  emptyMessage?: string
  minHeight?: number
}

export function ChartContainer({
  children,
  height = 280,
  className,
  empty,
  emptyMessage = 'No data yet',
  minHeight,
}: ChartContainerProps) {
  const chartHeight = Math.max(height, minHeight ?? 0)

  if (empty) {
    return (
      <div
        className={cn(
          'flex min-w-0 items-center justify-center rounded-lg border border-dashed bg-slate-50 text-sm text-muted-foreground',
          className
        )}
        style={{ height: chartHeight }}
      >
        {emptyMessage}
      </div>
    )
  }

  return (
    <ResponsiveContainer width="100%" height={chartHeight} minWidth={0} debounce={80} className={className}>
      {children}
    </ResponsiveContainer>
  )
}
