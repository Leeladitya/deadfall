#!/usr/bin/env bash
# DEADFALL // export.sh
# Pull all PARALLAX research data off the box BEFORE the ~6-day VM reset.
# Produces one tarball containing the raw JSONL logs AND analysis-ready CSVs.
# Download that single file, then you can wipe the VM safely.
#
#   bash export.sh
#   -> exports/parallax_backup_<stamp>.tgz   (scp this to your laptop)
set -euo pipefail
cd "$(dirname "$0")"

DATA_DIR="${DEADFALL_DATA:-sessions}"
[ -d "$DATA_DIR" ] || { echo "no sessions/ directory yet — nothing recorded"; exit 0; }
shopt -s nullglob
logs=("$DATA_DIR"/*.jsonl)
[ ${#logs[@]} -gt 0 ] || { echo "no .jsonl session logs in $DATA_DIR — nothing to export"; exit 0; }

# 1. Build CSVs
OUTLINE="$(PRINT_OUTDIR=1 node scripts/export.js 2>/dev/null | grep '^OUTDIR=' || true)"
CSV_DIR="${OUTLINE#OUTDIR=}"

# 2. Bundle raw logs + CSVs into one tarball
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p exports
TARBALL="exports/parallax_backup_${STAMP}.tgz"
TMP="$(mktemp -d)"
mkdir -p "$TMP/raw" "$TMP/csv"
cp "$DATA_DIR"/*.jsonl "$TMP/raw/" 2>/dev/null || true
[ -n "$CSV_DIR" ] && cp "$CSV_DIR"/*.csv "$TMP/csv/" 2>/dev/null || true
tar czf "$TARBALL" -C "$TMP" raw csv
rm -rf "$TMP"

echo
echo "PARALLAX export complete:"
echo "  sessions : ${#logs[@]}"
echo "  bundle   : $TARBALL"
echo
echo "Download it to your laptop, e.g.:"
echo "  scp -P 22022 root@203.161.39.29:~/deadfall/$TARBALL ."
