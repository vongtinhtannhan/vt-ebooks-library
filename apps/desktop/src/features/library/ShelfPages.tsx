import { useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { tauriClient } from '../../services/tauri-client';
import { extras, type Collection } from '../../services/extras-client';
import { changeBooks } from '../../services/book-actions';
import { askConfirm } from '../../services/confirm';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { useToastStore } from '../../stores/useToastStore';
import { useTr } from '../../services/use-tr';
import type { BookWithDetails } from '../../types';
import { BookCard } from './BookCard';
import { BulkBar } from './BulkBar';

const gridClass = 'grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6';
const button = 'cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-700';

function useShelf(filters: { favorite?: boolean; trashed?: boolean; collection?: string }) {
  // Reload whenever the catalog is reloaded.
  const revision = useLibraryStore((state) => state.books);
  const [books, setBooks] = useState<BookWithDetails[] | null>(null);
  const key = JSON.stringify(filters);
  useEffect(() => {
    let active = true;
    tauriClient.library.listBooks(200, 0, undefined, 'title-asc', 'all', 'all', filters)
      .then((result) => { if (active) setBooks(result ?? []); })
      .catch((error) => { console.warn('Could not load shelf:', error); if (active) setBooks([]); });
    return () => { active = false; };
  }, [revision, key]);
  return books;
}

function Shelf({ books, empty }: { books: BookWithDetails[] | null; empty: string }) {
  const viewMode = useLibraryStore((state) => state.viewMode);
  if (books?.length === 0) return <p className="text-sm text-slate-400">{empty}</p>;
  return (
    <>
      <BulkBar />
      <div className={viewMode === 'grid' ? gridClass : 'space-y-2'}>
        {books?.map((book) => <BookCard key={book.book.id} bookWithDetails={book} layout={viewMode} />)}
      </div>
    </>
  );
}

export function FavoritesPage() {
  const tr = useTr();
  const books = useShelf({ favorite: true });
  return (
    <section className="space-y-4">
      <h2 className="text-base font-bold text-slate-100">{tr('Yêu thích', 'Favourites')}</h2>
      <Shelf books={books} empty={tr('Chưa có sách yêu thích. Mở menu ⋮ trên một cuốn sách để thêm.', 'No favourites yet. Use the ⋮ menu on a book.')} />
    </section>
  );
}

function CollectionBooks({ id }: { id: string }) {
  const tr = useTr();
  const books = useShelf({ collection: id });
  return <Shelf books={books} empty={tr('Bộ sưu tập này chưa có sách. Chọn nhiều sách rồi "Thêm vào bộ sưu tập".', 'This collection is empty. Select books, then add them to it.')} />;
}

export function CollectionsPage() {
  const tr = useTr();
  const revision = useLibraryStore((state) => state.books);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const [name, setName] = useState('');
  useEffect(() => {
    extras.collections().then((result) => setCollections(result ?? [])).catch(console.warn);
  }, [revision]);
  const selected = collections.find((item) => item.id === current);

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-base font-bold text-slate-100">{tr('Bộ sưu tập', 'Collections')}</h2>
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            void changeBooks(async () => setCurrent(await extras.createCollection(name))).then((ok) => ok && setName(''));
          }}
        >
          <input value={name} onChange={(event) => setName(event.target.value)} maxLength={100} placeholder={tr('Tên bộ sưu tập mới', 'New collection name')} className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs text-slate-100" />
          <button type="submit" className="cursor-pointer rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white">{tr('Tạo', 'Create')}</button>
        </form>
      </div>
      <div className="flex flex-wrap gap-2">
        {collections.map((item) => (
          <button key={item.id} onClick={() => setCurrent(item.id)} aria-pressed={item.id === current} className={`${button} ${item.id === current ? '!border-emerald-500' : ''}`}>
            {item.name} <span className="text-slate-500">{item.book_count}</span>
          </button>
        ))}
      </div>
      {selected && (
        <>
          <button
            className={`${button} text-red-300`}
            onClick={async () => {
              if (await askConfirm(tr(`Xóa bộ sưu tập "${selected.name}"? Sách vẫn còn trong thư viện.`, `Delete the collection "${selected.name}"? Books stay in the library.`))) {
                if (await changeBooks(() => extras.deleteCollection(selected.id))) setCurrent(null);
              }
            }}
          >
            {tr('Xóa bộ sưu tập', 'Delete collection')}
          </button>
          <CollectionBooks key={selected.id} id={selected.id} />
        </>
      )}
      {collections.length === 0 && <p className="text-sm text-slate-400">{tr('Chưa có bộ sưu tập nào.', 'No collections yet.')}</p>}
    </section>
  );
}

