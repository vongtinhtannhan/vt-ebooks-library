import React, { useEffect, useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';
import { useI18nStore } from '../../stores/useI18nStore';
import { extras } from '../../services/extras-client';
import { DownloadQueue } from './DownloadQueue';
import { askConfirm } from '../../services/confirm';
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
  Lock,
  KeyRound,
} from 'lucide-react';

export const OpdsCatalogModal: React.FC = () => {
  const { t } = useI18nStore();
  const { sources, loadBooks, catalogCredentials, setCatalogCredentials } = useLibraryStore();
  const [catalogs, setCatalogs] = useState<RemoteCatalog[]>([]);
  const [activeCatalog, setActiveCatalog] = useState<RemoteCatalog | null>(null);
  const [currentFeed, setCurrentFeed] = useState<OpdsFeed | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [targetSourceId, setTargetSourceId] = useState('');
  const onlineSources = sources.filter((source) => source.availability === 'online');
  const targetSource = onlineSources.find((source) => source.id === targetSourceId) ?? onlineSources[0];
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Add catalog form state
  const [newTitle, setNewTitle] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showAuthFields, setShowAuthFields] = useState(false);
  const [showCatalogAuthPrompt, setShowCatalogAuthPrompt] = useState(false);
  const [catalogUsername, setCatalogUsername] = useState('');
  const [catalogPassword, setCatalogPassword] = useState('');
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
      alert(`${t('addCatalogFailed')}: ${err?.message || err}`);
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
      const added = await tauriClient.opds.addCatalog({
        title: newTitle.trim() || 'Remote OPDS Catalog',
        base_url: newUrl.trim(),
        username: newUsername.trim() || undefined,
        password: newPassword || undefined,
      });

      if (newUsername.trim()) {
        setCatalogCredentials(added.id, { username: newUsername.trim(), password: newPassword });
        await extras.saveSecret(`opds:${added.id}`, newUsername.trim(), newPassword).catch(console.warn);
      }

      setNewTitle('');
      setNewUrl('');
      setNewUsername('');
      setNewPassword('');
      setShowAuthFields(false);
      await loadCatalogs();
    } catch (err: any) {
      setErrorMsg(`Kết nối OPDS thất bại: ${err?.message || err}`);
    } finally {
      setIsAdding(false);
    }
  };

  const handleRemoveCatalog = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (await askConfirm('Bạn có chắc muốn xoá kho sách OPDS này?')) {
      try {
        await tauriClient.opds.removeCatalog(id);
        setCatalogCredentials(id, null);
        await extras.deleteSecret(`opds:${id}`).catch(console.warn);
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

  const openFeed = async (
    url: string,
    pushHistory = true,
    customCreds?: { username: string; password?: string },
    catalogOrigin?: string,
    credentialCatalog?: RemoteCatalog,
  ) => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const creds = customCreds || (activeCatalog ? catalogCredentials[activeCatalog.id] : undefined);
      const authOrigin = catalogOrigin || activeCatalog?.base_url;
      let sameOrigin = false;
      try {
        sameOrigin = !!authOrigin && new URL(url, authOrigin).origin === new URL(authOrigin).origin;
      } catch (_) {}
      const allowedCreds = sameOrigin ? creds : undefined;
      const feed = await tauriClient.opds.fetchFeed(url, allowedCreds?.username, allowedCreds?.password, authOrigin);
      setCurrentFeed(feed);
      setShowCatalogAuthPrompt(false);
      if (pushHistory) {
        setHistory((prev) => [...prev, url]);
      }
    } catch (err: any) {
      const message = err?.message || String(err);
      const requiresAuth = /\b(401|403)\b|unauthori[sz]ed|forbidden/i.test(message);
      const targetCatalog = credentialCatalog || activeCatalog;
      if (requiresAuth && targetCatalog) {
        setCatalogUsername(catalogCredentials[targetCatalog.id]?.username || '');
        setCatalogPassword('');
        setShowCatalogAuthPrompt(true);
        setErrorMsg('Kho sách yêu cầu đăng nhập lại.');
      } else {
        setErrorMsg(`Lỗi tải feed OPDS: ${message}`);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectCatalog = async (catalog: RemoteCatalog) => {
    setActiveCatalog(catalog);
    setShowCatalogAuthPrompt(false);
    setHistory([catalog.base_url]);

    let creds = catalogCredentials[catalog.id];
    if (!creds) {
      const saved = await extras.loadSecret(`opds:${catalog.id}`).catch(() => null);
      if (saved) {
        creds = { username: saved[0], password: saved[1] };
        setCatalogCredentials(catalog.id, creds);
      }
    }

    openFeed(catalog.base_url, false, creds, catalog.base_url, catalog);
  };

  const handleCatalogLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeCatalog || !catalogUsername.trim()) return;
    const credentials = { username: catalogUsername.trim(), password: catalogPassword };
    setCatalogCredentials(activeCatalog.id, credentials);
    await extras.saveSecret(`opds:${activeCatalog.id}`, credentials.username, credentials.password ?? '').catch(console.warn);
    setCatalogPassword('');
    await openFeed(activeCatalog.base_url, false, credentials, activeCatalog.base_url, activeCatalog);
  };

  const handleGoBack = () => {
    if (history.length <= 1) {
      setActiveCatalog(null);
      setCurrentFeed(null);
      setHistory([]);
      setShowCatalogAuthPrompt(false);
      return;
    }
    const newHist = [...history];
    newHist.pop(); // remove current
    const prevUrl = newHist[newHist.length - 1];
    setHistory(newHist);
    openFeed(prevUrl, false);
  };

  const handleDownload = async (acquisitionUrl: string, mimeType: string | undefined, title: string) => {
    if (!targetSource) {
      alert(t('needSource'));
      return;
    }

    const mime = mimeType?.toLowerCase().split(';')[0].trim();
    const urlExtension = acquisitionUrl.split(/[?#]/, 1)[0].match(/\.(epub|pdf|cbz|fb2)$/i)?.[1].toLowerCase();
    const ext = mime === 'application/pdf' ? 'pdf'
      : mime?.includes('epub') ? 'epub'
      : mime === 'application/vnd.comicbook+zip' || mime === 'application/x-cbz' ? 'cbz'
      : mime === 'application/x-fictionbook+xml' || mime === 'application/fb2+xml' ? 'fb2'
      : urlExtension ?? (mime?.includes('zip') ? 'epub' : '');
    if (!ext) {
      alert(`Định dạng tải xuống chưa được hỗ trợ (${mimeType || 'không rõ MIME'}). Hỗ trợ EPUB, PDF, CBZ và FB2.`);
      return;
    }
    const cleanTitle = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').trim().replace(/[. ]+$/g, '').substring(0, 100) || 'book';
    const filename = `${cleanTitle}.${ext}`;
    const creds = activeCatalog ? catalogCredentials[activeCatalog.id] : undefined;
    const sameOrigin = (() => {
      try { return !!activeCatalog && new URL(acquisitionUrl, activeCatalog.base_url).origin === new URL(activeCatalog.base_url).origin; }
      catch { return false; }
    })();

    try {
      const jobId = await tauriClient.opds.startDownload({
        url: acquisitionUrl,
        filename,
        destination_source_id: targetSource.id,
        mime_type: mimeType,
        username: sameOrigin ? creds?.username : undefined,
        password: sameOrigin ? creds?.password : undefined,
        auth_origin: activeCatalog?.base_url,
      });
      setDownloadNotice(`Đang tải và nhập "${title}" vào "${targetSource.name}"...`);
      while (true) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const job = await tauriClient.opds.getDownload(jobId);
        if (job?.state === 'completed') {
          await loadBooks();
          setDownloadNotice(`Đã tải và nhập "${title}" vào thư viện.`);
          break;
        }
        if (!job || job.state === 'failed' || job.state === 'cancelled') {
          setDownloadNotice(`Không thể tải hoặc nhập "${title}". Hãy kiểm tra nguồn và thử lại.`);
          break;
        }
      }
    } catch (err: any) {
      alert(`${t('downloadFailed')}: ${err?.message || err}`);
    }
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-800 h-[calc(100vh-6rem)]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-3">
            <Globe className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
                <span>{t('opdsCatalogs')}</span>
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
            {onlineSources.length > 1 && (
              <label className="flex items-center gap-1.5 text-xs text-slate-400">
                <span>Lưu vào:</span>
                <select
                  value={targetSource?.id ?? ''}
                  onChange={(e) => setTargetSourceId(e.target.value)}
                  className="max-w-[180px] rounded-lg border border-slate-700 bg-slate-900 px-2 py-1.5 text-slate-200"
                >
                  {onlineSources.map((source) => (
                    <option key={source.id} value={source.id}>{source.name}</option>
                  ))}
                </select>
              </label>
            )}
            {activeCatalog && (
              <button
                onClick={handleGoBack}
                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>{t('back')}</span>
              </button>
            )}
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
                  {t('publicCatalogs')}
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
                  <div className="p-3 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-200">Standard Ebooks</p>
                      <p className="text-[11px] text-slate-400">{t('standardEbooksDesc')}</p>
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
                      {t('add')}
                    </button>
                  </div>

                  <div className="p-3 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-semibold text-slate-200">Feedbooks Public</p>
                      <p className="text-[11px] text-slate-400">{t('feedbooksDesc')}</p>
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
                      {t('add')}
                    </button>
                  </div>
                </div>
              </div>

              {/* Add Custom Catalog Form */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/60">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <Plus className="w-4 h-4 text-emerald-400" />
                    <span>Thêm nguồn OPDS tùy chỉnh (OPDS 1.x / 2.0 Feed)</span>
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowAuthFields(!showAuthFields)}
                    className={`flex items-center gap-1 text-[11px] px-2.5 py-1 rounded-lg border transition-all cursor-pointer font-medium ${
                      showAuthFields || newUsername
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <Lock className="w-3 h-3" />
                    <span>{showAuthFields ? 'Ẩn đăng nhập' : 'Tài khoản / Mật khẩu (Basic Auth)'}</span>
                  </button>
                </div>

                <form onSubmit={handleAddCatalog} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Tên nguồn sách</label>
                      <input
                        type="text"
                        placeholder="VD: Calibre Server, Kavita..."
                        value={newTitle}
                        onChange={(e) => setNewTitle(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-500 placeholder:text-slate-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Địa chỉ Feed URL *</label>
                      <input
                        type="url"
                        required
                        placeholder="VD: http://192.168.1.10:8080/opds"
                        value={newUrl}
                        onChange={(e) => setNewUrl(e.target.value)}
                        className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-500 font-mono placeholder:text-slate-500"
                      />
                    </div>
                  </div>

                  {/* Authentication fields (Username / Password) */}
                  {showAuthFields && (
                    <div className="p-3.5 rounded-xl bg-slate-950/60 border border-amber-500/30 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-xs text-amber-300 font-medium">
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>Xác thực HTTP Basic Auth (Dành cho Calibre, Kavita, Komga, Ubooquity...)</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Tài khoản (Username)</label>
                          <input
                            type="text"
                            autoComplete="off"
                            placeholder="Nhập tên tài khoản"
                            value={newUsername}
                            onChange={(e) => setNewUsername(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-500 placeholder:text-slate-500"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">Mật khẩu (Password)</label>
                          <input
                            type="password"
                            autoComplete="new-password"
                            placeholder="Nhập mật khẩu"
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-amber-500 placeholder:text-slate-500"
                          />
                        </div>
                      </div>
                      <p className="text-[10px] text-slate-500">
                        * Mật khẩu được lưu trong Windows Credential Manager; chỉ gửi tới đúng origin HTTPS của catalog.
                      </p>
                    </div>
                  )}

                  <div className="flex items-center gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={isAdding}
                      className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium shadow-md cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>{isAdding ? 'Đang kết nối OPDS...' : 'Kết nối nguồn OPDS'}</span>
                    </button>
                    {!showAuthFields && !newUsername && (
                      <button
                        type="button"
                        onClick={() => setShowAuthFields(true)}
                        className="text-[11px] text-slate-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Lock className="w-3 h-3" />
                        <span>Cần nhập tài khoản/mật khẩu?</span>
                      </button>
                    )}
                  </div>
                </form>
              </div>

              {/* Configured Catalogs */}
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
                  Nguồn OPDS của tôi ({catalogs.length})
                </h3>
                {catalogs.length === 0 ? (
                  <p className="text-xs text-slate-500">Chưa kết nối nguồn OPDS nào.</p>
                ) : (
                  <div className="space-y-2">
                    {catalogs.map((c) => {
                      const hasAuth = !!catalogCredentials[c.id];
                      return (
                        <div
                          key={c.id}
                          onClick={() => handleSelectCatalog(c)}
                          className="flex items-center justify-between p-3.5 rounded-xl bg-slate-900/70 border border-slate-700/60 hover:border-emerald-500/50 hover:bg-slate-900 transition-colors cursor-pointer group"
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <p className="text-xs font-semibold text-slate-200 group-hover:text-emerald-400">
                                {c.title}
                              </p>
                              {hasAuth && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] bg-amber-500/10 text-amber-300 border border-amber-500/20 font-medium">
                                  <Lock className="w-2.5 h-2.5" />
                                  Có tài khoản
                                </span>
                              )}
                            </div>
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
                              className="p-1.5 rounded text-slate-500 hover:text-red-400 hover:bg-slate-800 transition-colors"
                              title="Xoá nguồn OPDS"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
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
                  <p className="text-xs">{t('loadingFeed')}</p>
                </div>
              )}

              {errorMsg && (
                <div className="p-4 rounded-xl bg-red-950/40 border border-red-800/60 text-red-200 text-xs">
                  {errorMsg}
                </div>
              )}

              {showCatalogAuthPrompt && activeCatalog && (
                <form onSubmit={handleCatalogLogin} className="max-w-xl space-y-3 rounded-xl border border-amber-700/60 bg-amber-950/30 p-4">
                  <h3 className="flex items-center gap-2 text-xs font-semibold text-amber-200"><KeyRound className="h-4 w-4" />Đăng nhập lại {activeCatalog.title}</h3>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-[11px] text-slate-300">
                      <span>Tài khoản</span>
                      <input required autoComplete="username" value={catalogUsername} onChange={(event) => setCatalogUsername(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-50" />
                    </label>
                    <label className="space-y-1 text-[11px] text-slate-300">
                      <span>Mật khẩu</span>
                      <input type="password" autoComplete="current-password" value={catalogPassword} onChange={(event) => setCatalogPassword(event.target.value)} className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-50" />
                    </label>
                  </div>
                  <button type="submit" disabled={isLoading} className="rounded-lg bg-amber-600 px-3 py-2 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50">Đăng nhập và thử lại</button>
                </form>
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
                                {entry.authors.join(', ') || t('unknownAuthor')}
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
                                  onClick={() => handleDownload(acquisition.href, acquisition.mime_type || undefined, entry.title)}
                                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium cursor-pointer shadow"
                                >
                                  <Download className="w-3.5 h-3.5" />
                                  <span>{t('download')}</span>
                                </button>
                              ) : (
                                <span className="text-[10px] text-slate-500 italic">{t('noDownload')}</span>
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
                        <span>{t('nextPage')}</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </div>
        <DownloadQueue />
    </div>
  );
};
