import { v } from 'convex/values'
import { query } from './_generated/server'
import { assertServerSecret } from './lib/serverSecret'
import { buildCampCheckInAnalytics, campCheckInPeriod } from '../lib/camp/check-in-analytics'

export const getWithSecret = query({
  args: {
    secret: v.string(),
    yearId: v.id('camp_years'),
    from: v.optional(v.string()),
    to: v.optional(v.string()),
    period: v.optional(v.union(v.literal('dawn'), v.literal('morning'), v.literal('afternoon'), v.literal('evening'), v.literal('custom'))),
    sessionId: v.optional(v.string()),
  },
  handler: async (ctx, { secret, yearId, from, to, period, sessionId }) => {
    assertServerSecret(secret)
    const dateFormat = /^\d{4}-\d{2}-\d{2}$/
    if ((from && !dateFormat.test(from)) || (to && !dateFormat.test(to)) || (from && to && from > to)) {
      throw new Error('Choose a valid date range.')
    }
    const id = String(yearId)
    const [activities, registrations] = await Promise.all([
      ctx.db.query('camp_activities')
        .withIndex('by_camp_year_date', (q) => {
          const year = q.eq('camp_year_id', id)
          const start = from ? year.gte('date', from) : year
          return to ? start.lte('date', to) : start
        })
        .collect(),
      ctx.db.query('camp_registrations').withIndex('by_camp_year', (q) => q.eq('camp_year_id', id)).collect(),
    ])
    const choices = activities
      .filter((activity) => activity.status !== 'cancelled' && (activity.date || (!from && !to)))
      .map((activity) => ({
        id: String(activity._id),
        title: activity.title?.trim() || 'Session',
        date: activity.date ?? '',
        startTime: activity.start_time ?? '',
        status: activity.status ?? 'scheduled',
        period: campCheckInPeriod(activity),
      }))
      .filter((activity) => !period || activity.period === period)
    const sessions = choices.filter((activity) => !sessionId || activity.id === sessionId)
    const attendance = await Promise.all(sessions.map(({ id: activityId }) =>
      ctx.db.query('camp_session_attendances').withIndex('by_activity', (q) => q.eq('activity_id', activityId)).collect()
    ))
    return {
      choices,
      report: buildCampCheckInAnalytics(
        sessions,
        registrations.map((reg) => ({ id: String(reg._id), role: reg.role, status: reg.status })),
        attendance.flat().filter((row) => row.camp_year_id === id)
      ),
    }
  },
})
