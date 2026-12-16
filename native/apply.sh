#!/usr/bin/env bash
# Apply the Linux fork to a pinned Chromium source tree. Never reset local edits.
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)
base=dddaafb376caed960222ec039fe068737c3bb2db
patch="$here/nhi-linux.patch"

check=false
if [[ ${1:-} == --check ]]; then
  check=true
  shift
fi
if (( $# > 1 )) || [[ ${1:-} == -* ]]; then
  echo "Usage: $0 [--check] [chromium/src]" >&2
  exit 2
fi

cd -- "${1:-$here/../.chromium/src}"
if [[ $(git rev-parse --show-toplevel) != "$(pwd -P)" ]]; then
  echo "Expected a Chromium Git checkout root." >&2
  exit 1
fi

# A previously applied patch may also have been committed on our local branch.
head=$(git rev-parse HEAD)
if [[ $head != "$base" ]] && ! git merge-base --is-ancestor "$base" HEAD 2>/dev/null; then
  echo "Expected Chromium 159.0.8154.58 at $base. Found $head." >&2
  exit 1
fi
if git apply --reverse --check "$patch" 2>/dev/null; then
  echo "NHI Chromium patch already applied."
  exit 0
fi
if [[ $head != "$base" ]]; then
  echo "Refusing to apply a new patch on a non-pinned checkout ($head)." >&2
  exit 1
fi
git apply --check "$patch"
if $check; then
  echo "NHI Chromium patch applies cleanly to $head."
else
  git apply "$patch"
  echo "Patched Chromium 159.0.8154.58 in $(pwd -P)."
fi
