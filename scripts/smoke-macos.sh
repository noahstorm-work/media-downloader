#!/usr/bin/env bash
# Checks the macOS installers the release job produced: the app inside the dmg
# carries the release version and the right architecture, and the updater
# archive holds the same version. The release build job runs this on its own
# artifacts so a starved arm64 runner is queued once; installers.yml runs it on
# a downloaded release for on-demand smoke tests.
#
# Usage: scripts/smoke-macos.sh --dmg <file> --updater <file> --version <x.y.z> --arch <arm64|x86_64>

set -euo pipefail

dmg=""
updater=""
version=""
arch=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dmg) dmg="$2"; shift 2 ;;
    --updater) updater="$2"; shift 2 ;;
    --version) version="$2"; shift 2 ;;
    --arch) arch="$2"; shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

for value in dmg updater version arch; do
  if [ -z "${!value}" ]; then
    echo "Missing --$value" >&2
    exit 2
  fi
done
if [ ! -f "$dmg" ]; then
  echo "No disk image at $dmg" >&2
  exit 1
fi
if [ ! -f "$updater" ]; then
  echo "No updater archive at $updater" >&2
  exit 1
fi

app_version() {
  /usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$1/Contents/Info.plist"
}

mount=$(mktemp -d)
cleanup() { hdiutil detach "$mount" -quiet || true; }
trap cleanup EXIT

hdiutil attach -nobrowse -readonly -mountpoint "$mount" "$dmg" >/dev/null
mounted=$(find "$mount" -maxdepth 1 -name "*.app" -print -quit)
if [ -z "$mounted" ]; then
  echo "The dmg did not contain an app bundle" >&2
  exit 1
fi

found=$(app_version "$mounted")
if [ "$found" != "$version" ]; then
  echo "The dmg app reports $found, expected $version" >&2
  exit 1
fi

binary=$(find "$mounted/Contents/MacOS" -maxdepth 1 -type f -perm -111 | head -1)
if [ -z "$binary" ]; then
  echo "The dmg app has no executable in Contents/MacOS" >&2
  exit 1
fi
if ! file "$binary" | grep -q "$arch"; then
  echo "The dmg executable is not $arch:" >&2
  file "$binary" >&2
  exit 1
fi

hdiutil detach "$mount" -quiet
trap - EXIT

workdir=$(mktemp -d)
tar -xzf "$updater" -C "$workdir"
packed=$(find "$workdir" -maxdepth 1 -name "*.app" -print -quit)
if [ -z "$packed" ]; then
  echo "The updater archive did not contain an app bundle" >&2
  exit 1
fi
found=$(app_version "$packed")
if [ "$found" != "$version" ]; then
  echo "The updater app reports $found, expected $version" >&2
  exit 1
fi

echo "macOS $arch $version installers check out"
