#!/usr/bin/env bash
# Encrypt a stream, never create a plaintext dump file.
set -euo pipefail
umask 077
: "${COO_BACKUP_RECIPIENT:?Missing public age recipient}"
[[ "$COO_BACKUP_RECIPIENT" =~ ^age1[0-9a-z]{58}$ ]] || { echo "Invalid age recipient" >&2; exit 1; }
[[ $# = 1 && ! -e "$1" ]] || { echo "Expected a new output file" >&2; exit 1; }
age --encrypt --recipient "$COO_BACKUP_RECIPIENT" --output "$1"
test -s "$1"
