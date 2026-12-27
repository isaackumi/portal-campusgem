'use client'

import { useEffect, useRef, useState, type FormEvent } from 'react'
import { v4 as uuid } from 'uuid'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { submitCampReport } from '@/lib/actions/camp-reports'
import {
  CAMP_REPORT_DETAILS,
  CAMP_REPORT_LIMITS,
  CAMP_REPORT_TYPES,
  isCampReportType,
  type CampReportInput,
  type CampReportType,
} from '@/lib/camp/reports'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'

export function CampPublicReportForm({ year }: { year: number }) {
  const [type, setType] = useState<CampReportType | ''>('')
  const [error, setError] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const receipt = useRef<HTMLHeadingElement>(null)
  const requestId = useRef<string | null>(null)
  const { isBusy, run } = useSingleFlight(() => setError('Could not send your report. Please try again.'))

  useEffect(() => {
    if (submitted) receipt.current?.focus()
  }, [submitted])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    if (!type) {
      setError('Choose an issue type.')
      return
    }
    const fields = new FormData(event.currentTarget)
    const report: CampReportInput = { type, description: String(fields.get('description') ?? '') }
    for (const key of ['room_number', 'item', 'location', 'reporter_name', 'reporter_phone'] as const) {
      const value = fields.get(key)
      if (typeof value === 'string') report[key] = value
    }
    await run('submit', async () => {
      requestId.current ??= uuid()
      const result = await submitCampReport(year, requestId.current, report)
      if (result.error) setError(result.error)
      else setSubmitted(true)
    })
  }

  if (submitted) {
    return (
      <div className="space-y-4">
        <p className="text-sm font-medium text-muted-foreground">Camp Meeting {year}</p>
        <h1 ref={receipt} tabIndex={-1} className="app-page-title focus:outline-none">Report sent</h1>
        <p className="text-sm text-muted-foreground">The camp team can now review your report.</p>
        <Button variant="outline" className="min-h-11" onClick={() => {
          requestId.current = null
          setType('')
          setSubmitted(false)
        }}>
          Submit another report
        </Button>
      </div>
    )
  }

  return (
    <div>
      <header className="mb-6 space-y-2">
        <p className="text-sm font-medium text-muted-foreground">Camp Meeting {year}</p>
        <h1 className="app-page-title">Report a camp issue</h1>
        <p className="text-sm text-muted-foreground">Tell the camp team about a room problem, a lost or found item, or another concern.</p>
      </header>

      <form onSubmit={submit} onChange={() => { requestId.current = null }} aria-label="Camp report">
        <fieldset disabled={isBusy} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="report-type">Issue type</Label>
            <select
              id="report-type"
              name="type"
              required
              className="flex h-11 w-full rounded-md border border-input bg-background px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:text-sm"
              value={type}
              onChange={(event) => setType(isCampReportType(event.target.value) ? event.target.value : '')}
            >
              <option value="" disabled>Choose an issue type</option>
              {Object.entries(CAMP_REPORT_TYPES).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </div>

          {type ? (
            <div key={type} className="space-y-4">
              {CAMP_REPORT_DETAILS[type].map((field) => (
                <div key={field.key} className="space-y-2">
                  <Label htmlFor={field.key}>{field.label}{field.required ? '' : ' (optional)'}</Label>
                  <Input
                    id={field.key}
                    name={field.key}
                    required={field.required}
                    placeholder={field.placeholder}
                    maxLength={CAMP_REPORT_LIMITS[field.key]}
                    className="h-11 text-base sm:text-sm"
                  />
                </div>
              ))}
            </div>
          ) : null}

          <div className="space-y-2">
            <Label htmlFor="report-description">What happened?</Label>
            <Textarea
              id="report-description"
              name="description"
              required
              rows={4}
              maxLength={CAMP_REPORT_LIMITS.description}
              className="text-base sm:text-sm"
            />
          </div>

          <div className="border-t border-border pt-4">
            <p className="mb-3 text-sm text-muted-foreground">Leave your details if you’d like the camp team to follow up.</p>
            <div className="space-y-4">
              <div className="space-y-2">
                <Label htmlFor="report-name">Your name (optional)</Label>
                <Input id="report-name" name="reporter_name" autoComplete="name" maxLength={CAMP_REPORT_LIMITS.reporter_name} className="h-11 text-base sm:text-sm" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="report-phone">Contact number (optional)</Label>
                <Input id="report-phone" name="reporter_phone" type="tel" autoComplete="tel" maxLength={CAMP_REPORT_LIMITS.reporter_phone} className="h-11 text-base sm:text-sm" />
              </div>
            </div>
          </div>

          {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
          <Button type="submit" className="min-h-11 w-full" disabled={isBusy}>
            {isBusy ? 'Sending…' : 'Send report'}
          </Button>
        </fieldset>
      </form>
    </div>
  )
}
