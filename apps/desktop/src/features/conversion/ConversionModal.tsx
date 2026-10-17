import React, { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauri-client';
import type { BookFile, BookWithDetails, CalibreInfo } from '../../types';
import { RefreshCw, CheckCircle2, AlertCircle, X, ArrowRight } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';

export const ConversionModal: React.FC<{
  book: BookWithDetails;
  file: BookFile;
  onClose: () => void;
}> = ({ book, file, onClose }) => {
  const { loadBooks } = useLibraryStore();
  const [calibreInfo, setCalibreInfo] = useState<CalibreInfo | null>(null);
  const [targetFormat, setTargetFormat] = useState<'epub' | 'pdf' | 'mobi' | 'azw3' | 'txt'>('epub');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    tauriClient.conversion.detect().then(setCalibreInfo).catch(console.error);
  }, []);

  const handleStartConversion = async () => {
    setIsSubmitting(true);
    setStatusMsg(null);
    try {
      const msg = await tauriClient.conversion.startConversion(file.id, targetFormat);
      setStatusMsg(msg);
      setTimeout(() => {
        loadBooks();
      }, 3000);
    } catch (err: any) {
      setStatusMsg(`Conversion error: ${err?.message || err}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  const availableTargets = ['epub', 'pdf', 'mobi', 'azw3', 'txt'].filter(
    (fmt) => fmt !== file.format.toLowerCase()
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-lg rounded-2xl bg-slate-800 border border-slate-700 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <RefreshCw className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold text-slate-100">Convert Ebook Format</h2>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-700/60 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5">
          {/* Calibre Status */}
          <div className="p-3.5 rounded-xl bg-slate-900/60 border border-slate-700/60 text-xs flex items-center justify-between">
            <div>
              <span className="font-semibold text-slate-300">Calibre Tool Status: </span>
              {calibreInfo?.is_installed ? (
                <span className="text-emerald-400 font-medium">Installed</span>
              ) : (
                <span className="text-amber-400 font-medium">Not detected</span>
              )}
              {calibreInfo?.version && (
                <p className="text-[11px] text-slate-500 mt-0.5">{calibreInfo.version}</p>
              )}
            </div>
            {calibreInfo?.is_installed ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 text-amber-400" />
            )}
          </div>

          {/* Book Info */}
          <div>
            <p className="text-xs text-slate-400">Target Book</p>
            <p className="text-sm font-semibold text-slate-100 mt-0.5 truncate">{book.book.title}</p>
            <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">{file.relative_path}</p>
          </div>

          {/* Conversion Flow */}
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-900/80 border border-slate-700">
            <div className="text-center">
              <span className="text-[10px] text-slate-400 uppercase font-semibold">Source</span>
              <div className="mt-1 px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-mono uppercase text-slate-200 border border-slate-700">
                {file.format}
              </div>
            </div>

            <ArrowRight className="w-5 h-5 text-emerald-400 shrink-0 mx-2" />

            <div className="text-center">
              <span className="text-[10px] text-slate-400 uppercase font-semibold">Target Format</span>
              <div className="mt-1">
                <select
                  value={targetFormat}
                  onChange={(e) => setTargetFormat(e.target.value as any)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-mono uppercase text-emerald-400 border border-emerald-500/50 focus:outline-none"
                >
                  {availableTargets.map((t) => (
                    <option key={t} value={t}>
                      {t.toUpperCase()}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {statusMsg && (
            <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/40 text-xs text-emerald-300">
              {statusMsg}
            </div>
          )}

          {/* Actions */}
          <div className="pt-2 flex justify-end gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              onClick={handleStartConversion}
              disabled={isSubmitting || !calibreInfo?.is_installed}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md cursor-pointer disabled:opacity-40"
            >
              {isSubmitting ? 'Starting...' : 'Convert Ebook'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
