import React, { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauri-client';
import { extras } from '../../services/extras-client';
import { useI18nStore } from '../../stores/useI18nStore';
import { useEscape } from '../../services/useEscape';
import type { BookFile, BookWithDetails, CalibreInfo } from '../../types';
import { RefreshCw, CheckCircle2, AlertCircle, X, ArrowRight } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';

export const ConversionModal: React.FC<{
  book: BookWithDetails;
  file: BookFile;
  onClose: () => void;
}> = ({ book, file, onClose }) => {
  const { t } = useI18nStore();
  const { loadBooks } = useLibraryStore();
  useEscape(onClose);
  const [calibreInfo, setCalibreInfo] = useState<CalibreInfo | null>(null);
  const [targetFormat, setTargetFormat] = useState<'epub' | 'pdf' | 'mobi' | 'azw3' | 'txt'>('epub');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [progress, setProgress] = useState<number | null>(null);

  useEffect(() => {
    tauriClient.conversion.detect().then(setCalibreInfo).catch(console.error);
  }, []);

  useEffect(() => {
    if (!jobId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const job = await tauriClient.conversion.getConversion(jobId);
        if (!active) return;
        if (!job) {
          setStatusMsg('Không tìm thấy tác vụ chuyển đổi. Hãy đóng và thử lại.');
          return;
        }
        setProgress(job.status === 'running' || job.status === 'queued' ? job.progress ?? 0 : null);
        if (job.status === 'completed') {
          setStatusMsg(`Chuyển đổi hoàn tất: ${job.output_path ?? ''}`);
          await loadBooks();
          return;
        }
        if (job.status === 'failed' || job.status === 'cancelled') {
          setStatusMsg(`Chuyển đổi ${job.status === 'failed' ? 'thất bại' : 'đã hủy'}: ${job.logs ?? 'Không có chi tiết lỗi.'}`);
          return;
        }
        setStatusMsg('Đang chuyển đổi…');
        timer = setTimeout(poll, 800);
      } catch (error) {
        if (active) {
          setStatusMsg(`Không thể kiểm tra trạng thái chuyển đổi: ${String(error)}`);
          timer = setTimeout(poll, 2000);
        }
      }
    };
    void poll();
    return () => { active = false; clearTimeout(timer); };
  }, [jobId, loadBooks]);

  useEffect(() => {
    const availableTargets = ['epub', 'pdf', 'mobi', 'azw3', 'txt'] as const;
    const firstDifferent = availableTargets.find((format) => format !== file.format.toLowerCase());
    if (firstDifferent) setTargetFormat(firstDifferent);
  }, [file.id, file.format]);

  const handleStartConversion = async () => {
    setIsSubmitting(true);
    setStatusMsg(null);
    try {
      const id = await tauriClient.conversion.startConversion(file.id, targetFormat);
      setJobId(id);
      setStatusMsg('Đang chờ bắt đầu chuyển đổi…');
    } catch (err: any) {
      setStatusMsg(`Chuyển đổi thất bại: ${err?.message || err}`);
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
            <h2 className="text-base font-bold text-slate-100">{t('convertTitle')}</h2>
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
              <span className="font-semibold text-slate-300">{t('calibreStatus')}: </span>
              {calibreInfo?.is_installed ? (
                <span className="text-emerald-400 font-medium">{t('installed')}</span>
              ) : (
                <span className="text-amber-400 font-medium">{t('notDetected')}</span>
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
            <p className="text-xs text-slate-400">{t('targetBook')}</p>
            <p className="text-sm font-semibold text-slate-100 mt-0.5 truncate">{book.book.title}</p>
            <p className="text-xs text-slate-400 font-mono mt-0.5 truncate">{file.relative_path}</p>
          </div>

          {/* Conversion Flow */}
          <div className="flex items-center justify-between p-4 rounded-xl bg-slate-900/80 border border-slate-700">
            <div className="text-center">
              <span className="text-[10px] text-slate-400 uppercase font-semibold">{t('sourceFormat')}</span>
              <div className="mt-1 px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-mono uppercase text-slate-200 border border-slate-700">
                {file.format}
              </div>
            </div>

            <ArrowRight className="w-5 h-5 text-emerald-400 shrink-0 mx-2" />

            <div className="text-center">
              <span className="text-[10px] text-slate-400 uppercase font-semibold">{t('targetFormat')}</span>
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
            <div className={`p-3 rounded-lg border text-xs ${/thất bại|Không thể|Không tìm thấy|đã hủy/.test(statusMsg) ? 'bg-red-950/40 border-red-800/40 text-red-300' : 'bg-emerald-950/40 border-emerald-800/40 text-emerald-300'}`}>
              {statusMsg}
            </div>
          )}

          {progress !== null && jobId && (
            <div className="flex items-center gap-3 text-xs text-slate-300">
              <div role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} className="h-2 flex-1 overflow-hidden rounded-full bg-slate-700">
                <div className="h-full bg-emerald-500 transition-all" style={{ width: `${progress}%` }} />
              </div>
              <span className="font-mono">{progress}%</span>
              <button onClick={() => void extras.cancelConversion(jobId)} className="cursor-pointer rounded border border-slate-600 px-2 py-1 hover:bg-slate-700">
                Hủy chuyển đổi
              </button>
            </div>
          )}

          {/* Actions */}
          <div className="pt-2 flex justify-end gap-3">
            <button
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
            >
              {t('cancel')}
            </button>
            <button
              onClick={handleStartConversion}
              disabled={isSubmitting || !calibreInfo?.is_installed}
              className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow-md cursor-pointer disabled:opacity-40"
            >
              {isSubmitting ? t('starting') : t('convert')}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
