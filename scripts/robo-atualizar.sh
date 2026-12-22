#!/usr/bin/env bash
# Atualiza o robô e o app sem perguntar nada (mantém chave, modo teste e login).
set -e
cd "$HOME/volei-gran-felicita"
cp bot/robo.mjs "$HOME/volei-bot-v2/robo.mjs"
pm2 restart volei --update-env >/dev/null
INI="$(date '+%Y-%m-%d %H:%M:%S')"
sudo systemctl restart volei-bot
bash scripts/robo-status.sh "$INI"
