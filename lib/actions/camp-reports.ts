'use server'

import { headers } from 'next/headers'
import { guard, asSystem } from '@/lib/auth/action-guard'
import { hasPermission } from '@/lib/auth/roles'
import { clientIp, maskPhone } from '@/lib/activity/describe'
import { logActivity } from '@/lib/activity/log'
import {
  campReportPath,
  campReportSms,
  parseCampCalendarYear,
  validateCampReport,
  type CampReport,
  type CampReportInput,
  type CampReportStatus,
  type CampReportType,
} from '@/lib/camp/reports'
import { createRateLimiter } from '@/lib/events/rate-limit'
import { siteOrigin } from '@/lib/site-url'
import { isValidSmsPhone, normalizeSmsPhone } from '@/lib/comms/sms-client'
import { isOptedOut, loadSmsOptOutSet, OPTED_OUT_REASON } from '@/lib/comms/opt-out'
import { fetchCampYearByYearFromConvex } from '@/lib/convex/camp-bridge'
import { listCampReportsFromConvex, setCampReportStatusInConvex, submitCampReportInConvex } from '@/lib/convex/camp-reports-bridge'
import { sendCampBulkSmsAction } from '@/lib/actions/camp'

const submissions = createRateLimiter({ limit: 60, windowMs: 60_000 })

export async function submitCampReport(
  year: number,
  requestId: string,
  report: CampReportInput
): Promise<{ error: string | null }> {
  return asSystem(async () => {
    if (parseCampCalendarYear(year) !== year) return { error: 'Choose a valid camp year.' }
    const validated = validateCampReport(report)
    if (!validated.data) return { error: validated.error }
    const requestHeaders = await headers()
    const ip = clientIp(requestHeaders.get('x-forwarded-for'), requestHeaders.get('x-real-ip'))
    if (!submissions.allow(ip ?? 'unknown')) {
      return { error: 'Too many reports submitted from this connection. Wait a minute and try again.' }
    }
    try {
      const { data, error } = await submitCampReportInConvex(year, requestId, validated.data)
      if (!data) return { error: error ?? 'Could not submit the report.' }
      if (data.created) {
        await logActivity({
          category: 'camp',
          action: 'camp.report_submit',
          summary: `Received a camp report for ${year}`,
          actor: null,
          target: { type: 'camp_report', id: data.id },
        })
      }
      return { error: null }
    } catch {
      return { error: 'Could not submit the report. Try again in a moment.' }
    }
  })
}

export async function listCampReports(args: {
  year: number
  status?: CampReportStatus
  type?: CampReportType
  cursor: string | null
}): Promise<{ data: { rows: CampReport[]; cursor: string | null } | null; error: string | null }> {
  await guard('camp.manage')
  try {
    return { data: await listCampReportsFromConvex(args), error: null }
  } catch {
    return { data: null, error: 'Could not load the reports.' }
  }
}

export async function setCampReportStatus(
  year: number,
  id: string,
  status: CampReportStatus
): Promise<{ error: string | null }> {
  const user = await guard('camp.manage')
  try {
    const { changed } = await setCampReportStatusInConvex(year, id, status)
    if (changed) {
      await logActivity({
        category: 'camp',
        action: status === 'resolved' ? 'camp.report_resolve' : 'camp.report_reopen',
        summary: status === 'resolved' ? 'Resolved a camp report' : 'Reopened a camp report',
        actor: user ? { id: user.id, name: user.full_name } : undefined,
        target: { type: 'camp_report', id },
      })
    }
    return { error: null }
  } catch {
    return { error: 'Could not update the report. Refresh and try again.' }
  }
}

export async function sendCampReportLinkSms(year: number, phone: string): Promise<{ error: string | null }> {
  const user = await guard('camp.manage')
  if (!user || !hasPermission(user.role, 'sms.send', user.permissions)) {
    return { error: 'You need permission to send SMS.' }
  }
  if (!isValidSmsPhone(phone)) return { error: 'Enter a valid Ghana mobile number.' }
  try {
    const campYear = await fetchCampYearByYearFromConvex(year)
    if (!campYear) return { error: 'This camp year is unavailable.' }
    const normalized = normalizeSmsPhone(phone)
    if (isOptedOut(await loadSmsOptOutSet(), normalized)) return { error: OPTED_OUT_REASON }

    const url = new URL(campReportPath(year), siteOrigin()).href
    const result = await sendCampBulkSmsAction({
      camp_year_id: campYear.id,
      camp_year: year,
      sender_id: user.id,
      message_template: campReportSms(year, url),
      recipients: [{ id: 'report-link', full_name: maskPhone(normalized), phone: normalized, invite_only: true }],
      filter_criteria: { purpose: 'camp_report_link' },
    })
    if (result.error || !result.data) return { error: result.error ?? 'Could not send the SMS.' }
    return { error: result.data.success_count === 1 ? null : result.data.errors[0] ?? 'Could not send the SMS.' }
  } catch {
    return { error: 'Could not send the SMS. Try again in a moment.' }
  }
}
