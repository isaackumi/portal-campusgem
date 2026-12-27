'use client'

import { useEffect, useState } from 'react'

/** Hide expired live state even if a refresh is delayed or the tab has lost its connection. */
export function useCallDeadline(deadline: number | undefined) {
  const [elapsed, setElapsed] = useState(0)
  useEffect(() => {
    if (!deadline || deadline <= Date.now()) return
    const timer = window.setTimeout(() => setElapsed(deadline), deadline - Date.now())
    return () => window.clearTimeout(timer)
  }, [deadline])
  return Boolean(deadline && deadline > Math.max(elapsed, Date.now()))
}
