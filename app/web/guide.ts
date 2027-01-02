const RELEASES = 'https://github.com/yash936936/Harness/releases'

/** Installation and usage guide. Static text only, so it also works where no local server is running. */
export function renderGuide(hosted: boolean): string {
  return `
    ${hosted ? '<p class="guide-banner">This web page only shows the screens. Harness runs on your own computer: install it to use it.</p>' : ''}
    <section class="runtime-summary guide">
      <h2>Install Harness on Windows</h2>
      <p><a class="button button-primary" href="${RELEASES}" target="_blank" rel="noopener noreferrer">Open downloads</a></p>
      <ol>
        <li>Download <strong>Harness-Setup.exe</strong> from the newest release. If no release lists it yet, the installer has not been published.</li>
        <li>Run it. It is not code-signed, so Windows may warn you. If you trust the download, choose <strong>More info</strong>, then <strong>Run anyway</strong>.</li>
        <li>Open <strong>Harness</strong>, choose your project folder and wait for the browser to open.</li>
      </ol>
    </section>
    <section class="runtime-summary guide">
      <h2>Use it</h2>
      <ol>
        <li>Open <strong>Settings → Models</strong>. Pick a model on your computer (Ollama or LM Studio), or add an API key.</li>
        <li>Type what you want in <strong>Chat</strong>. Attach text files with <strong>+</strong> or drag them in.</li>
        <li>Read each change, then <strong>Approve</strong> or <strong>Deny</strong>. <strong>Revert file changes</strong> undoes a finished task.</li>
        <li>Type <strong>/help</strong> to see the commands.</li>
      </ol>
      <p>Harness reads and writes files in the folder you chose. It cannot run commands or tests. Never share that folder’s <strong>.harness</strong> directory: it can hold your API key.</p>
    </section>`
}
