'use client';

import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div className="h-screen w-screen bg-[#E6EAF0] flex items-center justify-center p-6">
      <div className="max-w-md w-full rounded-2xl bg-white border border-[#CBD5E1] shadow-xl p-6 text-center space-y-3">
        <div className="mx-auto h-11 w-11 rounded-xl bg-amber-50 border border-amber-200 text-amber-600 flex items-center justify-center">
          <AlertTriangle size={20} strokeWidth={1.85} />
        </div>
        <h2 className="text-[16px] font-semibold text-[#0F172A]">
          Gözlənilməz interfeys xətası baş verdi
        </h2>
        <p className="text-[12.5px] text-[#475569] leading-relaxed">
          Sənədləriniz və məlumat bazası tam qorunub — heç bir sənəd silinməyib. Davam etmək üçün
          görünüşü yeniləyin.
        </p>
        {error?.message && (
          <div className="rounded-lg bg-[#F8FAFC] border border-[#CBD5E1] px-3 py-2 font-mono text-[11px] text-[#64748B] break-words">
            {error.message.slice(0, 180)}
          </div>
        )}
        <div className="pt-1 flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[13px] font-medium shadow-sm transition-colors"
          >
            <RefreshCw size={14} strokeWidth={2} />
            <span>Görünüşü bərpa et</span>
          </button>
          <a
            href="/inbox"
            className="inline-flex items-center px-3.5 py-2 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-[#334155] text-[13px] font-medium transition-colors"
          >
            Gələnlərə qayıt
          </a>
        </div>
      </div>
    </div>
  );
}
