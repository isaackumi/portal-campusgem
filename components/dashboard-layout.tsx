'use client'

import { useState, type ReactNode } from 'react'
import { AppHeader } from '@/components/app-header'
import { Sidebar, MobileSidebar } from '@/components/sidebar'
import { MobileTabBar } from '@/components/mobile-tab-bar'
import { cn } from '@/lib/utils'

interface DashboardLayoutProps {
  children: ReactNode
}

/**
 * App shell: sidebar and top bar sit on the neutral canvas; page content lives in a
 * single rounded panel so every screen reads as one surface.
 */
export function DashboardLayout({ children }: DashboardLayoutProps) {
  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <div className="min-h-screen bg-background">
      <div
        className={cn(
          'hidden lg:fixed lg:inset-y-0 lg:z-30 lg:flex lg:flex-col',
          collapsed ? 'lg:w-[72px]' : 'lg:w-[248px]'
        )}
      >
        <Sidebar collapsed={collapsed} />
      </div>

      <MobileSidebar open={mobileOpen} onOpenChange={setMobileOpen} />

      <div
        className={cn(
          'motion-safe:transition-[padding] motion-safe:duration-200 motion-safe:ease-out',
          collapsed ? 'lg:pl-[72px]' : 'lg:pl-[248px]'
        )}
      >
        <AppHeader
          collapsed={collapsed}
          onToggleSidebar={() => setCollapsed((value) => !value)}
        />

        {/* Phones: edge-to-edge content with room for the bottom tab bar. From lg: framed panel. */}
        <main
          data-app-main
          className="pb-[calc(5rem+env(safe-area-inset-bottom))] sm:px-3 sm:pt-3 lg:pb-3"
        >
          <div className="app-content-panel min-h-[calc(100dvh-4rem)] min-w-0 px-4 pb-6 pt-4 max-sm:rounded-none max-sm:border-0 max-sm:bg-transparent sm:px-6 sm:py-6 lg:p-7">
            {children}
          </div>
        </main>
        <MobileTabBar onOpenMenu={() => setMobileOpen(true)} />
      </div>
    </div>
  )
}

export default DashboardLayout
