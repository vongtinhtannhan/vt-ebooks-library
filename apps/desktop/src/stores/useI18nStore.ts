import { create } from 'zustand';
import { translations, type Language, type TranslationKey } from '../i18n/translations';

interface I18nState {
  language: Language;
  setLanguage: (lang: Language) => void;
  t: (key: TranslationKey) => string;
}

const STORAGE_KEY = 'vt_book_library_language';

const getInitialLanguage = (): Language => {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'vi' || saved === 'en') {
      return saved;
    }
    // Default to Vietnamese if browser is Vietnamese or default to Vietnamese as primary
    if (navigator.language.startsWith('vi')) {
      return 'vi';
    }
  } catch (e) {
    // ignore
  }
  return 'vi'; // default Vietnamese
};

export const useI18nStore = create<I18nState>((set, get) => ({
  language: getInitialLanguage(),
  setLanguage: (lang: Language) => {
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch (e) {
      // ignore
    }
    set({ language: lang });
  },
  t: (key: TranslationKey): string => {
    const lang = get().language;
    return translations[lang]?.[key] || translations.en[key] || key;
  },
}));
