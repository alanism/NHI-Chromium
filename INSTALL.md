# Install NHI Reader in an existing browser

Reader, typography and local article detection work without an AI account. Ask AI and Highlighter need a provider key. The extension reads HTTP and HTTPS pages, manages its toolbar and side panel, blocks some ad requests and uses a local helper for AI. Your home page, search engine, existing tabs and new tab page stay yours.

## Quick install

1. Download the **NHI-Reader** ZIP and its matching `.sha256` file from [GitHub Releases](https://github.com/alanism/NHI-Chromium/releases/latest). Choose the built ZIP rather than GitHub’s automatic source archive. Check the file hash before extracting. Use `sha256sum -c NHI-Reader-0.12.0.zip.sha256` on Linux, `shasum -a 256 -c NHI-Reader-0.12.0.zip.sha256` on macOS or compare `Get-FileHash NHI-Reader-0.12.0.zip` on Windows. Substitute the downloaded version.
2. Extract the archive. Open a terminal in the folder containing this file. Use [Node.js](https://nodejs.org/) 22 or newer as your ordinary desktop user. No npm packages are needed for the release ZIP. Keep Node installed.
3. Run the pair for your browser. For a source checkout, first run `npm ci --omit=dev --ignore-scripts` in a fresh clone.

**Chromium**

```sh
node scripts/install-extension.mjs --plex-only
node scripts/install-extension.mjs --check
```

**Google Chrome**

```sh
node scripts/install-extension.mjs --browser=chrome --plex-only
node scripts/install-extension.mjs --browser=chrome --check
```

The installer copies the extension and its native helper to a stable per-user folder. Keep that installed folder intact. You can move or remove the downloaded archive and extracted source after setup. A standalone NHI app installed from a checkout still uses its original checkout.

## Finish in the browser

- **Omarchy Chromium**. When the script prints “Startup configured”, fully quit and reopen Chromium. Existing extension paths are kept in `chromium-flags.conf`. The original is backed up once as `chromium-flags.conf.pre-nhi`. No browser preferences are edited. If your launcher ignores this file, use `--manual` and the steps below.
- **Manual installation**. For Chrome, other launchers, macOS and Windows, open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose the installed folder printed by the script. Select the folder containing `manifest.json`, not the ZIP or the repository's raw `extension/` directory. Follow the [browser’s unpacked extension instructions](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world#load-unpacked). If your browser is managed or disallows unpacked extensions, follow your administrator’s policy.
- **Verify**. In the Extensions menu pin **NHI Reader**. Visit an article and click the book/page button to switch views. Use **Alt+Shift+A** for the panel and **Alt+Shift+R** to switch views. Reload tabs that were already open before setup. Browser-internal pages and PDFs are outside Reader’s scope.

The minimum browser version is 127. The tested desktop is Omarchy Linux with system Chromium. The installer also includes default native host registration paths for Chrome, macOS and Windows. Those other environments need local verification. Sandboxed browser packages such as Snap or Flatpak and custom user-data paths may need a different native host integration. The separate NHI app is Linux-only.

## What stays on the device

| Platform | Installed files for Chromium |
| --- | --- |
| Linux | `$XDG_DATA_HOME/nhi-reader/chromium/app`, normally `~/.local/share/nhi-reader/chromium/app` |
| macOS | `~/Library/Application Support/nhi-reader/chromium/app` |
| Windows | `%LOCALAPPDATA%\nhi-reader\chromium\app` |

Google Chrome uses `chrome` in place of `chromium` under `nhi-reader`. The installer registers `org.nhi.chromium` in the browser’s per-user [native messaging location](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging). Its only allowed extension ID is `hmepfaiekicdokaaipajikklkaepjelc`. The helper uses the absolute Node executable path from installation. Rerun the installer if that path changes. Local agent control is disabled for existing browsers.

Open **Settings → API keys** and enter each key directly. Supported Linux systems use user-scoped systemd encryption under `nhi-credentials` next to the installed `app` directory. On macOS, Windows and systems without working encryption use session keys. No plaintext fallback is used. Browser profiles using the same helper share its keys. Chromium, Chrome and the standalone app have separate stores. The extension helper ignores API keys in the shell environment.

An OpenAI key can enable billable automatic page checks using structural counts. Turn off **Use OpenAI Decisions** in Settings for local classification. Asking a question can send the entire visible page text, including private text on signed-in sites, to the chosen provider. With UCC presets on, **Analyze page** requests handwritten margin notes in the same response. Highlighter sends the extracted article. See [data sharing and model settings](https://github.com/alanism/NHI-Chromium#models-and-page-privacy).

## Updates and removal

Install a newer release with the same command and browser choice. Restart Chromium or use **Reload** on the extension card, then refresh open articles. Unpacked installations do not update through the Chrome Web Store.

To remove NHI Reader, first forget any keys you want deleted in Settings. Remove a manually loaded extension from `chrome://extensions`. Run `node scripts/install-extension.mjs --uninstall` (add `--browser=chrome` for Chrome) and restart. This removes the installed runtime and native registration, preserving other extension paths, the standalone app and any remaining saved credentials.
