import { v } from 'convex/values'
import { mutation, query, type QueryCtx } from './_generated/server'
import { assertServerSecret } from './lib/serverSecret'
import { campReportFields, campReportStatus, campReportType } from './lib/campReportValidators'
import { parseCampCalendarYear, validateCampReport } from '../lib/camp/reports'

function campYearByNumber(ctx: QueryCtx, year: number) {
  return ctx.db.query('camp_years').withIndex('by_year', (q) => q.eq('year', year)).first()
}

export const submitWithSecret = mutation({
  args: {
    secret: v.string(),
    year: v.number(),
    request_id: v.string(),
    report: v.object(campReportFields),
  },
  handler: async (ctx, { secret, year, request_id, report }) => {
    assertServerSecret(secret)
    if (parseCampCalendarYear(year) !== year || !/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(request_id)) {
      return { data: null, error: 'Open the camp report form again and try your submission.' }
    }
    const validated = validateCampReport(report)
    if (!validated.data) return { data: null, error: validated.error }
    const camp = await campYearByNumber(ctx, year)
    if (!camp) return { data: null, error: 'The report form is unavailable for this camp year.' }

    const existing = await ctx.db
      .query('camp_reports')
      .withIndex('by_camp_year_request', (q) => q.eq('camp_year_id', camp._id).eq('request_id', request_id))
      .first()
    if (existing) return { data: { id: existing._id, created: false }, error: null }

    const id = await ctx.db.insert('camp_reports', {
      ...validated.data,
      camp_year_id: camp._id,
      request_id,
      status: 'open',
      submitted_at: Date.now(),
    })
    return { data: { id, created: true }, error: null }
  },
})

export const listWithSecret = query({
  args: {
    secret: v.string(),
    year: v.number(),
    status: v.optional(campReportStatus),
    type: v.optional(campReportType),
    cursor: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { secret, year, status, type, cursor }) => {
    assertServerSecret(secret)
    const camp = await campYearByNumber(ctx, year)
    if (!camp) return { rows: [], cursor: null }
    const base = status
      ? ctx.db.query('camp_reports').withIndex('by_camp_year_status', (q) => q.eq('camp_year_id', camp._id).eq('status', status))
      : ctx.db.query('camp_reports').withIndex('by_camp_year', (q) => q.eq('camp_year_id', camp._id))
    const ordered = base.order('desc')
    const filtered = type ? ordered.filter((q) => q.eq(q.field('type'), type)) : ordered
    const page = await filtered.paginate({ cursor, numItems: 30 })
    return {
      rows: page.page.map(({ _id, _creationTime, camp_year_id, request_id, ...report }) => ({ id: _id, ...report })),
      cursor: page.isDone ? null : page.continueCursor,
    }
  },
})

export const setStatusWithSecret = mutation({
  args: {
    secret: v.string(),
    year: v.number(),
    id: v.id('camp_reports'),
    status: campReportStatus,
  },
  handler: async (ctx, { secret, year, id, status }) => {
    assertServerSecret(secret)
    const [camp, report] = await Promise.all([campYearByNumber(ctx, year), ctx.db.get(id)])
    if (!report || report.camp_year_id !== camp?._id) throw new Error('Report not found for this camp year.')
    if (report.status === status) return { changed: false }
    await ctx.db.patch(id, { status, resolved_at: status === 'resolved' ? Date.now() : undefined })
    return { changed: true }
  },
})
