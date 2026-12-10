#!/usr/bin/env bash
# Runs the API locally; it reads its settings from .env in this folder.
set -euo pipefail
cd "$(dirname "$0")"
exec go run .
