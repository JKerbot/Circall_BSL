#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
if ! command -v bonezegei >/dev/null 2>&1; then
  package_path="$(mktemp --suffix=.deb)"
  trap 'rm -f "$package_path"' EXIT
  curl --fail --location --retry 3 'https://github.com/bonezegei/Bonezegei_Scripting_Language/raw/refs/heads/main/Release/Latest/Bonezegei-x86.deb' --output "$package_path"
  sudo apt-get update
  sudo apt-get install -y "$package_path"
fi
runtime_version="$(bonezegei --version)"
printf '%s\n' "$runtime_version"
if ! grep -Eq 'v1\.3\.4([^0-9]|$)' <<< "$runtime_version"; then
  echo 'This lab requires BSL v1.3.4. Install the matching release before continuing.' >&2
  exit 1
fi
if [ ! -f config.bzg ]; then
  cp config.example.bzg config.bzg
  if [ -n "${CODESPACE_NAME:-}" ]; then
    python3 - <<'PY'
import os
from pathlib import Path
p = Path('config.bzg')
url = 'https://' + os.environ['CODESPACE_NAME'] + '-8000.' + os.environ.get('GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN', 'app.github.dev')
p.write_text(p.read_text().replace('https://YOUR-CODESPACE-8000.app.github.dev', url))
print('Public URL: ' + url)
PY
  fi
fi
bzg install
printf '\nNext: make forwarded port 8000 Public in the Ports tab; configure both OAuth apps and edit ignored config.bzg. Then run bzg run.\n'
