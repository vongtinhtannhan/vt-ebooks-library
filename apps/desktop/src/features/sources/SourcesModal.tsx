import React, { useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useI18nStore } from '../../stores/useI18nStore';
import { tauriClient } from '../../services/tauri-client';
import { askConfirm } from '../../services/confirm';
import {
  HardDrive,
  FolderPlus,
  RefreshCw,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  X,
  FolderOpen,
} from 'lucide-react';

export const SourcesModal: React.FC = () => {
  const { sources, loadSources, startScan } = useLibraryStore();
  const { t } = useI18nStore();

  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [kind, setKind] = useState<'local' | 'smb'>('local');
  const [isAdding, setIsAdding] = useState(false);
  const [message, setMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const handlePickDirectory = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory: true,
        multiple: false,
        title: t('browseFolder'),
      });
      if (selected && typeof selected === 'string') {
        setRootPath(selected);
        if (!name) {
          const folderName = selected.split(/[\/\\]/).filter(Boolean).pop();
          if (folderName) setName(folderName);
        }
      }
    } catch (err) {
      console.error('Failed to open directory picker dialog:', err);
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !rootPath.trim()) {
      alert('Vui lòng nhập đầy đủ tên nguồn và đường dẫn thư mục!');
      return;
    }

    setIsAdding(true);
    setMessage(null);
    try {
      await tauriClient.sources.add({
        name: name.trim(),
        root_path: rootPath.trim(),
        kind,
        mode: 'reference',
      });
      setName('');
      setRootPath('');
      await loadSources();
      setMessage({ text: 'Đã thêm nguồn sách thành công!', type: 'success' });
    } catch (err) {
      console.error('Failed to add source:', err);
      setMessage({ text: 'Lỗi khi thêm nguồn sách: ' + String(err), type: 'error' });
    } finally {
      setIsAdding(false);
    }
  };

  const handleCheckSource = async (sourceId: string) => {
    try {
      await tauriClient.sources.check(sourceId);
      await loadSources();
    } catch (err) {
      console.error('Failed to check source:', err);
    }
  };

  const handleRemoveSource = async (sourceId: string) => {
    if (await askConfirm(t('confirmDeleteSource'))) {
      try {
        await tauriClient.sources.remove(sourceId, true);
        await loadSources();
        setMessage({ text: t('deleteSourceSuccess'), type: 'success' });
      } catch (err) {
        console.error('Failed to remove source:', err);
        setMessage({ text: t('deleteSourceError') + ': ' + String(err), type: 'error' });
      }
    }
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-800">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold text-slate-100">{t('sourcesTitle')}</h2>
          </div>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6">
          {message && (
            <div
              className={`p-3 rounded-xl text-xs flex items-center justify-between ${
                message.type === 'success'
                  ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800'
                  : 'bg-red-950/60 text-red-300 border border-red-800'
              }`}
            >
              <span>{message.text}</span>
              <button onClick={() => setMessage(null)} className="cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Add Source Form */}
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/80">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-2">
              <FolderPlus className="w-4 h-4 text-emerald-400" />
              <span>{t('addNewSource')}</span>
            </h3>
            <form onSubmit={handleAddSource} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t('sourceName')}</label>
                  <input
                    type="text"
                    placeholder={t('sourceNamePlaceholder')}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">{t('sourceType')}</label>
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as 'local' | 'smb')}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-xs cursor-pointer"
                  >
                    <option value="local">{t('localFolder')}</option>
                    <option value="smb">{t('networkSMB')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">{t('folderPath')}</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder={kind === 'local' ? 'C:\\Books hoặc D:\\Ebooks' : '\\\\192.168.1.100\\Books'}
                    value={rootPath}
                    onChange={(e) => setRootPath(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={handlePickDirectory}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium transition-colors cursor-pointer"
                    title={t('browseFolder')}
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{t('browseFolder')}</span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 pt-1">
                <p className="text-[11px] text-slate-500">{t('modeReference')} · Chế độ sao chép vào thư viện ứng dụng hiện chưa được hỗ trợ.</p>
                <div>
                  <button
                    type="submit"
                    disabled={isAdding}
                    className="w-full flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors shadow-md shadow-emerald-950/20 cursor-pointer disabled:opacity-50"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>{isAdding ? '...' : t('addSourceBtn')}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>

          {/* List of Configured Sources */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              {t('configuredSources')} ({sources.length})
            </h3>
            {sources.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">{t('noSourcesYet')}</p>
            ) : (
              <div className="space-y-3">
                {sources.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between p-4 rounded-xl bg-slate-900/70 border border-slate-700/60"
                  >
                    <div className="space-y-1 overflow-hidden pr-3">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-200">{s.name}</span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-slate-800 text-slate-400 border border-slate-700">
                          {s.kind}
                        </span>
                        {s.availability === 'online' ? (
                          <span className="flex items-center gap-1 text-[11px] text-emerald-400 font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{t('statusOnline')}</span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-[11px] text-amber-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>{t('statusOffline')}</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 font-mono truncate" title={s.root_path}>
                        {s.root_path}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {t('lastScanned')}: {s.last_scan_at ? new Date(s.last_scan_at).toLocaleString() : t('never')}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleCheckSource(s.id)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs border border-slate-600 transition-colors cursor-pointer"
                        title={t('checkAvailability')}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => startScan(s.id)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{t('scanSource')}</span>
                      </button>
                      <button
                        onClick={() => handleRemoveSource(s.id)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-red-950/60 text-slate-400 hover:text-red-400 border border-slate-600 hover:border-red-800 transition-colors cursor-pointer"
                        title={t('removeSource')}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
  );
};
