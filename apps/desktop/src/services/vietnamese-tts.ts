export interface VoiceOption {
  id: string;
  name: string;
  lang: string;
  gender: 'female' | 'male';
  region: 'Bắc' | 'Nam' | 'Trung' | 'Toàn quốc';
  engine: 'online' | 'system';
}

export const VIETNAMESE_VOICES: VoiceOption[] = [
  { id: 'system-vi-voice', name: 'Giọng tiếng Việt trên thiết bị (ngoại tuyến)', lang: 'vi-VN', gender: 'female', region: 'Toàn quốc', engine: 'system' },
  { id: 'google-vi-online', name: 'Google Translate (trực tuyến)', lang: 'vi-VN', gender: 'female', region: 'Toàn quốc', engine: 'online' },
];

interface SpeakOptions {
  rate?: number;
  pitch?: number;
  voiceId?: string;
  onEnd?: () => void;
  onError?: (error: string) => void;
}

class VietnameseTtsService {
  private synth = typeof window !== 'undefined' ? window.speechSynthesis ?? null : null;
  private currentUtterance: SpeechSynthesisUtterance | null = null;
  private currentAudio: HTMLAudioElement | null = null;
  private isSpeakingState = false;
  private isPausedState = false;
  private currentChunks: string[] = [];
  private currentChunkIndex = 0;
  private currentOptions: SpeakOptions = {};
  private activeMode: 'audio' | 'synth' | null = null;
  private systemVoice: SpeechSynthesisVoice | null = null;
  private cancelVoiceWait: (() => void) | null = null;
  private generation = 0;

  public get speaking() {
    return this.isSpeakingState && !this.isPausedState;
  }

  public getAvailableSystemVoices(): SpeechSynthesisVoice[] {
    return this.synth?.getVoices().filter((voice) =>
      /^vi(?:-|_|$)/i.test(voice.lang) || /vietnam/i.test(voice.name)
    ) ?? [];
  }

  private waitForVoice(): Promise<SpeechSynthesisVoice | null> {
    const synth = this.synth;
    const available = this.getAvailableSystemVoices()[0];
    if (available || !synth) return Promise.resolve(available ?? null);
    return new Promise((resolve) => {
      const finish = (voice: SpeechSynthesisVoice | null) => {
        clearTimeout(timer);
        synth.removeEventListener('voiceschanged', changed);
        this.cancelVoiceWait = null;
        resolve(voice);
      };
      const changed = () => {
        const voice = this.getAvailableSystemVoices()[0];
        if (voice) finish(voice);
      };
      const timer = setTimeout(() => finish(this.getAvailableSystemVoices()[0] ?? null), 3000);
      this.cancelVoiceWait = () => finish(null);
      synth.addEventListener('voiceschanged', changed);
      changed();
    });
  }

  // Callers provide plain text; preserve comparisons and normalize Vietnamese marks.
  private splitTextIntoChunks(text: string): string[] {
    let remaining = text.normalize('NFC').replace(/\s+/g, ' ').trim();
    const chunks: string[] = [];
    while (remaining.length > 160) {
      const prefix = remaining.slice(0, 161);
      const boundary = Math.max(prefix.lastIndexOf('. '), prefix.lastIndexOf('! '), prefix.lastIndexOf('? '), prefix.lastIndexOf('; '));
      let end = boundary > 0 ? boundary + 1 : prefix.lastIndexOf(' ');
      if (end <= 0) end = 160;
      if (/[\uD800-\uDBFF]/.test(remaining[end - 1])) end--;
      chunks.push(remaining.slice(0, end).trim());
      remaining = remaining.slice(end).trim();
    }
    if (remaining) chunks.push(remaining);
    return chunks;
  }

  public speak(text: string, options: SpeakOptions = {}): void {
    this.stop();
    this.currentOptions = options;
    this.currentChunks = this.splitTextIntoChunks(text);
    if (!this.currentChunks.length) {
      options.onError?.('Không có nội dung văn bản để đọc.');
      return;
    }
    this.isSpeakingState = true;
    const generation = this.generation;
    if (!options.voiceId || options.voiceId === 'system-vi-voice') void this.startSystem(generation);
    else this.playChunkOnline(generation);
  }

  private finish(generation: number, error?: string): void {
    if (generation !== this.generation) return;
    const options = this.currentOptions;
    this.stop();
    if (error) options.onError?.(error);
    else options.onEnd?.();
  }

  private releaseAudio(): void {
    const audio = this.currentAudio;
    this.currentAudio = null;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
  }

