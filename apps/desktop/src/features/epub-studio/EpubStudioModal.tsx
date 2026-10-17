import React, { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauri-client';
import type { BookFile, BookWithDetails, EpubEditSession, EpubResource, EpubValidationIssue } from '../../types';
import {
  Edit3,
  Save,
  CheckCircle,
  FileCode,
  FolderTree,
  X,
  Share2,
  FileText,
  AlertTriangle,
} from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';

export const EpubStudioModal: React.FC<{
  book: BookWithDetails;
  file: BookFile;
  onClose: () => void;
}> = ({ book, file, onClose }) => {
  const [session, setSession] = useState<EpubEditSession | null>(null);
  const [resources, setResources] = useState<EpubResource[]>([]);
  const [selectedResource, setSelectedResource] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [validationIssues, setValidationIssues] = useState<EpubValidationIssue[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);

  useEffect(() => {
    initSession();
    return () => {
      if (session) {
        tauriClient.editor.closeSession(session.id).catch(() => {});
      }
    };
  }, [file.id]);

  const initSession = async () => {
    setIsLoading(true);
    try {
      const sess = await tauriClient.editor.openSession(file.id);
      setSession(sess);
      const res = await tauriClient.editor.listResources(sess.working_dir);
      setResources(res);

      // Select first text resource by default (e.g. content.opf or first xhtml)
      const firstText = res.find((r) => r.is_text && (r.relative_path.endsWith('.xhtml') || r.relative_path.endsWith('.opf')));
      if (firstText) {
        handleSelectResource(sess.working_dir, firstText.relative_path);
      }
    } catch (err: any) {
      alert(`Failed to open EPUB Studio session: ${err?.message || err}`);
      onClose();
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectResource = async (workdir: string, relPath: string) => {
    setSelectedResource(relPath);
    try {
      const content = await tauriClient.editor.readResource(workdir, relPath);
      setFileContent(content);
    } catch (err) {
      console.error('Failed to read resource:', err);
    }
  };

  const handleSaveResource = async () => {
    if (!session || !selectedResource) return;
    setIsSaving(true);
    try {
      await tauriClient.editor.saveResource(session.working_dir, selectedResource, fileContent);
      setStatusNotice('Resource saved to working copy');
      setTimeout(() => setStatusNotice(null), 2500);
    } catch (err: any) {
      alert(`Save resource failed: ${err?.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  const handleValidate = async () => {
    if (!session) return;
    try {
      const issues = await tauriClient.editor.validate(session.working_dir);
      setValidationIssues(issues);
      if (issues.length === 0) {
        setStatusNotice('EPUB packaging structure is completely valid!');
        setTimeout(() => setStatusNotice(null), 3000);
      }
    } catch (err: any) {
      alert(`Validation error: ${err?.message || err}`);
    }
  };

  const handleExportSaveAs = async () => {
    if (!session) return;
    try {
      const targetPath = await save({
        title: 'Save As EPUB',
        defaultPath: `${book.book.title}_edited.epub`,
        filters: [{ name: 'EPUB Ebook', extensions: ['epub'] }],
      });

      if (targetPath && typeof targetPath === 'string') {
        const exported = await tauriClient.editor.exportEpub(
          session.id,
          session.working_dir,
          targetPath,
          true
        );
        alert(`Successfully exported EPUB to:\n${exported}`);
      }
    } catch (err: any) {
      alert(`Export failed: ${err?.message || err}`);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-md p-4">
      <div className="relative w-full max-w-6xl h-[92vh] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-3.5 bg-slate-950/80">
          <div className="flex items-center gap-3">
            <Edit3 className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <span>EPUB Studio</span>
                <span className="text-xs font-normal text-slate-400">— {book.book.title}</span>
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={handleValidate}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 cursor-pointer"
            >
              <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
              <span>Validate</span>
            </button>

            <button
              onClick={handleSaveResource}
              disabled={isSaving || !selectedResource}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium cursor-pointer disabled:opacity-40"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Save File</span>
            </button>

            <button
              onClick={handleExportSaveAs}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Export (Save As)</span>
            </button>

            <button
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer ml-2"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Notice Banner */}
        {statusNotice && (
          <div className="bg-emerald-950/80 border-b border-emerald-800/60 px-6 py-1.5 text-xs text-emerald-300">
            {statusNotice}
          </div>
        )}

        {/* Studio Workspace Body */}
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
            <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
            <p className="text-xs">Unpacking EPUB into isolated workspace...</p>
          </div>
        ) : (
          <div className="flex-1 flex overflow-hidden">
            {/* Left File Tree */}
            <div className="w-72 border-r border-slate-800 bg-slate-950/40 flex flex-col">
              <div className="p-3 border-b border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <FolderTree className="w-3.5 h-3.5 text-emerald-400" />
                <span>EPUB Package Files</span>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                {resources.map((res) => (
                  <button
                    key={res.relative_path}
                    onClick={() => handleSelectResource(session!.working_dir, res.relative_path)}
                    className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs font-mono flex items-center gap-2 truncate cursor-pointer transition-colors ${
                      selectedResource === res.relative_path
                        ? 'bg-emerald-950/60 text-emerald-300 border border-emerald-800/60'
                        : 'text-slate-300 hover:bg-slate-800/60'
                    }`}
                  >
                    {res.is_text ? (
                      <FileCode className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    ) : (
                      <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    )}
                    <span className="truncate">{res.relative_path}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Center / Right Editor Area */}
            <div className="flex-1 flex flex-col overflow-hidden bg-slate-950/70">
              {/* File tab bar */}
              <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900/40 text-xs font-mono text-slate-400">
                <span>{selectedResource || 'No file selected'}</span>
                {validationIssues.length > 0 && (
                  <span className="text-amber-400 flex items-center gap-1 text-[11px]">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    <span>{validationIssues.length} issues found</span>
                  </span>
                )}
              </div>

              {/* Text editor */}
              <div className="flex-1 overflow-hidden p-4">
                <textarea
                  value={fileContent}
                  onChange={(e) => setFileContent(e.target.value)}
                  className="w-full h-full bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-slate-200 focus:outline-none focus:border-emerald-500/80 resize-none leading-relaxed selection:bg-emerald-500/30"
                  spellCheck={false}
                />
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
