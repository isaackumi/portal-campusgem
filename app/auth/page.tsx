'use client'

import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Image from 'next/image'
import { useSearchParams } from 'next/navigation'
import { ArrowLeft, ArrowRight, UserRound } from 'lucide-react'
import { BrandMark } from '@/components/brand-mark'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { LoadingSpinner } from '@/components/ui/loading'
import { setTestUser, type TestUser } from '@/lib/auth-utils'
import { safeRedirectPath } from '@/lib/auth/roles'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'

type SignInResponse = {
  success?: boolean
  user?: TestUser
  error?: string
  codeRequired?: boolean
  sentTo?: string
  resendInSeconds?: number
  retryAfterSeconds?: number
}

async function requestSignIn(path: string, body: Record<string, string>) {
  const response = await fetch('/api/auth/' + path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  })
  const data: SignInResponse = await response.json().catch(() => ({}))
  return { response, data }
}

function AuthPageContent() {
  const params = useSearchParams()
  const redirectTo = safeRedirectPath(params.get('redirect'))
  const [phoneOrId, setPhoneOrId] = useState('')
  const [challenge, setChallenge] = useState<{ sentTo: string } | null>(null)
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [resendIn, setResendIn] = useState(0)
  const [redirecting, setRedirecting] = useState(false)
  const signedIn = useRef(false)
  const identifierInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const { busy, run } = useSingleFlight<'request' | 'verify'>(() => {
    setError('Could not reach the sign-in service. Check your connection and try again.')
  })

  const identifier = phoneOrId.trim().replace(/\s/g, '')
  const working = Boolean(busy || redirecting)

  useEffect(() => {
    if (!redirecting) return
    const timer = window.setTimeout(() => {
      signedIn.current = false
      setRedirecting(false)
    }, 10_000)
    return () => window.clearTimeout(timer)
  }, [redirecting])

  useEffect(() => {
    if (resendIn <= 0) return
    const timer = window.setTimeout(() => setResendIn((seconds) => seconds - 1), 1000)
    return () => window.clearTimeout(timer)
  }, [resendIn])

  useEffect(() => {
    if (challenge) codeInput.current?.focus()
  }, [challenge, busy])

  const finishSignIn = useCallback((user: TestUser) => {
    signedIn.current = true
    setTestUser(user)
    setRedirecting(true)
    window.location.replace(redirectTo)
  }, [redirectTo])

  const verifyCode = useCallback(async (value: string) => {
    if (value.length !== 6 || signedIn.current) return
    await run('verify', async () => {
      setError(null)
      const { response, data } = await requestSignIn('verify-code', { phoneOrId: identifier, code: value })
      if (!response.ok || !data.success || !data.user) {
        setCode('')
        setError(data.error ?? 'That code could not be verified. Try again.')
        return
      }
      finishSignIn(data.user)
    })
  }, [identifier, finishSignIn, run])

  useEffect(() => {
    if (!challenge || !('OTPCredential' in window)) return
    const controller = new AbortController()
    navigator.credentials.get({ otp: { transport: ['sms'] }, signal: controller.signal } as CredentialRequestOptions)
      .then((result) => {
        const otp = (result as { code?: string } | null)?.code
        if (otp && !controller.signal.aborted && !signedIn.current) {
          const digits = otp.replace(/\D/g, '').slice(0, 6)
          setCode(digits)
          void verifyCode(digits)
        }
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [challenge, verifyCode])

  async function requestCode() {
    if (!identifier || signedIn.current) return
    await run('request', async () => {
      setError(null)
      const { response, data } = await requestSignIn('direct-login', { phoneOrId: identifier })
      if (!response.ok) {
        if (response.status === 429 && challenge) setResendIn(data.retryAfterSeconds ?? 30)
        setError(data.error ?? 'Sign-in is unavailable right now. Try again in a moment.')
        return
      }
      if (data.codeRequired) {
        setCode('')
        setResendIn(data.resendInSeconds ?? 45)
        setChallenge({ sentTo: data.sentTo ?? '' })
        return
      }
      if (data.success && data.user) finishSignIn(data.user)
      else setError(data.error ?? 'Check your phone number or membership ID and try again.')
    })
  }

  function changeIdentifier() {
    setCode('')
    setError(null)
    setChallenge(null)
    requestAnimationFrame(() => identifierInput.current?.focus())
  }

  const errorMessage = error ? (
    <p id="signin-error" role="alert" className="text-sm leading-5 text-destructive dark:text-red-300">{error}</p>
  ) : null

  return (
    <main className="mx-auto grid min-h-dvh max-w-[1720px] grid-rows-[auto_auto_1fr] gap-x-8 px-5 pb-8 pt-[max(1rem,env(safe-area-inset-top))] sm:px-8 lg:grid-cols-[minmax(22rem,5fr)_minmax(0,7fr)] lg:grid-rows-[auto_1fr] lg:gap-x-12 lg:p-6">
      <header className="col-start-1 row-start-1 flex h-11 items-center justify-between gap-4 lg:ml-5 lg:mt-3 xl:ml-10">
        <div className="flex min-w-0 items-center gap-3">
          <BrandMark className="rounded-[0.7rem]" />
          <span className="text-sm font-semibold tracking-tight sm:text-base">Campus Gem Ministries</span>
        </div>
        <ThemeToggle className="h-11 w-11 border border-card-edge bg-card lg:mr-1" />
      </header>

      <figure className="relative col-start-1 row-start-2 mb-0 mt-5 h-[clamp(7rem,21vh,12rem)] overflow-hidden rounded-2xl bg-[#302338] lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:mt-0 lg:h-auto lg:min-h-[34rem] lg:rounded-[1.75rem]">
        <Image
          src="/signin-chapel.webp"
          alt=""
          fill
          priority
          sizes="(min-width: 1280px) 55vw, (min-width: 1024px) 51vw, 100vw"
          className="object-cover object-[50%_53%] lg:object-center"
        />
      </figure>

      <section aria-labelledby="signin-title" className="col-start-1 row-start-3 mx-auto flex w-full max-w-[25rem] flex-col justify-center py-8 sm:py-10 lg:row-start-2 lg:py-12">
        {challenge ? (
          <button
            type="button"
            onClick={changeIdentifier}
            disabled={working}
            className="-ml-2 mb-4 inline-flex min-h-10 w-fit items-center gap-2 rounded-md px-2 text-sm font-medium text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden /> Change sign-in details
          </button>
        ) : null}
        <h1 id="signin-title" className="font-display text-[clamp(2.35rem,4.8vw,3.65rem)] font-semibold leading-[1.05] tracking-[-0.052em]">
          {challenge ? 'Check your phone' : 'Sign in'}
        </h1>
        {challenge ? (
          <p className="mt-3 max-w-sm text-[15px] leading-6 text-muted-foreground">
            We texted a six-digit code{challenge.sentTo ? <> to your number ending in <strong className="font-semibold text-foreground">{challenge.sentTo}</strong></> : null}. It expires in 10 minutes.
          </p>
        ) : null}

        <form
          aria-label={challenge ? 'Verify your sign-in code' : 'Sign in to Campus Gem'}
          className="mt-7 space-y-4 sm:mt-8"
          onSubmit={(event) => {
            event.preventDefault()
            if (challenge) void verifyCode(code)
            else void requestCode()
          }}
        >
          {challenge ? (
            <div className="space-y-2">
              <Label htmlFor="signin-code">Sign-in code</Label>
              <Input
                ref={codeInput}
                id="signin-code"
                inputMode="numeric"
                autoComplete="one-time-code"
                pattern="[0-9]*"
                maxLength={6}
                placeholder="••••••"
                value={code}
                onChange={(event) => {
                  const value = event.target.value.replace(/\D/g, '').slice(0, 6)
                  setCode(value)
                  setError(null)
                  if (value.length === 6) void verifyCode(value)
                }}
                className="h-14 rounded-xl bg-card text-center font-mono text-xl tracking-[0.5em] sm:h-14 sm:text-2xl"
                readOnly={working}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? 'signin-error' : undefined}
              />
              {errorMessage}
            </div>
          ) : (
            <div className="space-y-2">
              <Label htmlFor="phone-or-id">Phone number or membership ID</Label>
              <div className="relative">
                <UserRound className="pointer-events-none absolute left-4 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input
                  ref={identifierInput}
                  id="phone-or-id"
                  type="text"
                  placeholder="054 123 4567 or CG-2024-0001"
                  value={phoneOrId}
                  onChange={(event) => { setPhoneOrId(event.target.value); setError(null) }}
                  className="h-14 rounded-xl bg-card pl-11 text-base sm:h-14 sm:text-[15px]"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                  readOnly={working}
                  aria-invalid={Boolean(error)}
                  aria-describedby={error ? 'signin-error' : undefined}
                />
              </div>
              {errorMessage}
            </div>
          )}
          <Button
            type="submit"
            className="h-[3.375rem] w-full justify-between rounded-xl px-4 text-[15px]"
            disabled={working || Boolean(challenge && code.length !== 6)}
          >
            <span>{redirecting ? 'Opening Campus Gem…' : busy === 'verify' ? 'Checking code…' : busy ? 'Signing in…' : challenge ? 'Sign in' : 'Continue'}</span>
            {working ? <LoadingSpinner size="sm" /> : <ArrowRight className="h-[18px] w-[18px]" aria-hidden />}
          </Button>
        </form>

        {challenge ? (
          <Button
            type="button"
            variant="ghost"
            className="mt-4 min-h-11 w-fit self-center"
            onClick={() => void requestCode()}
            disabled={working || resendIn > 0}
          >
            {resendIn > 0 ? 'Resend in ' + resendIn + 's' : 'Resend code'}
          </Button>
        ) : (
          <p className="mt-6 border-t border-card-edge pt-4 text-[13px] leading-5 text-muted-foreground">
            Need access? Contact your church administrator.
          </p>
        )}
      </section>
    </main>
  )
}

export default function AuthPage() {
  return (
    <Suspense fallback={<div className="grid min-h-dvh place-items-center"><LoadingSpinner /></div>}>
      <AuthPageContent />
    </Suspense>
  )
}
