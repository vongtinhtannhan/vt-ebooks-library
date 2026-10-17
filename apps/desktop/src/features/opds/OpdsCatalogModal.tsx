import React, { useEffect, useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';
import type { OpdsFeed, RemoteCatalog } from '../../types';
import {
  Globe,
  Plus,
  Trash2,
  Download,
  X,
  ChevronRight,
  BookOpen,
  ArrowLeft,
  CheckCircle,
} from 'lucide-react';

export const OpdsCatalogModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { sources, loadBooks } = useLibraryStore();
  const [catalogs, setCatalogs] = useState<RemoteCatalog[]>([]);
  const [activeCatalog, setActiveCatalog] = useState<RemoteCatalog | null>(null);
  const [currentFeed, setCurrentFeed] = useState<OpdsFeed | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add catalog form state
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [isAdding, setIsAdding] = useState(false);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  useEffect(() => {
    loadCatalogs();
  }, []);

  const loadCatalogs = async () => {
    try {
      const list = await tauriClient.opds.listCatalogs();
      setCatalogs(list);
    } catch (err) {
      console.error('Failed to load catalogs:', err);
    }
  };

  const handleAddPreset = async (title: string, url: string) => {
    setIsAdding(true);
    try {
      await tauriClient.opds.addCatalog({ title, base_url: url });
      await loadCatalogs();
    } catch (err: any) {
      alert(`Failed to add preset: ${err?.message || err}`);
    } finally {
      setIsAdding(false);
    }
  };

  const handleAddCatalog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUrl.trim()) return;

    setIsAdding(true);
    setErrorMsg(null);
    try {
      await tauriClient.opds.addCatalog({
        title: newTitle.trim() || 'Remote OPDS Catalog',
        base_url: newUrl.trim(),
      });
      setNewTitle('');
      setNewUrl('');
      await loadCatalogs();
    } catch (err: any) {
      setErrorMsg(`Failed to connect to catalog: ${err?.message || err}`);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveCatalog = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (confirm('Remove this remote catalog?')) {
      try {
        await tauriClient.opds.removeCatalog(id);
        if (activeCatalog?.id === id) {
          setActiveCatalog(null);
          setCurrentFeed(null);
        }
        await loadCatalogs();
      } catch (err) {
        console.error('Failed to remove catalog:', err);
      }
    }
  };

  const openFeed = async (url: string, pushHistory = true) => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const feed = await tauriClient.opds.fetchFeed(url);
      setCurrentFeed(feed);
      if (pushHistory) {
        setHistory((prev) => [...prev, url]);
      }
    } catch (err: any) {
      setErrorMsg(`Failed to fetch feed: ${err?.message || err}`);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectCatalog = (catalog: RemoteCatalog) => {
    setActiveCatalog(catalog);
    setHistory([catalog.base_url]);
    openFeed(catalog.base_url, false);
  };

  const handleGoBack = () => {
    if (history.length <= 1) {
      setActiveCatalog(null);
      setCurrentFeed(null);
      setHistory([]);
      return;
    }
    const newHist = [...history];
    newHist.pop(); // remove current
    const prevUrl = newHist[newHist.length - 1];
    setHistory(newHist);
    openFeed(prevUrl, false);
  };

  const handleDownload = async (acquisitionUrl: string, title: string) => {
    if (sources.length === 0) {
      alert('Please add at least one Storage Source in the Sources tab first.');
      return;
    }

    const targetSource = sources[0]; // Primary source
    const cleanTitle = title.replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 50);
    const filename = `${cleanTitle}.epub`;

    try {
      await tauriClient.opds.startDownload({
        url: acquisitionUrl,
        filename,
        destination_source_id: targetSource.id,
      });

      setDownloadNotice(`Downloading "${title}" to "${targetSource.name}"...`);
      setTimeout(() => {
        setDownloadNotice(null);
        loadBooks();
      }, 4000);
    } catch (err: any) {
      alert(`Download failed: ${err?.message || err}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-5xl h-[88vh] rounded-2xl bg-slate-800 border border-slate-700 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <Globe className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
                <span>OPDS Remote Catalogs</span>
                {currentFeed && (
                  <span className="text-xs font-normal text-slate-400 flex items-center gap-1.5">
                    <ChevronRight className="w-3.5 h-3.5" />
                    <span className="text-emerald-400 font-medium">{currentFeed.title}</span>
                  </span>
                )}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {activeCatalog && (
              <button
                onClick={handleGoBack}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Back</span>
              </button>
            )}
            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-700/60 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Notice Banner */}
        {downloadNotice && (
          <div className="bg-emerald-950/80 border-b border-emerald-800/60 px-6 py-2 text-xs text-emerald-300 flex items-center gap-2">
            <CheckCircle className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{downloadNotice}</span>
          </div>
        )}

        {/* Content Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {!activeCatalog ? (
            /* Catalogs Hub View */
            <div className="space-y-6 max-w-3xl mx-auto">
              {/* Presets */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/60">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Recommended Public OPDS Catalogs
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                  <div className="p-3 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-200">Standard Ebooks</p>
                      <p className="text-[11px] text-slate-400">Public domain curated masterpieces</p>
                    </div>
                    <button
                      onClick={() =>
                        handleAddPreset(
                          'Standard Ebooks',
                          'https://standardebooks.org/opds/all'
                        )
                      }
                      disabled={isAdding}
                      className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                    >
                      Add
                    </button>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-200">Feedbooks Public</p>
                      <p className="text-[11px] text-slate-400">Free open-access collection</p>
                    </div>
                    <button
                      onClick={() =>
                        handleAddPreset(
                          'Feedbooks Public',
                          'https://feedbooks.com/publicdomain/browse.atom'
                        )
                      }
                      disabled={isAdding}
                      className="px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer"
                    >
                      Add
                    </button>
                  </div>
                </div>
              </div>

              {/* Add Custom Catalog Form */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/60">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-emerald-400" />
                  <span>Add Custom OPDS 1.x or 2.0 Feed</span>
                </h3>
                <form onSubmit={handleAddCatalog} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      placeholder="Catalog Name (e.g. Calibre Library)"
                      value={newTitle}
                      onChange={(e) => setNewTitle(e.target.value)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-500"
                    />
                    <input
                      type="url"
                      required
                      placeholder="Feed URL (e.g. http://192.168.1.10:8080/opds)"
                      value={newUrl}
                      onChange={(e) => setNewUrl(e.target.value)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-500 font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={isAdding}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium shadow-md cursor-pointer disabled:opacity-50"
                  >
                    {isAdding ? 'Connecting...' : 'Connect Feed'}
                  </button>
                </form>
              </div>

              {/* Configured Catalogs */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                  My Catalogs ({catalogs.length})
                </h3>
                {catalogs.length === 0 ? (
                  <p className="text-xs text-slate-500">No catalogs connected yet.</p>
                ) : (
                  <div className="space-y-2">
                    {catalogs.map((c) => (
                      <div
                        key={c.id}
                        onClick={() => handleSelectCatalog(c)}
                        className="flex items-center justify-between p-3.5 rounded-xl bg-slate-900/70 border border-slate-700/60 hover:border-emerald-500/50 hover:bg-slate-900 transition-colors cursor-pointer group"
                      >
                        <div>
                          <p className="text-xs font-semibold text-slate-200 group-hover:text-emerald-400">
                            {c.title}
                          </p>
                          <p className="text-[11px] text-slate-400 font-mono truncate max-w-md">
                            {c.base_url}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <span className="px-2 py-0.5 rounded text-[10px] font-mono uppercase bg-slate-800 text-slate-400 border border-slate-700">
                            {c.opds_version}
                          </span>
                          <button
                            onClick={(e) => handleRemoveCatalog(c.id, e)}
                            className="p-1.5 rounded text-slate-500 hover:text-red-400 hover:bg-slate-800"
                            title="Remove catalog"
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
          ) : (
            /* Feed Browser View */
            <div className="space-y-6">
              {isLoading && (
                <div className="flex flex-col items-center justify-center py-16 text-slate-400">
                  <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
                  <p className="text-xs">Fetching OPDS publication feed...</p>
                </div>
              )}

              {errorMsg && (
                <div className="p-4 rounded-xl bg-red-950/40 border border-red-800/60 text-red-200 text-xs">
                  {errorMsg}
                </div>
              )}

              {currentFeed && !isLoading && (
                <>
                  {/* Navigation Links (Subcategories, search, etc.) */}
                  {currentFeed.navigation_links.length > 0 && (
                    <div className="flex flex-wrap gap-2 pb-2">
                      {currentFeed.navigation_links
                        .filter((l) => l.title && l.rel !== 'next' && l.rel !== 'self')
                        .map((l, i) => (
                          <button
                            key={i}
                            onClick={() => openFeed(l.href)}
                            className="px-3 py-1.5 rounded-lg bg-slate-900 border border-slate-700 hover:border-emerald-500 text-xs text-slate-200 cursor-pointer"
                          >
                            {l.title}
                          </button>
                        ))}
                    </div>
                  )}

                  {/* Publications Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {currentFeed.entries.map((entry) => {
                      const acquisition = entry.acquisition_links[0];
                      return (
                        <div
                          key={entry.id}
                          className="flex gap-3 p-3.5 rounded-xl bg-slate-900/70 border border-slate-700/60 hover:border-slate-600 transition-all"
                        >
                          <div className="w-16 h-22 bg-slate-800 rounded-lg overflow-hidden shrink-0 flex items-center justify-center">
                            {entry.image_url ? (
                              <img
                                src={entry.image_url}
                                alt={entry.title}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <BookOpen className="w-6 h-6 text-slate-600" />
                            )}
                          </div>

                          <div className="flex-1 flex flex-col justify-between overflow-hidden">
                            <div>
                              <h4 className="text-xs font-semibold text-slate-100 line-clamp-1" title={entry.title}>
                                {entry.title}
                              </h4>
                              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                                {entry.authors.join(', ') || 'Unknown Author'}
                              </p>
                              {entry.summary && (
                                <p className="text-[11px] text-slate-500 line-clamp-2 mt-1">
                                  {entry.summary}
                                </p>
                              )}
                            </div>

                            <div className="pt-2 flex items-center justify-between">
                              {acquisition ? (
                                <button
                                  onClick={() => handleDownload(acquisition.href, entry.title)}
                                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer shadow"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>Download</span>
                                </button>
                              ) : (
                                <span className="text-[10px] text-slate-500 italic">No direct download</span>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* Pagination Next Page Button */}
                  {currentFeed.next_page_url && (
                    <div className="pt-6 flex justify-center">
                      <button
                        onClick={() => openFeed(currentFeed.next_page_url!)}
                        className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-700 hover:bg-slate-600 text-slate-100 text-xs font-semibold cursor-pointer shadow-lg"
                      >
                        <span>Load Next Page</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
