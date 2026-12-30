import { BarChart3, BookOpen, Copy, FolderOpen, Globe, HardDrive, Heart, Library, Settings, StickyNote, Trash2 } from 'lucide-react';
import { useTr } from '../services/use-tr';
import appLogo from '../assets/vt-ebooks-library-logo.svg';
import { useLibraryStore, type PageId } from '../stores/useLibraryStore';
import { useI18nStore } from '../stores/useI18nStore';

export function Sidebar({ version }: { version: string }) {
  const { page, navigate, sources } = useLibraryStore();
  const { t } = useI18nStore();
  const tr = useTr();
  const offline = sources.some((source) => source.availability === 'offline');

  const groups: { label?: string; items: { id: PageId; label: string; icon: typeof Library; badge?: number; warn?: boolean }[] }[] = [
    { items: [
      { id: 'library', label: t('navLibrary'), icon: Library },
      { id: 'reading', label: t('statusReading'), icon: BookOpen },
      { id: 'favorites', label: tr('Yêu thích', 'Favourites'), icon: Heart },
      { id: 'collections', label: tr('Bộ sưu tập', 'Collections'), icon: FolderOpen },
      { id: 'notes', label: tr('Ghi chú', 'Notes'), icon: StickyNote },
    ] },
    { label: t('navManage'), items: [
      { id: 'sources', label: t('sources'), icon: HardDrive, badge: sources.length, warn: offline },
      { id: 'opds', label: t('opdsCatalogs'), icon: Globe },
      { id: 'duplicates', label: tr('Sách trùng', 'Duplicates'), icon: Copy },
      { id: 'trash', label: tr('Thùng rác', 'Trash'), icon: Trash2 },
      { id: 'stats', label: t('libraryStats'), icon: BarChart3 },
      { id: 'settings', label: t('settings'), icon: Settings },
    ] },
  ];

  // Collapses to an icon rail on narrow windows.
  return (
    <nav aria-label={t('navMain')} className="flex w-14 shrink-0 flex-col gap-1 overflow-y-auto border-r border-slate-800 bg-slate-900 p-2 lg:w-52">
      <div className="mb-3 flex items-center gap-2 px-1">
        <img src={appLogo} alt="" aria-hidden="true" className="h-8 w-8 shrink-0 rounded-lg bg-white object-contain p-0.5" />
        <div className="hidden min-w-0 lg:block">
          <h1 className="truncate text-xs font-bold text-slate-100">{t('appTitle')}</h1>
          {version && <p className="font-mono text-[10px] text-slate-500">v{version}</p>}
        </div>
      </div>
      {groups.map((group, index) => (
        <div key={index} className="space-y-0.5">
          {group.label && (
            <p className="mt-3 border-t border-slate-800 pt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-500 lg:px-2">
              <span className="hidden lg:inline">{group.label}</span>
            </p>
          )}
          {group.items.map(({ id, label, icon: Icon, badge, warn }) => (
            <button
              key={id}
              onClick={() => navigate(id)}
              title={label}
              aria-label={label}
              aria-current={page === id ? 'page' : undefined}
              className={`relative flex w-full cursor-pointer items-center justify-center gap-2.5 rounded-lg px-2.5 py-2 text-xs font-medium lg:justify-start ${
                page === id ? 'bg-emerald-600 text-white' : 'text-slate-300 hover:bg-slate-800'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="hidden truncate lg:inline">{label}</span>
              {badge !== undefined && <span className="ml-auto hidden font-mono text-[10px] opacity-70 lg:inline">{badge}</span>}
              {warn && <span title={t('statusOffline')} className="absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-400" />}
            </button>
          ))}
        </div>
      ))}
    </nav>
  );
}
