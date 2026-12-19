'use client';

import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  ChevronsUpDown,
  GitFork,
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
  {
    name: 'A. Məmmədova',
    role: 'Baş mütəxəssis · Ümumi Şöbə',
    email: 'a.memmedova@bsu.edu.az',
    initials: 'AM',
  },
];

export interface AppShellProps {
  activeView: ActiveNavView;
  activeFolder: DocFolder | 'all';
  counts: { inbox: number; sent: number; quarantine: number; spam: number; urgent: number };
  activeClerk: ClerkProfile;
  systemHealthText?: string;
  isBusy?: boolean;
  onSelectFolder: (folder: DocFolder) => void;
  onSelectView: (view: ActiveNavView) => void;
  onOpenUpload: () => void;
  onOpenSettings: () => void;
  onSwitchClerk: (clerk: ClerkProfile) => void;
  children: React.ReactNode;
}

export function AppShell({
  activeView,
  activeFolder,
  counts,
  activeClerk,
  systemHealthText = '4/4 sistem hazırdır',
  isBusy = false,
  onSelectFolder,
  onSelectView,
  onOpenUpload,
  onOpenSettings,
  onSwitchClerk,
  children,
}: AppShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [ssoMenuOpen, setSsoMenuOpen] = useState(false);
  const [sessionLocked, setSessionLocked] = useState(false);
  const ssoRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const syncCollapse = () => {
      if (window.innerWidth <= 1360) {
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
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, []);

  const folderItems: Array<{
    id: DocFolder;
    label: string;
    count: number;
    icon: React.ComponentType<{ className?: string; size?: number; strokeWidth?: number }>;
    badgeTone: 'blue' | 'red' | 'neutral';
  }> = [
    { id: 'inbox', label: 'Gələnlər', count: counts.inbox, icon: Inbox, badgeTone: 'blue' },
    { id: 'sent', label: 'Göndərilənlər', count: counts.sent, icon: Send, badgeTone: 'neutral' },
    {
      id: 'quarantine',
      label: 'Karantin',
      count: counts.quarantine,
      icon: ShieldAlert,
      badgeTone: counts.quarantine > 0 ? 'red' : 'neutral',
    },
    { id: 'spam', label: 'Spam / Kənar', count: counts.spam, icon: Ban, badgeTone: 'neutral' },
  ];

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[#F5F6F8] text-[#111827]">
      {/* Unified 48px Enterprise Top Bar */}
      <header className="h-12 shrink-0 bg-white border-b border-[#E5E7EB] px-4 flex items-center justify-between z-20 relative">
        {isBusy && (
          <div className="absolute bottom-0 left-0 right-0 h-[2px] overflow-hidden bg-blue-100 pointer-events-none">
            <div className="h-full w-1/2 bg-[#2563EB] relay-top-bar-loading" />
          </div>
        )}
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            title={collapsed ? 'Menyunu genişləndir' : 'Menyunu yığ'}
            className="p-1.5 rounded-md text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] transition-colors"
          >
            {collapsed ? (
              <PanelLeftOpen size={15} strokeWidth={1.75} />
            ) : (
              <PanelLeftClose size={15} strokeWidth={1.75} />
            )}
          </button>
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-blue-50 text-[#2563EB]">
              <GitFork size={14} strokeWidth={2} />
            </span>
            <span className="font-semibold text-[15px] tracking-tight text-[#111827]">Relay</span>
            <span className="text-[13px] text-[#9CA3AF] font-normal whitespace-nowrap">
              · BDU · AzDOC
            </span>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 text-[12px] text-[#4B5563] whitespace-nowrap">
            <span
              className={`h-2 w-2 rounded-full shrink-0 ${
                systemHealthText.toLowerCase().includes('oflayn')
                  ? 'bg-amber-500'
                  : 'bg-emerald-500'
              }`}
            />
            <span>{systemHealthText}</span>
          </div>
          <Link
            href="/azdoc-sandbox"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-lg border border-[#E5E7EB] bg-white hover:bg-[#F9FAFB] text-[12.5px] font-medium text-[#111827] transition-colors whitespace-nowrap shrink-0"
          >
            <span>AzDOC Pro</span>
            <ArrowUpRight size={13} strokeWidth={1.8} className="text-[#6B7280]" />
          </Link>
        </div>
      </header>

      {/* Main Content Area: Sidebar + Active View */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Left Navigation Sidebar (212px full, 56px collapsed rail) */}
        <aside
          className={`${
            collapsed ? 'w-[60px]' : 'w-[212px]'
          } shrink-0 bg-[#FAFAFB] border-r border-[#E5E7EB] flex flex-col justify-between transition-[width] duration-150 select-none z-10`}
        >
          <div className="p-2.5 flex flex-col gap-1 overflow-y-auto">
            {/* Primary Upload / Scan CTA */}
            <button
              type="button"
              onClick={onOpenUpload}
              title="Yüklə / Skan et"
              data-testid="open-upload-btn"
              className={`h-9 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-medium text-[13px] flex items-center justify-center gap-1.5 shadow-sm transition-colors whitespace-nowrap shrink-0 mb-2 ${
                collapsed ? 'px-0' : 'px-3'
              }`}
            >
              <Plus size={15} strokeWidth={2.2} />
              {!collapsed && <span>Yüklə / Skan et</span>}
            </button>

            {/* 4 Clean Folders */}
            <nav className="flex flex-col gap-0.5" aria-label="Qovluqlar">
              {folderItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeView === 'folder' && activeFolder === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`nav-folder-${item.id}`}
                    title={item.label}
                    onClick={() => {
                      onSelectView('folder');
                      onSelectFolder(item.id);
                    }}
                    className={`h-9 rounded-lg flex items-center ${
                      collapsed ? 'justify-center px-0' : 'justify-between px-2.5'
                    } text-[13px] transition-colors whitespace-nowrap ${
                      isActive
                        ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                        : 'text-[#374151] hover:bg-[#F3F4F6] font-normal'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        size={15}
                        strokeWidth={1.75}
                        className={isActive ? 'text-[#2563EB] shrink-0' : 'text-[#6B7280] shrink-0'}
                      />
                      {!collapsed && <span className="truncate">{item.label}</span>}
                    </span>
                    {!collapsed && (
                      <span
                        className={`text-[11px] font-medium px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 ${
                          item.badgeTone === 'blue'
                            ? 'bg-[#DBEAFE] text-[#1D4ED8]'
                            : item.badgeTone === 'red'
                              ? 'bg-red-100 text-red-700'
                              : 'text-[#6B7280]'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Management Section */}
            <div className="mt-4 pt-3 border-t border-[#E5E7EB]/80 flex flex-col gap-0.5">
              {!collapsed && (
                <div className="px-2.5 pb-1.5 text-[10.5px] font-semibold tracking-wider uppercase text-[#9CA3AF]">
                  İDARƏETMƏ
                </div>
              )}
              <button
                type="button"
                data-testid="nav-sla"
                title="Bölmələr & SLA"
                onClick={() => onSelectView('sla')}
                className={`h-9 rounded-lg flex items-center ${
                  collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                } text-[13px] transition-colors whitespace-nowrap ${
                  activeView === 'sla'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                    : activeView === 'folder' && activeFolder === 'all'
                      ? 'bg-[#EFF6FF]/60 text-[#1D4ED8] font-medium'
                      : 'text-[#374151] hover:bg-[#F3F4F6]'
                }`}
              >
                <Building2
                  size={15}
                  strokeWidth={1.75}
                  className={
                    activeView === 'sla' || (activeView === 'folder' && activeFolder === 'all')
                      ? 'text-[#2563EB] shrink-0'
                      : 'text-[#6B7280] shrink-0'
                  }
                />
                {!collapsed && <span className="truncate">Bölmələr &amp; SLA</span>}
              </button>

              <button
                type="button"
                data-testid="nav-security"
                title="Təhlükəsizlik"
                onClick={() => onSelectView('security')}
                className={`h-9 rounded-lg flex items-center ${
                  collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
                } text-[13px] transition-colors whitespace-nowrap ${
                  activeView === 'security'
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                    : 'text-[#374151] hover:bg-[#F3F4F6]'
                }`}
              >
                <ShieldCheck
                  size={15}
                  strokeWidth={1.75}
                  className={
                    activeView === 'security' ? 'text-[#2563EB] shrink-0' : 'text-[#6B7280] shrink-0'
                  }
                />
                {!collapsed && <span className="truncate">Təhlükəsizlik</span>}
              </button>
            </div>
          </div>

          {/* Bottom Settings & Clerk SSO Session Switcher */}
          <div className="p-2.5 border-t border-[#E5E7EB] flex flex-col gap-1 relative" ref={ssoRef}>
            <button
              type="button"
              data-testid="open-settings-btn"
              title="Ayarlar"
              onClick={onOpenSettings}
              className={`h-9 rounded-lg flex items-center ${
                collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
              } text-[13px] text-[#374151] hover:bg-[#F3F4F6] transition-colors whitespace-nowrap`}
            >
              <Settings size={15} strokeWidth={1.75} className="text-[#6B7280] shrink-0" />
              {!collapsed && <span>Ayarlar</span>}
            </button>

            <button
              type="button"
              data-testid="clerk-sso-trigger"
              onClick={() => setSsoMenuOpen((o) => !o)}
              title={`${activeClerk.name} — ${activeClerk.role}`}
              className={`h-11 rounded-lg flex items-center ${
                collapsed ? 'justify-center px-0' : 'justify-between px-2'
              } hover:bg-[#F3F4F6] transition-colors text-left`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="h-7 w-7 rounded-full bg-[#E5E7EB] text-[#374151] text-[11px] font-semibold flex items-center justify-center shrink-0">
                  {activeClerk.initials}
                </span>
                {!collapsed && (
                  <div className="min-w-0 leading-tight">
                    <div className="text-[12.5px] font-semibold text-[#111827] truncate">
                      {activeClerk.name}
                    </div>
                    <div className="text-[11px] text-[#6B7280] truncate">Ümumi Şöbə</div>
                  </div>
                )}
              </div>
              {!collapsed && <ChevronsUpDown size={13} className="text-[#9CA3AF] shrink-0" />}
            </button>

            {/* Clerk SSO Session Popover (matches mockups/02_inbox_pii_masked.png) */}
            {ssoMenuOpen && (
              <div className="absolute bottom-14 left-2.5 w-[240px] rounded-xl bg-white border border-[#E5E7EB] shadow-xl p-2 z-50">
                <div className="px-2.5 py-2 border-b border-[#F3F4F6]">
                  <div className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full">
                    <ShieldCheck size={12} />
                    <span>BDU SSO · Aktiv sessiya</span>
                  </div>
                  <div className="mt-1.5 text-[12px] text-[#4B5563] font-mono truncate">
                    {activeClerk.email}
                  </div>
                </div>
                <div className="py-1.5 flex flex-col gap-0.5">
                  {BDU_CLERKS.map((clerk) => {
                    const selected = clerk.name === activeClerk.name;
                    return (
                      <button
                        key={clerk.email}
                        type="button"
                        onClick={() => {
                          onSwitchClerk(clerk);
                          setSsoMenuOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between transition-colors ${
                          selected ? 'bg-[#EFF6FF] text-[#1D4ED8]' : 'hover:bg-[#F9FAFB] text-[#111827]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[12.5px] font-semibold truncate">{clerk.name}</div>
                          <div className="text-[11px] text-[#6B7280] truncate">{clerk.role}</div>
                        </div>
                        {selected && <Check size={14} className="text-[#2563EB] shrink-0" />}
                      </button>
                    );
                  })}
                </div>
                <div className="pt-1.5 border-t border-[#F3F4F6]">
                  <button
                    type="button"
                    onClick={() => {
                      setSsoMenuOpen(false);
                      setSessionLocked(true);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg text-left text-[12.5px] font-medium text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                  >
                    <LogOut size={14} />
                    <span>Sessiyanı kilidlə / Çıxış</span>
                  </button>
                  <p className="px-2.5 pt-1.5 pb-0.5 text-[10.5px] text-[#9CA3AF] leading-snug">
                    Yeni hesablar yalnız BDU İT SSO ilə yaradılır
                  </p>
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Main Active Content Pane */}
        <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden">{children}</main>
      </div>

      {/* BDU SSO Lock Overlay (ONLY when clerk manually clicks Sessiyanı kilidlə) */}
      {sessionLocked && (
        <div
          data-modal-open="true"
          role="dialog"
          aria-modal="true"
          aria-label="BDU SSO Sessiyası Kilidlənib"
          className="fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-md flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white border border-[#E5E7EB] shadow-2xl p-6 text-center">
            <div className="mx-auto h-11 w-11 rounded-xl bg-blue-50 text-[#2563EB] flex items-center justify-center mb-3">
              <Lock size={20} strokeWidth={1.8} />
            </div>
            <h2 className="text-[16px] font-semibold text-[#111827]">BDU SSO Sessiyası Kilidlənib</h2>
            <p className="mt-1 text-[13px] text-[#6B7280]">
              Davam etmək üçün rəsmi <span className="font-mono text-[#374151]">@bsu.edu.az</span> kargüzar hesabınızı seçin.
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
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E7EB] hover:border-[#2563EB] hover:bg-[#EFF6FF]/60 flex items-center justify-between text-left transition-colors"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="h-8 w-8 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-[12px] font-semibold flex items-center justify-center">
                      {clerk.initials}
                    </span>
                    <div>
                      <div className="text-[13px] font-semibold text-[#111827]">{clerk.name}</div>
                      <div className="text-[11.5px] text-[#6B7280] font-mono">{clerk.email}</div>
                    </div>
                  </div>
                  <span className="text-[12px] font-medium text-[#2563EB]">Daxil ol</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
