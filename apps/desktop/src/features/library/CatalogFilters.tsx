import { FILTER_FORMATS } from '../../services/formats';
import React, { useEffect, useState } from 'react';
import { extras } from '../../services/extras-client';
import { useTr } from '../../services/use-tr';
import { ArrowUpDown, LayoutGrid, List } from 'lucide-react';
import { useLibraryStore, type BookFormatFilter, type ReadingStatusFilter, type SortOption } from '../../stores/useLibraryStore';
import { useI18nStore } from '../../stores/useI18nStore';

const selectClass = 'cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-2 py-1.5 text-xs font-medium text-slate-200 focus:border-emerald-500 focus:outline-none';

export const CatalogFilters: React.FC = () => {
  const { formatFilter, setFormatFilter, statusFilter, setStatusFilter, sortBy, setSortBy, viewMode, setViewMode } = useLibraryStore();
  const { t } = useI18nStore();
  const tr = useTr();
  const { tagFilter, setTagFilter, books } = useLibraryStore();
  const [tags, setTags] = useState<string[]>([]);
  useEffect(() => {
    extras.tags().then((result) => setTags(result ?? [])).catch(() => setTags([]));
  }, [books]);

  return (
    <div className="flex flex-wrap items-center gap-3 border-b border-slate-800/80 pb-3 text-xs text-slate-400">
      <label className="flex items-center gap-1.5">
        {t('format')}
        <select value={formatFilter} onChange={(e) => setFormatFilter(e.target.value as BookFormatFilter)} className={selectClass}>
          <option value="all">{t('statusAll')}</option>
          {FILTER_FORMATS.map((format) => (
            <option key={format} value={format}>{format.toUpperCase()}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        {t('readingStatus')}
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as ReadingStatusFilter)} className={selectClass}>
          <option value="all">{t('statusAll')}</option>
          <option value="unread">{t('statusUnread')}</option>
          <option value="reading">{t('statusReading')}</option>
          <option value="completed">{t('statusCompleted')}</option>
        </select>
      </label>

      {(tags.length > 0 || tagFilter) && (
        <label className="flex items-center gap-1.5">
          {tr('Thẻ', 'Tag')}
          <select value={tagFilter} onChange={(e) => setTagFilter(e.target.value)} className={`${selectClass} max-w-40`}>
            <option value="">{t('statusAll')}</option>
            {tags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
          </select>
        </label>
      )}

      <div className="ml-auto flex items-center gap-2">
        <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
        <select value={sortBy} onChange={(e) => setSortBy(e.target.value as SortOption)} aria-label={t('sortBy')} className={selectClass}>
          <option value="newest">{t('sortNewest')}</option>
          <option value="title-asc">{t('sortTitleAZ')}</option>
          <option value="title-desc">{t('sortTitleZA')}</option>
          <option value="author-asc">{t('sortAuthorAZ')}</option>
          <option value="oldest">{t('sortOldest')}</option>
          <option value="rating">{tr('Đánh giá cao nhất', 'Highest rated')}</option>
          <option value="series">{tr('Theo bộ sách', 'By series')}</option>
        </select>
        <div className="flex rounded-lg border border-slate-700 p-0.5">
          {([['grid', LayoutGrid, t('viewGrid')], ['list', List, t('viewList')]] as const).map(([mode, Icon, label]) => (
            <button
              key={mode}
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              title={label}
              aria-label={label}
              className={`cursor-pointer rounded-md p-1.5 ${viewMode === mode ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:bg-slate-800'}`}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
};
