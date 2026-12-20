'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  ArchiveRestore,
  ArrowUpRight,
  Ban,
  Building2,
  Check,
  ChevronRight,
  Copy,
  Download,
  Inbox,
  Info,
  Lock,
  Mail,
  MailOpen,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type { DocumentSummary } from '@/lib/types';

export interface ContextMenuUnit {
  id: string;
  name_az: string;
}

export type DocumentContextAction =
  | { type: 'approve' }
  | { type: 'reassign_unit'; unitId: string }
  | { type: 'archive_doc' }
  | { type: 'mark_spam' }
  | { type: 'restore_to_inbox' }
  | { type: 'release_quarantine' }
  | { type: 'restore_from_archive' }
  | { type: 'open_azdoc' }
  | { type: 'show_info' }
  | { type: 'toggle_unread' }
  | { type: 'open_tab' }
  | { type: 'download' }
  | { type: 'copy_derkenar' }
  | { type: 'reprocess_doc' }
  | { type: 'delete_doc' };

export interface DocumentContextMenuProps {
  doc: DocumentSummary;
  x: number;
  y: number;
  isUnread: boolean;
  units: ContextMenuUnit[];
  onClose: () => void;
  onAction: (action: DocumentContextAction) => void;
}

function normalizeAzSimple(input: string): string {
  return input
    .replace(/İ/g, 'i')
    .replace(/I/g, 'ı')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\u0307/g, '')
    .trim();
}

