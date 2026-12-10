"use client";

import { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Layers,
  Store,
  GraduationCap,
  Download,
  History,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  LogOut,
  Check,
} from 'lucide-react';
import { NotificationBell } from '@/components/notifications/notification-bell';
import { Wordmark } from '@/components/public/wordmark';
import shell from '@/components/staff/staff-shell.module.css';
import { useModalFocus } from '@/lib/ui/use-modal-focus';
import { LiveLeaderboard } from './live-leaderboard';
import { KeepWarmCard } from './keep-warm-card';
import { CardsAdminControl } from './cards-admin-control';
import { BoothManagementCard } from './booth-management-card';
import { AcademicProgramsCard } from './academic-programs-card';
import { DataExportCard } from './data-export-card';
import { AuditTrailCard } from './audit-trail-card';

const SECTIONS = [
  { label: 'Overview', icon: BarChart3 },
  { label: 'Cards', icon: Layers },
  { label: 'Booths', icon: Store },
  { label: 'Programs', icon: GraduationCap },
  { label: 'Exports', icon: Download },
  { label: 'Audit Trail', icon: History },
] as const;

type SectionLabel = (typeof SECTIONS)[number]['label'];

export function AdminWorkspace() {

  const [section, setSection] = useState<SectionLabel>('Overview');
  const [isDesktopCollapsed, setIsDesktopCollapsed] = useState<boolean>(false);
  const [isMobileDrawerOpen, setIsMobileDrawerOpen] = useState<boolean>(false);

  // Restore desktop sidebar collapsed preference from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('itech_admin_sidebar_collapsed');
      if (saved !== null) {
        setIsDesktopCollapsed(saved === 'true');
      }
    } catch {
      // Safe fallback for restricted or SSR environments
    }
  }, []);

  const drawerRef = useRef<HTMLDivElement>(null);
  const activeDrawerItemRef = useRef<HTMLButtonElement>(null);
  useModalFocus(isMobileDrawerOpen, drawerRef, () => setIsMobileDrawerOpen(false), activeDrawerItemRef);

  // Lock page scroll behind the open drawer.
  useEffect(() => {
    if (!isMobileDrawerOpen) return;

    const originalOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = originalOverflow;
    };
  }, [isMobileDrawerOpen]);

  const toggleDesktopCollapse = () => {
    setIsDesktopCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('itech_admin_sidebar_collapsed', String(next));
      } catch {
        // Safe fallback
      }
      return next;
    });
  };

  // Explicit user rule: If 1 to 3 items, top buttons on phone; if 4+ items, it is a side menu
  const isCompactPhoneMenu = SECTIONS.length <= 3;

  return (
    <div className="flex min-h-dvh w-full">
      {/* ========================================================
          TRUE LEFT SIDEBAR (hidden md:flex)
          Fixed directly to the left edge of the viewport, full height.
          Never moves when scrolling.
         ======================================================== */}
      <aside
        aria-label="Desktop Navigation Sidebar"
        className={`hidden md:flex flex-col flex-shrink-0 fixed inset-y-0 left-0 h-dvh bg-(--field-deep) text-(--on-field) transition-[width] duration-200 ease-in-out z-30 ${
          isDesktopCollapsed ? 'w-16' : 'w-60 lg:w-64'
        }`}
      >
        {/* Sidebar header is h-16 (64px) so its rule lines up with the main header's bottom rule. */}
        <div className={`h-16 flex items-center border-b border-(--field) box-border ${
          isDesktopCollapsed ? 'justify-center px-2' : 'justify-between px-3'
        }`}>
          {!isDesktopCollapsed && (
            <div className="flex flex-col min-w-0 pr-2 pt-1">
              <Wordmark className="text-sm text-(--card)" />
              <span className="mt-1 text-xs text-(--on-field)">Admin</span>
            </div>
          )}
          <button
            type="button"
            onClick={toggleDesktopCollapse}
            aria-label={isDesktopCollapsed ? 'Maximize sidebar' : 'Minimize sidebar'}
            title={isDesktopCollapsed ? 'Maximize sidebar' : 'Minimize sidebar'}
            className={`min-h-11 min-w-11 rounded-md flex items-center justify-center text-(--on-field) hover:text-(--card) hover:bg-(--field) transition-colors touch-manipulation select-none active:scale-95 ${
              isDesktopCollapsed ? 'w-full' : 'w-11'
            }`}
          >
            {isDesktopCollapsed ? (
              <PanelLeftOpen className="w-5 h-5" />
            ) : (
              <PanelLeftClose className="w-5 h-5" />
            )}
          </button>
        </div>

        {/* The active section is a paper tab with a spot marker, like the stub tabs on public pages. */}
        <nav aria-label="Administration sections" className="flex-1 overflow-y-auto p-2 space-y-1">
          {SECTIONS.map(({ label, icon: Icon }) => (
            <button
              key={label}
              type="button"
              aria-pressed={section === label}
              onClick={() => setSection(label)}
              title={label}
              className={`relative min-h-11 rounded-md text-sm transition-colors flex items-center touch-manipulation select-none active:scale-[0.98] w-full ${
                isDesktopCollapsed
                  ? 'justify-center p-2.5'
                  : 'justify-start gap-3 px-3 py-2.5'
              } ${
                section === label ? 'bg-(--paper) text-(--ink) font-bold before:absolute before:left-0 before:inset-y-2 before:w-1 before:rounded-full before:bg-(--spot)' : 'text-(--on-field) hover:text-(--card) hover:bg-(--field) font-medium'
              }`}
            >
              <Icon className="w-4 h-4 flex-shrink-0" />
              <span className={isDesktopCollapsed ? 'sr-only' : 'truncate'}>{label}</span>
            </button>
          ))}
        </nav>
      </aside>

      {/* ========================================================
          RIGHT COLUMN: TOP HEADER & WORKSPACE CONTENT
         ======================================================== */}
      <div
        className={`flex-1 min-w-0 flex flex-col transition-[padding] duration-200 ease-in-out ${
          isDesktopCollapsed ? 'md:pl-16' : 'md:pl-60 lg:pl-64'
        }`}
      >
        {/* Top header: the same field band as the other portals, h-16 like the sidebar header. */}
        <header className="min-h-16 sticky top-0 z-20 flex items-center justify-between bg-(--field) text-(--card) px-4 sm:px-6 pt-[env(safe-area-inset-top)] box-border">
          <div className="flex items-center gap-3 min-w-0">
            {/* On mobile: Menu button to slide in the side menu drawer */}
            <button
              type="button"
              onClick={() => setIsMobileDrawerOpen(true)}
              aria-label="Open side menu drawer"
              className={`${shell.fieldButton} ${shell.phoneOnly}`}
            >
              <Menu aria-hidden="true" />
            </button>

            <div className="flex items-center gap-3 min-w-0">
              <h1 className="font-(family-name:--font-display) text-xl sm:text-2xl font-extrabold truncate">
                {section}
              </h1>

            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <NotificationBell tone="field" />
            <form action="/api/auth/logout" method="POST">
              <button type="submit" aria-label="Log out" className={shell.fieldButton}>
                <LogOut aria-hidden="true" />
                <span className={shell.fieldButtonLabel}>Log out</span>
              </button>
            </form>
          </div>
        </header>

        {/* Mobile Conditional Nav (Only if 1 to 3 items) */}
        {isCompactPhoneMenu && (
          <nav aria-label="Administration sections" className="grid grid-cols-3 gap-2 p-3 border-b border-neutral-200 bg-white md:hidden">
            {SECTIONS.map(({ label, icon: Icon }) => (
              <button
                key={label}
                type="button"
                aria-pressed={section === label}
                onClick={() => setSection(label)}
                className={`min-h-11 rounded-md px-3 py-2 text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 touch-manipulation select-none active:scale-[0.98] ${
                  section === label
                    ? 'bg-neutral-900 text-white font-bold'
                    : 'text-neutral-700 hover:bg-neutral-100'
                }`}
              >
                <Icon className="w-4 h-4 flex-shrink-0" />
                <span>{label}</span>
              </button>
            ))}
          </nav>
        )}

        {/* Main Content Area */}
        <main className="flex-1 p-4 lg:p-6 w-full max-w-7xl mx-auto space-y-6">
          <section aria-label={section}>
            {section === 'Overview' && (
              <div className="space-y-6">
                <LiveLeaderboard />
                <KeepWarmCard />
              </div>
            )}
            {section === 'Cards' && <CardsAdminControl />}
            {section === 'Booths' && <BoothManagementCard />}
            {section === 'Programs' && <AcademicProgramsCard />}
            {section === 'Exports' && <DataExportCard />}
            {section === 'Audit Trail' && <AuditTrailCard />}
          </section>
        </main>
      </div>

      {/* ========================================================
          MOBILE SIDE MENU DRAWER (Only when 4+ items)
          Slide-out from the left edge flush with screen boundary
         ======================================================== */}
      {isMobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex md:hidden">
          {/* Backdrop Overlay */}
          <div
            className="fixed inset-0 bg-black/65 transition-opacity"
            onClick={() => setIsMobileDrawerOpen(false)}
            aria-hidden="true"
          />

          {/* Side Menu Drawer Container */}
          <div
            ref={drawerRef}
            role="dialog"
            aria-modal="true"
            aria-label="Admin sections"
            className="relative z-50 w-72 max-w-[85vw] bg-(--field-deep) text-(--on-field) flex flex-col h-dvh pt-[env(safe-area-inset-top)] pb-[max(0.75rem,env(safe-area-inset-bottom))] animate-in slide-in-from-left duration-200"
          >
            {/* Drawer Header: h-16 aligned */}
            <div className="h-16 flex items-center justify-between px-4 border-b border-(--field) box-border">
              <h2 className="pt-1">
                <Wordmark className="text-sm text-(--card)" />
                <span className="sr-only"> admin menu</span>
              </h2>

              <button
                type="button"
                onClick={() => setIsMobileDrawerOpen(false)}
                aria-label="Minimize and close side menu"
                className="min-h-11 min-w-11 rounded-md flex items-center justify-center text-(--on-field) hover:text-(--card) hover:bg-(--field) transition-colors touch-manipulation select-none active:scale-95"
              >
                <PanelLeftClose className="w-5 h-5" />
              </button>
            </div>

            {/* Same paper-tab active state as the desktop sidebar. */}
            <nav aria-label="Administration sections" className="flex-1 overflow-y-auto p-3 space-y-1.5">
              {SECTIONS.map(({ label, icon: Icon }) => (
                <button
                  key={label}
                  ref={section === label ? activeDrawerItemRef : undefined}
                  type="button"
                  aria-pressed={section === label}
                  onClick={() => {
                    setSection(label);
                    setIsMobileDrawerOpen(false);
                  }}
                  className={`relative min-h-12 w-full px-4 py-3 rounded-md text-base flex items-center justify-between transition-colors touch-manipulation select-none active:scale-[0.98] ${
                    section === label ? 'bg-(--paper) text-(--ink) font-bold before:absolute before:left-0 before:inset-y-2 before:w-1 before:rounded-full before:bg-(--spot)' : 'text-(--on-field) hover:text-(--card) hover:bg-(--field) font-medium'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <Icon className="w-5 h-5 flex-shrink-0" />
                    <span>{label}</span>
                  </div>
                  {section === label && <Check className="w-4 h-4 flex-shrink-0" aria-hidden="true" />}
                </button>
              ))}
            </nav>
          </div>
        </div>
      )}
    </div>
  );
}
