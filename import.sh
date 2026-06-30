#!/usr/bin/env bash
# DEADFALL // import.sh
# Restore PARALLAX raw session logs from an export bundle (made by export.sh)
# back into sessions/ — e.g. after a VM reset, onto a fresh box.
#
#   bash import.sh exports/parallax_backup_20260623-101500.tgz
set -euo pipefail
cd "$(dirname "$0")"

TARBALL="${1:-}"
[ -n "$TARBALL" ] || { echo "usage: bash import.sh <parallax_backup_*.tgz>"; exit 1; }
[ -f "$TARBALL" ] || { echo "no such file: $TARBALL"; exit 1; }

DATA_DIR="${DEADFALL_DATA:-sessions}"
mkdir -p "$DATA_DIR"
TMP="$(mktemp -d)"
tar xzf "$TARBALL" -C "$TMP"
if [ -d "$TMP/raw" ]; then
  cp -n "$TMP/raw"/*.jsonl "$DATA_DIR/" 2>/dev/null || true
  echo "restored $(ls "$TMP/raw"/*.jsonl 2>/dev/null | wc -l | tr -d ' ') session log(s) into $DATA_DIR/"
else
  echo "bundle has no raw/ logs — nothing to restore"
fi
rm -rf "$TMP"
