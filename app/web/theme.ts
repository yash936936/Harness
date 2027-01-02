/** Colour themes named after the ones offered on VS Code's first run. */
export const THEMES = [
  ['dark-modern', 'Dark Modern'], ['dark-plus', 'Dark+'], ['monokai', 'Monokai'], ['solarized-dark', 'Solarized Dark'],
  ['high-contrast', 'High Contrast'], ['light', 'Light'], ['solarized-light', 'Solarized Light'],
] as const
export type ThemeId = (typeof THEMES)[number][0]

export function loadTheme(): ThemeId {
  try {
    const saved = localStorage.getItem('harness-theme')
    if (THEMES.some(([id]) => id === saved)) return saved as ThemeId
  } catch { /* default */ }
  return 'dark-modern'
}

export const isLight = (theme: ThemeId): boolean => theme === 'light' || theme === 'solarized-light'

export function applyTheme(theme: ThemeId): void {
  const root = document.documentElement
  root.dataset.theme = isLight(theme) ? 'light' : 'dark'
  root.dataset.palette = theme
  try { localStorage.setItem('harness-theme', theme) } catch { /* not remembered */ }
}

const svg = (paths: string) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">${paths}</svg>`
export const SUN = svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M5 19l1.5-1.5M17.5 6.5 19 5"/>')
export const MOON = svg('<path d="M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z"/>')
