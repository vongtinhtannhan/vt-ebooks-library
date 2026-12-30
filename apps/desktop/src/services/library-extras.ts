/** Pure helpers for notes export and reading statistics. */

export interface ExportedNote { title: string; quote: string | null; note: string | null; created_at: string }

export function notesToMarkdown(notes: ExportedNote[]) {
  const lines = ['# Ghi chú và đánh dấu', ''];
  let book: string | null = null;
  for (const item of notes) {
    if (item.title !== book) {
      book = item.title;
      lines.push(`## ${book}`, '');
    }
    if (item.quote) lines.push(...item.quote.split(/\r?\n/).map((line) => `> ${line}`), '');
    if (item.note) lines.push(item.note, '');
    lines.push(`_${item.created_at.slice(0, 10)}_`, '');
  }
  return lines.join('\n');
}

/** Calendar day in the user's time zone, as YYYY-MM-DD. */
export function localDay(date = new Date()) {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function addDays(day: string, amount: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

export function readingSummary(days: [string, number][], today: string) {
  const seconds = new Map(days);
  const week = Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6);
    return { day, minutes: Math.round((seconds.get(day) ?? 0) / 60) };
  });
  let streak = 0;
  // A day that is not over yet does not break the streak.
  for (let day = seconds.get(today) ? today : addDays(today, -1); seconds.get(day); day = addDays(day, -1)) streak++;
  return { week, streak, todayMinutes: week[6].minutes, weekMinutes: week.reduce((sum, item) => sum + item.minutes, 0) };
}

const IDLE_LIMIT = 5 * 60_000;

export function countsAsReading(state: { visible: boolean; idleMs: number; speaking: boolean }) {
  // Listening continues with the window in the background.
  return state.speaking || (state.visible && state.idleMs < IDLE_LIMIT);
}
