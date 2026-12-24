@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"

set "JDK_URL=https://github.com/adoptium/temurin25-binaries/releases/download/jdk-25.0.5.1%%2B2/OpenJDK25U-jdk_x64_windows_hotspot_25.0.5.1_2.zip"
set "GRADLE_URL=https://services.gradle.org/distributions/gradle-9.9.4-bin.zip"
set "TOOLS_DIR=%~dp0tools"
set "JDK_DIR="
set "GRADLE_BAT="
set "TARGET_MC=%~1"

echo Checking "tools" folder for Java 25 and Gradle 9...
if exist "%TOOLS_DIR%" (
    for /d %%D in ("%TOOLS_DIR%\jdk-25*") do (
        if exist "%%D\bin\java.exe" set "JDK_DIR=%%D"
    )
    for /d %%D in ("%TOOLS_DIR%\gradle-9*") do (
        if exist "%%D\bin\gradle.bat" set "GRADLE_BAT=%%D\bin\gradle.bat"
    )
)

if not defined JDK_DIR (
    echo Java 25 not found in tools\. Downloading Temurin JDK 25.0.5.1+2...
    if not exist "%TOOLS_DIR%" mkdir "%TOOLS_DIR%"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -Uri '%JDK_URL%' -OutFile '%TOOLS_DIR%\jdk25.zip'; Expand-Archive -Force '%TOOLS_DIR%\jdk25.zip' '%TOOLS_DIR%'; Remove-Item -Force '%TOOLS_DIR%\jdk25.zip'"
    if errorlevel 1 (
        echo ERROR: Failed to download Java 25.
        pause
        exit /b 1
    )
    for /d %%D in ("%TOOLS_DIR%\jdk-25*") do (
        if exist "%%D\bin\java.exe" set "JDK_DIR=%%D"
    )
)

if not defined GRADLE_BAT (
    echo Gradle 9 not found in tools\. Downloading Gradle 9.9.4...
    if not exist "%TOOLS_DIR%" mkdir "%TOOLS_DIR%"
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-WebRequest -Uri '%GRADLE_URL%' -OutFile '%TOOLS_DIR%\gradle9.zip'; Expand-Archive -Force '%TOOLS_DIR%\gradle9.zip' '%TOOLS_DIR%'; Remove-Item -Force '%TOOLS_DIR%\gradle9.zip'"
    if errorlevel 1 (
        echo ERROR: Failed to download Gradle 9.9.4.
        pause
        exit /b 1
    )
    for /d %%D in ("%TOOLS_DIR%\gradle-9*") do (
        if exist "%%D\bin\gradle.bat" set "GRADLE_BAT=%%D\bin\gradle.bat"
    )
)

set "JAVA_HOME=%JDK_DIR%"
set "PATH=%JAVA_HOME%\bin;%PATH%"
echo Found JAVA_HOME:  %JAVA_HOME%
echo Found GRADLE_BAT: %GRADLE_BAT%
echo.

if defined TARGET_MC (
    echo Building for Minecraft %TARGET_MC%...
    call "%GRADLE_BAT%" build -Pmc=%TARGET_MC%
    if errorlevel 1 (
        pause
        exit /b 1
    )
) else (
    echo Building for Minecraft 26.4.1 and 26.3...
    call "%GRADLE_BAT%" build -Pmc=26.4.1
    if errorlevel 1 (
        pause
        exit /b 1
    )
    call "%GRADLE_BAT%" build -Pmc=26.3
    if errorlevel 1 (
        pause
        exit /b 1
    )
)
echo.
echo Done! Copy the matching JAR (without -sources) from build\libs\ into your Minecraft mods\ folder.
pause
