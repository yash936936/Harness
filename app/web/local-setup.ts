import { ApiClientError, type ApiClient } from './api'

/** Local model card for the Setup page. Text is written with textContent only. */
export function createLocalSetup(api: ApiClient, changed: () => Promise<void>): HTMLElement {
  const root = document.createElement('section')
  root.className = 'runtime-summary local-setup'
  root.innerHTML = `<h3>Local model</h3>
    <p class="muted">Runs on this computer. No API key, and project files stay on this machine.</p>
    <label>Server <select name="kind"><option value="ollama">Ollama</option><option value="lmstudio">LM Studio</option></select></label>
    <label>Address <input name="url" placeholder="Default for the server you picked"></label>
    <div class="runtime-actions"><button type="button" class="button button-secondary" data-detect>Find models</button></div>
    <label>Model <select name="model" disabled></select></label>
    <label><input type="checkbox" name="text"> Read tool calls written as text (for small models that do nothing otherwise)</label>
    <div class="runtime-actions"><button type="button" class="button button-primary" data-use disabled>Use this model</button>
    <button type="button" class="button button-secondary" data-remove>Remove</button></div>
    <p class="muted" role="status"></p>`
  const find = <T extends Element>(selector: string) => root.querySelector<T & HTMLElement>(selector)!
  const kind = find<HTMLSelectElement>('[name=kind]')
  const url = find<HTMLInputElement>('[name=url]')
  const model = find<HTMLSelectElement>('[name=model]')
  const text = find<HTMLInputElement>('[name=text]')
  const use = find<HTMLButtonElement>('[data-use]')
  const status = find<HTMLParagraphElement>('[role=status]')
  const target = () => ({ kind: kind.value as 'ollama' | 'lmstudio', ...(url.value.trim() ? { baseUrl: url.value.trim() } : {}) })
  const attempt = async (action: () => Promise<void>) => {
    try { await action() } catch (error) { status.textContent = error instanceof ApiClientError ? error.message : 'Harness could not be reached.' }
  }
  const reset = () => { model.replaceChildren(); model.disabled = use.disabled = true }
  kind.addEventListener('change', reset)
  url.addEventListener('input', reset)
  find('[data-detect]').addEventListener('click', () => void attempt(async () => {
    reset()
    status.textContent = 'Looking for models…'
    const { models } = await api.detectLocalModels(target())
    model.replaceChildren(...models.map((name) => new Option(name, name)))
    model.disabled = use.disabled = models.length === 0
    status.textContent = models.length ? `Found ${models.length}.` : 'The server is running but has no models. Download one first.'
  }))
  use.addEventListener('click', () => void attempt(async () => {
    await api.useLocalModel({ ...target(), model: model.value, textToolCalls: text.checked })
    status.textContent = `${model.value} is now the default. You can start chatting.`
    await changed()
  }))
  find('[data-remove]').addEventListener('click', () => void attempt(async () => {
    await api.removeLocalModel()
    status.textContent = 'Local model removed.'
    await changed()
  }))
  void attempt(async () => {
    const { configured } = await api.getLocalModel()
    if (configured) status.textContent = `Using ${configured.model} from ${configured.kind}.`
  })
  return root
}
