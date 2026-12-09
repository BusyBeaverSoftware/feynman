#!/usr/bin/env bash
# Fetches the pinned Piper release into src-tauri/binaries/piper/, which the release .deb bundles
# as a resource directory (spec: Platform & Stack » Media pipeline). Does nothing if it is there.
set -euo pipefail

# The upstream repository is archived, so these do not move.
ARCHIVE_URL="https://github.com/rhasspy/piper/releases/download/2023.11.14-2/piper_linux_x86_64.tar.gz"
ARCHIVE_SHA256="a50cb45f355b7af1f6d758c1b360717877ba0a398cc8cbe6d2a7a3a26e225992"
# The archive carries no licence file; espeak-ng is GPL-3.0.
LICENCE_URL="https://raw.githubusercontent.com/espeak-ng/espeak-ng/1.52.0/COPYING"
LICENCE_SHA256="8ceb4b9ee5adedde47b31e975c1d90c73ad27b6b165a1dcd80c7c545eb65b903"

binaries="$(cd "$(dirname "$0")/.." && pwd)/src-tauri/binaries"
target="$binaries/piper"
# Written into the directory, so changing a pin fetches again.
stamp="$ARCHIVE_SHA256 $LICENCE_SHA256"

if [[ -f "$target/.pinned" && "$(<"$target/.pinned")" == "$stamp" ]]; then
  echo "fetch-piper: $target is up to date"
  exit 0
fi

mkdir -p "$binaries"
work="$(mktemp -d)"
# Assembled beside the target, so the final rename never leaves a half-filled directory.
staging="$(mktemp -d "$binaries/.piper.XXXXXX")"
trap 'rm -rf "$work" "$staging"' EXIT

# download <url> <sha256> <file>
download() {
  curl --fail --silent --show-error --location --proto '=https' --output "$3" "$1"
  if ! echo "$2  $3" | sha256sum --check --status; then
    echo "fetch-piper: sha256 mismatch for $1" >&2
    exit 1
  fi
}

download "$ARCHIVE_URL" "$ARCHIVE_SHA256" "$work/piper.tar.gz"
download "$LICENCE_URL" "$LICENCE_SHA256" "$work/COPYING"

mkdir "$work/extracted"
tar -xzf "$work/piper.tar.gz" -C "$work/extracted" --no-same-owner
source="$work/extracted/piper"

# Only what `piper` needs at run time. The two libraries are copied under their SONAMEs, so no
# symlinks are needed.
install -m 755 "$source/piper" "$staging/piper"
install -m 644 "$source/libonnxruntime.so.1.14.1" "$staging/libonnxruntime.so.1.14.1"
install -m 644 "$source/libpiper_phonemize.so.1.2.0" "$staging/libpiper_phonemize.so.1"
install -m 644 "$source/libespeak-ng.so.1.52.0.1" "$staging/libespeak-ng.so.1"
cp -R "$source/espeak-ng-data" "$staging/espeak-ng-data"
install -m 644 "$work/COPYING" "$staging/espeak-ng.COPYING"
echo "$stamp" >"$staging/.pinned"
chmod 755 "$staging" # mktemp made it private

rm -rf "$target"
mv "$staging" "$target"
echo "fetch-piper: installed $target"
