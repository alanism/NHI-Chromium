# NHI Reader for Chromium

Read articles in IBM Plex, ask AI questions about the whole page in a side panel, highlight evidence and export a story with your notes as Markdown or HTML. Reader switches on automatically for articles and leaves shopping, discussion threads and web apps interactive.

**[Download NHI Reader](https://github.com/alanism/NHI-Chromium/releases/latest)** · [Installation and removal](INSTALL.md) · [Instructions for Codex](AGENTS.md)

## Give this to Codex

> Install NHI Reader from https://github.com/alanism/NHI-Chromium in my existing Chromium browser. Follow AGENTS.md, use the latest release and verify the checksum. Preserve my current browser settings and extensions. Run the offline check and tell me if I need to finish a step in the browser. I’ll enter my own API keys in Settings.

For Google Chrome, replace “Chromium” with “Google Chrome” in the prompt.

## Choose how to run it

| | Existing browser extension | Standalone NHI Chromium |
| --- | --- | --- |
| Best for | Everyday reading in your existing browser | A separate Linux workspace and optional agent controls |
| Browser data | Your current profile and new tab | Its own profile, settings and NHI start page |
| AI | Local helper, no agent access | Local helper with opt-in agent access |
| Setup | [Install the release](INSTALL.md) | [Build the launcher](#build-and-test) |

**From source**, use Node.js 22+ and npm in a new checkout.

```sh
git clone https://github.com/alanism/NHI-Chromium.git
cd NHI-Chromium
npm ci --omit=dev --ignore-scripts
npm run install:extension -- --plex-only
npm run check:extension
```

On Omarchy Chromium, fully quit and reopen the browser when setup reports that startup is configured. For manual installation, enable Developer mode in `chrome://extensions` and load the installed folder printed by the installer. Pin **NHI Reader** from the Extensions menu. For Google Chrome, add `--browser=chrome` to both installer commands after the npm `--` separator.

The tested platform is Omarchy Linux with system Chromium. Other desktop targets, including macOS and Windows, need local verification. The [standalone launcher](bin/nhi-chromium) still uses system Chromium by default. The optional [Chromium 159 patch](docs/native.md) is separate from the extension and no custom browser compilation is required.

## Everyday controls

| Action | Where |
| --- | --- |
| Ask AI or change fonts | Click **Ask AI** on an article, use **Open AI & fonts** on a standalone NHI new tab or press **Alt+Shift+A** |
| Switch between Original and AI Reader | Click the book or page icon next to the address bar, press **Alt+Shift+R** or use the switch in the panel |
| Choose a default by site | In **Sites**, choose **Original**, **AI Reader** or **Inherit**, or enter a domain |
| Control article detection | In **Settings → Automatic Reader**, choose whether to check unlisted sites and whether to use OpenAI |
| Set up AI | In **Settings → API keys**, select a provider, enter its key, leave **Save on this device** checked and choose **Save key** |
| Analyze a page | Choose a UCC lens, understanding level and use case, then click **Analyze page** |
| Review the handwritten notes | AI Reader highlights the passages as soon as the notes appear. Use **Hide margin notes** in the panel for a clean view |
| Scan an article | Click **Highlighter** above the article title or in the panel, then choose a passage under **At a glance** to jump to it |
| Save an article and its analysis | Click **Export** and choose **Markdown** or **HTML** |
| Ask without a preset | Turn off **UCC presets**, type a question and press **Enter**. Use **Shift+Enter** for a newline |
| Change the reading view | Open **Fonts** for faces, size, line spacing, column width and paper color |
| Enable local agents | Fully quit NHI, launch `nhi-chromium --agents` and run `nhi-ctl tabs` |

## Navigation and site defaults

In an existing browser, pin NHI Reader from Extensions. In the standalone app, [the launcher](scripts/pin-reader.mjs) pins it once before opening the dedicated profile. A blue book means **AI Reader** and a gray page means **Original**. Hover for the next action. Unpinning is respected. To restore the button, open Chromium’s Extensions menu and pin **NHI Reader**. After updating, reload the extension or restart the browser. Temporary keys last only for that session.

The switch changes the current page. **Sites** stores persistent domain preferences locally. Reddit starts in Original. The [AI Reader directory](extension/sites.js) starts with 100 publisher domains in seven categories, including CNN, NPR, Substack, The Atlantic, The Hill and NewsNation. Search both lists or filter them by category. Rules include subdomains, and the closest matching domain wins. **Inherit** removes the current host’s override. A parent rule can still apply. You can move entries between lists, remove them, undo an edit or restore the starter lists.

An untouched starter list expands automatically. If you customized AI Reader, choose **Add new publishers** in Sites to merge the additions while keeping your edits. An empty list stays empty. **Restore defaults** resets both lists.

## Automatic Reader

The panel explains the current view below the page title. The [local checks](extension/detection.js) run as soon as the browser finishes parsing the HTML.

| Page | Automatic behavior |
| --- | --- |
| Original rule, homepage, section index, feed, social discussion, shop or web app | Keep the original layout and skip OpenAI. |
| Clear standalone story on an AI Reader domain | Extract and open locally. NHI looks for a headline, article metadata, an author or date, and sustained prose with few links. |
| Ambiguous story on a listed domain | Ask OpenAI Decisions when enabled and configured. |
| Plausible article on an unlisted site | Use the same Decisions check if **Detect articles on unlisted sites** is on. |
| Podcast or video page | Keep the player available unless a readable transcript is present. A link to a transcript is insufficient. |
| Verification, login, restricted preview or HTTP error | Stay in Original. If the publisher clears an initial access prompt within five seconds without user input, NHI can check the newly available story once. |

On metered stories, NHI looks for visible, unclipped paragraphs covering the publisher’s declared word count in the identified article region. Missing evidence or an access prompt keeps the page in Original. This is a conservative estimate. Some subscriptions may still need the manual switch. If an access prompt appears after Reader opens automatically, NHI returns to Original and leaves the prompt in place.

**Use OpenAI Decisions** is on by default. With an OpenAI key, the [native host](host/decision.mjs) sends the [Decisions API](https://developers.openai.com/api/docs/guides/decisions) only bounded counts and yes/no signals, including the number of controls, paragraphs and related articles, link density and whether a byline is present. It sends no hostname, URL, title, page text, field contents or chat. These checks can incur charges independently of Ask AI and Highlighter. Turn the option off in **Settings → Automatic Reader** for local detection only. Without a key, NHI also uses local detection.

NHI normally has 1.2 seconds from HTML parsing to open Reader. An API check has a 900 ms timeout within that window and requires an article score of at least 90%. NHI verifies that the same article is still present and extractable. Failed checks leave Original in place without retries. Clicking, typing, scrolling, manually switching views or navigating away cancels a pending switch.

A site may still ask for your privacy preferences. On NPR, Reader can prepare the story beneath the site's OneTrust prompt. You keep control of the privacy choice. Other blocking dialogs keep the page in Original. The toolbar button and **Alt+Shift+R** let you open Reader manually, including a text-only copy if extraction fails.

## Reading a public preview

When NHI detects a publisher access prompt it leaves the page in Original. Use **Alt+Shift+A** to open Ask AI. **Read preview** shows the readable opening paragraphs and their word count. On a detected preview, questions, analysis, highlights, margin notes and exports use only those paragraphs as the article. If you have access, sign in on the publisher's page and reload the article. NHI does not unlock subscriptions, retrieve subscriber text from metadata or complete verification checks.

When the preview is short or missing, use **Find other reporting**. This also works on media pages without a transcript.

1. Review or edit the topic. If NHI can't see a headline, type a name, place or event. **Search** sends those terms to Bing News without browser credentials, page address or chat. For long headlines NHI suggests eight keywords. You can edit the suggestion before sending it. No AI key is needed.
2. Read the public excerpts and follow the links to check the sources. NHI looks for up to five results from other outlets. They can cover different events, be incomplete or require subscriptions themselves.
3. Optionally select **Summarize** to send the topic, headlines, source names, dates and excerpts to your selected Ask AI provider. AI charges may apply. Select a numbered citation to inspect its excerpt in the panel. Open the headline to visit the source. Check the references before relying on a claim. The model can return no points when the evidence is insufficient.

The search and the summary each require a click. **Export** keeps other reporting and its citations separate from the original preview in Markdown or HTML. If no preview is available you can still export the reporting by itself. Export before leaving the tab, since the panel clears results when you switch pages.

## Reading and typography

Reader mode starts on article-like HTML pages. It uses Mozilla Readability on a copy, sanitizes the result with DOMPurify and shows the article in an isolated reading view. The original site stays loaded. Links, images, code blocks and tables are supported. The panel uses the [Chromium side panel](https://developer.chrome.com/docs/extensions/reference/api/sidePanel), which opens on the right by default in left-to-right profiles.

Reader checks the visible article for subtitles, editorial introductions and corrections that Readability can omit. It restores missing passages as plain text in the same article used by Highlighter and both exports. This check runs locally during extraction. Subscription widgets are excluded. The check can’t recover text a publisher hasn’t made available.

On interactive sites, feeds, short pages or very large documents (over 30,000 elements), the original layout usually remains available. If a site changes its address without replacing the text, reload the tab to clear a pending navigation.

[IBM Plex](https://www.ibm.com/plex/) Sans is the default. Plex Serif and Mono are bundled too. The release ZIP includes these three families and [Caveat](https://fonts.google.com/specimen/Caveat) Medium for margin notes. All fonts load locally. Unless you pass `--plex-only`, the local source build scans `~/Projects/fonts` for local OTF, TTF, WOFF and WOFF2 files. It skips hidden directories, baseline comparisons, symbolic links and files larger than 12 MiB, and merges matching full face names. Run `npm run install:extension` for the regular browser or `npm run build` for the standalone app and restart after changing fonts. Set `NHI_FONT_DIR` during build to select a different collection. Keep generated `dist/` and `dist-extension/` directories private when they contain licensed fonts.

## Ad privacy

**Settings → Ad privacy → Block extra ads and trackers** starts on. In Original and AI Reader, the [base rules](extension/ads.json) block 25 third-party ad domains. The [extra rules](extension/privacy.json) block 27 more domains and three specific pixel or advertising paths on shared services. They also strip outgoing Cookie and incoming Set-Cookie headers for six third-party tag hosts. If a site breaks, turn off extra protection and reload the site. Basic ad blocking stays on.

Chromium applies these [network rules](https://developer.chrome.com/docs/extensions/reference/api/declarativeNetRequest) locally. NHI leaves your existing cookies, sign-in sessions and consent choices in place. It does not inspect the cookie database. These rules do not stop all first-party tracking, scripts that set their own storage, fingerprinting or sponsored content. See the [engineering council review and test plan](docs/reading-access.md).

## Margin notes

In **Ask AI**, enable **UCC presets**, pick a lens, understanding level and use case, then choose **Analyze page**. One request to the selected Ask AI model produces the panel answer and up to ten handwritten notes. Notes aim for three to five words, with a hard limit of 140 characters each. Only passages that match once in both the supplied text and Reader article qualify. An analysis can have no matching notes.

AI Reader highlights the cited words automatically. Yellow pairs with blue notes about implications or questions. Peach pairs with rust notes about possible political, social, cultural, economic or other framing. These are interpretations of specific wording. The model is instructed to name the perspective or framing technique and avoid guessing a writer’s beliefs. Hover over a note or focus it with the keyboard to underline the words it refers to. Click to bring them into view.

Notes alternate between the margins in AI Reader. On narrow screens they follow the relevant paragraph. An analysis started in Original leaves the page in Original until you choose **Show margin notes** in the panel or open Reader. Hiding or clearing notes also removes their highlights. **Highlighter** works independently and its category colors take priority on shared words. Hiding Highlighter restores the note colors. The next preset analysis replaces the notes on that page. Typed questions leave them alone. Export before reloading or navigating away.

## Highlighter and export

**Highlighter** asks its own model (DeepSeek Flash by default) for up to 24 short passages from the reader text. If an unrestricted page has no extracted article, it uses a text-only copy of the loaded page. Only excerpts found exactly once after normalizing whitespace can appear. The reader skips ambiguous matches and avoids overlapping marks.

| Color | Meaning |
| --- | --- |
| Yellow | Who, what, when, where, why and how |
| Pink | Best direct quotes |
| Green | Key data |
| Light red / dark red | Possible right-leaning social / economic framing |
| Light blue / dark blue | Possible left-leaning social / economic framing |

The panel explains which wording prompted each political flag. These are interpretations that can be wrong. Review the surrounding passage before drawing conclusions about it. The model is asked to leave neutral reporting and unclear cases unmarked.

The same highlights appear in the text and under **At a glance**. If the first match is offscreen, the reader scrolls to it. Click **Highlighter** in either place to hide or show marks without a new request. The refresh icon requests a new analysis. The trash icon removes highlights from the page. **Clear chat** clears the conversation separately.

**Export** saves a local file with the article text and section headings, source information, highlights, margin notes with the quoted passages (including hidden notes and highlights), and completed questions and answers with the model and UCC settings used for each. HTML retains inline colors and numbered references and works offline. Markdown uses labeled excerpts and explanations. Both omit embedded images and scripts. You can also save just the article without a key. Export before switching tabs, navigating or closing the panel to keep the conversation.

## Models and page privacy

The eight [UCC lenses](docs/presets.md), three levels and five use cases apply to both page analysis and typed questions. The current combination persists locally. Chat is held in the panel, and changing tabs or navigating clears it.

**Settings → Default models** saves two independent choices. On a fresh install or when upgrading from the single model picker, **Ask AI** uses OpenAI GPT-6.2 Sol for questions, UCC presets and **Analyze page**. **Highlighter** uses DeepSeek V4.1 Flash from the article, the panel and the refresh button. Each action can use any of the four models, including the same one for both. The quick picker below the question box changes only the Ask AI default. Changes apply in this panel and when you open a new one. Already open panels in other windows keep their selections.

### Saved API keys

Open **Settings → API keys** and enter a provider key. Supported Linux installations can save keys on this device. Windows and macOS currently use session keys. If available, leave **Save on this device** checked and choose **Save key**. The provider shows **Saved on device** after NHI verifies it can decrypt the file. NHI restores saved keys when the browser starts. Keys used only in earlier sessions need to be entered once under the new settings. NHI does not import keys from environment variables.

- Select the provider again to **Replace saved key** or **Forget saved key**. Removing the last saved key deletes the encrypted file. Forgetting a key in NHI does not revoke it at the provider.
- Uncheck **Save on this device** for a temporary key. This overrides any saved key until you quit NHI or select **Use saved key**. Only the standalone app uses its launch environment when neither a temporary nor a saved key is present.
- A saved OpenAI key also enables automatic article checks on subsequent launches if **Use OpenAI Decisions** is on. These checks can incur charges. Saving a key leaves your default models unchanged.

The [native host](host/credentials.mjs) uses [systemd-creds](https://www.freedesktop.org/software/systemd/man/latest/systemd-creds.html) with user-scoped encryption and automatic selection of the host key and TPM2 when available. It stores only encrypted data in `nhi-credentials/keys.cred` under the [browser-specific data directory](INSTALL.md#what-stays-on-the-device) or under `~/.config/nhi-chromium` for the standalone app. The directory is private and the file is owner-readable and writable only. NHI never stores API keys in Chrome extension storage or sync. Once loaded, the host keeps the keys in memory. Encryption at rest cannot protect keys from someone controlling your Linux account or the running browser.

Existing browser profiles registered to the same helper share its keys. Chromium, Chrome and the standalone app each have their own store. In the standalone app, a separate `NHI_PROFILE` gets a separate store. The encrypted file is bound to your account, machine and directory path. If NHI cannot unlock it, it leaves the file unchanged and offers temporary keys. After a move, restore the original directory path and restart. If you need to start over, quit NHI, move the encrypted file to a private backup location and reopen NHI to enter new keys. NHI has no plaintext fallback.

### Supported providers

| Provider | Model | Optional launch environment |
| --- | --- | --- |
| OpenAI | [GPT-6.2 Sol](https://developers.openai.com/api/docs/models/gpt-6.2-sol) · `gpt-6.2-sol` | `OPENAI_API_KEY` |
| Anthropic | [Claude Sonnet 5.5](https://platform.claude.com/docs/en/models/sonnet-5-5/overview) · `claude-sonnet-5-5` | `ANTHROPIC_API_KEY` |
| Meta | [Muse Ember 1.1](https://dev.meta.ai/docs/muse-ember) · `muse-ember-1.1` | `META_API_KEY` or `MODEL_API_KEY` |
| DeepSeek | [V4.1 Flash](https://api-docs.deepseek.com/) · `deepseek-flash` | `DEEPSEEK_API_KEY` |

Model IDs were checked December 16, 2026. [DeepSeek’s supported alias](https://api-docs.deepseek.com/updates/) follows the latest Flash release. It currently serves V4.1-Flash-1214. NHI uses the [Responses API](https://api-docs.deepseek.com/api/create-response/) with thinking turned off for faster reading and JSON Schema for Highlighter and preset analysis. Ember uses [low reasoning effort](https://dev.meta.ai/docs/reasoning). Set `NHI_GPT_MODEL` to override the OpenAI model. API access and charges depend on your account.

Switching models does not resubmit the article or repeat a paid request. Existing highlights stay in place until you clear them or use the refresh icon under **At a glance** to rerun Highlighter with its current default. The panel shows the conversation across models, and each question includes only the prior turns for that model. Exports identify the model behind each answer and the highlights.

The [native messaging host](https://developer.chrome.com/docs/extensions/develop/concepts/native-messaging) sends each key only to the configured service’s fixed endpoint. Enter a separate key for each service. The host rejects a key already configured for a different provider. No automatic failover occurs. The browser sends page text only when you ask a question, request analysis or run Highlighter. Automatic article checks share the structural signals described above. NHI does not use this content for ads or marketing.

Highlighter sends the article title, cleaned URL and reader text without your chat or preset. For questions and analysis on unrestricted pages, the source includes the current page title, URL stripped of credentials, query and fragment, and rendered text from the entire loaded document, even beyond the article or viewport. The host also sends your question and up to ten prior messages. Open shadow trees, accessible same-origin frames and image alt text are supported. Form values and editable areas are excluded. Visible private text on signed-in pages can still be sent. Cross-origin frames, unloaded material, pixels, PDFs and browser-internal pages are outside this capture. A source over 1.5 MB of UTF-8 JSON fails locally with an explicit error. Model context limits can also apply.

## Agent access

In the standalone app, Omarchy scripts, Hermes, Codex and other shell-capable agents can use the [JSON command interface](docs/agents.md). Agent mode is off by default. With it on, other processes running as your OS user can read and act on regular NHI web tabs through a private Unix socket. The launcher does not expose a remote debugging port. The AI panel has no agent tools. Quit and relaunch without `--agents` to turn local control off.

## Build and test

For the standalone app, launch **NHI Chromium** from the Omarchy app menu after installation, or run `nhi-chromium`. The local workflow uses Omarchy Chromium, Node.js 22 or newer, npm, Bash and Fontconfig. Saving keys requires `/usr/bin/systemd-creds` with `--user` and `--refuse-null` support. The ad privacy test uses OpenSSL to create a temporary local certificate. The tests use the installed Chromium at `/usr/lib/chromium/chromium` and isolated temporary profiles. The [restart test](tests/key-restart.test.mjs) uses real systemd encryption and a dummy key when the host supports it.

```sh
npm ci --ignore-scripts
npm run build
npm test
bin/nhi-chromium
```

Run `scripts/install-local.sh` for the per-user launcher and command links. It adds `~/.local/bin/nhi-chromium`, `~/.local/bin/nhi-ctl` and `$XDG_DATA_HOME/applications/nhi-chromium.desktop` (normally under `~/.local/share`). Keep the project in place. The default profile is `~/.config/nhi-chromium` or `$XDG_CONFIG_HOME/nhi-chromium`. Use an absolute `NHI_PROFILE` to isolate another profile. Chromium reads launch-time environment variables when the first process starts.

The integration tests run the real extension, native host and agent CLI. The [automatic Reader test](tests/auto-reader.test.mjs) watches for even a brief takeover on interactive pages and exercises clicks during loading and pending decisions. The [publisher tests](tests/publisher.test.mjs) check local decisions, ambiguous pages, access prompts and media in Chromium. The panel test checks the text sent, site preferences, provider isolation, response rendering, presets, follow-up context, margin notes, inline highlighting, both file downloads and navigation. All provider calls use offline transports. For native build and upgrade instructions, see [the fork guide](docs/native.md).

### Extension releases

Run `npm run build:extension` to build the unpacked extension without installing. To package a release, start from a clean commit on Linux with the locked dependencies, Git, tar and zip. Run `npm run package:extension`. It exports selected files from Git and builds a fresh ZIP with only IBM Plex and Caveat and SHA-256 checksum in `release/`. Publish those two files together. Never upload your personal build directory.

### Source notes

The Chromium changes apply on top of the [official mirror](https://github.com/chromium/chromium). The UCC prompts come from [the UCC EPUB reader](https://github.com/alanism/UCC-Reader-Engine-Windows/blob/8bcffe6eb5652b793d2341b74280861a0cfcc706/apps/readest-app/src/services/ai/learningConstants.ts) and retain its [license notice](extension/UCC-LICENSE.txt). The build copies the IBM Plex, Caveat, Readability and DOMPurify notices into `dist/vendor/`. No personal fonts, credentials or browser profiles belong in version control.
