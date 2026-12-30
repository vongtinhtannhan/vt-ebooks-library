export type ThemeChoice = 'dark' | 'light' | 'system';

export function resolveTheme(choice: ThemeChoice, systemPrefersDark: boolean): 'dark' | 'light' {
  if (choice === 'system') return systemPrefersDark ? 'dark' : 'light';
  return choice;
}

const KEY = 'vt_theme';
const systemDark = () => window.matchMedia('(prefers-color-scheme: dark)');

export function savedTheme(): ThemeChoice {
  const value = localStorage.getItem(KEY);
  return value === 'light' || value === 'system' ? value : 'dark';
}

export function applyTheme(choice: ThemeChoice) {
  localStorage.setItem(KEY, choice);
  document.documentElement.dataset.theme = resolveTheme(choice, systemDark().matches);
}

/** Applies the stored theme and follows the OS while "system" is selected. */
export function initTheme() {
  applyTheme(savedTheme());
  systemDark().addEventListener('change', () => {
    if (savedTheme() === 'system') applyTheme('system');
  });
}
