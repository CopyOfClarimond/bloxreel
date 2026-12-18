#!/bin/bash
# Double-click this file to start BloxReel (Mac). Works with the bash 3.2 that ships with macOS.
# It never installs anything without asking first.

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$here"
while [ ! -f "$root/apps/desktop/localtest/start.mjs" ]; do
  if [ "$root" = "/" ]; then
    echo "  Files are missing. Unzip the whole folder again, then double-click Start BloxReel."
    exit 1
  fi
  root="$(dirname "$root")"
done
cd "$root" || exit 1

clear 2>/dev/null
echo
echo "  BloxReel test"
echo

ask() { # ask "question": true on y
  local answer
  printf "  %s (y/n) " "$1"
  read -r answer
  case "$answer" in [yY]*) return 0 ;; *) return 1 ;; esac
}
stop() { echo; echo "  $1"; echo; exit 1; }

# Files from a downloaded zip carry a "from the internet" mark that stops them from running. Only our own folder is cleaned.
xattr -dr com.apple.quarantine "$root" 2>/dev/null

# 1. Apple build tools
if ! xcrun --find clang >/dev/null 2>&1; then
  echo "  Your Mac needs Apple's free build tools (once, about 10 minutes)."
  if ask "Open Apple's installer now?"; then
    xcode-select --install 2>/dev/null
    stop "Press Install in Apple's window. When it is done, double-click Start BloxReel again."
  fi
  stop "BloxReel cannot start without them."
fi

# 2. Rust
[ -f "$HOME/.cargo/env" ] && . "$HOME/.cargo/env"
export PATH="$PATH:$HOME/.cargo/bin"
if ! command -v cargo >/dev/null 2>&1; then
  echo "  BloxReel needs Rust, a free tool that builds the app (once, about 2 minutes)."
  if ask "Install Rust with its official installer from rustup.rs?"; then
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y || stop "Installing Rust did not work. Check the internet and try again."
    . "$HOME/.cargo/env"
  else
    stop "BloxReel cannot start without Rust."
  fi
fi

# 3. Node 22 or newer
node_ok() { [ -x "$1" ] && [ "$("$1" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 22 ]; }
find_node() {
  local n
  for n in "$(command -v node)" /opt/homebrew/bin/node /opt/homebrew/opt/node@22/bin/node /usr/local/bin/node /usr/local/opt/node@22/bin/node "$HOME"/.nvm/versions/node/v*/bin/node "$HOME/.volta/bin/node"; do
    if [ -n "$n" ] && node_ok "$n"; then
      PATH="$(dirname "$n"):$PATH"
      export PATH
      return 0
    fi
  done
  return 1
}
if ! find_node; then
  echo "  BloxReel needs Node.js 22 or newer (free)."
  brew="$(command -v brew || ls /opt/homebrew/bin/brew /usr/local/bin/brew 2>/dev/null | head -n 1)"
  if [ -n "$brew" ]; then
    ask "Install it with Homebrew?" || stop "BloxReel cannot start without Node.js."
    "$brew" install node@22 && find_node || stop "Installing Node.js did not work. Get it from https://nodejs.org and try again."
  else
    if ask "Open the official download page?"; then open "https://nodejs.org/en/download"; fi
    stop "Install Node.js (the macOS installer), then double-click Start BloxReel again."
  fi
fi

exec node "$root/apps/desktop/localtest/start.mjs"
