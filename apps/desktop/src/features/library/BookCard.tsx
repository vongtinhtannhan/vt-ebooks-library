import React, { useEffect, useState } from 'react';
import type { BookWithDetails } from '../../types';
import { Book as BookIcon, Play, Info } from 'lucide-react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { tauriClient } from '../../services/tauri-client';

interface BookCardProps {
  bookWithDetails: BookWithDetails;
}

export const BookCard: React.FC<BookCardProps> = ({ bookWithDetails }) => {
  const { book, authors, files, cover } = bookWithDetails;
  const { openReader, setSelectedBook } = useLibraryStore();
  const [coverUrl, setCoverUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (cover?.file_path_or_cache_key) {
      tauriClient.reader
        .readCover(cover.file_path_or_cache_key)
        .then((bytes) => {
          if (!active) return;
          const blob = new Blob([new Uint8Array(bytes)], { type: 'image/jpeg' });
          const url = URL.createObjectURL(blob);
          setCoverUrl(url);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
      if (coverUrl) URL.revokeObjectURL(coverUrl);
    };
  }, [cover?.file_path_or_cache_key]);

  const authorNames = authors.map((a) => a.name).join(', ') || 'Unknown Author';
  const primaryFile = files[0];

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl bg-slate-800/80 border border-slate-700/60 shadow-md transition-all duration-200 hover:-translate-y-1 hover:border-emerald-500/50 hover:shadow-xl hover:shadow-emerald-950/20">
      {/* Cover Aspect Ratio 3:4 */}
      <div className="relative aspect-[3/4] w-full bg-slate-900/90 overflow-hidden flex items-center justify-center">
        {coverUrl ? (
          <img
            src={coverUrl}
            alt={book.title}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
          />
        ) : (
          <div className="flex flex-col items-center justify-center p-4 text-center">
            <BookIcon className="w-12 h-12 text-slate-600 mb-2" />
            <span className="text-xs font-medium text-slate-400 line-clamp-2">{book.title}</span>
          </div>
        )}

        {/* Hover overlay with Quick Read and Details */}
        <div className="absolute inset-0 bg-slate-950/70 backdrop-blur-xs opacity-0 transition-opacity duration-200 group-hover:opacity-100 flex items-center justify-center gap-3">
          {primaryFile && (
            <button
              onClick={() => openReader(bookWithDetails, primaryFile)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-emerald-600 text-white font-medium text-xs hover:bg-emerald-500 shadow-lg cursor-pointer"
              title="Read Now"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Read</span>
            </button>
          )}
          <button
            onClick={() => setSelectedBook(bookWithDetails)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-800 border border-slate-600 text-slate-200 font-medium text-xs hover:bg-slate-700 cursor-pointer"
            title="Book Details"
          >
            <Info className="w-3.5 h-3.5" />
            <span>Details</span>
          </button>
        </div>
      </div>

      {/* Info */}
      <div className="flex flex-1 flex-col p-3">
        <h3
          className="text-sm font-semibold text-slate-100 line-clamp-1 title-font group-hover:text-emerald-400 transition-colors"
          title={book.title}
        >
          {book.title}
        </h3>
        <p className="text-xs text-slate-400 line-clamp-1 mt-0.5" title={authorNames}>
          {authorNames}
        </p>

        {/* Format Tags */}
        <div className="mt-auto pt-2.5 flex flex-wrap gap-1 items-center">
          {files.map((f) => (
            <span
              key={f.id}
              className="px-1.5 py-0.5 rounded text-[10px] font-mono uppercase bg-slate-700/80 text-emerald-400 border border-slate-600/50"
            >
              {f.format}
            </span>
          ))}
          {files.length === 0 && (
            <span className="text-[10px] text-amber-500 font-medium">No files</span>
          )}
        </div>
      </div>
    </div>
  );
};
