import React, { useEffect, useState } from 'react';
import { extras } from '../../services/extras-client';
import { DataSection } from './DataSection';
import { useI18nStore } from '../../stores/useI18nStore';
import { tauriClient } from '../../services/tauri-client';
import { askConfirm } from '../../services/confirm';
import { applyTheme, savedTheme, type ThemeChoice } from '../../services/theme';
import {
  Settings,
  Globe,
  Moon,
  Database,
  X,
  Check,
  Cloud,
  FolderSync,
  UploadCloud,
  DownloadCloud,
  FolderOpen,
} from 'lucide-react';

export const SettingsModal: React.FC = () => {
  const { language, setLanguage, t } = useI18nStore();
  const [activeTab, setActiveTab] = useState<'general' | 'cloud'>('general');
  const [appVersion, setAppVersion] = useState('');
  const [theme, setTheme] = useState<ThemeChoice>(savedTheme);

  // Cloud Sync state
  const [cloudFolder, setCloudFolder] = useState('');
  const [webdavUrl, setWebdavUrl] = useState('');
  const [webdavUser, setWebdavUser] = useState('');
  const [webdavPass, setWebdavPass] = useState('');
  useEffect(() => {
    setWebdavUrl(localStorage.getItem('vt_webdav_url') ?? '');
    extras.loadSecret('webdav').then((saved) => {
      if (saved) { setWebdavUser(saved[0]); setWebdavPass(saved[1]); }
    }).catch(console.warn);
  }, []);
  const [syncMessage, setSyncMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);

  React.useEffect(() => {
    tauriClient.app.getInfo().then((info) => setAppVersion(info.version)).catch(console.error);
  }, []);

  const handlePickCloudFolder = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        directory: true,
        multiple: false,
        title: 'Chọn thư mục OneDrive hoặc Google Drive...',
      });
      if (selected && typeof selected === 'string') {
        setCloudFolder(selected);
      }
    } catch (err) {
      console.error('Failed to open folder picker:', err);
    }
  };

  const handleBackupFolder = async () => {
    if (!cloudFolder.trim()) {
      alert('Vui lòng chọn hoặc nhập đường dẫn thư mục lưu trữ đám mây.');
      return;
    }
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const res = await tauriClient.cloudSync.backupToFolder(cloudFolder.trim());
      setSyncMessage({ text: res.message, type: 'success' });
    } catch (err) {
      setSyncMessage({ text: 'Lỗi sao lưu: ' + String(err), type: 'error' });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRestore = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog');
      const selected = await open({
        multiple: false,
        title: 'Chọn tệp sao lưu cần khôi phục',
        defaultPath: cloudFolder.trim() || undefined,
        filters: [{ name: 'Cơ sở dữ liệu sao lưu', extensions: ['db'] }],
      });
      if (!selected || typeof selected !== 'string') return;
      if (!(await askConfirm('Khôi phục sẽ thay toàn bộ thư viện hiện tại (sách, tiến độ, ghi chú) bằng bản sao lưu này sau khi khởi động lại. Tiếp tục?'))) return;
      setIsSyncing(true);
      setSyncMessage(null);
      const res = await tauriClient.cloudSync.restoreFromFolder(selected);
      setSyncMessage({ text: res.message, type: 'success' });
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
      setSyncMessage({ text: 'Lỗi khôi phục: ' + message, type: 'error' });
    } finally {
      setIsSyncing(false);
    }
  };

  const handleSyncWebdav = async (reading: boolean) => {
    if (!webdavUrl.trim() || !webdavUser.trim()) {
      alert('Vui lòng nhập WebDAV URL và Tên đăng nhập.');
      return;
    }
    setIsSyncing(true);
    setSyncMessage(null);
    try {
      const credentials = { username: webdavUser.trim(), password: webdavPass };
      localStorage.setItem('vt_webdav_url', webdavUrl.trim());
      await extras.saveSecret('webdav', credentials.username, credentials.password).catch(console.warn);
      const res = reading
        ? await tauriClient.cloudSync.syncReadingWebdav({ ...credentials, endpointUrl: webdavUrl.trim() })
        : await tauriClient.cloudSync.syncWebdav({ ...credentials, endpoint_url: webdavUrl.trim() });
      setSyncMessage({ text: res.message, type: 'success' });
    } catch (err) {
      const message = err && typeof err === 'object' && 'message' in err ? String(err.message) : String(err);
      setSyncMessage({ text: 'Lỗi WebDAV · ' + message, type: 'error' });
    } finally {
      setIsSyncing(false);
    }
  };

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-800 mx-auto max-w-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <Settings className="w-5 h-5 text-emerald-400" />
            <h2 className="text-base font-bold text-slate-100">{t('settingsTitle')}</h2>
          </div>
        </div>

        {/* Tab Selector */}
        <div className="flex border-b border-slate-700/80 bg-slate-900/60 px-6 pt-2 gap-4">
          <button
            onClick={() => setActiveTab('general')}
            className={`pb-2.5 text-xs font-semibold border-b-2 transition-all cursor-pointer ${
              activeTab === 'general'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Chung & Ngôn ngữ
          </button>
          <button
            onClick={() => setActiveTab('cloud')}
            className={`pb-2.5 text-xs font-semibold border-b-2 flex items-center gap-1.5 transition-all cursor-pointer ${
              activeTab === 'cloud'
                ? 'border-emerald-500 text-emerald-400'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Cloud className="w-3.5 h-3.5" />
            <span>Đồng bộ Cloud & WebDAV</span>
          </button>
        </div>

        {/* Content */}
        <div className="p-6 space-y-6 overflow-y-auto">
          {activeTab === 'general' ? (
            <>
              {/* Language Selection */}
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Globe className="w-4 h-4 text-emerald-400" />
                  <span>{t('languageSection')}</span>
                </div>
                <p className="text-xs text-slate-400">{t('languageDesc')}</p>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  {/* Vietnamese Button */}
                  <button
                    type="button"
                    onClick={() => setLanguage('vi')}
                    className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      language === 'vi'
                        ? 'bg-emerald-950/40 border-emerald-500 text-emerald-200 ring-1 ring-emerald-500/50'
                        : 'bg-slate-900/60 border-slate-700 text-slate-300 hover:border-slate-600 hover:bg-slate-900'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold flex items-center gap-2">
                        <span>🇻🇳 Tiếng Việt</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">Tiếng Việt bản địa</div>
                    </div>
                    {language === 'vi' && <Check className="w-4 h-4 text-emerald-400" />}
                  </button>

                  {/* English Button */}
                  <button
                    type="button"
                    onClick={() => setLanguage('en')}
                    className={`flex items-center justify-between p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                      language === 'en'
                        ? 'bg-emerald-950/40 border-emerald-500 text-emerald-200 ring-1 ring-emerald-500/50'
                        : 'bg-slate-900/60 border-slate-700 text-slate-300 hover:border-slate-600 hover:bg-slate-900'
                    }`}
                  >
                    <div>
                      <div className="text-sm font-semibold flex items-center gap-2">
                        <span>🇬🇧 English</span>
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">English (US/UK)</div>
                    </div>
                    {language === 'en' && <Check className="w-4 h-4 text-emerald-400" />}
                  </button>
                </div>
              </div>

              {/* Theme & Appearance */}
              <div className="space-y-3 pt-2 border-t border-slate-700/60">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Moon className="w-4 h-4 text-emerald-400" />
                  <span>{t('appearanceSection')}</span>
                </div>
                <div role="radiogroup" aria-label={t('themeSection')} className="grid grid-cols-3 gap-2">
                  {([['dark', t('themeDark')], ['light', t('themeLight')], ['system', t('themeSystem')]] as const).map(([value, label]) => (
                    <button
                      key={value}
                      type="button"
                      role="radio"
                      aria-checked={theme === value}
                      onClick={() => { applyTheme(value); setTheme(value); }}
                      className={`cursor-pointer rounded-xl border p-3 text-xs font-medium ${
                        theme === value
                          ? 'border-emerald-500 bg-emerald-950/40 text-emerald-200'
                          : 'border-slate-700 bg-slate-900/60 text-slate-300 hover:bg-slate-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <DataSection />

              {/* Storage & Version Info */}
              <div className="space-y-3 pt-2 border-t border-slate-700/60">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  <Database className="w-4 h-4 text-emerald-400" />
                  <span>{t('storageSection')}</span>
                </div>
                <div className="space-y-1.5 text-xs text-slate-400 bg-slate-900/40 p-3 rounded-xl border border-slate-700/50">
                  <div className="flex justify-between">
                    <span>{t('appVersion')}:</span>
                    <span className="font-mono text-slate-200">{appVersion ? `v${appVersion}` : '—'}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Engine:</span>
                    <span className="text-slate-200">Tauri 2.0 + SQLite WAL + Calibre + Web Speech</span>
                  </div>
                </div>
              </div>
            </>
          ) : (
            /* Cloud & WebDAV Sync Tab */
            <div className="space-y-6">
              {syncMessage && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-center justify-between ${
                    syncMessage.type === 'success'
                      ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800'
                      : 'bg-red-950/60 text-red-300 border border-red-800'
                  }`}
                >
                  <span>{syncMessage.text}</span>
                  <button onClick={() => setSyncMessage(null)} className="cursor-pointer">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* OneDrive / Google Drive Folder Sync */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/80 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <FolderSync className="w-4 h-4 text-emerald-400" />
                  <span>Đồng bộ qua Thư mục Cloud (Google Drive / OneDrive)</span>
                </div>
                <p className="text-[11px] text-slate-400">
                  Sao lưu thư viện (kèm tiến độ đọc) vào thư mục OneDrive / Google Drive. Bản sao lưu không gồm tệp sách và ảnh bìa. App không tự đồng bộ: hãy bấm sao lưu ở máy này và khôi phục ở máy kia.
                </p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    placeholder="C:\Users\...\OneDrive\VT_Library_Backup"
                    value={cloudFolder}
                    onChange={(e) => setCloudFolder(e.target.value)}
                    className="flex-1 px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-xs font-mono focus:outline-none focus:border-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handlePickCloudFolder}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium cursor-pointer"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>Chọn...</span>
                  </button>
                </div>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={handleBackupFolder}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>{isSyncing ? 'Đang đồng bộ...' : 'Sao lưu thư viện vào Cloud ngay'}</span>
                </button>
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={handleRestore}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-slate-700 hover:bg-slate-600 text-slate-200 text-xs font-medium cursor-pointer disabled:opacity-50"
                >
                  <FolderOpen className="w-4 h-4" />
                  <span>Khôi phục từ tệp sao lưu...</span>
                </button>
              </div>

              {/* WebDAV Cloud Sync (Nextcloud, Koofr, etc.) */}
              <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-700/80 space-y-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                  <Cloud className="w-4 h-4 text-emerald-400" />
                  <span>Máy chủ WebDAV cá nhân (Nextcloud / OwnCloud / NAS)</span>
                </div>
                <div className="space-y-2">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">WebDAV Endpoint URL</label>
                    <input
                      type="text"
                      placeholder="https://nextcloud.example.com/remote.php/dav/files/user/"
                      value={webdavUrl}
                      onChange={(e) => setWebdavUrl(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Tài khoản (Username)</label>
                      <input
                        type="text"
                        placeholder="admin"
                        value={webdavUser}
                        onChange={(e) => setWebdavUser(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Mật khẩu (Password / App Token)</label>
                      <input
                        type="password"
                        placeholder="••••••••"
                        value={webdavPass}
                        onChange={(e) => setWebdavPass(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
                      />
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void handleSyncWebdav(true)}
                  className="flex items-center justify-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition-all cursor-pointer disabled:opacity-50"
                >
                  <UploadCloud className="w-4 h-4" />
                  <span>Đồng bộ tiến độ và ghi chú EPUB</span>
                </button>
                <button
                  type="button" disabled={isSyncing} onClick={() => void handleSyncWebdav(false)}
                  className="rounded-lg bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-50 hover:bg-slate-700 disabled:opacity-50"
                >Sao lưu SQLite lên WebDAV</button>
                </div>
                {isSyncing && <p role="status" className="text-xs text-slate-300">Đang xử lý yêu cầu…</p>}
              </div>
            </div>
          )}
        </div>
      </div>
  );
};
