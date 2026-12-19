'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { AppShell, BDU_CLERKS, type ActiveNavView, type ClerkProfile } from '@/components/AppShell';
import { InboxWorkspace } from '@/components/InboxWorkspace';
import { UploadModal } from '@/components/UploadModal';
import { SlaView } from '@/components/SlaView';
import { SecurityAuditView } from '@/components/SecurityAuditView';
import { SettingsModal } from '@/components/SettingsModal';
import type { DocFolder } from '@/lib/types';

export default function RelayHomePage() {
  const [activeView, setActiveView] = useState<ActiveNavView>('folder');
  const [activeFolder, setActiveFolder] = useState<DocFolder | 'all'>('inbox');
  const [unitFilter, setUnitFilter] = useState<string>('all');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [counts, setCounts] = useState({
    inbox: 0,
    sent: 0,
    quarantine: 0,
    spam: 0,
    urgent: 0,
  });

  const [uploadOpen, setUploadOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  const [activeClerk, setActiveClerk] = useState<ClerkProfile>(BDU_CLERKS[0]);
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [shortcutsEnabled, setShortcutsEnabled] = useState(true);
  const [autoRouteEnabled, setAutoRouteEnabled] = useState(false);
  const [systemHealthText, setSystemHealthText] = useState('4/4 sistem hazırdır');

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
        const matched = BDU_CLERKS.find((c) => c.name === s.active_clerk_name);
        if (matched) setActiveClerk(matched);
      }
      if (data.env_status) {
        const ready =
          (data.env_status.google_configured ? 1 : 0) +
          (data.env_status.cloudflare_configured ? 1 : 0) +
          2;
        setSystemHealthText(
          s?.offline_simulation ? 'Oflayn rejim aktivdir' : `${ready}/4 sistem hazırdır`
        );
      }
    } catch {
      // keep defaults
    }
  }, []);

  useEffect(() => {
    loadSettings();
  }, [loadSettings, refreshKey]);

  const handleSwitchClerk = useCallback(async (clerk: ClerkProfile) => {
    setActiveClerk(clerk);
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

  const handleUploaded = useCallback((docId: string, folder: DocFolder) => {
    setActiveView('folder');
    setActiveFolder(folder);
    setUnitFilter('all');
    setSelectedDocId(docId);
    setUploadOpen(false);
    setRefreshKey((k) => k + 1);
  }, []);

  const handleOpenDoc = useCallback((docId: string, folder: DocFolder) => {
    setActiveView('folder');
    setActiveFolder(folder);
    setUnitFilter('all');
    setSelectedDocId(docId);
    setRefreshKey((k) => k + 1);
  }, []);

  const handleSelectUnitFromSla = useCallback((unitId: string) => {
    setActiveView('folder');
    setActiveFolder('all');
    setUnitFilter(unitId);
    setSelectedDocId(null);
    setRefreshKey((k) => k + 1);
  }, []);

  const handleDemoReset = useCallback(() => {
    setActiveView('folder');
    setActiveFolder('inbox');
    setUnitFilter('all');
    setSelectedDocId(null);
    setSettingsOpen(false);
    setRefreshKey((k) => k + 1);
  }, []);

  return (
    <AppShell
      activeView={activeView}
      activeFolder={activeFolder}
      counts={counts}
      activeClerk={activeClerk}
      systemHealthText={systemHealthText}
      isBusy={isBusy}
      onSelectFolder={(f) => {
        setActiveFolder(f);
        setUnitFilter('all');
        setSelectedDocId(null);
      }}
      onSelectView={setActiveView}
      onOpenUpload={() => setUploadOpen(true)}
      onOpenSettings={() => setSettingsOpen(true)}
      onSwitchClerk={handleSwitchClerk}
    >
      {activeView === 'folder' && (
        <InboxWorkspace
          folder={activeFolder}
          unitFilter={unitFilter}
          onUnitFilterChange={setUnitFilter}
          selectedDocId={selectedDocId}
          onSelectDocId={setSelectedDocId}
          onFolderChange={setActiveFolder}
          onCountsChange={setCounts}
          onBusyChange={setIsBusy}
          activeClerkName={activeClerk.name}
          autoAdvance={autoAdvance}
          shortcutsEnabled={shortcutsEnabled}
          autoRouteEnabled={autoRouteEnabled}
          refreshKey={refreshKey}
        />
      )}

      {activeView === 'sla' && (
        <SlaView
          refreshKey={refreshKey}
          onSelectUnit={handleSelectUnitFromSla}
          onOpenDoc={handleOpenDoc}
        />
      )}

      {activeView === 'security' && (
        <SecurityAuditView
          onOpenDoc={handleOpenDoc}
          refreshKey={refreshKey}
        />
      )}

      <UploadModal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        onUploaded={handleUploaded}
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
