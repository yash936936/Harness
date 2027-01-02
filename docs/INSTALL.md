# Install and use Harness without typing a command

Windows only. The installer is unsigned, so Windows shows a warning.

## Install

1. Open https://github.com/yash936936/Harness/releases and download `Harness-Setup.exe` from the newest release.
2. Double-click it. If Windows SmartScreen appears, choose **More info**, then **Run anyway**, only if you downloaded it from the page above.
3. Follow the wizard. Tick **Create a desktop shortcut** if you want one.

## Start

1. Double-click **Harness**.
2. Choose the folder Harness may work in.
3. Your browser opens. Keep the black window open; close it to stop Harness.

## Choose a model

- **On your computer (free):** install Ollama from https://ollama.com and download a coding model in its app. In Harness open **Setup**, choose **Find models**, then **Use this model**.
- **Online:** in **Setup**, choose a provider, paste your API key, test it and save.

## Work

- Type in **Chat**. Attach text files with **+** or drag them onto the chat.
- Read each change before you press **Approve**. **Revert file changes** undoes a finished task.
- Type `/help` to see commands. Add your own under **Skills & commands**.
- Change limits under **Settings** and the colour theme at the bottom of the sidebar.

## Remove

Use **Settings > Apps > Harness > Uninstall** in Windows. Your project folders are not deleted.

## Limits

Harness reads and writes files. It cannot run commands or tests. Do not share a project's `.harness` folder: it can hold your API key.
