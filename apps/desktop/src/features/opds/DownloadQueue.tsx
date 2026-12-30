import { useEffect, useState } from 'react';
import { extras, type DownloadRow } from '../../services/extras-client';
import { useTr } from '../../services/use-tr';

const active = (row: DownloadRow) => row.state === 'queued' || row.state === 'running';

/** Recent downloads with their progress. */
export function DownloadQueue() {
  const tr = useTr();
  const [rows, setRows] = useState<DownloadRow[]>([]);
  useEffect(() => {
    let mounted = true;
    const load = () => extras.downloads().then((result) => { if (mounted) setRows(result ?? []); }).catch(console.warn);
    void load();
    const timer = setInterval(load, 1500);
    return () => { mounted = false; clearInterval(timer); };
  }, []);
  if (!rows.length) return null;

  const labels: Record<string, string> = {
    queued: tr('Đang chờ', 'Queued'), running: tr('Đang tải', 'Downloading'),
    completed: tr('Xong', 'Done'), failed: tr('Lỗi hoặc đã hủy', 'Failed or cancelled'),
  };
  const name = (url: string) => decodeURIComponent(url.split('/').filter(Boolean).pop() ?? url);

  return (
    <details open={rows.some(active)} className="border-t border-slate-700 px-6 py-2 text-xs text-slate-300">
      <summary className="cursor-pointer font-semibold">{tr('Hàng đợi tải', 'Downloads')} ({rows.filter(active).length})</summary>
      <ul className="max-h-40 space-y-1.5 overflow-y-auto py-2">
        {rows.map((row) => {
          const percent = row.total_bytes ? Math.round((row.bytes_done / row.total_bytes) * 100) : null;
          return (
            <li key={row.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 truncate" title={row.url}>{name(row.url)} → {row.destination}</span>
              <span className={row.state === 'failed' ? 'text-red-300' : 'text-slate-400'}>
                {labels[row.state] ?? row.state}
                {active(row) && ` ${percent === null ? `${(row.bytes_done / 1048576).toFixed(1)} MB` : `${percent}%`}`}
              </span>
              {active(row) && (
                <button onClick={() => void extras.cancelDownload(row.id)} className="cursor-pointer rounded border border-slate-600 px-2 py-0.5 hover:bg-slate-700">
                  {tr('Hủy', 'Cancel')}
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </details>
  );
}