export function DocumentContextMenu({
  doc,
  x,
  y,
  isUnread,
  units,
  onClose,
  onAction,
}: DocumentContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const subMenuRef = useRef<HTMLDivElement>(null);
  const subCloseTimerRef = useRef<number | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number; openLeft: boolean }>({
    left: x,
    top: y,
    openLeft: false,
  });
  const [unitSubOpen, setUnitSubOpen] = useState(false);
  const [unitQuery, setUnitQuery] = useState('');

  const cancelSubClose = () => {
    if (subCloseTimerRef.current !== null) {
      window.clearTimeout(subCloseTimerRef.current);
      subCloseTimerRef.current = null;
    }
  };

  const openSubMenu = () => {
    cancelSubClose();
    if (doc.m713_conflict_lock !== 1) setUnitSubOpen(true);
  };

  const scheduleSubClose = () => {
    cancelSubClose();
    subCloseTimerRef.current = window.setTimeout(() => {
      setUnitSubOpen(false);
    }, 150);
  };

  useEffect(() => {
    return () => cancelSubClose();
  }, []);

  useLayoutEffect(() => {
    const el = menuRef.current;
    const menuWidth = el?.offsetWidth || 232;
    const menuHeight = el?.offsetHeight || 310;
    const margin = 8;

    const clampedLeft = Math.max(
      margin,
      Math.min(window.innerWidth - menuWidth - margin, x)
    );
    const clampedTop = Math.max(
      margin,
      Math.min(window.innerHeight - menuHeight - margin, y)
    );
    const openLeft = clampedLeft + menuWidth + 248 > window.innerWidth - margin;
    setPos({ left: clampedLeft, top: clampedTop, openLeft });
  }, [x, y]);

  useEffect(() => {
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (subMenuRef.current?.contains(target)) return;
      onClose();
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && (menuRef.current?.contains(target) || subMenuRef.current?.contains(target))) {
        return;
      }
      onClose();
    };
    document.addEventListener('mousedown', onMouseDown);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [onClose]);

  const filteredUnits = useMemo(() => {
    const q = normalizeAzSimple(unitQuery);
    if (!q) return units;
    return units.filter((u) => normalizeAzSimple(u.name_az).includes(q));
  }, [units, unitQuery]);

  const trigger = (action: DocumentContextAction) => {
    onAction(action);
    onClose();
  };

  if (typeof document === 'undefined') return null;

  const isSent =
    doc.folder === 'sent' ||
    (doc.folder !== 'archive' &&
      (doc.status === 'sent_to_azdoc' ||
        doc.status === 'in_progress' ||
        doc.status === 'completed'));

  const canApprove =
    doc.folder === 'inbox' &&
    !isSent &&
    doc.final_unit_id !== 'out-of-scope-spam';

  const rowCls =
    'w-[calc(100%-8px)] mx-1 h-8 px-2.5 rounded-lg flex items-center justify-between gap-2.5 text-left text-[12.5px] text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-45 disabled:cursor-not-allowed transition-colors';

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      data-testid="doc-context-menu"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-[100] w-[236px] rounded-xl bg-white border border-[#CBD5E1] shadow-[0_16px_38px_rgba(15,23,42,0.18)] py-1.5 text-[12.5px] text-[#0F172A] select-none relay-modal-in"
    >
      {/* Group 1: Folder & Workflow Actions */}
      {doc.folder === 'inbox' && !isSent && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-approve"
            disabled={!canApprove}
            onClick={() => trigger({ type: 'approve' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Send size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />
              <span className="truncate font-medium">Təsdiqlə və göndər</span>
            </span>
          </button>

          <div
            className="relative"
            onMouseEnter={openSubMenu}
            onMouseLeave={scheduleSubClose}
          >
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-action-reassign"
              disabled={doc.m713_conflict_lock === 1}
              onClick={() => {
                if (doc.m713_conflict_lock !== 1) {
                  cancelSubClose();
                  setUnitSubOpen((v) => !v);
                }
              }}
              className={rowCls}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {doc.m713_conflict_lock === 1 ? (
                  <Lock size={14} strokeWidth={1.85} className="text-red-500 shrink-0" />
                ) : (
                  <Building2 size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
                )}
                <span className="truncate">
                  {doc.m713_conflict_lock === 1 ? 'Bölmə kilidlidir (M.7.13)' : 'Bölməni dəyiş...'}
                </span>
              </span>
              {doc.m713_conflict_lock !== 1 && (
                <ChevronRight size={13} strokeWidth={1.9} className="text-[#94A3B8] shrink-0" />
              )}
            </button>

            {unitSubOpen && doc.m713_conflict_lock !== 1 && (
              <div
                ref={subMenuRef}
                data-testid="ctx-unit-submenu"
                onMouseEnter={openSubMenu}
                onMouseLeave={scheduleSubClose}
                className={`absolute top-0 ${
                  pos.openLeft ? 'right-full pr-1' : 'left-full pl-1'
                } z-[105]`}
              >
                <div className="w-[244px] rounded-xl bg-white border border-[#CBD5E1] shadow-[0_16px_38px_rgba(15,23,42,0.18)] overflow-hidden">
                <div className="p-2 border-b border-[#EAECF0]">
                  <div className="relative">
                    <Search
                      size={12}
                      className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[#94A3B8]"
                    />
                    <input
                      type="text"
                      value={unitQuery}
                      onChange={(e) => setUnitQuery(e.target.value)}
                      placeholder="Bölmə axtar..."
                      className="w-full h-7 pl-7 pr-2 rounded-md bg-[#F8FAFC] border border-[#DCE1E8] text-[12px] text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                    />
                  </div>
                </div>
                <div className="max-h-[240px] overflow-y-auto py-1">
                  {filteredUnits.length === 0 ? (
                    <div className="px-3 py-2 text-[11.5px] text-[#94A3B8] text-center">
                      Tapılmadı
                    </div>
                  ) : (
                    filteredUnits.map((u) => {
                      const active = u.id === doc.final_unit_id;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          data-testid={`ctx-unit-opt-${u.id}`}
                          onClick={() => trigger({ type: 'reassign_unit', unitId: u.id })}
                          className={`w-[calc(100%-8px)] mx-1 px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-left text-[12px] transition-colors ${
                            active
                              ? 'bg-[#EFF6FF] text-[#1D4ED8] font-medium'
                              : 'text-[#0F172A] hover:bg-[#F1F5F9]'
                          }`}
                        >
                          <span className="truncate">{u.name_az}</span>
                          {active && <Check size={12} strokeWidth={2.2} className="shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-archive"
            onClick={() => trigger({ type: 'archive_doc' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Archive size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
              <span className="truncate">Arxivə köçür</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-spam"
            onClick={() => trigger({ type: 'mark_spam' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Ban size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
              <span className="truncate">Spama köçür</span>
            </span>
          </button>
        </>
      )}

      {isSent && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-open-azdoc"
            onClick={() => trigger({ type: 'open_azdoc' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ArrowUpRight size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />
              <span className="truncate font-medium">AzDOC-da aç</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-archive"
            onClick={() => trigger({ type: 'archive_doc' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Archive size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
              <span className="truncate">Arxivə köçür</span>
            </span>
          </button>
        </>
      )}

      {doc.folder === 'quarantine' && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-release"
            onClick={() => trigger({ type: 'release_quarantine' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />
              <span className="truncate font-medium">Karantindən çıxar</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-archive"
            onClick={() => trigger({ type: 'archive_doc' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Archive size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
              <span className="truncate">Arxivə köçür</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-spam"
            onClick={() => trigger({ type: 'mark_spam' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Ban size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
              <span className="truncate">Spama köçür</span>
            </span>
          </button>
        </>
      )}

      {doc.folder === 'spam' && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-restore-inbox"
            onClick={() => trigger({ type: 'restore_to_inbox' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Inbox size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />
              <span className="truncate font-medium">Gələnlərə qaytar</span>
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-archive"
            onClick={() => trigger({ type: 'archive_doc' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Archive size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
              <span className="truncate">Arxivə köçür</span>
            </span>
          </button>
        </>
      )}

      {doc.folder === 'archive' && (
        <>
          <button
            type="button"
            role="menuitem"
            data-testid="ctx-action-restore-archive"
            onClick={() => trigger({ type: 'restore_from_archive' })}
            className={rowCls}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <ArchiveRestore size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />
              <span className="truncate font-medium">Arxivdən çıxar</span>
            </span>
          </button>
          {doc.reg_number && (
            <button
              type="button"
              role="menuitem"
              data-testid="ctx-action-open-azdoc"
              onClick={() => trigger({ type: 'open_azdoc' })}
              className={rowCls}
            >
              <span className="flex items-center gap-2.5 min-w-0">
                <ArrowUpRight size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
                <span className="truncate">AzDOC-da aç</span>
              </span>
            </button>
          )}
        </>
      )}

      <div className="my-1 border-t border-[#E2E8F0]" />

      {/* Group 2: Read State & File Actions */}
      <button
        type="button"
        role="menuitem"
        data-testid="ctx-action-info"
        onClick={() => trigger({ type: 'show_info' })}
        className={rowCls}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Info size={14} strokeWidth={1.85} className="text-[#2563EB] shrink-0" />
          <span className="truncate font-medium">Sənəd haqqında</span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-action-toggle-unread"
        onClick={() => trigger({ type: 'toggle_unread' })}
        className={rowCls}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          {isUnread ? (
            <MailOpen size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
          ) : (
            <Mail size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
          )}
          <span className="truncate">
            {isUnread ? 'Oxunmuş kimi qeyd et' : 'Oxunmamış kimi qeyd et'}
          </span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-action-open-tab"
        onClick={() => trigger({ type: 'open_tab' })}
        className={rowCls}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <ArrowUpRight size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
          <span className="truncate">Yeni tabda aç</span>
        </span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="ctx-action-download"
        onClick={() => trigger({ type: 'download' })}
        className={rowCls}
      >
        <span className="flex items-center gap-2.5 min-w-0">
          <Download size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
          <span className="truncate">Faylı yüklə</span>
        </span>
      </button>

      {doc.derkenar_az && (
        <button
          type="button"
          role="menuitem"
          data-testid="ctx-action-copy-derkenar"
          onClick={() => trigger({ type: 'copy_derkenar' })}
          className={rowCls}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <Copy size={14} strokeWidth={1.8} className="text-[#64748B] shrink-0" />
            <span className="truncate">Dərkənarı kopyala</span>
          </span>
        </button>
      )}

      {!isSent && doc.folder !== 'archive' && (
        <button
          type="button"
          role="menuitem"
          data-testid="ctx-action-reprocess"
          onClick={() => trigger({ type: 'reprocess_doc' })}
          className={rowCls}
        >
          <span className="flex items-center gap-2.5 min-w-0">
            <RefreshCw size={14} strokeWidth={1.8} className="text-[#2563EB] shrink-0" />
            <span className="truncate">Yenidən analiz et (AI)</span>
          </span>
        </button>
      )}

      <div className="my-1 border-t border-[#E2E8F0]" />

      {/* Group 3: Destructive Action */}
      <button
        type="button"
        role="menuitem"
        data-testid="ctx-action-delete"
        onClick={() => trigger({ type: 'delete_doc' })}
        className="w-[calc(100%-8px)] mx-1 h-8 px-2.5 rounded-lg flex items-center gap-2.5 text-left text-[12.5px] text-red-600 hover:bg-red-50 transition-colors"
      >
        <Trash2 size={14} strokeWidth={1.85} className="shrink-0" />
        <span className="truncate font-medium">Sənədi sil</span>
      </button>
    </div>,
    document.body
  );
}
