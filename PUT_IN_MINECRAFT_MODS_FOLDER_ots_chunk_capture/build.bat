@echo off
setlocal
echo Building OTS Chunk Capture Fabric mod...
where gradle >nul 2>nul
if errorlevel 1 (
    echo ERROR: Gradle is not installed or not in PATH. Install Java 21 + Gradle, then run this script again.
    exit /b 1
)
call gradle build
if errorlevel 1 exit /b 1
echo.
echo Done! Copy the JAR (without -sources) from build\libs\ into your Minecraft mods\ folder.
pause