  private playChunkOnline(generation: number): void {
    if (generation !== this.generation || this.isPausedState) return;
    if (this.currentChunkIndex >= this.currentChunks.length) {
      this.finish(generation);
      return;
    }
    this.activeMode = 'audio';
    const text = encodeURIComponent(this.currentChunks[this.currentChunkIndex]);
    const audio = new Audio(`https://translate.google.com/translate_tts?ie=UTF-8&tl=vi&client=tw-ob&q=${text}`);
    this.currentAudio = audio;
    audio.playbackRate = this.currentOptions.rate ?? 1;
    const isCurrent = () => generation === this.generation && this.currentAudio === audio;
    const fallback = () => {
      if (!isCurrent()) return;
      // Identity is cleared first, so error + play rejection can only fall back once.
      this.releaseAudio();
      void this.startSystem(generation);
    };
    audio.onerror = fallback;
    audio.onended = () => {
      if (!isCurrent()) return;
      this.releaseAudio();
      this.currentChunkIndex++;
      this.playChunkOnline(generation);
    };
    void audio.play().then(() => {
      if (isCurrent() && this.isPausedState) audio.pause();
    }).catch(fallback);
  }

  private async startSystem(generation: number): Promise<void> {
    if (generation !== this.generation) return;
    this.activeMode = 'synth';
    const voice = await this.waitForVoice();
    if (generation !== this.generation) return;
    if (!voice) {
      this.finish(generation, 'Không tìm thấy giọng tiếng Việt trên thiết bị sau khi tải danh sách giọng. Hãy chọn Google Translate (trực tuyến) nếu có Internet, hoặc cài giọng tiếng Việt trong phần cài đặt giọng nói của Windows.');
      return;
    }
    this.systemVoice = voice;
    this.playSystemChunk(generation);
  }

  private playSystemChunk(generation: number): void {
    if (generation !== this.generation || this.isPausedState || !this.systemVoice || !this.synth) return;
    if (this.currentChunkIndex >= this.currentChunks.length) {
      this.finish(generation);
      return;
    }
    const utterance = new SpeechSynthesisUtterance(this.currentChunks[this.currentChunkIndex]);
    utterance.lang = 'vi-VN';
    utterance.voice = this.systemVoice;
    utterance.rate = this.currentOptions.rate ?? 1;
    utterance.pitch = this.currentOptions.pitch ?? 1;
    this.currentUtterance = utterance;
    utterance.onend = () => {
      if (generation !== this.generation || this.currentUtterance !== utterance) return;
      this.currentUtterance = null;
      this.currentChunkIndex++;
      this.playSystemChunk(generation);
    };
    utterance.onerror = (event) => {
      if (generation === this.generation && this.currentUtterance === utterance) {
        this.finish(generation, `Không thể đọc bằng giọng thiết bị (${event.error}). Hãy thử lại hoặc chọn giọng trực tuyến.`);
      }
    };
    try { this.synth.speak(utterance); }
    catch { this.finish(generation, 'Không khởi động được giọng đọc trên thiết bị.'); }
  }

  public pause(): boolean {
    if (!this.isSpeakingState) return false;
    this.isPausedState = true;
    if (this.activeMode === 'audio') this.currentAudio?.pause();
    else if (this.currentUtterance) this.synth?.pause();
    return true;
  }

  public async resume(): Promise<boolean> {
    if (!this.isSpeakingState || !this.isPausedState) return false;
    const generation = this.generation;
    if (this.activeMode === 'audio' && this.currentAudio) {
      const audio = this.currentAudio;
      try {
        await audio.play();
        if (generation !== this.generation || this.currentAudio !== audio) return false;
      } catch {
        this.finish(generation, 'Không thể tiếp tục phát âm thanh. Kiểm tra kết nối và bấm đọc lại.');
        return false;
      }
    }
    if (generation !== this.generation) return false;
    this.isPausedState = false;
    if (this.activeMode === 'synth') {
      if (this.currentUtterance) this.synth?.resume();
      else this.playSystemChunk(generation);
    } else if (!this.currentAudio) this.playChunkOnline(generation);
    return true;
  }

  public stop(): void {
    this.generation++;
    this.cancelVoiceWait?.();
    this.releaseAudio();
    if (this.currentUtterance) {
      this.currentUtterance.onend = null;
      this.currentUtterance.onerror = null;
      this.currentUtterance = null;
    }
    this.synth?.cancel();
    this.isSpeakingState = false;
    this.isPausedState = false;
    this.currentChunks = [];
    this.currentChunkIndex = 0;
    this.systemVoice = null;
    this.activeMode = null;
  }

  public isSpeaking(): boolean { return this.isSpeakingState; }
  public isPaused(): boolean { return this.isPausedState; }
}

export const vietnameseTts = new VietnameseTtsService();
