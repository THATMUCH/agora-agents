#!/usr/bin/env bash
# Download a pinned actionlint binary. Usage: bash install-actionlint.sh /tmp/actionlint
set -euo pipefail
version="${ACTIONLINT_VERSION:-1.7.12}"
dest="${1:-/tmp/actionlint}"
arch="$(uname -m)"
case "$arch" in
  x86_64) platform="linux_amd64" ;;
  aarch64 | arm64) platform="linux_arm64" ;;
  *)
    echo "unsupported architecture: $arch" >&2
    exit 1
    ;;
esac
url="https://github.com/rhysd/actionlint/releases/download/v${version}/actionlint_${version}_${platform}.tar.gz"
tmpdir="$(mktemp -d)"
trap 'rm -rf "$tmpdir"' EXIT
curl -fsSL "$url" | tar -xz -C "$tmpdir" actionlint
mv "$tmpdir/actionlint" "$dest"
chmod +x "$dest"
