import React, { useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import {
  FolderPlus,
  RefreshCw,
  HardDrive,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  FolderOpen,
  X,
} from 'lucide-react';
import { tauriClient } from '../../services/tauri-client';
import { open } from '@tauri-apps/plugin-dialog';

export const SourcesModal: React.FC = () => {
  const {
    sources,
    loadSources,
    startScan,
    activeScanJob,
    setActiveTab,
  } = useLibraryStore();

  const [name, setName] = useState('');
  const [rootPath, setRootPath] = useState('');
  const [kind, setKind] = useState<'local' | 'smb'>('local');
  const [isAdding, setIsAdding] = useState(false);

  const handleBrowseFolder = async () => {
    try {
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Select Ebook Folder',
      });
      if (selected && typeof selected === 'string') {
        setRootPath(selected);
        if (!name) {
          const parts = selected.replace(/\\/g, '/').split('/').filter(Boolean);
          setName(parts[parts.length - 1] || 'Ebooks');
        }
      }
    } catch (err) {
      console.error('Failed to open dialog:', err);
    }
  };

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rootPath.trim()) return;

    setIsAdding(true);
    try {
      const detectedKind = rootPath.startsWith('\\\\') ? 'smb' : kind;
      await tauriClient.sources.add({
        name: name.trim() || 'Book Library Source',
        root_path: rootPath.trim(),
        kind: detectedKind,
        mode: 'reference',
      });
      setName('');
      setRootPath('');
      await loadSources();
    } catch (err) {
      console.error('Failed to add source:', err);
      alert(`Error adding source: ${err}`);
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
    if (confirm('Do you want to remove this source? Books in the catalog will remain offline.')) {
      try {
        await tauriClient.sources.remove(sourceId, true);
        await loadSources();
      } catch (err) {
        console.error('Failed to remove source:', err);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-3xl rounded-2xl bg-slate-800 border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <HardDrive className="w-5 h-5 text-emerald-400" />
            <h2 className="text-lg font-bold text-slate-100">Library Storage Sources</h2>
          </div>
          <button
            onClick={() => setActiveTab('library')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-700/60 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Add Source Form */}
          <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/80">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-2">
              <FolderPlus className="w-4 h-4 text-emerald-400" />
              <span>Add New Source (Local or Network NAS / SMB)</span>
            </h3>
            <form onSubmit={handleAddSource} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Source Name</label>
                  <input
                    type="text"
                    placeholder="e.g. My Kindle Library or NAS Books"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Source Type</label>
                  <select
                    value={kind}
                    onChange={(e) => setKind(e.target.value as 'local' | 'smb')}
                    className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-xs"
                  >
                    <option value="local">Local Drive Folder (C:\, D:\, etc.)</option>
                    <option value="smb">Network SMB / UNC Path (\\NAS\Books)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Directory / UNC Path</label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    placeholder="e.g. D:\Ebooks or \\192.168.1.50\Ebooks"
                    value={rootPath}
                    onChange={(e) => setRootPath(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-xs font-mono"
                  />
                  <button
                    type="button"
                    onClick={handleBrowseFolder}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Browse</span>
                  </button>
                </div>
              </div>

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={isAdding}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs shadow-md cursor-pointer disabled:opacity-50"
                >
                  {isAdding ? 'Adding...' : 'Add Source'}
                </button>
              </div>
            </form>
          </div>

          {/* Active Scan Progress if running */}
          {activeScanJob && (
            <div className="p-4 rounded-xl bg-slate-900/80 border border-emerald-500/50 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-400 flex items-center gap-2">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  <span>Scan in Progress ({activeScanJob.state})</span>
                </span>
                <span className="text-slate-400">
                  {activeScanJob.processed_files} / {activeScanJob.total_files} files
                </span>
              </div>
              <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                <div
                  className="bg-emerald-500 h-2 transition-all duration-300"
                  style={{
                    width: `${
                      activeScanJob.total_files > 0
                        ? (activeScanJob.processed_files / activeScanJob.total_files) * 100
                        : 5
                    }%`,
                  }}
                />
              </div>
              {activeScanJob.current_path && (
                <p className="text-[11px] text-slate-400 font-mono truncate">
                  {activeScanJob.current_path}
                </p>
              )}
            </div>
          )}

          {/* Configured Sources List */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              Configured Sources ({sources.length})
            </h3>
            {sources.length === 0 ? (
              <p className="text-xs text-slate-500 py-3">No sources added yet.</p>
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
                            <span>Online</span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 text-[11px] text-amber-400 font-medium">
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Offline / Disconnected</span>
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 font-mono truncate" title={s.root_path}>
                        {s.root_path}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Last scanned: {s.last_scan_at ? new Date(s.last_scan_at).toLocaleString() : 'Never'}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        onClick={() => handleCheckSource(s.id)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs border border-slate-600 transition-colors cursor-pointer"
                        title="Check Availability"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => startScan(s.id)}
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Scan</span>
                      </button>
                      <button
                        onClick={() => handleRemoveSource(s.id)}
                        className="p-2 rounded-lg bg-slate-800 hover:bg-red-950/60 text-slate-400 hover:text-red-400 border border-slate-600 hover:border-red-800 transition-colors cursor-pointer"
                        title="Remove Source"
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
    </div>
  );
};
