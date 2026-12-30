import React from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useI18nStore } from '../../stores/useI18nStore';
import { RefreshCw, CheckCircle2, AlertTriangle, X } from 'lucide-react';

export const GlobalScanProgressModal: React.FC = () => {
  const { globalScan, closeGlobalScan } = useLibraryStore();
  const { t } = useI18nStore();

  if (!globalScan.isScanning && !globalScan.finished) {
    return null;
  }

  const percent =
    globalScan.totalFiles > 0
      ? Math.min(100, Math.round((globalScan.processedFiles / globalScan.totalFiles) * 100))
      : globalScan.finished
      ? 100
      : 0;

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex justify-center px-4 sm:inset-x-auto sm:right-4 sm:justify-end sm:px-0">
      <div className="pointer-events-auto relative w-full max-w-lg rounded-2xl bg-slate-800/95 border border-slate-700 shadow-2xl shadow-black/40 backdrop-blur-md overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            {globalScan.finished ? (
              globalScan.message.includes('có lỗi')
                ? <AlertTriangle className="w-5 h-5 text-amber-400" />
                : <CheckCircle2 className="w-5 h-5 text-emerald-400" />
            ) : (
              <RefreshCw className="w-5 h-5 text-emerald-400 animate-spin" />
            )}
            <h2 className="text-base font-bold text-slate-100">{t('scanAllTitle')}</h2>
          </div>
          {(globalScan.finished || globalScan.isScanning) && (
            <button
              onClick={closeGlobalScan}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-700/60 cursor-pointer"
              title={globalScan.isScanning ? 'Hủy quét' : 'Đóng'}
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>

        {/* Content */}
        <div className="p-6 space-y-5">
          {/* Status Message */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-xs text-slate-300 font-medium">
              <span>{globalScan.currentSourceName ? `${t('scanningSource')}: ${globalScan.currentSourceName}` : t('scanning')}</span>
              <span className="font-mono text-emerald-400">{percent}%</span>
            </div>
            <p className="text-xs text-slate-400 truncate">{globalScan.message}</p>
          </div>

          {/* Progress Bar */}
          <div className="w-full bg-slate-900 rounded-full h-3 p-0.5 border border-slate-700 overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-300 ${
                globalScan.finished
                  ? 'bg-gradient-to-r from-emerald-500 to-teal-400'
                  : 'bg-gradient-to-r from-emerald-600 via-teal-500 to-emerald-400 animate-pulse'
              }`}
              style={{ width: `${percent}%` }}
            />
          </div>

          {/* Detail Counters */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-700/60">
              <span className="text-slate-400 block mb-0.5">{t('sources')}:</span>
              <span className="text-slate-100 font-semibold font-mono">
                {globalScan.currentSourceIndex} / {globalScan.totalSources}
              </span>
            </div>
            <div className="bg-slate-900/60 p-3 rounded-xl border border-slate-700/60">
              <span className="text-slate-400 block mb-0.5">{t('filesScanned')}:</span>
              <span className="text-emerald-400 font-semibold font-mono">
                {globalScan.processedFiles} {globalScan.totalFiles > 0 ? `/ ${globalScan.totalFiles}` : ''}
              </span>
            </div>
          </div>
        </div>

        {/* Footer */}
        {globalScan.finished && (
          <div className="border-t border-slate-700/80 px-6 py-4 bg-slate-900/40 flex justify-end">
            <button
              onClick={closeGlobalScan}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors cursor-pointer"
            >
              {t('close')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
