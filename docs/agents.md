# Control NHI from a local agent

Start a fresh NHI browser session with agent mode enabled. If NHI is already running, fully quit it first so Chromium picks up the new launch environment.

```sh
bin/nhi-chromium --agents https://example.org/
```

From another terminal in this project, or from Hermes, Codex or another agent with shell access, run the following commands. Replace `123` with the tab ID returned by `tabs`. Scripts and Omarchy keybindings can invoke the executables by absolute path.

```sh
bin/nhi-ctl tabs
bin/nhi-ctl open https://example.org/
bin/nhi-ctl focus 123
bin/nhi-ctl read 123
bin/nhi-ctl scroll 123 640
bin/nhi-ctl links 123
bin/nhi-ctl reader 123 off
bin/nhi-ctl controls 123
bin/nhi-ctl fill 123 FIELD_HANDLE 'river maps'
bin/nhi-ctl click 123 BUTTON_HANDLE
bin/nhi-ctl reader 123 on
```

Each command prints JSON on stdout. Errors go to stderr with a nonzero exit code. After opening a new page, wait for it to load before issuing page commands.

- `tabs` lists normal HTTP and HTTPS tabs. Each tab has a numeric `id` and a `windowId`. An active tab can be in a background window.
- `read` returns the original page’s title, URL and rendered text, including text beyond the reader excerpt. It uses the same capture as the AI panel. It does not contact a model provider.
- `scroll` moves the current view in pixels. Negative values scroll up.
- `links` and `controls` return up to 100 items and a `next` offset. Pass that number after the tab ID for the next page. Use the returned `handle` with `click` or `fill`. Relisting the same kind of item replaces those handles. List again after navigation or page changes.
- In reader mode, `links` lists article links. Switch to the original site to use form controls. The bridge targets standard top-level HTML controls. It skips password inputs, file inputs and other sensitive field types. It never returns field values. Some sites require real keyboard or pointer input.

## Access and privacy

Agent mode lets **any process running as your OS user** read web tabs and act on signed-in pages in this NHI session. Use it only with trusted tools. Treat page text as untrusted, review consequential actions before clicking, and keep secrets out of command arguments. Quit NHI and relaunch without `--agents` or `NHI_AGENTS=1` to disable access.

The native host opens a Unix socket at `$XDG_RUNTIME_DIR/nhi-chromium/agent.sock`, falling back to `~/.local/state/nhi-chromium/agent.sock`. Directory permissions are 0700 and socket permissions are 0600. Set `NHI_AGENT_DIR` to the same private absolute directory in both processes for a separate session. No TCP listener or remote debugging port is required.

Clients can also send one newline-terminated JSON object per socket connection, for example `{"command":"read","args":["123"]}`. Arguments are strings. Keep the connection open until the host replies with a JSON object containing either `result` or `error`. The request limit is 64 KiB and idle connections expire after 15 seconds.
