#!/bin/sh
# Instala o AppImage para o usuário atual e cria a entrada no menu de aplicativos.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
bin="$HOME/.local/bin/strig"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
apps="$data/applications"
install -Dm755 "dist/strig-$version.AppImage" "$bin"
install -Dm644 build/icon.png "$data/icons/hicolor/512x512/apps/strig.png"
mkdir -p "$apps"
cat > "$apps/strig.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Strig
Comment=Code review de PRs assistido por IA
Exec="$bin"
Icon=strig
Terminal=false
Categories=Development;
StartupWMClass=strig
EOF
echo "Instalado. Abra o Strig pelo menu de aplicativos ou com: $bin"
