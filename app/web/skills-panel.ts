import { ApiClientError, type ApiClient } from './api'
import { loadCustomCommands, saveCustomCommands } from './commands'

/** Create, upload and remove skills and saved commands. Text is written with textContent only. */
export function createSkillsPanel(api: ApiClient): HTMLElement {
  const root = document.createElement('div')
  root.className = 'skills-page'
  root.innerHTML = `
    <section class="runtime-summary local-setup"><h3>Skills</h3>
      <p class="muted">A skill is written guidance the agent can load when a task needs it. The agent follows it, so add only skills you have read. Restart Harness after changes.</p>
      <ul data-skills></ul>
      <label>Upload a SKILL.md <input type="file" accept=".md" data-upload></label>
      <form data-skill class="local-setup">
        <label>Name <input name="name" required pattern="[a-z0-9]+(-[a-z0-9]+)*" placeholder="code-review"></label>
        <label>When to use it <input name="description" required maxlength="1000"></label>
        <label>Instructions <textarea name="body" rows="8" required></textarea></label>
        <button class="button button-primary">Create skill</button>
      </form><p class="muted" role="status"></p></section>
    <section class="runtime-summary local-setup"><h3>Your commands</h3>
      <p class="muted">A saved prompt you run as /name in Chat. $ARGS is replaced by the text after the name. Saved in this browser.</p>
      <ul data-commands></ul>
      <form data-command class="local-setup">
        <label>Name <input name="name" required pattern="[a-z][a-z0-9-]*" placeholder="explain"></label>
        <label>Prompt <textarea name="prompt" rows="3" required placeholder="Explain $ARGS in simple words"></textarea></label>
        <button class="button button-primary">Save command</button>
      </form></section>`
  const find = <T extends Element>(selector: string) => root.querySelector<T & HTMLElement>(selector)!
  const status = find<HTMLParagraphElement>('[role=status]')
  const row = (label: string, remove: () => void) => {
    const item = document.createElement('li')
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'button button-secondary'
    button.textContent = 'Delete'
    button.addEventListener('click', remove)
    item.append(Object.assign(document.createElement('span'), { textContent: label }), button)
    return item
  }
  const attempt = (action: () => Promise<void>) => void action().catch((error) => { status.textContent = error instanceof ApiClientError ? error.message : 'Harness could not be reached.' })
  const showSkills = async () => {
    const skills = await api.getSkills()
    find('[data-skills]').replaceChildren(...skills.map((skill) => row(`${skill.name}: ${skill.description}`, () => attempt(async () => { await api.deleteSkill(skill.name); await showSkills() }))))
  }
  const save = async (markdown: string) => {
    await api.saveSkill(markdown)
    status.textContent = 'Skill saved. Restart Harness to use it.'
    await showSkills()
  }
  const showCommands = () => {
    const commands = loadCustomCommands()
    find('[data-commands]').replaceChildren(...Object.entries(commands).map(([name, prompt]) => row(`/${name}: ${prompt}`, () => {
      delete commands[name]
      saveCustomCommands(commands)
      showCommands()
    })))
  }
  find<HTMLInputElement>('[data-upload]').addEventListener('change', (event) => {
    const file = (event.target as HTMLInputElement).files?.[0]
    if (file) attempt(async () => save(await file.text()))
  })
  find<HTMLFormElement>('[data-skill]').addEventListener('submit', (event) => {
    event.preventDefault()
    const data = new FormData(event.target as HTMLFormElement)
    const oneLine = (key: string) => String(data.get(key)).replace(/\s+/g, ' ').trim()
    attempt(() => save(`---\nname: ${oneLine('name')}\ndescription: ${JSON.stringify(oneLine('description'))}\n---\n\n${String(data.get('body'))}\n`))
  })
  find<HTMLFormElement>('[data-command]').addEventListener('submit', (event) => {
    event.preventDefault()
    const data = new FormData(event.target as HTMLFormElement)
    saveCustomCommands({ ...loadCustomCommands(), [String(data.get('name'))]: String(data.get('prompt')) })
    ;(event.target as HTMLFormElement).reset()
    showCommands()
  })
  showCommands()
  attempt(showSkills)
  return root
}
