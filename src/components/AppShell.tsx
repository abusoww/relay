'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import {
  Archive,
  ArrowUpRight,
  Ban,
  Building2,
  Inbox,
  Lock,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Tooltip } from './Tooltip';
import type { DocFolder } from '@/lib/types';

export type ActiveNavView = 'folder' | 'sla' | 'security';

export interface ClerkProfile {
  name: string;
  role: string;
  email: string;
  initials: string;
}

export const BDU_CLERKS: ClerkProfile[] = [
  {
    name: 'N. Abuşov',
    role: 'Kargüzar · Ümumi Şöbə',
    email: 'n.abusov@bsu.edu.az',
    initials: 'NA',
  },
];

export interface FolderCounts {
  inbox: number;
  sent: number;
  quarantine: number;
  spam: number;
  archive: number;
  urgent: number;
}

export interface AppShellProps {
  activeView: ActiveNavView;
  activeFolder: DocFolder | 'all';
  counts: FolderCounts;
  activeClerk: ClerkProfile;
  isBusy?: boolean;
  reducedMotion?: boolean;
  onOpenUpload: () => void;
  onOpenSettings: () => void;
  onSwitchClerk: (clerk: ClerkProfile) => void;
  onResetSelection?: () => void;
  children: React.ReactNode;
}

/**
 * Unified Relay Swiss Geometric Dispatch Mark (synced identically with app/src/app/icon.svg)
 */
export function RelayBrandEmblem({ size = 30 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="32" height="32" rx="7.5" fill="#235789" />
      <rect x="7.5" y="7.5" width="3.5" height="17" rx="0.75" fill="#FFFFFF" />
      <polygon points="13,7.5 18.25,7.5 25.5,14.75 20.25,14.75" fill="#FFFFFF" />
      <polygon points="20.25,17.25 25.5,17.25 18.25,24.5 13,24.5" fill="#FFFFFF" />
    </svg>
  );
}

const FOLDER_ROUTE_MAP: Record<DocFolder, string> = {
  inbox: '/inbox',
  sent: '/sent',
  quarantine: '/quarantine',
  spam: '/spam',
  archive: '/archive',
};

const NAV_SPRING = { type: 'spring' as const, stiffness: 460, damping: 36, mass: 0.85 };