export function TrashPage() {
  const tr = useTr();
  const books = useShelf({ trashed: true });
  const restore = (ids: string[]) => void changeBooks(() => extras.setTrashed(ids, false));
  const destroy = async (ids: string[]) => {
    const confirmed = await askConfirm(tr(
      `Chuyển TỆP của ${ids.length} sách vào Thùng rác Windows và xóa khỏi thư viện?\nGhi chú và tiến độ đọc sẽ mất. Trên ổ mạng, Windows có thể xóa hẳn tệp.`,
      `Move the FILES of ${ids.length} book(s) to the Windows Recycle Bin and remove them from the library?\nNotes and progress are lost. On network drives Windows may delete the files permanently.`,
    ));
    if (!confirmed) return;
    await changeBooks(async () => {
      const failed = await extras.deleteFiles(ids);
      if (failed) useToastStore.getState().push(tr(`Không xóa được tệp của ${failed} sách (ổ đĩa đang ngắt hoặc tệp đang mở).`, `${failed} book(s) could not be removed (drive unplugged or file in use).`), 'error');
    });
  };

  return (
    <section className="space-y-3">
      <h2 className="text-base font-bold text-slate-100">{tr('Thùng rác', 'Trash')}</h2>
      <p className="text-xs text-slate-400">{tr('Sách ở đây bị ẩn khỏi thư viện nhưng tệp vẫn còn nguyên.', 'These books are hidden from the library; their files are untouched.')}</p>
      {books && books.length > 0 && (
        <div className="flex gap-2">
          <button className={button} onClick={() => restore(books.map((b) => b.book.id))}>{tr('Khôi phục tất cả', 'Restore all')}</button>
          <button className={`${button} text-red-300`} onClick={() => void destroy(books.map((b) => b.book.id))}>{tr('Xóa tệp tất cả', 'Delete all files')}</button>
        </div>
      )}
      {books?.length === 0 && <p className="text-sm text-slate-400">{tr('Thùng rác trống.', 'The trash is empty.')}</p>}
      <ul className="space-y-2">
        {books?.map((item) => (
          <li key={item.book.id} className="flex items-center gap-3 rounded-xl border border-slate-700 bg-slate-800/80 p-3">
            <Trash2 className="h-4 w-4 shrink-0 text-slate-500" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-slate-100">{item.book.title}</p>
              <p className="truncate text-xs text-slate-500">{item.files.map((f) => f.relative_path).join(', ')}</p>
            </div>
            <button className={button} onClick={() => restore([item.book.id])}>{tr('Khôi phục', 'Restore')}</button>
            <button className={`${button} text-red-300`} onClick={() => void destroy([item.book.id])}>{tr('Xóa tệp', 'Delete files')}</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DuplicatesPage() {
  const tr = useTr();
  const revision = useLibraryStore((state) => state.books);
  const [groups, setGroups] = useState<BookWithDetails[][] | null>(null);
  useEffect(() => {
    extras.duplicates().then((result) => setGroups(result ?? [])).catch(() => setGroups([]));
  }, [revision]);

  return (
    <section className="space-y-4">
      <h2 className="text-base font-bold text-slate-100">{tr('Sách trùng', 'Duplicates')}</h2>
      <p className="text-xs text-slate-400">{tr('Sách có cùng nội dung tệp, hoặc cùng tên và tác giả. "Giữ cuốn này" gộp mọi tệp vào một cuốn; tệp trên đĩa không bị xóa. Có thể tách lại trong Chi tiết sách.', 'Books with identical files, or the same title and authors. "Keep this one" merges all files into one book; no file is deleted. You can split again in Book details.')}</p>
      {groups?.length === 0 && <p className="text-sm text-slate-400">{tr('Không phát hiện sách trùng.', 'No duplicates found.')}</p>}
      {groups?.map((group) => (
        <ul key={group.map((b) => b.book.id).join()} className="divide-y divide-slate-700 rounded-xl border border-slate-700 bg-slate-800/80">
          {group.map((item) => (
            <li key={item.book.id} className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-semibold text-slate-100">{item.book.title}</p>
                <p className="truncate text-xs text-slate-400">{item.authors.map((a) => a.name).join(', ')}</p>
                {item.files.map((file) => <p key={file.id} className="truncate font-mono text-[11px] text-slate-500">{file.relative_path}</p>)}
              </div>
              <button
                className={button}
                onClick={async () => {
                  const others = group.filter((b) => b.book.id !== item.book.id).map((b) => b.book.id);
                  if (await askConfirm(tr(`Gộp ${others.length} cuốn khác vào "${item.book.title}"?`, `Merge ${others.length} other book(s) into "${item.book.title}"?`))) {
                    await changeBooks(() => extras.merge(item.book.id, others));
                  }
                }}
              >
                {tr('Giữ cuốn này', 'Keep this one')}
              </button>
            </li>
          ))}
        </ul>
      ))}
    </section>
  );
}
