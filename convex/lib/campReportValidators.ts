import { v } from 'convex/values'

export const campReportType = v.union(
  v.literal('room'),
  v.literal('lost_item'),
  v.literal('found_item'),
  v.literal('facilities'),
  v.literal('other')
)

export const campReportStatus = v.union(v.literal('open'), v.literal('resolved'))

export const campReportFields = {
  type: campReportType,
  room_number: v.optional(v.string()),
  item: v.optional(v.string()),
  location: v.optional(v.string()),
  description: v.string(),
  reporter_name: v.optional(v.string()),
  reporter_phone: v.optional(v.string()),
}
