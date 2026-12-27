import 'server-only'

import { api } from '@/convex/_generated/api'
import type { Id } from '@/convex/_generated/dataModel'
import type { CampCommsScope } from '@/lib/camp/bulk-comms'
import { convexCommunicationDocToCampCommunication, requireCampAdminSecret } from './camp-bridge'
import { getConvexHttpClient } from './http-client'

export function fetchCampCommsOptions(campYearId: string) {
  return getConvexHttpClient().query(api.campComms.optionsWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: campYearId as Id<'camp_years'>,
  })
}

export function fetchCampCommsRecipients(scope: CampCommsScope, ids?: string[], includeRoommates?: boolean) {
  return getConvexHttpClient().query(api.campComms.recipientsWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: scope.campYearId as Id<'camp_years'>,
    roomId: scope.roomId as Id<'camp_rooms'> | undefined,
    groupId: scope.groupId as Id<'groups'> | undefined,
    sessionId: scope.sessionId as Id<'camp_activities'> | undefined,
    status: scope.status,
    role: scope.role,
    payment: scope.payment,
    registrationType: scope.registrationType,
    ids,
    includeRoommates,
  })
}

export async function fetchCampCommsHistoryRow(campYearId: string, id: string) {
  const doc = await getConvexHttpClient().query(api.campComms.historyRowWithSecret, {
    secret: requireCampAdminSecret(),
    yearId: campYearId,
    id: id as Id<'camp_communications'>,
  })
  return doc ? convexCommunicationDocToCampCommunication(doc) : null
}
