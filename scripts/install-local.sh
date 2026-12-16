#!/usr/bin/env bash
# A per-user Omarchy launcher. Keep Chromium itself and default apps unchanged.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd -P)
cd "$root"
bin=$HOME/.local/bin
apps=${XDG_DATA_HOME:-$HOME/.local/share}/applications
mkdir -p "$bin" "$apps"
for cmd in nhi-chromium nhi-ctl; do
  if [[ -e $bin/$cmd || -L $bin/$cmd ]] && [[ $(readlink -f "$bin/$cmd") != "$root/bin/$cmd" ]]; then
    echo "Another $bin/$cmd exists. Leaving it untouched." >&2
    exit 1
  fi
done
desktop=$apps/nhi-chromium.desktop
if [[ -e $desktop ]] && ! grep -Fxq "X-NHI-Source=$root" "$desktop"; then
  echo "Another $desktop exists. Leaving it untouched." >&2
  exit 1
fi
if [[ ! -e dist/catalogue.js ]]; then npm run build; fi
for cmd in nhi-chromium nhi-ctl; do
  [[ -L $bin/$cmd ]] || ln -s "$root/bin/$cmd" "$bin/$cmd"
done
cat > "$desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Version=1.0
Name=NHI Chromium
Comment=Read the web and ask AI about the current page
Exec="$bin/nhi-chromium" %U
Icon=$root/extension/icons/128.png
Terminal=false
StartupWMClass=nhi-chromium
Categories=Network;WebBrowser;
Keywords=Reader;UCC;GPT;Claude;Meta;DeepSeek;
X-NHI-Source=$root
Actions=Agents;

[Desktop Action Agents]
Name=Launch with local agent access
Exec="$bin/nhi-chromium" --agents
DESKTOP
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$desktop"; fi
echo "NHI Chromium is available in the app launcher and $bin."
