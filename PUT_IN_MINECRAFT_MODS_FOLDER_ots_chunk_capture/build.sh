#!/usr/bin/env bash
set -euo pipefail
if ! command -v gradle >/dev/null 2>&1; then
  echo "ERROR: Gradle is not installed. Install Java 21 + Gradle, then run ./build.sh"
  exit 1
fi
gradle build
echo "Done! Copy the JAR (without -sources) from build/libs/ into your Minecraft mods/ folder."
