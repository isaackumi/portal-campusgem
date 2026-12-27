import { NextRequest, NextResponse } from 'next/server'
import { guard } from '@/lib/auth/action-guard'
import { mapRawCampActivity, sortCampActivities } from '@/lib/camp/activity-display'
import {
  fetchActiveCampYearFromConvex,
  fetchCampActivitiesFromConvex,
  fetchCampCheckInAttendanceFromConvex,
  fetchRegistrationsFromConvex,
} from '@/lib/convex/camp-bridge'
import type { CampActivity } from '@/lib/types'

const headers = { 'Cache-Control': 'private, no-store' }

export async function GET(request: NextRequest) {
  try {
    await guard('camp.manage')
  } catch (error) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Sign in required.' },
      { status: 401, headers }
    )
  }

  try {
    const { searchParams } = request.nextUrl
    const yearId = searchParams.get('year')
    if (yearId) {
      const activityId = searchParams.get('session') || undefined
      const data = await fetchCampCheckInAttendanceFromConvex(yearId, activityId)
      return NextResponse.json(data, { headers })
    }

    const campYear = await fetchActiveCampYearFromConvex()
    if (!campYear) {
      return NextResponse.json({ campYear: null, registrations: [], activities: [] }, { headers })
    }

    const [registrations, documents] = await Promise.all([
      fetchRegistrationsFromConvex(campYear.id),
      fetchCampActivitiesFromConvex(campYear.id),
    ])
    const activities = sortCampActivities(
      documents
        .map((doc) => mapRawCampActivity(doc as Record<string, unknown>))
        .filter((activity): activity is CampActivity => activity != null)
    )
    return NextResponse.json({ campYear, registrations, activities }, { headers })
  } catch (error) {
    console.error('Could not load camp check-in data', error)
    return NextResponse.json({ error: 'Could not reach camp check-in data.' }, { status: 503, headers })
  }
}
