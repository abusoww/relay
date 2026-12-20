'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AnimatePresence, motion } from 'framer-motion';
import { UploadCloud } from 'lucide-react';
import {
  AppShell,
  BDU_CLERKS,
  type ActiveNavView,
  type ClerkProfile,
  type FolderCounts,
} from '@/components/AppShell';
import { InboxWorkspace } from '@/components/InboxWorkspace';
import { UploadModal } from '@/components/UploadModal';
import { SlaView } from '@/components/SlaView';
import { SecurityAuditView } from '@/components/SecurityAuditView';
import { SettingsModal } from '@/components/SettingsModal';
import { useAppearanceSettings } from '@/lib/appearance';
import { dataTransferHasDroppablePayload, extractTransferFiles } from '@/lib/transfer-files';
import type { DocFolder } from '@/lib/types';

export interface RelayConsoleProps {
  view?: ActiveNavView;
  folder?: DocFolder | 'all';
  children?: React.ReactNode;
}

const FOLDER_ROUTE: Record<DocFolder | 'all', string> = {
  inbox: '/inbox',
  sent: '/sent',
  quarantine: '/quarantine',
  spam: '/spam',
  archive: '/archive',
  all: '/all',
};

function resolveRouteFromPathname(pathname: string): {
  view: ActiveNavView;
  folder: DocFolder | 'all';
} {
  const p = (pathname || '/inbox').replace(/\/+$/, '') || '/';
  if (p === '/departments') return { view: 'sla', folder: 'inbox' };
  if (p === '/security') return { view: 'security', folder: 'inbox' };
  if (p === '/sent') return { view: 'folder', folder: 'sent' };
  if (p === '/quarantine') return { view: 'folder', folder: 'quarantine' };
  if (p === '/spam') return { view: 'folder', folder: 'spam' };
  if (p === '/archive') return { view: 'folder', folder: 'archive' };
  if (p === '/all') return { view: 'folder', folder: 'all' };
  return { view: 'folder', folder: 'inbox' };
}