export function AppShell({
  activeView,
  activeFolder,
  counts,
  activeClerk,
  isBusy = false,
  reducedMotion = false,
  onOpenUpload,
  onOpenSettings,
  onSwitchClerk,
  onResetSelection,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const manualToggleRef = useRef(false);
  const [ssoMenuOpen, setSsoMenuOpen] = useState(false);
  const [sessionLocked, setSessionLocked] = useState(false);
  const ssoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncCollapse = () => {
      if (manualToggleRef.current) return;
      if (window.innerWidth <= 1280) {
        setCollapsed(true);
      } else {
        setCollapsed(false);
      }
    };
    syncCollapse();
    window.addEventListener('resize', syncCollapse);
    return () => window.removeEventListener('resize', syncCollapse);
  }, []);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (ssoRef.current && !ssoRef.current.contains(e.target as Node)) {
        setSsoMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSsoMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const folderItems: Array<{
    id: DocFolder;
    href: string;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string; size?: number; strokeWidth?: number }>;
    badgeTone: 'blue' | 'red' | 'neutral';
  }> = [
    { id: 'inbox', href: FOLDER_ROUTE_MAP.inbox, label: 'Gələnlər', count: counts.inbox, icon: Inbox, badgeTone: 'blue' },
    { id: 'sent', href: FOLDER_ROUTE_MAP.sent, label: 'Göndərilənlər', count: counts.sent, icon: Send, badgeTone: 'neutral' },
    {
      id: 'quarantine',
      href: FOLDER_ROUTE_MAP.quarantine,
      label: 'Karantin',
      count: counts.quarantine,
      icon: ShieldAlert,
      badgeTone: counts.quarantine > 0 ? 'red' : 'neutral',
    },
    { id: 'spam', href: FOLDER_ROUTE_MAP.spam, label: 'Spam / Kənar', count: counts.spam, icon: Ban, badgeTone: 'neutral' },
    { id: 'archive', href: FOLDER_ROUTE_MAP.archive, label: 'Arxiv', count: counts.archive, icon: Archive, badgeTone: 'neutral' },
  ];

  return (
    <MotionConfig reducedMotion={reducedMotion ? 'always' : 'user'}>
      <div className="h-screen w-screen overflow-hidden flex bg-[#F3F4F6] text-[#0F172A] relative">
        {/* Subtle 2px top progress bar only when loading */}
        <AnimatePresence>
          {isBusy && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="fixed top-0 left-0 right-0 h-[2.5px] overflow-hidden bg-slate-200 pointer-events-none z-50"
            >
              <div className="h-full w-1/2 bg-[#235789] relay-top-bar-loading" />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Persistent Left Navigation Sidebar — Architectural neutral surface, solid ink active fills */}
        <aside
          data-testid="relay-sidebar"
          className={`${
            collapsed ? 'w-[64px]' : 'w-[228px]'
          } shrink-0 bg-[#F7F8FA] border-r border-[#D1D5DB] flex flex-col justify-between transition-[width] duration-200 ease-out select-none z-40`}
        >
          <div className="flex flex-col min-h-0 flex-1">
            {/* Aligned h-12 Sidebar Brand Header */}
            <div
              className={`h-12 shrink-0 border-b border-[#D1D5DB] bg-white flex items-center ${
                collapsed ? 'justify-center px-2' : 'justify-between px-3.5'
              }`}
            >
              {collapsed ? (
                <Tooltip content="Ana səhifə (Relay)" side="right">
                  <Link
                    href="/"
                    data-testid="relay-brand-logo"
                    onClick={() => onResetSelection?.()}
                    aria-label="Relay ana səhifə"
                    className="rounded-xl flex items-center justify-center focus:outline-none hover:opacity-95 transition-opacity"
                  >
                    <RelayBrandEmblem size={31} />
                  </Link>
                </Tooltip>
              ) : (
                <>
                  <Link
                    href="/"
                    data-testid="relay-brand-logo"
                    onClick={() => onResetSelection?.()}
                    className="flex items-center gap-2.5 min-w-0 group focus:outline-none"
                  >
                    <motion.span
                      whileHover={{ scale: 1.05 }}
                      whileTap={{ scale: 0.95 }}
                      className="inline-flex shrink-0"
                    >
                      <RelayBrandEmblem size={29} />
                    </motion.span>
                    <div className="min-w-0 leading-none">
                      <span className="font-bold text-[16.5px] tracking-tight text-[#0F172A] block truncate">
                        Relay
                      </span>
                      <span className="text-[10px] font-semibold tracking-wide uppercase text-[#64748B] block mt-0.5">
                        BDU · AzDOC
                      </span>
                    </div>
                  </Link>
                  <Tooltip content="Sol menyunu yığ" side="right">
                    <button
                      type="button"
                      onClick={() => {
                        manualToggleRef.current = true;
                        setCollapsed(true);
                      }}
                      aria-label="Menyunu yığ"
                      className="p-1.5 rounded-lg text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#0F172A] transition-colors shrink-0"
                    >
                      <PanelLeftClose size={15} strokeWidth={1.85} />
                    </button>
                  </Tooltip>
                </>
              )}
            </div>

            <div className="p-2.5 flex flex-col gap-1 overflow-y-auto flex-1">
              {collapsed && (
                <Tooltip content="Sol menyunu genişləndir" side="right" className="w-full">
                  <button
                    type="button"
                    onClick={() => {
                      manualToggleRef.current = true;
                      setCollapsed(false);
                    }}
                    aria-label="Menyunu genişləndir"
                    className="w-full h-8 rounded-lg flex items-center justify-center text-[#64748B] hover:bg-[#E2E8F0] hover:text-[#0F172A] transition-colors mb-1"
                  >
                    <PanelLeftOpen size={15} strokeWidth={1.85} />
                  </button>
                </Tooltip>
              )}

              {/* Primary Upload / Scan CTA — Refined Deep BDU Slate-Blue, zero glow */}
              <Tooltip content={collapsed ? 'Yeni sənəd yüklə və ya skan et' : undefined} side="right" className="w-full mb-2">
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.98 }}
                  onClick={onOpenUpload}
                  data-testid="open-upload-btn"
                  className={`w-full h-9 rounded-lg bg-[#235789] hover:bg-[#1B456D] text-white font-semibold text-[13px] flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                    collapsed ? 'px-0' : 'px-3'
                  }`}
                >
                  <Plus size={15} strokeWidth={2.4} />
                  {!collapsed && <span>Yüklə / Skan et</span>}
                </motion.button>
              </Tooltip>

              {/* 5 Clean Folders with Calm Solid Slate-Blue Active Fill */}
              <nav className="flex flex-col gap-0.5" aria-label="Qovluqlar">
                {folderItems.map((item) => {
                  const Icon = item.icon;
                  const isActive = activeView === 'folder' && activeFolder === item.id;
                  return (
                    <Tooltip
                      key={item.id}
                      content={collapsed ? `${item.label} (${item.count})` : undefined}
                      side="right"
                      className="w-full"
                    >
                      <Link
                        href={item.href}
                        prefetch
                        onClick={() => onResetSelection?.()}
                        data-testid={`nav-folder-${item.id}`}
                        className={`w-full relative h-9 rounded-lg flex items-center ${
                          collapsed ? 'justify-center px-0' : 'justify-between px-2.5'
                        } text-[13px] transition-colors whitespace-nowrap ${
                          isActive
                            ? 'text-[#163A5F] font-semibold'
                            : 'text-[#475569] hover:bg-[#ECEFF3] font-medium'
                        }`}
                      >
                        {isActive && (
                          <motion.span
                            layoutId="sidebar-active-nav"
                            transition={NAV_SPRING}
                            className="absolute inset-0 rounded-lg bg-[#E4EBF3]"
                          />
                        )}
                        <span className="relative z-10 flex items-center gap-2.5 min-w-0">
                          <Icon
                            size={15}
                            strokeWidth={isActive ? 2.1 : 1.8}
                            className={isActive ? 'text-[#235789] shrink-0' : 'text-[#64748B] shrink-0'}
                          />
                          {!collapsed && <span className="truncate">{item.label}</span>}
                        </span>
                        {collapsed && item.id === 'quarantine' && item.count > 0 && (
                          <span
                            aria-hidden="true"
                            className="absolute top-1.5 right-2 z-20 h-2 w-2 rounded-full bg-red-600 ring-2 ring-[#F7F8FA]"
                          />
                        )}
                        {!collapsed && (
                          <span
                            className={`relative z-10 text-[11px] font-semibold px-1.5 py-0.5 rounded-md whitespace-nowrap shrink-0 tabular-nums ${
                              item.badgeTone === 'red'
                                ? 'bg-red-100 text-red-700'
                                : isActive
                                  ? 'bg-white text-[#163A5F] shadow-[0_1px_2px_rgba(15,23,42,0.06)]'
                                  : item.badgeTone === 'blue'
                                    ? 'bg-[#E2E8F0] text-[#334155]'
                                    : 'text-[#64748B]'
                            }`}
                          >
                            {item.count}
                          </span>
                        )}
                      </Link>
                    </Tooltip>
                  );
                })}
              </nav>

              {/* Management Section */}
              <div className="mt-4 pt-3 border-t border-[#D1D5DB] flex flex-col gap-0.5">
                {!collapsed && (
                  <div className="px-2.5 pb-1.5 text-[10.5px] font-bold tracking-wider uppercase text-[#64748B]">
                    İDARƏETMƏ
                  </div>
                )}
                <Tooltip content={collapsed ? 'Bölmələr & SLA' : undefined} side="right" className="w-full">
                  <Link
                    href="/departments"
                    prefetch
                    data-testid="nav-sla"
                    className={`w-full relative h-9 rounded-lg flex items-center ${
                      collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                    } text-[13px] transition-colors whitespace-nowrap ${
                      activeView === 'sla' || (activeView === 'folder' && activeFolder === 'all')
                        ? 'text-[#163A5F] font-semibold'
                        : 'text-[#475569] hover:bg-[#ECEFF3] font-medium'
                    }`}
                  >
                    {(activeView === 'sla' || (activeView === 'folder' && activeFolder === 'all')) && (
                      <motion.span
                        layoutId="sidebar-active-nav"
                        transition={NAV_SPRING}
                        className="absolute inset-0 rounded-lg bg-[#E4EBF3]"
                      />
                    )}
                    <Building2
                      size={15}
                      strokeWidth={activeView === 'sla' ? 2.1 : 1.8}
                      className={`relative z-10 shrink-0 ${
                        activeView === 'sla' || (activeView === 'folder' && activeFolder === 'all')
                          ? 'text-[#235789]'
                          : 'text-[#64748B]'
                      }`}
                    />
                    {!collapsed && <span className="relative z-10 truncate">Bölmələr &amp; SLA</span>}
                  </Link>
                </Tooltip>

                <Tooltip content={collapsed ? 'Təhlükəsizlik' : undefined} side="right" className="w-full">
                  <Link
                    href="/security"
                    prefetch
                    data-testid="nav-security"
                    className={`w-full relative h-9 rounded-lg flex items-center ${
                      collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                    } text-[13px] transition-colors whitespace-nowrap ${
                      activeView === 'security'
                        ? 'text-[#163A5F] font-semibold'
                        : 'text-[#475569] hover:bg-[#ECEFF3] font-medium'
                    }`}
                  >
                    {activeView === 'security' && (
                      <motion.span
                        layoutId="sidebar-active-nav"
                        transition={NAV_SPRING}
                        className="absolute inset-0 rounded-lg bg-[#E4EBF3]"
                      />
                    )}
                    <ShieldCheck
                      size={15}
                      strokeWidth={activeView === 'security' ? 2.1 : 1.8}
                      className={`relative z-10 shrink-0 ${
                        activeView === 'security' ? 'text-[#235789]' : 'text-[#64748B]'
                      }`}
                    />
                    {!collapsed && <span className="relative z-10 truncate">Təhlükəsizlik</span>}
                  </Link>
                </Tooltip>

                <Tooltip content={collapsed ? 'AzDOC Sandbox (yeni tab)' : 'Bölmələrin icra kabinetini yeni tabda aç'} side="right" className="w-full">
                  <Link
                    href="/azdoc-sandbox"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="nav-azdoc-sandbox"
                    className={`w-full h-9 rounded-lg flex items-center ${
                      collapsed ? 'justify-center px-0' : 'justify-between px-2.5'
                    } text-[13px] font-medium text-[#475569] hover:bg-[#ECEFF3] transition-colors whitespace-nowrap`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ArrowUpRight size={15} strokeWidth={1.85} className="text-[#64748B] shrink-0" />
                      {!collapsed && <span className="truncate">AzDOC Sandbox</span>}
                    </span>
                  </Link>
                </Tooltip>
              </div>
            </div>
          </div>

          {/* Bottom Settings & Clerk SSO Session Switcher */}
          <div className="p-2.5 border-t border-[#D1D5DB] bg-white/80 flex flex-col gap-1 relative shrink-0" ref={ssoRef}>
            <Tooltip content={collapsed ? 'Ayarlar' : undefined} side="right" className="w-full">
              <button
                type="button"
                data-testid="open-settings-btn"
                onClick={onOpenSettings}
                className={`w-full h-9 rounded-lg flex items-center ${
                  collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                } text-[13px] font-medium text-[#334155] hover:bg-[#E2E8F0]/75 transition-colors whitespace-nowrap`}
              >
                <Settings size={15} strokeWidth={1.85} className="text-[#64748B] shrink-0" />
                {!collapsed && <span>Ayarlar</span>}
              </button>
            </Tooltip>

            <Tooltip content={collapsed ? `${activeClerk.name} — ${activeClerk.role}` : undefined} side="right" className="w-full">
              <button
                type="button"
                data-testid="clerk-sso-trigger"
                onClick={() => setSsoMenuOpen((o) => !o)}
                className={`w-full h-11 rounded-lg flex items-center ${
                  collapsed ? 'justify-center px-0' : 'justify-between px-2'
                } hover:bg-[#E2E8F0]/75 transition-colors text-left`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="h-7 w-7 rounded-full bg-[#E2E8F0] border border-[#CBD5E1] text-[#1E293B] text-[11px] font-bold flex items-center justify-center shrink-0">
                    {activeClerk.initials}
                  </span>
                  {!collapsed && (
                    <div className="min-w-0 leading-tight">
                      <div className="text-[12.5px] font-semibold text-[#0F172A] truncate">
                        {activeClerk.name}
                      </div>
                      <div className="text-[11px] text-[#64748B] truncate">{activeClerk.role}</div>
                    </div>
                  )}
                </div>
              </button>
            </Tooltip>

            <AnimatePresence>
              {ssoMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 8, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.96 }}
                  transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute bottom-14 left-2.5 w-[244px] rounded-xl bg-white border border-[#CBD5E1] shadow-[0_16px_38px_rgba(15,23,42,0.18)] p-2 z-50"
                >
                  <div className="px-2.5 py-2 border-b border-[#E2E8F0]">
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                      <ShieldCheck size={12} />
                      <span>BDU SSO · Aktiv sessiya</span>
                    </div>
                    <div className="mt-2 text-[13px] font-semibold text-[#0F172A] truncate">
                      {activeClerk.name}
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">
                      {activeClerk.role}
                    </div>
                    <div className="mt-1 text-[11.5px] text-[#475569] font-mono truncate">
                      {activeClerk.email}
                    </div>
                  </div>
                  <div className="pt-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSsoMenuOpen(false);
                        setSessionLocked(true);
                      }}
                      className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] font-semibold text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                    >
                      <LogOut size={14} />
                      <span>Sessiyanı kilidlə / Çıxış</span>
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </aside>

        {/* Main Active Content Pane */}
        <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden">{children}</main>

        {/* BDU SSO Lock Overlay */}
        <AnimatePresence>
          {sessionLocked && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              data-modal-open="true"
              role="dialog"
              aria-modal="true"
              aria-label="BDU SSO Sessiyası Kilidlənib"
              className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-md flex items-center justify-center p-4"
            >
              <motion.div
                initial={{ opacity: 0, scale: 0.94, y: 10 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96, y: 6 }}
                transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                className="w-full max-w-sm rounded-2xl bg-white border border-[#CBD5E1] shadow-2xl p-6 text-center"
              >
                <div className="mx-auto h-11 w-11 rounded-xl bg-blue-50 border border-blue-200 text-[#2563EB] flex items-center justify-center mb-3">
                  <Lock size={20} strokeWidth={1.85} />
                </div>
                <h2 className="text-[16px] font-semibold text-[#0F172A]">BDU SSO Sessiyası Kilidlənib</h2>
                <p className="mt-1 text-[13px] text-[#475569]">
                  Davam etmək üçün rəsmi <span className="font-mono text-[#0F172A]">@bsu.edu.az</span> hesabınızla sessiyanı açın.
                </p>
                <div className="mt-4 flex flex-col gap-2">
                  {BDU_CLERKS.map((clerk) => (
                    <button
                      key={clerk.email}
                      type="button"
                      onClick={() => {
                        onSwitchClerk(clerk);
                        setSessionLocked(false);
                      }}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-[#CBD5E1] hover:border-[#2563EB] hover:bg-[#EFF6FF]/60 flex items-center justify-between text-left transition-colors"
                    >
                      <div className="flex items-center gap-2.5">
                        <span className="h-8 w-8 rounded-full bg-[#EFF6FF] border border-[#BFDBFE] text-[#1D4ED8] text-[12px] font-bold flex items-center justify-center">
                          {clerk.initials}
                        </span>
                        <div>
                          <div className="text-[13px] font-semibold text-[#0F172A]">{clerk.name}</div>
                          <div className="text-[11.5px] text-[#64748B] font-mono">{clerk.email}</div>
                        </div>
                      </div>
                      <span className="text-[12px] font-semibold text-[#2563EB]">Daxil ol</span>
                    </button>
                  ))}
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </MotionConfig>
  );
}
