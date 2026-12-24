#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

TOOLS_DIR="$(pwd)/tools"
JDK_URL="https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%2B2/OpenJDK25U-jdk_x64_linux_hotspot_25.0.5.1_2.tar.gz"
GRADLE_URL="https://services.gradle.org/distributions/gradle-9.9.4-bin.zip"
TARGET_MC="${1:-}"

JDK_DIR="$(find "$TOOLS_DIR" -maxdepth 1 -type d -name 'jdk-25*' 2>/dev/null | head -n 1 || true)"
GRADLE_BIN="$(find "$TOOLS_DIR" -maxdepth 3 -path '*/gradle-9*/bin/gradle' 2>/dev/null | head -n 1 || true)"

if [ -z "$JDK_DIR" ]; then
  if command -v java >/dev/null 2>&1 && java -version 2>&1 | grep -q '"25'; then
    JDK_DIR="${JAVA_HOME:-}"
  else
    mkdir -p "$TOOLS_DIR"
    echo "Downloading Temurin JDK 25.0.5.1+2 into tools/..."
    curl -fL "$JDK_URL" | tar -xz -C "$TOOLS_DIR"
    JDK_DIR="$(find "$TOOLS_DIR" -maxdepth 1 -type d -name 'jdk-25*' | head -n 1)"
  fi
fi

if [ -z "$GRADLE_BIN" ]; then
  if command -v gradle >/dev/null 2>&1 && gradle --version 2>/dev/null | grep -q 'Gradle 9'; then
    GRADLE_BIN="$(command -v gradle)"
  else
    mkdir -p "$TOOLS_DIR"
    echo "Downloading Gradle 9.9.4 into tools/..."
    curl -fL "$GRADLE_URL" -o "$TOOLS_DIR/gradle9.zip"
    unzip -q -o "$TOOLS_DIR/gradle9.zip" -d "$TOOLS_DIR"
    rm -f "$TOOLS_DIR/gradle9.zip"
    GRADLE_BIN="$(find "$TOOLS_DIR" -maxdepth 3 -path '*/gradle-9*/bin/gradle' | head -n 1)"
  fi
fi

if [ -n "$JDK_DIR" ]; then
  export JAVA_HOME="$JDK_DIR"
  export PATH="$JAVA_HOME/bin:$PATH"
fi

if [ -n "$TARGET_MC" ]; then
  "$GRADLE_BIN" build -Pmc="$TARGET_MC"
else
  "$GRADLE_BIN" build -Pmc=26.4.1
  "$GRADLE_BIN" build -Pmc=26.3
fi
echo "Done! Copy the matching JAR (without -sources) from build/libs/ into your Minecraft mods/ folder."
