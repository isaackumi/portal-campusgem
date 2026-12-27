/** End a calling session after inactivity or when it reaches its maximum duration. */
export const CALL_SESSION_IDLE_MS = 30 * 60_000
export const CALL_SESSION_MAX_MS = 4 * 60 * 60_000
export const CALL_SESSION_PRESENCE_MS = 90_000

export type CallSessionStatus = 'live' | 'ended'
export type CallSessionEndReason = 'manual' | 'inactivity' | 'time_limit'
type SessionTimes = { started_at: number; last_activity_at?: number }
type SessionState = SessionTimes & { status: CallSessionStatus }

export function callSessionDeadline(session: SessionTimes): { at: number; reason: Exclude<CallSessionEndReason, 'manual'> } {
  const hardLimit = session.started_at + CALL_SESSION_MAX_MS
  const idleLimit = (session.last_activity_at ?? session.started_at) + CALL_SESSION_IDLE_MS
  return idleLimit < hardLimit
    ? { at: idleLimit, reason: 'inactivity' }
    : { at: hardLimit, reason: 'time_limit' }
}

export function isLiveSession(session: SessionState | null | undefined, now: number): boolean {
  return session?.status === 'live' && now < callSessionDeadline(session).at
}

export function sessionChangeError(session: SessionState | null | undefined, now: number): string | null {
  if (!session) return 'That calling session no longer exists.'
  return isLiveSession(session, now) ? null : 'This calling session has ended. Open a new session to continue.'
}
