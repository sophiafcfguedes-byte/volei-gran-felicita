#!/usr/bin/env bash
# Conecta (ou reconecta) o número do vôlei ao robô, com código de 8 letras. O login antigo fica guardado.
set -e
DIR="$HOME/volei-bot-v2"; NOVO="$DIR/auth_novo"
read -r -p "Número do WhatsApp do VÔLEI, com 55 e DDD (ex.: 5531987654321): " N; N="$(printf %s "$N" | tr -cd 0-9)"
[ "${#N}" -ge 12 ] || { echo "Número inválido."; exit 1; }
sudo systemctl stop volei-bot || true
rm -rf "$NOVO"
node "$(dirname "$0")/bot-parear.mjs" "$NOVO" "$N"
[ -d "$DIR/auth_info" ] && mv "$DIR/auth_info" "$DIR/auth_antigo_$(date +%s)"
mv "$NOVO" "$DIR/auth_info"
INI="$(date '+%Y-%m-%d %H:%M:%S')"
sudo systemctl start volei-bot
bash "$(dirname "$0")/robo-status.sh" "$INI"
