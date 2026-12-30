import React, { useEffect, useState } from 'react';
import { BarChart3, BookOpen, CheckCircle2, Files, HardDrive, RefreshCw } from 'lucide-react';
import { tauriClient } from '../../services/tauri-client';
import { useI18nStore } from '../../stores/useI18nStore';
import type { LibraryStats } from '../../types';

export const LibraryStatsModal: React.FC = () => {
  const { t } = useI18nStore();
  const [stats, setStats] = useState<LibraryStats | null>(null);
  const [error, setError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let isCurrent = true;
    setIsLoading(true);
    setError(false);

    tauriClient.library.getStats()
      .then((result) => {
        if (isCurrent) setStats(result);
      })
      .catch((cause) => {
        console.error('Failed to load library statistics:', cause);
        if (isCurrent) setError(true);
      })
      .finally(() => {
        if (isCurrent) setIsLoading(false);
      });

    return () => { isCurrent = false; };
  }, [reloadKey]);

  const readingRows = stats ? [
    { key: 'unread', label: t('statusUnread'), count: stats.reading_status.unread, color: 'bg-slate-400' },
    { key: 'reading', label: t('statusReading'), count: stats.reading_status.reading, color: 'bg-amber-400' },
    { key: 'completed', label: t('statusCompleted'), count: stats.reading_status.completed, color: 'bg-emerald-400' },
  ] : [];
  const largestFormatCount = Math.max(1, ...(stats?.formats.map((format) => format.files) ?? []));

  return (
    <section aria-labelledby="library-stats-title" className="mx-auto flex max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900">
        <header className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/20 bg-emerald-500/10 text-emerald-400">
              <BarChart3 className="h-5 w-5" />
            </span>
            <div>
              <h2 id="library-stats-title" className="text-base font-bold text-slate-100">{t('libraryStatsTitle')}</h2>
              <p className="mt-0.5 text-xs text-slate-400">{t('libraryStatsSubtitle')}</p>
            </div>
          </div>
        </header>

        <div className="overflow-y-auto p-6">
          {isLoading ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-3 text-sm text-slate-400" role="status">
              <RefreshCw className="h-6 w-6 animate-spin text-emerald-400" />
              <span>{t('loadingLibraryStats')}</span>
            </div>
          ) : error || !stats ? (
            <div className="flex min-h-56 flex-col items-center justify-center gap-4 text-center">
              <p role="alert" className="text-sm text-red-300">{t('libraryStatsError')}</p>
              <button
                type="button"
                onClick={() => setReloadKey((key) => key + 1)}
                className="flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {t('retry')}
              </button>
            </div>
          ) : (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <SummaryCard icon={BookOpen} label={t('statsBooks')} value={stats.total_books} />
                <SummaryCard icon={Files} label={t('statsFiles')} value={stats.total_files} />
                <SummaryCard icon={CheckCircle2} label={t('statsAvailableFiles')} value={`${stats.available_files}/${stats.total_files}`} />
                <SummaryCard icon={HardDrive} label={t('statsSources')} value={stats.total_sources} />
              </div>

              <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-200">{t('statsReadingStatus')}</h3>
                  <span className="text-[11px] text-slate-500">{stats.total_books.toLocaleString()} {t('statsBooksUnit')}</span>
                </div>
                <div className="space-y-4">
                  {readingRows.map((row) => {
                    const percent = stats.total_books > 0 ? (row.count / stats.total_books) * 100 : 0;
                    return (
                      <div key={row.key}>
                        <div className="mb-1.5 flex items-center justify-between text-xs">
                          <span className="text-slate-300">{row.label}</span>
                          <span className="tabular-nums text-slate-400">{row.count.toLocaleString()} <span className="text-slate-600">({Math.round(percent)}%)</span></span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                          <div className={`h-full rounded-full ${row.color}`} style={{ width: `${percent}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>

              <section className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                <div className="mb-4 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-200">{t('statsByFormat')}</h3>
                  <span className="text-[11px] text-slate-500">{stats.formats.length} {t('statsFormatsUnit')}</span>
                </div>
                {stats.formats.length === 0 ? (
                  <p className="py-3 text-center text-xs text-slate-500">{t('statsNoFormats')}</p>
                ) : (
                  <div className="space-y-3">
                    {stats.formats.map((format) => (
                      <div key={format.format} className="grid grid-cols-[4rem_minmax(0,1fr)_auto] items-center gap-3">
                        <span className="truncate text-xs font-semibold uppercase text-slate-300">{format.format || '—'}</span>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${(format.files / largestFormatCount) * 100}%` }} />
                        </div>
                        <span className="whitespace-nowrap text-right text-[11px] tabular-nums text-slate-400">
                          {format.files.toLocaleString()} {t('statsFilesUnit')} · {format.books.toLocaleString()} {t('statsBooksUnit')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <p className="text-center text-[11px] text-slate-500">{t('libraryStatsFooter')}</p>
            </div>
          )}
        </div>
    </section>
  );
};

interface SummaryCardProps {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string | number;
}

const SummaryCard: React.FC<SummaryCardProps> = ({ icon: Icon, label, value }) => (
  <div className="min-w-0 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
    <div className="mb-2 flex items-center gap-2 text-[11px] text-slate-400">
      <Icon className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
      <span className="truncate">{label}</span>
    </div>
    <div className="truncate text-lg font-bold tabular-nums text-slate-100">{typeof value === 'number' ? value.toLocaleString() : value}</div>
  </div>
);
