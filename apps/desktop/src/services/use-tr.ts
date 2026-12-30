import { useI18nStore } from '../stores/useI18nStore';

/** Inline Vietnamese/English pair for strings used in a single place. */
export function useTr() {
  const language = useI18nStore((state) => state.language);
  return (vi: string, en: string) => (language === 'vi' ? vi : en);
}

export const tr = (vi: string, en: string) => (useI18nStore.getState().language === 'vi' ? vi : en);
