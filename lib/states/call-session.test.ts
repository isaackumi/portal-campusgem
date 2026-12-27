import { describe, expect, test } from 'bun:test'
import {
  CALL_SESSION_IDLE_MS,
  CALL_SESSION_MAX_MS,
  callSessionDeadline,
  isLiveSession,
  sessionChangeError,
} from '@/convex/lib/states/callSession'

const START = Date.parse('2026-12-27T10:00:00Z')
const live = { status: 'live' as const, started_at: START }

describe('calling session lifetime', () => {
  test('a legacy session without call activity has an idle deadline', () => {
    const deadline = START + CALL_SESSION_IDLE_MS
    expect(callSessionDeadline(live)).toEqual({ at: deadline, reason: 'inactivity' })
    expect(isLiveSession(live, deadline - 1)).toBe(true)
    expect(isLiveSession(live, deadline)).toBe(false)
    expect(sessionChangeError(live, deadline)).toMatch(/ended/)
  })

  test('call activity extends the idle window without moving the maximum', () => {
    const working = { ...live, last_activity_at: START + 20 * 60_000 }
    expect(callSessionDeadline(working)).toEqual({
      at: working.last_activity_at + CALL_SESSION_IDLE_MS,
      reason: 'inactivity',
    })
    const nearLimit = { ...live, last_activity_at: START + CALL_SESSION_MAX_MS - 60_000 }
    expect(callSessionDeadline(nearLimit)).toEqual({ at: START + CALL_SESSION_MAX_MS, reason: 'time_limit' })
    expect(isLiveSession(nearLimit, START + CALL_SESSION_MAX_MS)).toBe(false)
  })

  test('ending early remains final even when the session would still be within its window', () => {
    const ended = { ...live, status: 'ended' as const }
    expect(isLiveSession(ended, START + 1)).toBe(false)
    expect(sessionChangeError(ended, START + 1)).toMatch(/ended/)
  })
})
