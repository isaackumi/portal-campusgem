import 'server-only'

import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import { requireCampAdminSecret } from './camp-bridge'
import { getConvexHttpClient } from './http-client'
import type { CampReportInput, CampReportStatus, CampReportType } from '@/lib/camp/reports'

export function submitCampReportInConvex(year: number, requestId: string, report: CampReportInput) {
  return getConvexHttpClient().mutation(api.campReports.submitWithSecret, {
    secret: requireCampAdminSecret(),
    year,
    request_id: requestId,
    report,
  })
}

export function listCampReportsFromConvex(args: {
  year: number
  status?: CampReportStatus
  type?: CampReportType
  cursor: string | null
}) {
  return getConvexHttpClient().query(api.campReports.listWithSecret, {
    ...args,
    secret: requireCampAdminSecret(),
  })
}

export function setCampReportStatusInConvex(year: number, id: string, status: CampReportStatus) {
  return getConvexHttpClient().mutation(api.campReports.setStatusWithSecret, {
    secret: requireCampAdminSecret(),
    year,
    id: id as Id<'camp_reports'>,
    status,
  })
}
