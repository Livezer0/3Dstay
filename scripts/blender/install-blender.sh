#!/usr/bin/env bash
# Installs Blender 4.2 LTS (official build, includes numpy and Draco compression) into ~/.local/blender
# and links it as ~/.local/bin/blender. For Linux x64, e.g. a GitHub Codespace.
set -euo pipefail
VERSION="${BLENDER_VERSION:-4.2.9}"
SERIES="${VERSION%.*}"
DEST="$HOME/.local/blender"
URL="https://download.blender.org/release/Blender${SERIES}/blender-${VERSION}-linux-x64.tar.xz"

if command -v apt-get >/dev/null 2>&1; then
  echo "Installing the libraries Blender needs (may ask for your password)..."
  sudo apt-get update -qq
  sudo apt-get install -y -qq libxi6 libxxf86vm1 libxfixes3 libxrender1 libxkbcommon0 libsm6 libgl1 libegl1 xz-utils >/dev/null
fi

if [ ! -x "$DEST/blender" ]; then
  echo "Downloading Blender $VERSION (about 300 MB)..."
  mkdir -p "$DEST"
  TMP="$(mktemp)"
  if ! curl -fL --progress-bar -o "$TMP" "$URL"; then
    echo "Blender $VERSION not found, using 4.2.0 LTS instead..."
    curl -fL --progress-bar -o "$TMP" "https://download.blender.org/release/Blender4.2/blender-4.2.0-linux-x64.tar.xz"
  fi
  tar -xJf "$TMP" -C "$DEST" --strip-components=1
  rm -f "$TMP"
fi

mkdir -p "$HOME/.local/bin"
ln -sf "$DEST/blender" "$HOME/.local/bin/blender"
case ":$PATH:" in *":$HOME/.local/bin:"*) ;; *) echo 'export PATH="$HOME/.local/bin:$PATH"' >> "$HOME/.bashrc"; export PATH="$HOME/.local/bin:$PATH" ;; esac

blender -b --version | head -1
echo "Done. If 'blender' is not found in this terminal, open a new terminal."
