import { ApiClientError, type ApiClient } from './api'

/** Form for the adjustable limits, built from what the server reports. */
export function createSettingsPanel(api: ApiClient): HTMLElement {
  const root = document.createElement('section')
  root.className = 'runtime-summary local-setup'
  const title = document.createElement('h3')
  title.textContent = 'Limits and behaviour'
  const form = document.createElement('form')
  form.className = 'local-setup'
  const save = document.createElement('button')
  save.className = 'button button-primary'
  save.textContent = 'Save'
  const status = document.createElement('p')
  status.className = 'muted'
  status.setAttribute('role', 'status')
  root.append(title, form, status)
  const reason = (error: unknown) => error instanceof ApiClientError ? error.message : 'Harness could not be reached.'
  void api.getUiSettings().then((settings) => {
    for (const setting of settings) {
      const label = document.createElement('label')
      const input = document.createElement('input')
      Object.assign(input, { type: 'number', name: setting.key, min: String(setting.min), max: String(setting.max), value: String(setting.value), required: true })
      label.append(`${setting.label} (${setting.min} to ${setting.max})`, input)
      form.append(label)
    }
    form.append(save)
  }).catch((error) => { status.textContent = reason(error) })
  form.addEventListener('submit', (event) => {
    event.preventDefault()
    const values = Object.fromEntries([...form.querySelectorAll('input')].map((input) => [input.name, Number(input.value)]))
    void api.saveUiSettings(values)
      .then(() => { status.textContent = 'Saved. Restart Harness to apply.' })
      .catch((error) => { status.textContent = reason(error) })
  })
  return root
}
