import React, { useState } from 'react';
import { useLibraryStore } from '../../stores/useLibraryStore';
import { X, Play, Save, CheckCircle, FileText, RefreshCw } from 'lucide-react';
import { tauriClient } from '../../services/tauri-client';

export const BookDetailModal: React.FC = () => {
  const { selectedBook, setSelectedBook, openReader, loadBooks, openConversion, openStudio } =
    useLibraryStore();

  const [title, setTitle] = useState(selectedBook?.book.title || '');
  const [authorStr, setAuthorStr] = useState(
    selectedBook?.authors.map((a) => a.name).join(', ') || ''
  );
  const [description, setDescription] = useState(selectedBook?.book.description || '');
  const [isSaving, setIsSaving] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);

  if (!selectedBook) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    setSavedSuccess(false);

    try {
      const authors = authorStr
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const updated = await tauriClient.library.updateBook(selectedBook.book.id, {
        title,
        description: description || undefined,
        authors,
      });

      setSelectedBook(updated);
      await loadBooks();
      setSavedSuccess(true);
      setTimeout(() => setSavedSuccess(false), 2000);
    } catch (err) {
      console.error('Failed to update book:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const formatFileSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
      <div className="relative w-full max-w-2xl rounded-2xl bg-slate-800 border border-slate-700 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-700/80 px-6 py-4">
          <h2 className="text-lg font-bold text-slate-100 line-clamp-1">Book Details</h2>
          <button
            onClick={() => setSelectedBook(null)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-700/60 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6">
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Title
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                required
                className="w-full px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Authors (comma separated)
              </label>
              <input
                type="text"
                value={authorStr}
                onChange={(e) => setAuthorStr(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-sm"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-slate-400 mb-1.5">
                Description / Synopsis
              </label>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 text-sm resize-none"
              />
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="submit"
                disabled={isSaving}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-xs shadow-md cursor-pointer disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                <span>{isSaving ? 'Saving...' : 'Save Metadata'}</span>
              </button>
              {savedSuccess && (
                <span className="flex items-center gap-1.5 text-xs text-emerald-400">
                  <CheckCircle className="w-4 h-4" />
                  <span>Metadata saved!</span>
                </span>
              )}
            </div>
          </form>

          {/* Linked Files Section */}
          <div className="pt-4 border-t border-slate-700/80">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-3">
              Linked Book Files ({selectedBook.files.length})
            </h3>
            <div className="space-y-2">
              {selectedBook.files.map((file) => (
                <div
                  key={file.id}
                  className="flex items-center justify-between p-3 rounded-xl bg-slate-900/60 border border-slate-700/60"
                >
                  <div className="flex items-center gap-3 overflow-hidden">
                    <div className="w-9 h-9 rounded-lg bg-emerald-950/80 border border-emerald-800/40 flex items-center justify-center text-emerald-400 uppercase text-xs font-bold shrink-0">
                      {file.format}
                    </div>
                    <div className="overflow-hidden">
                      <p className="text-xs font-medium text-slate-200 truncate" title={file.relative_path}>
                        {file.relative_path}
                      </p>
                      <p className="text-[11px] text-slate-500 mt-0.5">
                        {formatFileSize(file.size)} • Status: {file.status}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 ml-3">
                    {file.format.toLowerCase() === 'epub' && (
                      <button
                        onClick={() => {
                          setSelectedBook(null);
                          openStudio(selectedBook, file);
                        }}
                        className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-medium border border-slate-700 transition-colors cursor-pointer"
                        title="Edit EPUB Package in Studio"
                      >
                        <FileText className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Studio</span>
                      </button>
                    )}

                    <button
                      onClick={() => {
                        setSelectedBook(null);
                        openConversion(selectedBook, file);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white text-xs font-medium border border-slate-700 transition-colors cursor-pointer"
                      title="Convert Format"
                    >
                      <RefreshCw className="w-3.5 h-3.5 text-teal-400" />
                      <span>Convert</span>
                    </button>

                    <button
                      onClick={() => {
                        setSelectedBook(null);
                        openReader(selectedBook, file);
                      }}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-emerald-600 text-slate-200 hover:text-white text-xs font-medium border border-slate-600 hover:border-emerald-500 transition-colors cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Read</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
