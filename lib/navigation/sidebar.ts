import {
  Archive,
  Backpack,
  BarChart3,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  CheckSquare,
  Clipboard,
  Clock3,
  Contact,
  FileText,
  Heart,
  HelpCircle,
  Home,
  Inbox,
  KeyRound,
  Laptop,
  Layers,
  LayoutGrid,
  List,
  MessageSquare,
  PanelsTopLeft,
  Settings,
  Smartphone,
  Star,
  Table2,
  Upload,
  UserCircle,
  Users,
  type LucideIcon,
} from 'lucide-react'
import { canAccessPath, hasPermission, type Permission } from '@/lib/auth/roles'
import type { UserRole } from '@/lib/types'

export type NavIcon = LucideIcon

export type SidebarNavItem = {
  name: string
  href: string
  icon: NavIcon
  roles?: UserRole[]
  permission?: Permission
  description?: string
  /** Live count shown next to the item (see components/sidebar.tsx). */
  badge?: 'inbox-unread'
}

export type SidebarNavSection = {
  title: string
  items: SidebarNavItem[]
}

/** Lean sidebar IA — deep links live on each module dashboard. */
export const sidebarNavigationSections: SidebarNavSection[] = [
  {
    title: 'Main',
    items: [
      { name: 'My GEM', href: '/me', icon: Star, description: 'Your groups, attendance, camp and household' },
      { name: 'Campus outreach', href: '/outreach', icon: MessageSquare, description: 'Students met on campus and their follow-up' },
      { name: 'Dashboard', href: '/dashboard', icon: PanelsTopLeft },
      { name: 'Members', href: '/members', icon: UserCircle },
      { name: 'Groups', href: '/groups', icon: Users },
      // groups.manage or campus.lead (route rule in lib/auth/roles.ts)
      { name: 'Campuses', href: '/campuses', icon: Backpack, description: 'Campus fellowships you lead or manage' },
      { name: 'Recommendations', href: '/recommendations', icon: Heart },
    ],
  },
  {
    title: 'Attendance',
    items: [
      { name: 'Attendance', href: '/attendance', icon: CalendarDays },
      { name: 'QR Scanner', href: '/attendance/scanner', icon: LayoutGrid },
      { name: 'Kiosk', href: '/attendance/kiosk', icon: Laptop },
      { name: 'Self check-in', href: '/attendance/self-check-in', icon: Smartphone, permission: 'attendance.manage' },
      { name: 'Manual check-in', href: '/attendance/manual', icon: CheckSquare },
      { name: 'Analytics', href: '/attendance/analytics', icon: BarChart3 },
    ],
  },
  {
    title: 'Camp meeting',
    items: [
      {
        name: 'Overview',
        href: '/admin/camp-meeting',
        icon: PanelsTopLeft,
        permission: 'camp.manage',
      },
      {
        name: 'Registrations',
        href: '/admin/camp-meeting/registrations',
        icon: UserCircle,
      },
      {
        name: 'Call center',
        href: '/admin/camp-meeting/calls',
        icon: Smartphone,
        permission: 'camp.calls',
        description: 'Confirmation calls, calling sessions and call history',
      },
      {
        name: 'Directory',
        href: '/admin/camp-meeting/directory',
        icon: Clipboard,
        permission: 'camp.manage',
      },
      {
        name: 'Follow-up',
        href: '/admin/camp-meeting/follow-up',
        icon: CheckCircle2,
      },
      {
        name: 'Analytics',
        href: '/admin/camp-meeting/analytics',
        icon: BarChart3,
        permission: 'camp.manage',
      },
      {
        name: 'Check-in hub',
        href: '/admin/camp-meeting/scan',
        icon: LayoutGrid,
      },
      {
        name: 'Rooms',
        href: '/admin/camp-meeting/rooms',
        icon: Home,
        permission: 'camp.manage',
      },
      {
        name: 'Reports',
        href: '/admin/camp-meeting/reports',
        icon: Inbox,
        permission: 'camp.manage',
        description: 'Room issues, lost property and other camp reports',
      },
      {
        name: 'Camp years',
        href: '/admin/camp-meeting/years',
        icon: CalendarDays,
      },
      {
        name: 'Import data',
        href: '/admin/camp-meeting/import',
        icon: Upload,
      },
      {
        name: 'Forms',
        href: '/admin/forms?module=camp_meeting',
        icon: FileText,
        permission: 'forms.manage',
      },
    ],
  },
  {
    title: 'RLC',
    items: [
      {
        name: 'RLC overview',
        href: '/admin/rlc',
        icon: BookOpen,
        permission: 'rlc.view',
      },
      {
        name: 'RLC visitors',
        href: '/admin/rlc/visitors',
        icon: UserCircle,
        permission: 'rlc.view',
        description: 'Redemption Light guest records and follow-up pipeline',
      },
      {
        name: 'Members',
        href: '/admin/rlc/members',
        icon: Users,
        permission: 'rlc.view',
      },
      {
        name: 'Follow-up',
        href: '/admin/rlc/follow-up',
        icon: CheckCircle2,
        permission: 'rlc.manage',
      },
      {
        name: 'Attendance',
        href: '/admin/rlc/attendance',
        icon: CalendarDays,
        permission: 'rlc.view',
      },
      {
        name: 'QR scan (optional)',
        href: '/admin/rlc/scan',
        icon: LayoutGrid,
        permission: 'rlc.manage',
      },
      {
        name: 'Ministry roster',
        href: '/admin/rlc/roster',
        icon: List,
        permission: 'rlc.view',
      },
      {
        name: 'Visitor slips',
        href: '/admin/rlc/visitors/print',
        icon: FileText,
        permission: 'rlc.manage',
      },
      {
        name: 'Analytics',
        href: '/admin/rlc/analytics',
        icon: BarChart3,
        permission: 'rlc.view',
      },
      {
        name: 'Forms',
        href: '/admin/forms?module=rlc',
        icon: FileText,
        permission: 'rlc.view',
      },
    ],
  },
  {
    title: 'Outreach',
    items: [
      {
        name: 'Corporate Gem',
        href: '/admin/corporate-gem',
        icon: Archive,
      },
      {
        name: 'Events',
        href: '/admin/events',
        icon: CalendarDays,
        permission: 'groups.manage',
        description: 'Events with tap-to-RSVP invitations',
      },
      {
        name: 'Forms',
        href: '/admin/forms',
        icon: Clipboard,
        permission: 'forms.manage',
      },
    ],
  },
  {
    title: 'Communications',
    items: [
      {
        name: 'Comms center',
        href: '/admin/communications',
        icon: MessageSquare,
        permission: 'sms.send',
      },
      {
        name: 'Inbox',
        href: '/admin/inbox',
        icon: Inbox,
        permission: 'sms.send',
        description: 'SMS replies from members and registrants',
        badge: 'inbox-unread',
      },
      { name: 'SMS (legacy)', href: '/sms', icon: MessageSquare, permission: 'sms.send' },
      { name: 'Celebrations', href: '/celebrations', icon: Heart, permission: 'celebrations.view' },
      {
        name: 'Camp SMS',
        href: '/admin/camp-meeting/communications',
        icon: MessageSquare,
        permission: 'camp.manage',
        description: 'Text campers and review message history',
      },
    ],
  },
  {
    title: 'Finance',
    items: [
      { name: 'Donations', href: '/financial/donations', icon: Layers },
      { name: 'Payments', href: '/financial/payments', icon: Contact },
      { name: 'Budget', href: '/financial/budget', icon: Clock3 },
      { name: 'Reports', href: '/financial/reports', icon: Table2 },
    ],
  },
  {
    title: 'Administration',
    items: [
      {
        name: 'Admin hub',
        href: '/admin',
        icon: PanelsTopLeft,
        roles: ['admin', 'pastor', 'elder', 'finance_officer'],
      },
      { name: 'Users', href: '/admin/users', icon: UserCircle },
      { name: 'Access & roles', href: '/admin/admins', icon: KeyRound },
      { name: 'Activity', href: '/admin/activity', icon: Clock3, permission: 'users.manage', description: 'Sign-ins and changes across the app' },
      { name: 'Pastoral care', href: '/admin/pastoral-care', icon: Heart, permission: 'members.manage' },
      { name: 'Groups', href: '/admin/groups', icon: Users },
    ],
  },
]

