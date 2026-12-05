#!/bin/bash
# Compiles the small macOS helper that reports window positions and the front app.
set -e
cd "$(dirname "$0")/.."
if [[ "$(uname)" != "Darwin" ]]; then echo "The window helper is macOS only for now."; exit 0; fi
mkdir -p resources/bin
xcrun swiftc -O helper/PetVerseHelper.swift -o resources/bin/petverse-helper
echo "Built resources/bin/petverse-helper"
