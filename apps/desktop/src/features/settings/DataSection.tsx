import { useEffect, useState } from 'react';
import { extras } from '../../services/extras-client';
import { askConfirm } from '../../services/confirm';
import { useToastStore } from '../../stores/useToastStore';
import { useTr } from '../../services/use-tr';

const button = 'cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700';

/** Folder watching and the automatic database backups. */
export function DataSection() {
  const tr = useTr();
  const [autoScan, setAutoScan] = useState(false);
  const [backups, setBackups] = useState<string[]>([]);
  const notify = useToastStore.getState().push;
  const report = (error: unknown) => notify((error as { message?: string }).message ?? String(error), 'error');

  const loadBackups = () => extras.backups().then((result) => setBackups(result ?? [])).catch(console.warn);
  useEffect(() => {
    extras.autoScanGet().then((value) => setAutoScan(Boolean(value))).catch(console.warn);
    void loadBackups();
  }, []);

  // library-20260301-101500.000.db
  const label = (name: string) => name.replace(/^library-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d).*$/, '$3/$2/$1 $4:$5 (UTC)');

  const restore = async (name: string) => {
    if (!(await askConfirm(tr(`Khôi phục thư viện về bản ${label(name)}? Thay đổi sau thời điểm đó sẽ mất khỏi thư viện (tệp sách không bị ảnh hưởng).`, `Restore the library to ${label(name)}? Later changes are lost from the library (book files are not touched).`)))) return;
    try {
      const result = await extras.restoreBackup(name);
      notify(result.message);
    } catch (error) {
      report(error);
    }
  };

  return (
    <div className="space-y-3 border-t border-slate-700/60 pt-2 text-xs text-slate-300">
      <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-slate-700 bg-slate-900/60 p-3">
        <input
          type="checkbox"
          checked={autoScan}
          onChange={(event) => {
            const value = event.target.checked;
            setAutoScan(value);
            extras.autoScanSet(value).catch((error) => { setAutoScan(!value); report(error); });
          }}
        />
        <span>
          <span className="block font-medium text-slate-200">{tr('Tự quét khi thư mục nguồn thay đổi', 'Rescan when a source folder changes')}</span>
          <span className="text-slate-400">{tr('Thư mục trên ổ mạng có thể không gửi thông báo thay đổi.', 'Network folders may not report changes.')}</span>
        </span>
      </label>

      <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
        <div className="flex items-center justify-between gap-2">
          <span>
            <span className="block font-medium text-slate-200">{tr('Sao lưu tự động', 'Automatic backups')}</span>
            <span className="text-slate-400">{tr('Mỗi ngày một bản khi mở app, giữ 7 bản gần nhất.', 'One a day when the app starts, the newest 7 are kept.')}</span>
          </span>
          <button className={button} onClick={() => extras.backupNow().then(loadBackups).catch(report)}>{tr('Sao lưu ngay', 'Back up now')}</button>
        </div>
        <ul className="mt-2 space-y-1">
          {backups.map((name) => (
            <li key={name} className="flex items-center justify-between">
              <span className="font-mono text-[11px]">{label(name)}</span>
              <button className={button} onClick={() => void restore(name)}>{tr('Khôi phục', 'Restore')}</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
