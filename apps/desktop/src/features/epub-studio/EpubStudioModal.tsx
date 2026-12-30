import React, { useEffect, useRef, useState } from 'react';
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
  Wand2,
  Search,
  Replace,
  Eye,
  Code,
  Sliders,
  ChevronDown,
  ChevronUp,
  Sparkles,
  BookOpen,
} from 'lucide-react';
import { save } from '@tauri-apps/plugin-dialog';
import { askConfirm } from '../../services/confirm';
import { useEscape } from '../../services/useEscape';
import { addIndentStyle, buildPreview, fixPunctuation, setOpfMetadata } from '../../services/epub-cleanup';

const isHtmlFile = (path: string | null) => !!path && /\.x?html?$/i.test(path);

export const EpubStudioModal: React.FC<{
  book: BookWithDetails;
  file: BookFile;
  onClose: () => void;
}> = ({ book, file, onClose }) => {
  const [session, setSession] = useState<EpubEditSession | null>(null);
  const sessionRef = useRef<EpubEditSession | null>(null);
  const [resources, setResources] = useState<EpubResource[]>([]);
  const [selectedResource, setSelectedResource] = useState<string | null>(null);
  const [fileContent, setFileContent] = useState<string>('');
  const [validationIssues, setValidationIssues] = useState<EpubValidationIssue[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  // Dirty state is derived, so every edit path (typing, replace, quick fixes) counts.
  const [savedContent, setSavedContent] = useState('');
  const hasUnsavedChanges = fileContent !== savedContent;
  const [previewHtml, setPreviewHtml] = useState('');

  // Editor View Mode: 'code' or 'preview'
  const [viewMode, setViewMode] = useState<'code' | 'preview'>('code');

  // Find & Replace State
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [matchCount, setMatchCount] = useState(0);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // Quick Metadata Modal State
  const [showMetadataModal, setShowMetadataModal] = useState(false);
  const [metaTitle, setMetaTitle] = useState(book.book.title);
  const [metaAuthor, setMetaAuthor] = useState(book.authors.map((author) => author.name).join(', '));
  const [metaDescription, setMetaDescription] = useState(book.book.description || '');
  const [metaLanguage, setMetaLanguage] = useState('vi');

  // Quick Tools Dropdown
  const [showQuickToolsMenu, setShowQuickToolsMenu] = useState(false);

  const isDisposedRef = useRef(false);

  useEffect(() => {
    isDisposedRef.current = false;
    initSession();
    return () => {
      isDisposedRef.current = true;
      const current = sessionRef.current;
      sessionRef.current = null;
      if (current) {
        tauriClient.editor.closeSession(current.id).catch(() => {});
      }
    };
  }, [file.id]);

  // Global Keyboard shortcuts (Ctrl+F, Ctrl+H, Ctrl+S)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setShowFindReplace(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h') {
        e.preventDefault();
        setShowFindReplace(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveResource();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showFindReplace, session, selectedResource, fileContent]);

  // Recalculate matches whenever fileContent or searchQuery changes
  useEffect(() => {
    if (!searchQuery) {
      setMatchCount(0);
      setCurrentMatchIndex(0);
      return;
    }

    try {
      const flags = caseSensitive ? 'g' : 'gi';
      const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);
      const matches = fileContent.match(regex);
      setMatchCount(matches ? matches.length : 0);
      if (!matches) {
        setCurrentMatchIndex(0);
      }
    } catch (_) {
      setMatchCount(0);
    }
  }, [searchQuery, fileContent, caseSensitive]);

  const initSession = async () => {
    setIsLoading(true);
    try {
      const sess = await tauriClient.editor.openSession(file.id);
      if (isDisposedRef.current) {
        await tauriClient.editor.closeSession(sess.id).catch(() => {});
        return;
      }
      sessionRef.current = sess;
      setSession(sess);
      const res = await tauriClient.editor.listResources(sess.id);
      setResources(res);

      // Select first text resource by default (e.g. content.opf or first xhtml)
      const firstText = res.find((r) => r.is_text && (r.relative_path.endsWith('.xhtml') || r.relative_path.endsWith('.opf')));
      if (firstText) {
        handleSelectResource(sess.id, firstText.relative_path);
      }
    } catch (err: any) {
      alert(`Không thể mở trình chỉnh sửa EPUB: ${err?.message || err}`);
      onClose();
    } finally {
      setIsLoading(false);
    }
  };

  const handleSelectResource = async (sessionId: string, relPath: string) => {
    if (relPath === selectedResource) return;
    if (selectedResource && hasUnsavedChanges) {
      const shouldSave = await askConfirm('Tệp chưa lưu. Bấm OK để lưu trước khi chuyển; Cancel để bỏ thay đổi.');
      if (shouldSave && !(await handleSaveResource())) return;
    }
    try {
      const content = await tauriClient.editor.readResource(sessionId, relPath);
      setSelectedResource(relPath);
      setFileContent(content);
      setSavedContent(content);
    } catch (err: any) {
      alert(`Không đọc được tệp: ${err?.message || err}`);
    }
  };

  const handleSaveResource = async (): Promise<boolean> => {
    if (!session || !selectedResource) return false;
    setIsSaving(true);
    try {
      await tauriClient.editor.saveResource(session.id, selectedResource, fileContent);
      setSavedContent(fileContent);
      setStatusNotice('Đã lưu các thay đổi vào tệp!');
      setTimeout(() => setStatusNotice(null), 2500);
      return true;
    } catch (err: any) {
      alert(`Lưu tệp thất bại: ${err?.message || err}`);
      return false;
    } finally {
      setIsSaving(false);
    }
  };

  // --- Find & Replace Actions ---

  const handleFindNext = () => {
    if (!searchQuery || !textareaRef.current) return;
    const text = fileContent;
    const query = caseSensitive ? searchQuery : searchQuery.toLowerCase();
    const source = caseSensitive ? text : text.toLowerCase();

    const startPos = textareaRef.current.selectionEnd || 0;
    let nextIndex = source.indexOf(query, startPos);

    if (nextIndex === -1) {
      // Loop from beginning
      nextIndex = source.indexOf(query, 0);
    }

    if (nextIndex !== -1) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(nextIndex, nextIndex + query.length);
      setCurrentMatchIndex((prev) => (prev % (matchCount || 1)) + 1);
    }
  };

  const handleFindPrev = () => {
    if (!searchQuery || !textareaRef.current) return;
    const text = fileContent;
    const query = caseSensitive ? searchQuery : searchQuery.toLowerCase();
    const source = caseSensitive ? text : text.toLowerCase();

    const currentPos = textareaRef.current.selectionStart || 0;
    let prevIndex = source.lastIndexOf(query, Math.max(0, currentPos - 1));

    if (prevIndex === -1) {
      // Loop from end
      prevIndex = source.lastIndexOf(query);
    }

    if (prevIndex !== -1) {
      textareaRef.current.focus();
      textareaRef.current.setSelectionRange(prevIndex, prevIndex + query.length);
      setCurrentMatchIndex((prev) => (prev > 1 ? prev - 1 : matchCount));
    }
  };

  const handleReplaceCurrent = () => {
    if (!searchQuery || !textareaRef.current) return;
    const selStart = textareaRef.current.selectionStart;
    const selEnd = textareaRef.current.selectionEnd;
    const selected = fileContent.substring(selStart, selEnd);

    const matches = caseSensitive
      ? selected === searchQuery
      : selected.toLowerCase() === searchQuery.toLowerCase();

    if (matches) {
      const updated = fileContent.substring(0, selStart) + replaceQuery + fileContent.substring(selEnd);
      setFileContent(updated);
      setTimeout(() => {
        handleFindNext();
      }, 50);
    } else {
      handleFindNext();
    }
  };

  const handleReplaceAllInCurrent = () => {
    if (!searchQuery) return;
    try {
      const flags = caseSensitive ? 'g' : 'gi';
      const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);
      const count = (fileContent.match(regex) || []).length;
      if (count === 0) {
        alert('Không tìm thấy từ cần thay thế trong tệp hiện tại.');
        return;
      }
      const updated = fileContent.replace(regex, replaceQuery);
      setFileContent(updated);
      setStatusNotice(`Đã thay thế ${count} vị trí trong tệp hiện tại!`);
      setTimeout(() => setStatusNotice(null), 3000);
    } catch (err: any) {
      alert(`Lỗi thay thế: ${err?.message || err}`);
    }
  };

  const handleReplaceAllGlobal = async () => {
    if (!session || !searchQuery) return;
    const confirmed = await askConfirm(
      `Bạn có chắc muốn tìm và thay thế "${searchQuery}" thành "${replaceQuery}" trên TẤT CẢ các chương sách trong EPUB?`
    );
    if (!confirmed) return;

    setIsSaving(true);
    let totalReplaced = 0;
    let filesAffected = 0;

    try {
      const textResources = resources.filter((r) => r.is_text);
      const flags = caseSensitive ? 'g' : 'gi';
      const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, flags);

      for (const res of textResources) {
        let content =
          res.relative_path === selectedResource
            ? fileContent
            : await tauriClient.editor.readResource(session.id, res.relative_path);

        const count = (content.match(regex) || []).length;
        if (count > 0) {
          content = content.replace(regex, replaceQuery);
          await tauriClient.editor.saveResource(session.id, res.relative_path, content);
          totalReplaced += count;
          filesAffected += 1;

          if (res.relative_path === selectedResource) {
            setFileContent(content);
            setSavedContent(content);
          }
        }
      }

      setStatusNotice(
        `Hoàn tất! Đã thay thế ${totalReplaced} vị trí trên ${filesAffected} tệp chương sách!`
      );
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err: any) {
      alert(`Lỗi thay thế toàn bộ sách: ${err?.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  // --- Quick Fix & Beautify Actions ---

  const applyToCurrentFile = (transform: (source: string) => string, doneNotice: string) => {
    if (!isHtmlFile(selectedResource)) {
      alert('Công cụ này chỉ dùng cho tệp chương sách (.xhtml, .html). Hãy chọn một chương.');
      return;
    }
    const cleaned = transform(fileContent);
    setFileContent(cleaned);
    setStatusNotice(cleaned === fileContent ? 'Không có gì cần sửa trong tệp này.' : doneNotice);
    setTimeout(() => setStatusNotice(null), 3500);
  };

  const handleBeautifyVietnamese = () =>
    applyToCurrentFile(addIndentStyle, 'Đã thêm kiểu thụt đầu dòng và làm sạch mã. Bấm Lưu tệp để giữ thay đổi.');

  const handleFixVietnamesePunctuation = () =>
    applyToCurrentFile(fixPunctuation, 'Đã chuẩn hóa dấu câu. Hãy xem lại rồi bấm Lưu tệp.');

  const handleBeautifyAllChapters = async () => {
    if (!session) return;
    const confirmed = await askConfirm(
      'Bạn có muốn tự động Chuẩn hóa thụt đầu dòng (1.5em), dãn dòng và làm sạch mã trên TẤT CẢ các chương sách trong EPUB?'
    );
    if (!confirmed) return;

    setIsSaving(true);
    let count = 0;
    try {
      for (const res of resources.filter((r) => r.is_text && isHtmlFile(r.relative_path))) {
        const original =
          res.relative_path === selectedResource
            ? fileContent
            : await tauriClient.editor.readResource(session.id, res.relative_path);
        const content = addIndentStyle(original);
        if (content === original) continue;

        await tauriClient.editor.saveResource(session.id, res.relative_path, content);
        count++;

        if (res.relative_path === selectedResource) {
          setFileContent(content);
          setSavedContent(content);
        }
      }

      setStatusNotice(`Đã chuẩn hóa ${count} chương sách trong EPUB!`);
      setTimeout(() => setStatusNotice(null), 4000);
    } catch (err: any) {
      alert(`Lỗi chuẩn hóa toàn bộ sách: ${err?.message || err}`);
    } finally {
      setIsSaving(false);
    }
  };

  // --- Quick Metadata Editor ---

  const handleSaveMetadata = async () => {
    if (!session) return;
    try {
      const opfResource = resources.find((r) => r.relative_path.endsWith('.opf'));
      if (!opfResource) {
        alert('Không tìm thấy tệp kê khai OPF (content.opf) của sách.');
        return;
      }

      const isOpen = selectedResource === opfResource.relative_path;
      const source = isOpen
        ? fileContent
        : await tauriClient.editor.readResource(session.id, opfResource.relative_path);
      const opfContent = setOpfMetadata(source, {
        title: metaTitle,
        authors: metaAuthor.split(/[,;]/),
        language: metaLanguage,
        description: metaDescription,
      });

      await tauriClient.editor.saveResource(session.id, opfResource.relative_path, opfContent);

      if (isOpen) {
        setFileContent(opfContent);
        setSavedContent(opfContent);
      }

      setShowMetadataModal(false);
      setStatusNotice('Đã cập nhật thông tin sách (Metadata) thành công!');
      setTimeout(() => setStatusNotice(null), 3000);
    } catch (err: any) {
      alert(`Lỗi cập nhật metadata: ${err?.message || err}`);
    }
  };

  const handleValidate = async () => {
    if (!session) return;
    try {
      const issues = await tauriClient.editor.validate(session.id);
      setValidationIssues(issues);
      if (issues.length === 0) {
        setStatusNotice('Đã qua kiểm tra cấu trúc XML, package và tài nguyên tham chiếu. Đây không thay thế kiểm tra EPUBCheck đầy đủ.');
        setTimeout(() => setStatusNotice(null), 3000);
      }
    } catch (err: any) {
      alert(`Validation error: ${err?.message || err}`);
    }
  };

  const handleExportSaveAs = async () => {
    if (!session) return;
    try {
      if (hasUnsavedChanges && !(await handleSaveResource())) return;
      const targetPath = await save({
        title: 'Lưu sách EPUB mới (Save As)',
        defaultPath: `${book.book.title}_edited.epub`,
        filters: [{ name: 'EPUB Ebook', extensions: ['epub'] }],
      });

      if (targetPath && typeof targetPath === 'string') {
        const exported = await tauriClient.editor.exportEpub(
          session.id,
          targetPath,
          true
        );
        alert(`Đã xuất và đóng gói sách EPUB thành công tại:\n${exported}`);
      }
    } catch (err: any) {
      alert(`Xuất file thất bại: ${err?.message || err}`);
    }
  };

  const handleClose = async () => {
    if (hasUnsavedChanges && !(await askConfirm('Bạn có thay đổi chưa lưu. Đóng và bỏ thay đổi?'))) return;
    onClose();
  };

  useEffect(() => {
    if (viewMode !== 'preview' || !session || !selectedResource) return;
    let cancelled = false;
    setPreviewHtml(fileContent);
    buildPreview(
      fileContent,
      selectedResource,
      (path) => tauriClient.editor.readResource(session.id, path),
      (path) => tauriClient.editor.readResourceDataUrl(session.id, path),
    ).then((html) => {
      if (!cancelled) setPreviewHtml(html);
    });
    return () => {
      cancelled = true;
    };
  }, [viewMode, session, selectedResource, fileContent]);

  // Order matters: layers opened later close first.
  useEscape(() => void handleClose());
  useEscape(() => setShowFindReplace(false), showFindReplace);
  useEscape(() => setShowQuickToolsMenu(false), showQuickToolsMenu);
  useEscape(() => setShowMetadataModal(false), showMetadataModal);

  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 backdrop-blur-md p-4">
      <div className="relative w-full max-w-6xl h-[92vh] rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-6 py-3 bg-slate-950/80">
          <div className="flex items-center gap-3">
            <Edit3 className="w-5 h-5 text-emerald-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <span>EPUB Studio Pro</span>
                <span className="text-xs font-normal text-slate-400 truncate max-w-xs">
                  — {book.book.title}
                </span>
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {/* Find & Replace Toggle Button */}
            <button
              onClick={() => setShowFindReplace(!showFindReplace)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors cursor-pointer ${
                showFindReplace
                  ? 'bg-amber-600/20 text-amber-300 border-amber-600/50'
                  : 'bg-slate-800 text-slate-300 border-slate-700 hover:text-slate-50'
              }`}
              title="Tìm và thay thế từ ngữ (Ctrl+F / Ctrl+H)"
            >
              <Search className="w-3.5 h-3.5" />
              <span>Tìm & Thay thế</span>
            </button>

            {/* Quick Metadata Edit Button */}
            <button
              onClick={() => setShowMetadataModal(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 cursor-pointer"
              title="Sửa nhanh Tiêu đề, Tác giả, Mô tả sách"
            >
              <Sliders className="w-3.5 h-3.5 text-blue-400" />
              <span>Sửa Thông tin</span>
            </button>

            {/* Quick Tools Dropdown */}
            <div className="relative">
              <button
                onClick={() => setShowQuickToolsMenu(!showQuickToolsMenu)}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-900/60 hover:bg-teal-800 text-teal-200 text-xs font-medium border border-teal-700/60 cursor-pointer"
                title="Các công cụ sửa nhanh và làm sạch sách tiện lợi"
              >
                <Sparkles className="w-3.5 h-3.5 text-teal-300" />
                <span>Sửa Nhanh</span>
                <ChevronDown className="w-3 h-3 text-teal-400" />
              </button>

              {showQuickToolsMenu && (
                <div className="absolute right-0 top-full mt-1.5 w-72 rounded-xl bg-slate-900 border border-slate-700 shadow-2xl p-1.5 z-50 text-xs space-y-1">
                  <button
                    onClick={() => {
                      handleBeautifyVietnamese();
                      setShowQuickToolsMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-200 flex items-center gap-2 cursor-pointer"
                  >
                    <Wand2 className="w-3.5 h-3.5 text-emerald-400" />
                    <div>
                      <p className="font-semibold text-xs">Chuẩn hóa thụt đầu dòng (1.5em)</p>
                      <p className="text-[10px] text-slate-400">Sửa font & dãn dòng đẹp mắt</p>
                    </div>
                  </button>

                  <button
                    onClick={() => {
                      handleFixVietnamesePunctuation();
                      setShowQuickToolsMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-800 text-slate-200 flex items-center gap-2 cursor-pointer"
                  >
                    <CheckCircle className="w-3.5 h-3.5 text-blue-400" />
                    <div>
                      <p className="font-semibold text-xs">Sửa lỗi dấu câu tiếng Việt</p>
                      <p className="text-[10px] text-slate-400">Xóa cách trước dấu, chuẩn hóa gạch thoại</p>
                    </div>
                  </button>

                  <div className="border-t border-slate-800 my-1" />

                  <button
                    onClick={() => {
                      handleBeautifyAllChapters();
                      setShowQuickToolsMenu(false);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-amber-950/40 text-amber-300 flex items-center gap-2 cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                    <div>
                      <p className="font-semibold text-xs">Chuẩn hóa TẤT CẢ các chương</p>
                      <p className="text-[10px] text-amber-400/80">Áp dụng thụt lề cho toàn bộ sách</p>
                    </div>
                  </button>
                </div>
              )}
            </div>

            {/* Validate Button */}
            <button
              onClick={handleValidate}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 cursor-pointer"
              title="Kiểm tra tính hợp lệ của file EPUB"
            >
              <CheckCircle className="w-3.5 h-3.5 text-emerald-400" />
              <span>Kiểm tra lỗi</span>
            </button>

            {/* Save Current File */}
            <button
              onClick={handleSaveResource}
              disabled={isSaving || !selectedResource}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-medium cursor-pointer disabled:opacity-40"
              title="Lưu tệp đang mở (Ctrl+S)"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isSaving ? 'Đang lưu...' : 'Lưu tệp'}</span>
            </button>

            {/* Export Save As */}
            <button
              onClick={handleExportSaveAs}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow cursor-pointer"
              title="Đóng gói và lưu thành file EPUB hoàn chỉnh"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>Xuất sách (Save As)</span>
            </button>

            <button
              onClick={handleClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer ml-1"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Find & Replace Bar */}
        {showFindReplace && (
          <div className="bg-slate-900 border-b border-amber-600/40 px-6 py-2.5 flex flex-wrap items-center gap-3 text-xs shadow-lg">
            <div className="flex items-center gap-2">
              <span className="text-slate-400 text-[11px] font-medium flex items-center gap-1">
                <Search className="w-3.5 h-3.5 text-amber-400" />
                Tìm:
              </span>
              <input
                type="text"
                autoFocus
                placeholder="Nhập từ cần tìm..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    if (e.shiftKey) handleFindPrev();
                    else handleFindNext();
                  }
                }}
                className="w-48 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-amber-500"
              />
              <span className="text-[11px] font-mono text-slate-400 min-w-[70px]">
                {searchQuery ? `${matchCount} kết quả` : ''}
              </span>
            </div>

            <div className="flex items-center gap-1">
              <button
                onClick={handleFindPrev}
                disabled={matchCount === 0}
                className="p-1 rounded bg-slate-800 text-slate-300 hover:text-slate-50 disabled:opacity-40 cursor-pointer"
                title="Tìm vị trí trước (Shift+Enter)"
              >
                <ChevronUp className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={handleFindNext}
                disabled={matchCount === 0}
                className="p-1 rounded bg-slate-800 text-slate-300 hover:text-slate-50 disabled:opacity-40 cursor-pointer"
                title="Tìm vị trí tiếp theo (Enter)"
              >
                <ChevronDown className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setCaseSensitive(!caseSensitive)}
                className={`px-2 py-1 rounded text-[11px] font-mono border cursor-pointer ${
                  caseSensitive
                    ? 'bg-amber-600/30 text-amber-300 border-amber-500'
                    : 'bg-slate-800 text-slate-400 border-slate-700'
                }`}
                title="Phân biệt chữ hoa / chữ thường"
              >
                Aa
              </button>
            </div>

            <div className="h-4 w-[1px] bg-slate-700 mx-1" />

            {/* Replace Input and Buttons */}
            <div className="flex items-center gap-2">
              <span className="text-slate-400 text-[11px] font-medium flex items-center gap-1">
                <Replace className="w-3.5 h-3.5 text-emerald-400" />
                Thay thế:
              </span>
              <input
                type="text"
                placeholder="Nội dung thay thế..."
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                className="w-48 px-2.5 py-1 rounded-md bg-slate-950 border border-slate-700 text-slate-100 text-xs focus:outline-none focus:border-emerald-500"
              />
              <button
                onClick={handleReplaceCurrent}
                disabled={!searchQuery}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer disabled:opacity-40"
              >
                Thay thế
              </button>
              <button
                onClick={handleReplaceAllInCurrent}
                disabled={!searchQuery}
                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer disabled:opacity-40"
                title="Thay thế tất cả trong tệp đang mở"
              >
                Thay thế hết (Tệp này)
              </button>
              <button
                onClick={handleReplaceAllGlobal}
                disabled={!searchQuery}
                className="px-2.5 py-1 rounded bg-emerald-800/80 hover:bg-emerald-700 text-emerald-100 text-xs font-medium border border-emerald-600/60 cursor-pointer disabled:opacity-40"
                title="Thay thế trên TẤT CẢ các chương sách trong cuốn sách này!"
              >
                Thay thế trên TOÀN BỘ sách
              </button>
            </div>

            <button
              onClick={() => setShowFindReplace(false)}
              className="p-1 rounded text-slate-400 hover:text-slate-50 cursor-pointer ml-auto"
              title="Đóng thanh tìm kiếm (Esc)"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Notice Banner */}
        {statusNotice && (
          <div className="bg-emerald-950/90 border-b border-emerald-800/60 px-6 py-1.5 text-xs text-emerald-300 flex items-center justify-between">
            <span>{statusNotice}</span>
            <button onClick={() => setStatusNotice(null)} className="text-emerald-400 hover:text-emerald-200">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Studio Workspace Body */}
        {isLoading ? (
          <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
            <div className="w-8 h-8 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin mb-3"></div>
            <p className="text-xs">Đang giải nén và nạp gói tài nguyên EPUB...</p>
          </div>
        ) : (
          <div className="flex-1 flex overflow-hidden">
            {/* Left File Tree */}
            <div className="w-64 border-r border-slate-800 bg-slate-950/40 flex flex-col">
              <div className="p-3 border-b border-slate-800 text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center justify-between">
                <div className="flex items-center gap-1.5">
                  <FolderTree className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Cấu trúc tệp ({resources.length})</span>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
                {resources.map((res) => (
                  <button
                    key={res.relative_path}
                    onClick={() => handleSelectResource(session!.id, res.relative_path)}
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
              {/* File tab bar with Code/Preview toggle */}
              <div className="flex items-center justify-between px-4 py-2 border-b border-slate-800 bg-slate-900/40 text-xs font-mono text-slate-400">
                <span className="font-semibold text-slate-300">{selectedResource || 'Chưa chọn tệp'}</span>

                <div className="flex items-center gap-3">
                  {validationIssues.length > 0 && (
                    <span className="text-amber-400 flex items-center gap-1 text-[11px]">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span>{validationIssues.length} vấn đề</span>
                    </span>
                  )}

                  {/* Toggle View Mode: Code vs Live Preview */}
                  <div className="flex items-center bg-slate-800 rounded-lg p-0.5 border border-slate-700">
                    <button
                      onClick={() => setViewMode('code')}
                      className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-sans font-medium transition-colors cursor-pointer ${
                        viewMode === 'code' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                      title="Chỉnh sửa mã nguồn HTML/CSS/OPF"
                    >
                      <Code className="w-3 h-3" />
                      <span>Mã nguồn</span>
                    </button>
                    <button
                      onClick={() => setViewMode('preview')}
                      className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-sans font-medium transition-colors cursor-pointer ${
                        viewMode === 'preview' ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-slate-200'
                      }`}
                      title="Xem trước kết quả hiển thị của trang"
                    >
                      <Eye className="w-3 h-3" />
                      <span>Xem trước</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Text editor or Live Preview */}
              <div className="flex-1 overflow-hidden p-4">
                {viewMode === 'code' ? (
                  <textarea
                    ref={textareaRef}
                    value={fileContent}
                    onChange={(e) => setFileContent(e.target.value)}
                    className="w-full h-full bg-slate-950 border border-slate-800 rounded-xl p-4 font-mono text-xs text-slate-200 focus:outline-none focus:border-emerald-500/80 resize-none leading-relaxed selection:bg-emerald-500/30"
                    spellCheck={false}
                    placeholder="Chọn một tệp từ danh sách bên trái để chỉnh sửa..."
                  />
                ) : (
                  <div className="w-full h-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                    <iframe
                      srcDoc={previewHtml}
                      title="EPUB Page Preview"
                      className="w-full h-full bg-white text-slate-900"
                      sandbox="allow-same-origin"
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Quick Metadata Edit Modal */}
        {showMetadataModal && (
          <div className="fixed inset-0 z-60 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
            <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
              <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                <h3 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-emerald-400" />
                  <span>Sửa thông tin sách nhanh (Metadata)</span>
                </h3>
                <button onClick={() => setShowMetadataModal(false)} className="text-slate-400 hover:text-slate-50">
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1 font-medium">Tên sách (Title):</label>
                  <input
                    type="text"
                    value={metaTitle}
                    onChange={(e) => setMetaTitle(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-medium">Tác giả (Creator / Author):</label>
                  <input
                    type="text"
                    value={metaAuthor}
                    onChange={(e) => setMetaAuthor(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-medium">Ngôn ngữ (Language code, e.g. vi):</label>
                  <input
                    type="text"
                    value={metaLanguage}
                    onChange={(e) => setMetaLanguage(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-400 mb-1 font-medium">Mô tả tóm tắt (Description):</label>
                  <textarea
                    rows={3}
                    value={metaDescription}
                    onChange={(e) => setMetaDescription(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-800 border border-slate-700 text-slate-100 focus:outline-none focus:border-emerald-500 resize-none"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setShowMetadataModal(false)}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700 text-xs font-medium cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  onClick={handleSaveMetadata}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold shadow cursor-pointer"
                >
                  Cập nhật Metadata
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
