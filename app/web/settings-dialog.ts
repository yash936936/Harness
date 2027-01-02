import type { ApiClient } from './api'
import { createLocalSetup } from './local-setup'
import { createSettingsPanel } from './settings-panel'
import { createSkillsPanel } from './skills-panel'
import { isLight, MOON, SUN, THEMES, type ThemeId } from './theme'

export interface SettingsDialogOptions {
  api: ApiClient
  links: readonly { id: string; label: string }[]
  navigate(id: string): void
  modelsChanged(): Promise<void>
  getTheme(): ThemeId
  setTheme(theme: ThemeId): void
}

const TABS = ['Appearance', 'Models', 'Skills & commands', 'Limits', 'Advanced'] as const

/** One window for everything that is not the conversation. */
export function createSettingsDialog(options: SettingsDialogOptions): { open(): void } {
  const dialog = document.createElement('dialog')
  dialog.className = 'settings-dialog'
  dialog.setAttribute('aria-label', 'Settings')
  dialog.innerHTML = '<header><h2>Settings</h2><button type="button" class="button button-secondary" data-close>Close</button></header><div class="settings-body"><div class="settings-tabs" role="tablist"></div><div class="settings-pane"></div></div>'
  const tabs = dialog.querySelector<HTMLElement>('.settings-tabs')!
  const pane = dialog.querySelector<HTMLElement>('.settings-pane')!

  const linkButton = (label: string, id: string) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'button button-secondary'
    button.textContent = label
    button.addEventListener('click', () => { dialog.close(); options.navigate(id) })
    return button
  }

  function appearance(): HTMLElement {
    const box = document.createElement('div')
    box.className = 'local-setup'
    const select = document.createElement('select')
    select.setAttribute('aria-label', 'Colour theme')
    select.replaceChildren(...THEMES.map(([id, label]) => new Option(label, id, false, id === options.getTheme())))
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'button button-secondary'
    const paint = () => {
      const light = isLight(options.getTheme())
      toggle.innerHTML = light ? MOON : SUN
      toggle.setAttribute('aria-label', light ? 'Switch to dark mode' : 'Switch to light mode')
      select.value = options.getTheme()
    }
    select.addEventListener('change', () => { options.setTheme(select.value as ThemeId); paint() })
    toggle.addEventListener('click', () => { options.setTheme(isLight(options.getTheme()) ? 'dark-plus' : 'light'); paint() })
    paint()
    box.append('Colour theme', select, toggle)
    return box
  }

  const build: Record<(typeof TABS)[number], () => HTMLElement> = {
    Appearance: appearance,
    Models: () => {
      const box = document.createElement('div')
      box.append(createLocalSetup(options.api, options.modelsChanged), linkButton('Set up an online provider (API key)', 'setup'))
      return box
    },
    'Skills & commands': () => createSkillsPanel(options.api),
    Limits: () => createSettingsPanel(options.api),
    Advanced: () => {
      const box = document.createElement('div')
      box.className = 'settings-links'
      box.append(...options.links.map((link) => linkButton(link.label, link.id)))
      return box
    },
  }

  const show = (name: (typeof TABS)[number]) => {
    for (const tab of tabs.children) tab.setAttribute('aria-selected', String(tab.textContent === name))
    pane.replaceChildren(build[name]())
  }
  tabs.append(...TABS.map((name) => {
    const tab = document.createElement('button')
    tab.type = 'button'
    tab.setAttribute('role', 'tab')
    tab.textContent = name
    tab.addEventListener('click', () => show(name))
    return tab
  }))
  dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close())
  document.body.append(dialog)
  return { open: () => { show('Appearance'); dialog.showModal() } }
}