function RelayConsoleInner({ view: propView, folder: propFolder }: RelayConsoleProps) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { appearance } = useAppearanceSettings();

  const resolved = useMemo(() => {
    if (propView && propFolder) return { view: propView, folder: propFolder };
    return resolveRouteFromPathname(pathname);
  }, [pathname, propView, propFolder]);

  const view = resolved.view;
  const folder = resolved.folder;

  const urlDocId = (searchParams.get('doc') || '').trim() || null;
  const urlUnit = (searchParams.get('unit') || 'all').trim() || 'all';
  const urlScope = searchParams.get('scope') === 'active' ? 'active' : 'all';

  const [unitFilter, setUnitFilter] = useState<string>(urlUnit);
  const [selectedDocId, setSelectedDocId] = useState<string | null>(urlDocId);
  const [slaScopeActive, setSlaScopeActive] = useState(urlScope === 'active');
  const [isBusy, setIsBusy] = useState(false);
  const [counts, setCounts] = useState<FolderCounts>({
    inbox: 0,
    sent: 0,
    quarantine: 0,
    spam: 0,
    archive: 0,
    urgent: 0,
  });

  const [uploadOpen, setUploadOpen] = useState(false);
  const uploadOpenRef = useRef(uploadOpen);
  uploadOpenRef.current = uploadOpen;
  const [pendingDroppedFiles, setPendingDroppedFiles] = useState<File[] | null>(null);
  const [pendingDropWarning, setPendingDropWarning] = useState<string | null>(null);
  const [globalDragActive, setGlobalDragActive] = useState(false);
  const globalDragActiveRef = useRef(globalDragActive);
  globalDragActiveRef.current = globalDragActive;
  const dragDepthRef = useRef(0);
  const dragWatchdogRef = useRef<number | null>(null);
  const lastUploadRefreshAtRef = useRef(0);
  const uploadRefreshTimerRef = useRef<number | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [filterResetSeq, setFilterResetSeq] = useState(0);

  const [activeClerk, setActiveClerk] = useState<ClerkProfile>(BDU_CLERKS[0]);
  const activeClerkRef = useRef<ClerkProfile>(activeClerk);
  activeClerkRef.current = activeClerk;
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [shortcutsEnabled, setShortcutsEnabled] = useState(true);
  const [autoRouteEnabled, setAutoRouteEnabled] = useState(false);
  const [autoRouteEnabledAt, setAutoRouteEnabledAt] = useState('');
  const [autoRouteMinConfidence, setAutoRouteMinConfidence] = useState(85);
  const [autoRouteRequireSignature, setAutoRouteRequireSignature] = useState(false);

  // Sync URL query params into state when navigating via Next.js links / browser Back-Forward
  useEffect(() => {
    setSelectedDocId(urlDocId);
    setUnitFilter(urlUnit);
    setSlaScopeActive(urlScope === 'active');
  }, [urlDocId, urlUnit, urlScope, folder, view]);

  const clearGlobalDrag = useCallback(() => {
    dragDepthRef.current = 0;
    if (dragWatchdogRef.current !== null) {
      window.clearTimeout(dragWatchdogRef.current);
      dragWatchdogRef.current = null;
    }
    setGlobalDragActive(false);
  }, []);

  // Opening or closing UploadModal ALWAYS clears any stale global drag overlay immediately
  useEffect(() => {
    clearGlobalDrag();
  }, [uploadOpen, clearGlobalDrag]);

  // Global window drag-and-drop: dragging any file/folder/web image onto the site shows a glass drop overlay
  // and auto-opens the bulk UploadModal + ingests on drop!
  useEffect(() => {
    const armDragWatchdog = () => {
      if (dragWatchdogRef.current !== null) {
        window.clearTimeout(dragWatchdogRef.current);
      }
      dragWatchdogRef.current = window.setTimeout(() => {
        clearGlobalDrag();
      }, 900);
    };

    const onDragEnter = (e: DragEvent) => {
      if (uploadOpenRef.current) {
        clearGlobalDrag();
        return;
      }
      if (!dataTransferHasDroppablePayload(e.dataTransfer)) return;
      e.preventDefault();
      dragDepthRef.current += 1;
      setGlobalDragActive(true);
      armDragWatchdog();
    };

    const onDragOver = (e: DragEvent) => {
      if (uploadOpenRef.current) {
        clearGlobalDrag();
        return;
      }
      if (!dataTransferHasDroppablePayload(e.dataTransfer)) return;
      e.preventDefault();
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy';
      }
      if (!globalDragActiveRef.current) {
        setGlobalDragActive(true);
      }
      armDragWatchdog();
    };

    const onDragLeave = (e: DragEvent) => {
      if (dragDepthRef.current <= 0) return;
      dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
      if (dragDepthRef.current === 0 || e.relatedTarget === null) {
        clearGlobalDrag();
      }
    };

    // Capture-phase drop clears globalDragActive even if a child dropzone calls stopPropagation()
    const onWindowDropCapture = () => {
      clearGlobalDrag();
    };

    const onDrop = async (e: DragEvent) => {
      clearGlobalDrag();
      const target = e.target as HTMLElement | null;
      // If dropped directly inside UploadModal's own dropzone, let UploadModal handle it
      if (target?.closest('[data-testid="upload-modal-dropzone"]')) {
        return;
      }
      if (!dataTransferHasDroppablePayload(e.dataTransfer)) {
        return;
      }
      e.preventDefault();

      const { files, crossOriginWarning } = await extractTransferFiles(e.dataTransfer, 'suruklenen');
      setUploadOpen(true);
      if (files.length > 0) {
        setPendingDropWarning(null);
        setPendingDroppedFiles(files);
      } else if (crossOriginWarning) {
        setPendingDropWarning(crossOriginWarning);
      }
    };

    // pointermove/mousedown never fire during an active OS file drag -> instant 0ms self-heal
    const onPointerOrMouseHeal = () => {
      if (globalDragActiveRef.current) {
        clearGlobalDrag();
      }
    };

    const onKeyHeal = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && globalDragActiveRef.current) {
        clearGlobalDrag();
      }
    };

    window.addEventListener('dragenter', onDragEnter);
    window.addEventListener('dragover', onDragOver);
    window.addEventListener('dragleave', onDragLeave);
    window.addEventListener('drop', onWindowDropCapture, true);
    window.addEventListener('drop', onDrop);
    window.addEventListener('dragend', clearGlobalDrag);
    window.addEventListener('blur', clearGlobalDrag);
    window.addEventListener('pointermove', onPointerOrMouseHeal);
    window.addEventListener('mousedown', onPointerOrMouseHeal);
    window.addEventListener('keydown', onKeyHeal);
    return () => {
      if (dragWatchdogRef.current !== null) {
        window.clearTimeout(dragWatchdogRef.current);
        dragWatchdogRef.current = null;
      }
      window.removeEventListener('dragenter', onDragEnter);
      window.removeEventListener('dragover', onDragOver);
      window.removeEventListener('dragleave', onDragLeave);
      window.removeEventListener('drop', onWindowDropCapture, true);
      window.removeEventListener('drop', onDrop);
      window.removeEventListener('dragend', clearGlobalDrag);
      window.removeEventListener('blur', clearGlobalDrag);
      window.removeEventListener('pointermove', onPointerOrMouseHeal);
      window.removeEventListener('mousedown', onPointerOrMouseHeal);
      window.removeEventListener('keydown', onKeyHeal);
    };
  }, [clearGlobalDrag]);

  const loadSidebarCounts = useCallback(async () => {
    try {
      const res = await fetch('/api/documents?folder=inbox', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.counts) {
        setCounts({
          inbox: data.counts.inbox ?? 0,
          sent: data.counts.sent ?? 0,
          quarantine: data.counts.quarantine ?? 0,
          spam: data.counts.spam ?? 0,
          archive: data.counts.archive ?? 0,
          urgent: data.counts.urgent ?? 0,
        });
      }
    } catch {
      // non-fatal
    }
  }, []);

  useEffect(() => {
    if (view !== 'folder') {
      loadSidebarCounts();
    }
  }, [view, refreshKey, loadSidebarCounts]);

  const loadSettings = useCallback(async () => {
    try {
      const res = await fetch('/api/settings', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const s = data.settings;
      if (s) {
        setAutoAdvance(Boolean(s.auto_advance_enabled));
        setShortcutsEnabled(Boolean(s.shortcuts_enabled));
        setAutoRouteEnabled(Boolean(s.auto_route_enabled));
        setAutoRouteEnabledAt(String(s.auto_route_enabled_at || ''));
        setAutoRouteMinConfidence(Number(s.auto_route_min_confidence || 85) || 85);
        setAutoRouteRequireSignature(Boolean(s.auto_route_require_signature));
        const matched = BDU_CLERKS.find((c) => c.name === s.active_clerk_name);
        if (matched) setActiveClerk(matched);
      }
    } catch {
      // keep defaults
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings, refreshKey]);

  const handleSelectDocId = useCallback((docId: string | null) => {
    setSelectedDocId(docId);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (docId) {
        url.searchParams.set('doc', docId);
      } else {
        url.searchParams.delete('doc');
      }
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);

  const handleUnitFilterChange = useCallback((nextUnit: string) => {
    setUnitFilter(nextUnit);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (nextUnit && nextUnit !== 'all') {
        url.searchParams.set('unit', nextUnit);
      } else {
        url.searchParams.delete('unit');
      }
      window.history.replaceState(null, '', url.pathname + url.search);
    }
  }, []);

  const handleSwitchClerk = useCallback(async (clerk: ClerkProfile) => {
    const prev = activeClerkRef.current;
    setActiveClerk(clerk);
    if (prev.name === clerk.name && prev.role === clerk.role) {
      return;
    }
    try {
      await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          active_clerk_name: clerk.name,
          active_clerk_role: clerk.role,
        }),
      });
    } catch {
      // non-fatal
    }
  }, []);

  const handleUploaded = useCallback(
    (docId: string, targetFolder: DocFolder) => {
      setUploadOpen(false);
      setRefreshKey((k) => k + 1);
      const targetPath = `${FOLDER_ROUTE[targetFolder]}?doc=${encodeURIComponent(docId)}`;
      router.push(targetPath);
    },
    [router]
  );

  useEffect(() => {
    return () => {
      if (uploadRefreshTimerRef.current !== null) {
        window.clearTimeout(uploadRefreshTimerRef.current);
        uploadRefreshTimerRef.current = null;
      }
    };
  }, []);

  const handleAnyUploaded = useCallback(() => {
    const now = Date.now();
    const elapsed = now - lastUploadRefreshAtRef.current;
    if (elapsed >= 1000) {
      if (uploadRefreshTimerRef.current !== null) {
        window.clearTimeout(uploadRefreshTimerRef.current);
        uploadRefreshTimerRef.current = null;
      }
      lastUploadRefreshAtRef.current = now;
      setRefreshKey((k) => k + 1);
    } else if (uploadRefreshTimerRef.current === null) {
      uploadRefreshTimerRef.current = window.setTimeout(() => {
        uploadRefreshTimerRef.current = null;
        lastUploadRefreshAtRef.current = Date.now();
        setRefreshKey((k) => k + 1);
      }, Math.max(100, 1000 - elapsed));
    }
  }, []);

  const handleOpenDoc = useCallback(
    (docId: string, targetFolder: DocFolder) => {
      const route = FOLDER_ROUTE[targetFolder] ?? '/inbox';
      router.push(`${route}?doc=${encodeURIComponent(docId)}`);
    },
    [router]
  );

  const handleSelectUnitFromSla = useCallback(
    (unitId: string) => {
      router.push(`/all?unit=${encodeURIComponent(unitId)}&scope=active`);
    },
    [router]
  );

  const handleDemoReset = useCallback(() => {
    setSettingsOpen(false);
    setSelectedDocId(null);
    setUnitFilter('all');
    setSlaScopeActive(false);
    setFilterResetSeq((n) => n + 1);
    setRefreshKey((k) => k + 1);
    router.push('/inbox');
  }, [router]);

  const handleWorkspaceFolderChange = useCallback(
    (targetFolder: DocFolder | 'all') => {
      router.push(FOLDER_ROUTE[targetFolder] ?? '/inbox');
    },
    [router]
  );

  const handleClearScope = useCallback(() => {
    setSlaScopeActive(false);
  }, []);

  const handleCountsChange = useCallback(
    (c: {
      inbox: number;
      sent: number;
      quarantine: number;
      spam: number;
      archive?: number;
      urgent: number;
    }) => {
      setCounts({
        inbox: c.inbox ?? 0,
        sent: c.sent ?? 0,
        quarantine: c.quarantine ?? 0,
        spam: c.spam ?? 0,
        archive: c.archive ?? 0,
        urgent: c.urgent ?? 0,
      });
    },
    []
  );

  const handleResetSelection = useCallback(() => {
    setSelectedDocId(null);
    setUnitFilter('all');
    setSlaScopeActive(false);
    if (typeof window !== 'undefined' && window.location.pathname === '/') {
      const url = new URL(window.location.href);
      let changed = false;
      for (const k of ['doc', 'unit', 'scope']) {
        if (url.searchParams.has(k)) {
          url.searchParams.delete(k);
          changed = true;
        }
      }
      if (changed) {
        window.history.replaceState(null, '', '/');
      }
    }
  }, []);

  return (
    <AppShell
      activeView={view}
      activeFolder={folder}
      counts={counts}
      activeClerk={activeClerk}
      isBusy={isBusy}
      reducedMotion={appearance.reducedMotion}
      onOpenUpload={() => setUploadOpen(true)}
      onOpenSettings={() => setSettingsOpen(true)}
      onSwitchClerk={handleSwitchClerk}
      onResetSelection={handleResetSelection}
    >
      {/* Keep InboxWorkspace mounted across folder switches for 0ms instant navigation */}
      <div className={view === 'folder' ? 'flex-1 min-w-0 min-h-0 flex' : 'hidden'}>
        <InboxWorkspace
          folder={folder}
          scope={slaScopeActive ? 'active' : 'all'}
          onClearScope={handleClearScope}
          filterResetSeq={filterResetSeq}
          unitFilter={unitFilter}
          onUnitFilterChange={handleUnitFilterChange}
          selectedDocId={selectedDocId}
          onSelectDocId={handleSelectDocId}
          onFolderChange={handleWorkspaceFolderChange}
          onOpenDoc={handleOpenDoc}
          onCountsChange={handleCountsChange}
          onBusyChange={setIsBusy}
          activeClerkName={activeClerk.name}
          autoAdvance={autoAdvance}
          shortcutsEnabled={shortcutsEnabled && view === 'folder'}
          autoRouteEnabled={autoRouteEnabled}
          autoRouteEnabledAt={autoRouteEnabledAt}
          autoRouteMinConfidence={autoRouteMinConfidence}
          autoRouteRequireSignature={autoRouteRequireSignature}
          refreshKey={refreshKey}
          isActiveView={view === 'folder'}
        />
      </div>

      {view === 'sla' && (
        <motion.div
          key="view-sla"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="flex-1 min-w-0 min-h-0 flex"
        >
          <SlaView
            refreshKey={refreshKey}
            onSelectUnit={handleSelectUnitFromSla}
            onOpenDoc={handleOpenDoc}
          />
        </motion.div>
      )}

      {view === 'security' && (
        <motion.div
          key="view-security"
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
          className="flex-1 min-w-0 min-h-0 flex"
        >
          <SecurityAuditView onOpenDoc={handleOpenDoc} refreshKey={refreshKey} />
        </motion.div>
      )}

      {/* Global Window Drag-and-Drop Glass Overlay */}
      <AnimatePresence>
        {globalDragActive && !uploadOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.14 }}
            data-testid="global-drop-overlay"
            className="fixed inset-0 z-[70] bg-[#0F172A]/35 backdrop-blur-md flex items-center justify-center p-6 pointer-events-none"
          >
            <motion.div
              initial={{ scale: 0.94, y: 8 }}
              animate={{ scale: 1, y: 0 }}
              exit={{ scale: 0.96, y: 4 }}
              transition={{ type: 'spring', stiffness: 420, damping: 30 }}
              className="max-w-md w-full rounded-2xl border-2 border-dashed border-[#235789] bg-white/95 shadow-2xl px-8 py-10 text-center space-y-3"
            >
              <div className="mx-auto h-14 w-14 rounded-2xl bg-[#EDF3F9] border border-[#C5D7EA] text-[#235789] flex items-center justify-center shadow-sm">
                <UploadCloud size={28} strokeWidth={1.8} />
              </div>
              <div className="text-[16px] font-bold text-[#0F172A]">
                Faylları bura buraxın
              </div>
              <p className="text-[13px] text-[#475569] leading-relaxed">
                Toplu yükləmə pəncərəsi avtomatik açılacaq · PDF, DOCX, EML, HEIC, JPG, PNG, CSV, TXT
              </p>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <UploadModal
        open={uploadOpen}
        onClose={() => {
          clearGlobalDrag();
          setUploadOpen(false);
          setPendingDroppedFiles(null);
          setPendingDropWarning(null);
        }}
        onRequestOpen={() => setUploadOpen(true)}
        onUploaded={handleUploaded}
        onAnyUploaded={handleAnyUploaded}
        onOpenSentFolder={() => {
          setUploadOpen(false);
          setSelectedDocId(null);
          router.push('/sent');
        }}
        autoRouteEnabled={autoRouteEnabled}
        autoRouteMinConfidence={autoRouteMinConfidence}
        pendingDroppedFiles={pendingDroppedFiles}
        onConsumedPendingFiles={() => setPendingDroppedFiles(null)}
        externalWarning={pendingDropWarning}
        onClearExternalWarning={() => setPendingDropWarning(null)}
      />

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onSaved={() => {
          loadSettings();
          setRefreshKey((k) => k + 1);
        }}
        onDemoReset={handleDemoReset}
      />
    </AppShell>
  );
}

export function RelayConsole(props: RelayConsoleProps) {
  return (
    <Suspense
      fallback={
        <div className="h-screen w-screen bg-[#F3F4F6] flex items-center justify-center text-[13px] text-[#475569]">
          Relay yüklənir...
        </div>
      }
    >
      <RelayConsoleInner {...props} />
    </Suspense>
  );
}
