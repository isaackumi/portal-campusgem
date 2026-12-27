'use client'

import { useState, type FormEvent } from 'react'
import { Copy, ExternalLink, MessageSquare, QrCode } from 'lucide-react'
import { useToast } from '@/hooks/use-toast'
import { useSmsPreview } from '@/components/comms/sms-preview'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { QrSheet } from '@/components/ui/qr-sheet'
import { sendCampReportLinkSms } from '@/lib/actions/camp-reports'
import { campReportSms } from '@/lib/camp/reports'
import { isValidSmsPhone, normalizeSmsPhone } from '@/lib/comms/sms-client'
import { useSingleFlight } from '@/lib/hooks/use-single-flight'

export function ShareCampReportForm({ year, url, canText }: { year: number; url: string; canText: boolean }) {
  const { toast } = useToast()
  const previewSms = useSmsPreview()
  const [qrOpen, setQrOpen] = useState(false)
  const [smsOpen, setSmsOpen] = useState(false)
  const [phone, setPhone] = useState('')
  const [phoneError, setPhoneError] = useState('')
  const { isBusy, run } = useSingleFlight(() => toast({ title: 'Could not send SMS', variant: 'destructive' }))

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      toast({ title: 'Report link copied' })
    } catch {
      toast({ title: 'Could not copy link', description: url, variant: 'destructive' })
    }
  }

  async function text(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!isValidSmsPhone(phone)) {
      setPhoneError('Enter a valid Ghana mobile number.')
      return
    }
    const recipient = normalizeSmsPhone(phone)
    setPhoneError('')
    await run('text', async () => {
      setSmsOpen(false)
      const confirmed = await previewSms({
        title: `Send the Camp ${year} report form`,
        recipients: [{ phone: recipient, message: campReportSms(year, url) }],
      })
      if (!confirmed) {
        setSmsOpen(true)
        return
      }
      const result = await sendCampReportLinkSms(year, recipient)
      if (result.error) {
        setPhoneError(result.error)
        setSmsOpen(true)
        return
      }
      setPhone('')
      toast({ title: 'Report link sent' })
    })
  }

  return (
    <section aria-label="Share report form" className="dashboard-panel flex flex-col gap-3 p-4 lg:flex-row lg:items-center lg:justify-between">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold">Camp {year} report form</h2>
        <a href={url} target="_blank" rel="noreferrer" className="mt-1 inline-flex min-w-0 max-w-full items-center gap-1.5 break-all text-sm text-brand-700 hover:underline dark:text-brand-300">
          {url}<ExternalLink className="h-3.5 w-3.5 shrink-0" aria-hidden />
        </a>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => void copy()} className="min-h-11 gap-2">
          <Copy className="h-4 w-4" aria-hidden /> Copy link
        </Button>
        <Button type="button" variant="outline" onClick={() => setQrOpen(true)} className="min-h-11 gap-2">
          <QrCode className="h-4 w-4" aria-hidden /> Show QR code
        </Button>
        {canText ? (
          <Button type="button" disabled={isBusy} onClick={() => setSmsOpen(true)} className="min-h-11 gap-2">
            <MessageSquare className="h-4 w-4" aria-hidden /> {isBusy ? 'Sending…' : 'Send SMS'}
          </Button>
        ) : null}
      </div>
      <QrSheet open={qrOpen} onOpenChange={setQrOpen} url={url} title={`Camp ${year} report form`} fileName={`camp-${year}-report-qr`} />
      <Dialog open={smsOpen} onOpenChange={setSmsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send report link</DialogTitle>
            <DialogDescription>Enter the mobile number that should receive the Camp {year} report form.</DialogDescription>
          </DialogHeader>
          <form onSubmit={text} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="report-sms-phone">Mobile number</Label>
              <Input
                id="report-sms-phone"
                type="tel"
                autoComplete="tel"
                required
                maxLength={32}
                value={phone}
                onChange={(event) => { setPhone(event.target.value); setPhoneError('') }}
              />
              {phoneError ? <p role="alert" className="text-sm text-destructive">{phoneError}</p> : null}
            </div>
            <DialogFooter>
              <Button type="submit" disabled={isBusy}>Preview SMS</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  )
}
