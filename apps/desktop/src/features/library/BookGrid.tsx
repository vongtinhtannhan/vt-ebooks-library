import React from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { BookCard } from './BookCard';
import { FolderPlus, BookOpen } from 'lucide-react';

export const BookGrid: React.FC = () => {
  const { books, isLoadingBooks, setActiveTab } = useLibraryStore();

  if (isLoadingBooks) {
    return (
      <div className="flex flex-col items-center justify-center h-64 text-slate-400">
        <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
        <p className="text-sm">Loading books from catalog...</p>
      </div>
    );
  }

  if (books.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center p-12 text-center rounded-2xl border border-dashed border-slate-700 bg-slate-800/20 max-w-lg mx-auto mt-12">
        <div className="w-16 h-16 rounded-full bg-emerald-950/60 border border-emerald-800/40 flex items-center justify-center text-emerald-400 mb-4">
          <BookOpen className="w-8 h-8" />
        </div>
        <h3 className="text-lg font-semibold text-slate-200">Your library is currently empty</h3>
        <p className="text-sm text-slate-400 mt-1 mb-6 max-w-sm">
          Add a local folder or network NAS share (UNC path) to scan and import your ebooks.
        </p>
        <button
          onClick={() => setActiveTab('sources')}
          className="flex items-center gap-2 px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition-all shadow-lg shadow-emerald-950/30 cursor-pointer"
        >
          <FolderPlus className="w-4 h-4" />
          <span>Manage Sources & Scan</span>
        </button>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5 pb-12">
      {books.map((b) => (
        <BookCard key={b.book.id} bookWithDetails={b} />
      ))}
    </div>
  );
};
