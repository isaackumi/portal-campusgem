export const DEFAULT_CAMP_REPORT_YEAR = 2026

export const CAMP_REPORT_TYPES = {
  room: 'Room issue',
  lost_item: 'Lost item',
  found_item: 'Found item',
  facilities: 'Facilities issue',
  other: 'Other issue',
} as const

export type CampReportType = keyof typeof CAMP_REPORT_TYPES
export type CampReportStatus = 'open' | 'resolved'
type DetailKey = 'room_number' | 'location' | 'item'
type Detail = { key: DetailKey; label: string; required?: boolean; placeholder?: string }

export const CAMP_REPORT_DETAILS: Record<CampReportType, readonly Detail[]> = {
  room: [
    { key: 'room_number', label: 'Room number', required: true, placeholder: 'e.g. B12' },
    { key: 'location', label: 'Building or block' },
  ],
  lost_item: [
    { key: 'item', label: 'Item name', required: true },
    { key: 'location', label: 'Last known location' },
  ],
  found_item: [
    { key: 'item', label: 'Item name', required: true },
    { key: 'location', label: 'Where you found it', required: true },
  ],
  facilities: [{ key: 'location', label: 'Location', required: true }],
  other: [{ key: 'location', label: 'Location' }],
}

export const CAMP_REPORT_LIMITS = {
  room_number: 60,
  location: 160,
  item: 160,
  description: 2000,
  reporter_name: 120,
  reporter_phone: 32,
} as const

export type CampReportInput = Partial<Record<keyof typeof CAMP_REPORT_LIMITS, string>> & {
  type: CampReportType
  description: string
}

export type CampReport = CampReportInput & {
  id: string
  status: CampReportStatus
  submitted_at: number
  resolved_at?: number
}

export function parseCampCalendarYear(value: string | number | undefined) {
  return /^\d{4}$/.test(String(value)) ? Number(value) : null
}

export function campReportPath(year: number) {
  return `/camp/${year}/report`
}

export function campReportSms(year: number, url: string) {
  return `Report a room issue, lost or found item, or other concern for Camp Meeting ${year} at ${url}`
}

export function isCampReportType(value: unknown): value is CampReportType {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(CAMP_REPORT_TYPES, value)
}

export function validateCampReport(input: CampReportInput): {
  data: CampReportInput | null
  error: string | null
} {
  if (!input || !isCampReportType(input.type)) return { data: null, error: 'Choose an issue type.' }
  const fields = [
    ...CAMP_REPORT_DETAILS[input.type],
    { key: 'description', label: 'Description', required: true },
    { key: 'reporter_name', label: 'Your name' },
    { key: 'reporter_phone', label: 'Contact number' },
  ] as const
  const data: CampReportInput = { type: input.type, description: '' }
  for (const { key, label, ...field } of fields) {
    const raw = input[key]
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value && 'required' in field && field.required) {
      return { data: null, error: `Enter ${label.toLowerCase()}.` }
    }
    if (value.length > CAMP_REPORT_LIMITS[key]) {
      return { data: null, error: `${label} must be ${CAMP_REPORT_LIMITS[key]} characters or fewer.` }
    }
    if (value) data[key] = value
  }
  if (data.reporter_phone && !/^\+?[\d().\s-]+$/.test(data.reporter_phone)) {
    return { data: null, error: 'Enter a valid contact number.' }
  }
  const digits = data.reporter_phone?.replace(/\D/g, '').length
  if (digits !== undefined && (digits < 7 || digits > 15)) {
    return { data: null, error: 'Enter a valid contact number.' }
  }
  return { data, error: null }
}
