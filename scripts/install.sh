#!/bin/sh
# Instala o AppImage para o usuário atual e cria a entrada no menu de aplicativos.
set -eu
cd "$(dirname "$0")/.."
version=$(node -p "require('./package.json').version")
bin="$HOME/.local/bin/strig"
data="${XDG_DATA_HOME:-$HOME/.local/share}"
apps="$data/applications"
install -Dm755 "dist/strig-$version.AppImage" "$bin"
icon="$data/icons/hicolor/512x512/apps/strig.png"
install -Dm644 build/icon.png "$icon"
# Sem index.theme, lançadores estritos (rofi, por exemplo) ignoram o hicolor do usuário ao procurar o ícone pelo nome da janela.
theme=/usr/share/icons/hicolor/index.theme
[ -e "$data/icons/hicolor/index.theme" ] || [ ! -e "$theme" ] || install -m644 "$theme" "$data/icons/hicolor/index.theme"
mkdir -p "$apps"
cat > "$apps/strig.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=Strig
Comment=Code review de PRs assistido por IA
Exec="$bin"
Icon=$icon
Terminal=false
Categories=Development;
StartupWMClass=strig
EOF
echo "Instalado. Abra o Strig pelo menu de aplicativos ou com: $bin"
