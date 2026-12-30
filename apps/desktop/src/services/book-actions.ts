import { extras } from './extras-client';
import { tr } from './use-tr';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useSelectionStore } from '../stores/useSelectionStore';
import { useToastStore } from '../stores/useToastStore';

/** Bumps the revision so every shelf reloads, and reports failures. */
export async function changeBooks(action: () => Promise<unknown>) {
  try {
    await action();
    return true;
  } catch (error) {
    useToastStore.getState().push(`${tr('Không thực hiện được', 'Could not do that')}: ${(error as { message?: string })?.message ?? error}`, 'error');
    return false;
  } finally {
    await useLibraryStore.getState().loadBooks();
  }
}

export async function moveToTrash(ids: string[]) {
  if (!ids.length || !(await changeBooks(() => extras.setTrashed(ids, true)))) return;
  useSelectionStore.getState().clear();
  useLibraryStore.getState().setSelectedBook(null);
  useToastStore.getState().push(
    tr(`Đã chuyển ${ids.length} sách vào thùng rác.`, `Moved ${ids.length} book(s) to the trash.`),
    'success',
    { label: tr('Hoàn tác', 'Undo'), run: () => void changeBooks(() => extras.setTrashed(ids, false)) },
  );
}
