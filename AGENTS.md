# Installing NHI Reader for a user

Use the existing browser extension unless the user specifically asks for the separate NHI app. The installer works per user. No Chromium source build, administrator privileges or account sign-in are needed for the extension.

1. Identify the desktop OS and target browser. Chromium is the default. For Google Chrome, append `--browser=chrome` to **both** commands below. If both browsers are installed and the user did not name one, ask which to use. See [INSTALL.md](INSTALL.md) for permissions and platform limits.
2. Confirm that Node.js 22+ is available. Run from this directory as the desktop user. In a **source checkout** (`scripts/build.mjs` exists), use a fresh checkout and run `npm ci --omit=dev --ignore-scripts` first. In the **release ZIP** (`dist-extension/manifest.json` already present), skip npm. A ZIP needs only Node.js. Prefer the tagged [release](https://github.com/alanism/NHI-Chromium/releases/latest) and verify its published SHA-256 before extracting.
3. Run the two commands below. The source build defaults to the user's local fonts. Use `--plex-only` for a standard installation. For an unsupported launcher or ambiguous startup flags, rerun installation with `--manual` and use the browser's Load unpacked flow.
4. Follow the installer's actual output. On a supported Omarchy Chromium launcher the change takes effect on a full restart. Save work and get permission before closing a running browser. With manual setup, open `chrome://extensions` and guide the user through Developer mode → Load unpacked → the **installed extension folder printed by the script**. Leave browser approvals and managed policies intact. Never edit browser Preferences or force-enable an extension.
5. Verify the extension ID `hmepfaiekicdokaaipajikklkaepjelc`, pin NHI Reader, open a normal public article and try Alt+Shift+R and Alt+Shift+A (Option on macOS). Check that the user's new tab is unchanged. Report any browser steps still pending. The offline check tests files and the native helper. It does not establish that a running browser loaded it.
6. API keys are optional. Let the user enter their own keys directly in Settings. Never request, inspect or copy credentials. Do not trigger paid AI calls or enable agent control as an installation test.

```sh
node scripts/install-extension.mjs --plex-only
node scripts/install-extension.mjs --check
```

## Development

Use `npm ci --ignore-scripts` with dev dependencies, then `npm test` on Linux with Chromium. The two builds are `npm run build:extension` and `npm run build` (standalone). Keep both modes functional. Use temporary profiles for tests. Never commit generated directories, credentials, profiles or personal fonts. Create shared ZIPs from a clean Git commit with `npm run package:extension`.
