# NHI Chromium for Linux

The fork is a [patch](../native/nhi-linux.patch) on [Chromium 159.0.8154.58](https://github.com/chromium/chromium/commit/dddaafb376caed960222ec039fe068737c3bb2db). Its revision matches the Omarchy Chromium build used for development. The project launcher also supports the system Chromium binary for quick iteration on the same extension.

The patch gives the browser an NHI Chromium product name, window title and Linux profile directory. On startup the browser looks for `nhi-extension/manifest.json` beside the real executable and adds that directory through [Chromium's normal extension loader](https://github.com/chromium/chromium/blob/dddaafb376caed960222ec039fe068737c3bb2db/chrome/browser/extensions/extension_service.cc#L416-L475). It skips the default bundle if an explicit `--load-extension`, `--disable-extensions` or `--disable-extensions-except` is present, the path contains a comma, or the manifest is missing. Extension policy and Enhanced Safe Browsing can prevent loading. Keep the executable and extension in a directory you control.

The default profile is `${XDG_CONFIG_HOME:-$HOME/.config}/nhi-chromium` and the user native messaging manifests live under its `NativeMessagingHosts` directory. Chromium's usual overrides, including `--user-data-dir`, still apply. The [side panel defaults to the right](https://github.com/chromium/chromium/blob/dddaafb376caed960222ec039fe068737c3bb2db/chrome/browser/ui/side_panel/side_panel_prefs.cc#L39-L45) in left-to-right locales and honors the user's alignment preference.

## Review the source changes

From this repository, run `native/apply.sh --check` to verify the sparse checkout in `.chromium/src`, then `git -C .chromium/src diff 159.0.8154.58 -- chrome` to inspect the native changes. To reproduce that checkout in a fresh copy of the project, run the following once.

```bash
git clone --filter=blob:none --no-checkout --depth=1 --origin upstream \
  --branch 159.0.8154.58 https://github.com/chromium/chromium.git .chromium/src
{
  printf '%s\n' /LICENSE /README.md /chrome/VERSION /chrome/browser/extensions/extension_service.cc
  sed -n 's|^+++ b/|/|p' native/nhi-linux.patch
} | git -C .chromium/src sparse-checkout set --no-cone --stdin
git -C .chromium/src switch -c nhi/159
native/apply.sh --check
native/apply.sh
git -C .chromium/src diff --check
```

The script verifies the pinned revision and recognizes an already applied patch. It leaves local edits in place. A sparse tree is sufficient for reviewing the patch. Compiling the browser needs the full checkout and Chromium's DEPS repositories.

## Build the browser

Use a separate build directory without spaces or commas. Allow at least 100 GB of free disk and substantial build time. Prepare the [Linux build prerequisites and depot_tools](https://chromium.googlesource.com/chromium/src/+/dddaafb376caed960222ec039fe068737c3bb2db/docs/linux/build_instructions.md) first. On Omarchy, follow the Arch Linux dependency notes there. The following uses Chromium's canonical Git server at the same commit as the GitHub mirror. Start at this project's root with `depot_tools` on PATH.

```bash
project="$PWD"
npm ci
npm run build
mkdir -p "$HOME/nhi-build"
cd "$HOME/nhi-build"
gclient config --name src https://chromium.googlesource.com/chromium/src.git
gclient sync --no-history --nohooks --revision src@dddaafb376caed960222ec039fe068737c3bb2db
cd src
"$project/native/apply.sh" "$PWD"
gclient runhooks
gn gen out/NHI --args='is_debug=false symbol_level=0 is_component_build=false'
autoninja -C out/NHI -j 2 chrome
```

## Stage and run

For local development, link the generated extension alongside the compiled binary. Rebuilding the extension then restarting NHI picks up changes without recompiling C++. For a standalone copy, use `cp -R "$project/dist" out/NHI/nhi-extension` in place of `ln` on the first run. The bundle can contain private fonts from your collection. Keep it local unless you have redistribution rights.

```bash
ln -sT "$project/dist" out/NHI/nhi-extension
out/NHI/chrome --version
NHI_CHROMIUM_BIN="$PWD/out/NHI/chrome" "$project/bin/nhi-chromium"
```

Close any existing NHI Chromium window before switching binaries so Chromium's single-instance behavior doesn't reuse the previous process. Check the executable path and profile in `chrome://version`, then confirm the extension is present in `chrome://extensions` and the panel opens from its action.

The patch is version-specific. For an upgrade, verify the new tag, rebase the patch against upstream, update the revision in the script and these instructions, and repeat both the extension tests and native smoke test. A locally compiled build does not inherit package-manager updates to system Chromium.

## Local fork and portable Git bundle

This workspace has a sparse checkout under `.chromium/src` on branch `nhi/159`. The first commit above the upstream tag changes Chromium. The next commit adds the application source under `nhi/`, excluding generated bundles, installed dependencies, personal fonts and profiles. The outer project directory is the editable source for the local launcher. The nested copy is a snapshot.

The incremental Git bundle `.chromium/nhi-159.bundle` contains the branch changes. It needs the matching Chromium base commit. To bring that branch into another clean checkout that has the upstream tag, run the following from the project root. Replace the path in the first line with the other checkout.

```bash
src=/path/to/chromium/src
git -C "$src" bundle verify "$PWD/.chromium/nhi-159.bundle"
git -C "$src" fetch "$PWD/.chromium/nhi-159.bundle" refs/heads/nhi/159:refs/heads/nhi/159
git -C "$src" switch nhi/159
```

In the imported checkout, use `src/nhi` as the project directory. Build the extension from there with `npm ci && npm run build`. Use the full-tree build procedure above to sync the dependencies and compile Chromium. The branch already includes the native patch.
