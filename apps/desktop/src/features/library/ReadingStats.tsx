import { useEffect, useState } from 'react';
import { extras } from '../../services/extras-client';
import { addDays, localDay, readingSummary } from '../../services/library-extras';
import { useTr } from '../../services/use-tr';

const GOAL_KEY = 'vt_reading_goal';

/** Time spent reading and the daily goal. */
export function ReadingStats() {
  const tr = useTr();
  const [days, setDays] = useState<[string, number][]>([]);
  const [goal, setGoal] = useState(() => Number(localStorage.getItem(GOAL_KEY)) || 20);
  const today = localDay();
  useEffect(() => {
    extras.readingDays(addDays(today, -400)).then((result) => setDays(result ?? [])).catch(console.warn);
  }, [today]);
  const summary = readingSummary(days, today);
  const top = Math.max(goal, ...summary.week.map((item) => item.minutes), 1);

  return (
    <section className="space-y-3 rounded-2xl border border-slate-700 bg-slate-800 p-5 text-xs text-slate-300">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-bold text-slate-100">{tr('Thời gian đọc', 'Reading time')}</h3>
        <label className="flex items-center gap-2">
          {tr('Mục tiêu mỗi ngày (phút)', 'Daily goal (minutes)')}
          <input
            type="number"
            min={1}
            max={600}
            value={goal}
            onChange={(event) => {
              const value = Math.max(1, Math.min(600, Number(event.target.value) || 1));
              setGoal(value);
              localStorage.setItem(GOAL_KEY, String(value));
            }}
            className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
          />
        </label>
      </div>
      <p>
        {tr('Hôm nay', 'Today')}: <strong className="text-slate-100">{summary.todayMinutes}/{goal}</strong> {tr('phút', 'min')}
        {' · '}{tr('7 ngày', '7 days')}: <strong className="text-slate-100">{summary.weekMinutes}</strong> {tr('phút', 'min')}
        {' · '}{tr('Chuỗi ngày đọc', 'Streak')}: <strong className="text-slate-100">{summary.streak}</strong> {tr('ngày', 'days')}
      </p>
      <div role="progressbar" aria-label={tr('Mục tiêu hôm nay', 'Today’s goal')} aria-valuenow={Math.min(summary.todayMinutes, goal)} aria-valuemin={0} aria-valuemax={goal} className="h-2 overflow-hidden rounded-full bg-slate-700">
        <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, (summary.todayMinutes / goal) * 100)}%` }} />
      </div>
      <ul className="flex h-28 items-end gap-2">
        {summary.week.map((item) => (
          <li key={item.day} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${item.day}: ${item.minutes} ${tr('phút', 'min')}`}>
            <span className="font-mono text-[10px]">{item.minutes || ''}</span>
            <span className={`w-full rounded-t ${item.minutes >= goal ? 'bg-emerald-500' : 'bg-teal-700'}`} style={{ height: `${(item.minutes / top) * 70}%` }} />
            <span className="text-[10px] text-slate-500">{item.day.slice(8)}/{item.day.slice(5, 7)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
