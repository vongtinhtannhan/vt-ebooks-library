import React, { useEffect, useRef, useState } from 'react';
import { vietnameseTts, VIETNAMESE_VOICES } from '../../services/vietnamese-tts';
import { Volume2, Play, Pause, Square, FastForward, Rewind } from 'lucide-react';

interface TtsPlayerBarProps {
  getTextToRead: (automatic?: boolean) => string;
  onNextPage?: () => void | Promise<unknown>;
  onPrevPage?: () => void | Promise<unknown>;
  contentKey?: string | number;
  contentReady?: boolean;
  canAdvance?: boolean;
  unit?: 'trang' | 'chương' | 'văn bản';
}

export const TtsPlayerBar: React.FC<TtsPlayerBarProps> = ({
  getTextToRead,
  onNextPage,
  onPrevPage,
  contentKey,
  contentReady = true,
  canAdvance = true,
  unit = 'trang',
}) => {
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const [selectedVoiceId, setSelectedVoiceId] = useState(VIETNAMESE_VOICES[0].id);
  const [rate, setRate] = useState(1.0);
  const [sleepMinutes, setSleepMinutes] = useState(0);
  const [pendingAutoRead, setPendingAutoRead] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previousContentKey = useRef(contentKey);
  const autoRead = useRef<{ from: typeof contentKey; target?: typeof contentKey } | null>(null);
  const session = useRef(0);
  const latest = useRef({ getTextToRead, onNextPage, canAdvance, contentKey, contentReady });
  latest.current = { getTextToRead, onNextPage, canAdvance, contentKey, contentReady };

  useEffect(() => () => {
    session.current++;
    autoRead.current = null;
    vietnameseTts.stop();
  }, []);

  const handleStop = () => {
    session.current++;
    autoRead.current = null;
    vietnameseTts.stop();
    setPendingAutoRead(false);
    setIsPlaying(false);
    setIsPaused(false);
    setError(null);
  };

  // Sleep timer: counts from the moment it is chosen.
  useEffect(() => {
    if (!sleepMinutes) return;
    const timer = setTimeout(() => {
      handleStop();
      setSleepMinutes(0);
    }, sleepMinutes * 60_000);
    return () => clearTimeout(timer);
  }, [sleepMinutes]);

  const startReading = (text: string) => {
    const token = ++session.current;
    const readKey = contentKey;
    setError(null);
    setIsPlaying(true);
    setIsPaused(false);
    vietnameseTts.speak(text, {
      rate,
      voiceId: selectedVoiceId,
      onEnd: () => {
        if (token !== session.current) return;
        setIsPlaying(false);
        setIsPaused(false);
        const current = latest.current;
        if (readKey === current.contentKey && current.onNextPage && current.canAdvance) {
          autoRead.current = { from: readKey };
          setPendingAutoRead(true);
          void Promise.resolve().then(() => {
            if (token !== session.current || !autoRead.current) return;
            return current.onNextPage?.();
          }).catch(() => {
            if (token !== session.current) return;
            handleStop();
            setError('Không chuyển được sang nội dung tiếp theo. Hãy thử lại.');
          });
        }
      },
      onError: (message) => {
        if (token !== session.current) return;
        autoRead.current = null;
        setIsPlaying(false);
        setIsPaused(false);
        setPendingAutoRead(false);
        setError(message);
      },
    });
  };

  useEffect(() => {
    if (contentKey !== previousContentKey.current) {
      const pending = autoRead.current;
      if (pending && pending.from === previousContentKey.current && pending.target === undefined) {
        pending.target = contentKey;
      } else {
        autoRead.current = null;
        setPendingAutoRead(false);
      }
      previousContentKey.current = contentKey;
      session.current++;
      vietnameseTts.stop();
      setIsPlaying(false);
      setIsPaused(false);
      setError(null);
    }
    if (pendingAutoRead && autoRead.current?.target === contentKey && contentReady) {
      autoRead.current = null;
      setPendingAutoRead(false);
      const text = getTextToRead(true);
      if (text.trim()) startReading(text);
      else setError('Nội dung này không có văn bản để đọc. PDF dạng ảnh cần được nhận dạng chữ (OCR) trước.');
    }
  }, [contentKey, contentReady, pendingAutoRead]);

  const handleTogglePlay = async () => {
    if (!isPlaying && (!contentReady || pendingAutoRead)) return;
    if (isPlaying) {
      if (isPaused) {
        const token = session.current;
        const resumed = await vietnameseTts.resume();
        if (token === session.current && resumed) setIsPaused(false);
      } else {
        if (vietnameseTts.pause()) setIsPaused(true);
      }
    } else {
      const text = getTextToRead();
      if (!text || !text.trim()) {
        setError('Không tìm thấy văn bản để đọc. PDF dạng ảnh cần được nhận dạng chữ (OCR) trước.');
        return;
      }

      setPendingAutoRead(false);
      autoRead.current = null;
      startReading(text);
    }
  };

  const navigateManually = (navigate: () => void | Promise<unknown>) => {
    handleStop();
    const token = session.current;
    void Promise.resolve().then(navigate).catch(() => {
      if (token === session.current) setError('Không chuyển được trang. Hãy thử lại.');
    });
  };

  return (
    <div className="relative flex items-center gap-2 bg-slate-900/95 border border-slate-700/80 rounded-xl px-3 py-1.5 shadow-xl text-xs backdrop-blur-md">
      {/* Icon status */}
      <div className="flex items-center gap-1.5 text-emerald-400 font-semibold pr-2 border-r border-slate-700">
        <Volume2 className={`w-4 h-4 ${isPlaying && !isPaused ? 'animate-pulse text-emerald-400' : 'text-slate-400'}`} />
          <span className="hidden sm:inline text-[11px]">Đọc văn bản</span>
      </div>

      {/* Navigation Controls */}
      {onPrevPage && (
        <button
          onClick={() => navigateManually(onPrevPage)}
          className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
          title={`${unit === 'chương' ? 'Chương' : 'Trang'} trước`}
        >
          <Rewind className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Main Play/Pause Button */}
      <button
        onClick={handleTogglePlay}
        disabled={!isPlaying && (!contentReady || pendingAutoRead)}
        className={`flex items-center gap-1 px-2.5 py-1 rounded-lg font-medium transition-all cursor-pointer ${
          isPlaying && !isPaused
            ? 'bg-amber-600 hover:bg-amber-500 text-white'
            : 'bg-emerald-600 hover:bg-emerald-500 text-white'
        }`}
        title={isPlaying && !isPaused ? 'Tạm dừng đọc' : `Bắt đầu đọc ${unit} này`}
      >
        {isPlaying && !isPaused ? (
          <>
            <Pause className="w-3.5 h-3.5 fill-current" />
            <span>Tạm dừng</span>
          </>
        ) : (
          <>
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{isPaused ? 'Tiếp tục' : !contentReady || pendingAutoRead ? 'Đang tải…' : `Đọc ${unit}`}</span>
          </>
        )}
      </button>

      {/* Stop Button */}
      {(isPlaying || pendingAutoRead) && (
        <button
          onClick={handleStop}
          className="p-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-red-400 hover:bg-slate-700 cursor-pointer"
          title="Dừng đọc"
        >
          <Square className="w-3 h-3 fill-current" />
        </button>
      )}

      {onNextPage && (
        <button
          onClick={() => navigateManually(onNextPage)}
          className="p-1 rounded text-slate-400 hover:text-slate-200 hover:bg-slate-800 cursor-pointer"
          title={`${unit === 'chương' ? 'Chương' : 'Trang'} tiếp theo`}
        >
          <FastForward className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Voice Selection Dropdown */}
      <select
        value={selectedVoiceId}
        onChange={(e) => {
          setSelectedVoiceId(e.target.value);
          handleStop();
        }}
        className="bg-slate-800 text-slate-200 border border-slate-700 rounded-lg px-2 py-1 text-[11px] focus:outline-none cursor-pointer max-w-[160px] truncate"
        title={selectedVoiceId === 'google-vi-online' ? 'Giọng trực tuyến gửi đoạn văn bản tới Google Translate để tạo âm thanh' : 'Giọng tiếng Việt có sẵn trên thiết bị'}
      >
        {VIETNAMESE_VOICES.map((v) => (
          <option key={v.id} value={v.id}>
            {v.name}
          </option>
        ))}
      </select>

      <select
        value={sleepMinutes}
        onChange={(e) => setSleepMinutes(Number(e.target.value))}
        aria-label="Hẹn giờ tắt đọc"
        title="Hẹn giờ tắt đọc"
        className="bg-slate-800 text-slate-200 border border-slate-700 rounded-lg px-1.5 py-1 text-[11px] focus:outline-none cursor-pointer"
      >
        <option value={0}>Không hẹn</option>
        {[10, 20, 30, 45, 60].map((minutes) => <option key={minutes} value={minutes}>Tắt sau {minutes}′</option>)}
      </select>

      {/* Speed Rate selector */}
      <select
        value={rate}
        onChange={(e) => {
          const newRate = parseFloat(e.target.value);
          setRate(newRate);
          handleStop();
        }}
        className="bg-slate-800 text-slate-200 border border-slate-700 rounded-lg px-2 py-1 text-[11px] focus:outline-none cursor-pointer"
        title="Tốc độ đọc"
      >
        <option value={0.8}>0.8x (Chậm)</option>
        <option value={1.0}>1.0x (Chuẩn)</option>
        <option value={1.2}>1.2x (Nhanh)</option>
        <option value={1.5}>1.5x (Rất nhanh)</option>
      </select>
      {error && <div role="alert" className="absolute left-0 top-full z-50 mt-2 w-80 rounded-lg border border-red-700 bg-slate-950 p-3 text-xs leading-5 text-red-200">{error}</div>}
    </div>
  );
};
