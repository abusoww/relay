'use client';

import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

export interface TooltipProps {
  content?: React.ReactNode;
  children: React.ReactElement;
  side?: 'top' | 'bottom' | 'left' | 'right';
  delayMs?: number;
  className?: string;
}

export function Tooltip({
  content,
  children,
  side = 'top',
  delayMs = 180,
  className = '',
}: TooltipProps) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; ready: boolean }>({
    top: -9999,
    left: -9999,
    ready: false,
  });
  const triggerRef = useRef<HTMLSpanElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const timerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const hide = useCallback(() => {
    clearTimer();
    setOpen(false);
    setCoords({ top: -9999, left: -9999, ready: false });
  }, [clearTimer]);

  const scheduleShow = useCallback(() => {
    if (!content) return;
    clearTimer();
    timerRef.current = window.setTimeout(() => {
      setOpen(true);
    }, delayMs);
  }, [clearTimer, content, delayMs]);

  useEffect(() => {
    return () => clearTimer();
  }, [clearTimer]);

  useEffect(() => {
    if (!open) return;
    const onDismiss = () => hide();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    window.addEventListener('scroll', onDismiss, true);
    window.addEventListener('resize', onDismiss);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', onDismiss, true);
      window.removeEventListener('resize', onDismiss);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, hide]);

  useLayoutEffect(() => {
    if (!open || !triggerRef.current || !tooltipRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const tipRect = tooltipRef.current.getBoundingClientRect();
    const margin = 8;
    const gap = 7;

    let resolvedSide = side;
    if (side === 'top' && rect.top - tipRect.height - gap < margin) {
      resolvedSide = 'bottom';
    } else if (
      side === 'bottom' &&
      rect.bottom + tipRect.height + gap > window.innerHeight - margin
    ) {
      resolvedSide = 'top';
    } else if (side === 'left' && rect.left - tipRect.width - gap < margin) {
      resolvedSide = 'right';
    } else if (
      side === 'right' &&
      rect.right + tipRect.width + gap > window.innerWidth - margin
    ) {
      resolvedSide = 'left';
    }

    let top = 0;
    let left = 0;

    if (resolvedSide === 'top') {
      top = rect.top - tipRect.height - gap;
      left = rect.left + rect.width / 2 - tipRect.width / 2;
    } else if (resolvedSide === 'bottom') {
      top = rect.bottom + gap;
      left = rect.left + rect.width / 2 - tipRect.width / 2;
    } else if (resolvedSide === 'left') {
      top = rect.top + rect.height / 2 - tipRect.height / 2;
      left = rect.left - tipRect.width - gap;
    } else {
      top = rect.top + rect.height / 2 - tipRect.height / 2;
      left = rect.right + gap;
    }

    left = Math.max(margin, Math.min(window.innerWidth - tipRect.width - margin, left));
    top = Math.max(margin, Math.min(window.innerHeight - tipRect.height - margin, top));

    setCoords({ top, left, ready: true });
  }, [open, side, content]);

  if (!content) {
    return children;
  }

  return (
    <span
      ref={triggerRef}
      onMouseEnter={scheduleShow}
      onMouseLeave={hide}
      onFocus={scheduleShow}
      onBlur={hide}
      onMouseDown={hide}
      className={`inline-flex ${className}`}
    >
      {children}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={tooltipRef}
            role="tooltip"
            data-testid="relay-tooltip"
            style={{
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              opacity: coords.ready ? 1 : 0,
            }}
            className="fixed z-[110] pointer-events-none max-w-[260px] rounded-lg bg-[#181B22] text-[#F8FAFC] border border-white/10 px-2.5 py-1.5 text-[11.5px] leading-snug font-normal shadow-[0_8px_24px_rgba(15,23,42,0.22)] transition-opacity duration-100"
          >
            {content}
          </div>,
          document.body
        )}
    </span>
  );
}
