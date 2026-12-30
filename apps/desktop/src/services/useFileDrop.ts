import { useEffect, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { listen } from '@tauri-apps/api/event';
import { extras } from './extras-client';
import { tr } from './use-tr';
import { useLibraryStore } from '../stores/useLibraryStore';
import { useToastStore } from '../stores/useToastStore';

/** Books dropped on the window are copied into the library. */
export function useFileDrop() {
  const [hovering, setHovering] = useState(false);
  useEffect(() => {
    const notify = useToastStore.getState().push;
    const importPaths = async (paths: string[]) => {
      try {
        const result = await extras.importBooks(paths);
        if (!result.copied) {
          notify(tr('Không có sách mới để thêm (đã có trong thư viện hoặc định dạng chưa hỗ trợ).', 'Nothing new to add (already in the library, or unsupported format).'));
          return;
        }
        notify(tr(`Đã chép ${result.copied} sách vào ${result.folder}.`, `Copied ${result.copied} book(s) to ${result.folder}.`));
        const state = useLibraryStore.getState();
        await state.loadSources();
        useLibraryStore.setState({ activeScanJob: result.job });
        state.navigate('library');
      } catch (error) {
        notify(`${tr('Không thêm được sách', 'Could not add books')}: ${(error as { message?: string }).message ?? error}`, 'error');
      }
    };

    const stops: Promise<() => void>[] = [];
    try {
      stops.push(getCurrentWebview().onDragDropEvent((event) => {
        setHovering(event.payload.type === 'enter' || event.payload.type === 'over');
        if (event.payload.type === 'drop') void importPaths(event.payload.paths);
      }));
    } catch (error) {
      console.warn('Drag and drop is unavailable:', error);
    }
    // A watched folder finished rescanning.
    stops.push(listen('library-changed', () => {
      void useLibraryStore.getState().loadBooks();
      void useLibraryStore.getState().loadSources();
    }));
    return () => stops.forEach((stop) => void stop.then((unlisten) => unlisten()).catch(console.warn));
  }, []);
  return hovering;
}