export const sidebarSettingsNavigation: SidebarNavItem[] = [
  { name: 'General', href: '/settings/general', icon: Settings },
  { name: 'Security', href: '/settings/security', icon: KeyRound },
  {
    name: 'Guided tours',
    href: '/help',
    icon: HelpCircle,
    description: 'Step-by-step tours of the app; replay any time',
  },
]

/** Path used for permission checks (strips query/hash). */
export function navHrefPath(href: string): string {
  return href.split('?')[0].split('#')[0]
}

/**
 * Nav visibility follows the same permission map as middleware, so a link is shown
 * exactly when the page would let the user in. Per-user grants (`extra`) count too.
 */
export function canSeeNavItem(
  role: UserRole | undefined,
  item: SidebarNavItem,
  extra?: readonly string[] | null
): boolean {
  if (!role) return false
  if (item.permission && !hasPermission(role, item.permission, extra)) return false
  if (item.roles && !item.roles.includes(role) && !(extra && extra.length > 0)) return false
  return canAccessPath(role, navHrefPath(item.href), extra)
}

export function filterSidebarSections(
  role: UserRole | undefined,
  sections: SidebarNavSection[] = sidebarNavigationSections,
  extra?: readonly string[] | null
): SidebarNavSection[] {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => canSeeNavItem(role, item, extra)),
    }))
    .filter((section) => section.items.length > 0)
}

export function isSidebarItemActive(
  pathname: string,
  href: string,
  searchParams?: URLSearchParams | null
): boolean {
  const base = navHrefPath(href)
  const expected = href.includes('?') ? new URLSearchParams(href.split('?')[1]) : null

  if (base === '/dashboard') {
    return pathname === '/dashboard'
  }

  if (base === '/admin/camp-meeting/follow-up' || base === '/admin/rlc/follow-up') {
    if (pathname !== base) return false
    const wantsMine = expected?.get('mine') === '1'
    const isMine = searchParams?.get('mine') === '1'
    return wantsMine ? isMine : !isMine
  }

  if (base === '/admin/forms') {
    if (pathname !== base) return false
    const wantsModule = expected?.get('module')
    if (!wantsModule) return !searchParams?.get('module')
    return searchParams?.get('module') === wantsModule
  }

  if (expected && expected.size > 0) {
    if (pathname !== base) return false
    let matches = true
    expected.forEach((value, key) => {
      if (searchParams?.get(key) !== value) matches = false
    })
    return matches
  }

  if (pathname === base) return true
  return pathname.startsWith(`${base}/`)
}

/**
 * Several items can match one URL (e.g. /admin/camp-meeting and
 * /admin/camp-meeting/registrations); only the most specific one is active.
 */
export function activeNavHref(
  items: readonly SidebarNavItem[],
  pathname: string,
  searchParams?: URLSearchParams | null
): string | null {
  let best: string | null = null
  for (const item of items) {
    if (!isSidebarItemActive(pathname, item.href, searchParams)) continue
    if (!best || navHrefPath(item.href).length > navHrefPath(best).length) best = item.href
  }
  return best
}
