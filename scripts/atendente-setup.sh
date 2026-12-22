#!/usr/bin/env bash
# Instala o robô do WhatsApp (avisos nos grupos + atendente). O atendente começa em teste: só responde ao número informado.
set -e
export SYSTEMD_PAGER=cat
APP="$HOME/volei-gran-felicita"; DIR="$HOME/volei-bot-v2"; NODE="$(command -v node)"; CFG="$HOME/.volei-atendente.json"
cd "$APP"
[ -d "$DIR/node_modules" ] || { echo "Não achei $DIR/node_modules"; exit 1; }
# Aproveita a chave que já está na máquina, se houver.
ACHADA="$( { cat "$CFG" "$DIR/.env" 2>/dev/null; sudo cat /etc/systemd/system/volei-bot.service.d/gemini.conf 2>/dev/null; } | grep -oE '(AIza|AQ\.)[A-Za-z0-9_.-]{20,}' | head -1 || true)"
if [ -n "$ACHADA" ]; then read -r -s -p "Achei uma chave do Gemini aqui (final ${ACHADA: -4}). Enter pra usar, ou cole outra: " GKEY; else read -r -s -p "Chave do Gemini (não aparece enquanto cola): " GKEY; fi; echo
GKEY="${GKEY:-$ACHADA}"; [ -n "$GKEY" ] || { echo "Precisa da chave."; exit 1; }
read -r -p "Seu celular pra testar, com DDD (ex.: 31987654321): " GTEST
[ "$(printf %s "$GTEST" | tr -cd 0-9 | wc -c)" -ge 10 ] || { echo "Número inválido."; exit 1; }
cp bot/robo.mjs "$DIR/robo.mjs"; "$NODE" --check "$DIR/robo.mjs"
( umask 077; GKEY="$GKEY" GTEST="$GTEST" "$NODE" -e 'require("fs").writeFileSync(process.env.HOME + "/.volei-atendente.json", JSON.stringify({ key: process.env.GKEY.trim(), ligado: true, testes: [process.env.GTEST.replace(/\D/g, "")] }, null, 1), { mode: 0o600 })' )
chmod 600 "$CFG"
# Desliga o robô anterior (serviço e qualquer cópia aberta à mão nessa pasta).
sudo systemctl disable --now volei-demanda.timer >/dev/null 2>&1 || true
sudo systemctl stop volei-bot >/dev/null 2>&1 || true
for p in $(pgrep -f 'index\.m?js' || true); do [ "$(readlink "/proc/$p/cwd" 2>/dev/null)" = "$DIR" ] && kill "$p" || true; done
sudo mkdir -p /etc/systemd/system/volei-bot.service.d
printf '[Service]\nExecStart=\nExecStart=%s %s\nRestart=always\nRestartSec=10\n' "$NODE" "$DIR/robo.mjs" | sudo tee /etc/systemd/system/volei-bot.service.d/zz-robo.conf >/dev/null
sudo systemctl daemon-reload
pm2 restart volei --update-env >/dev/null
sudo systemctl enable volei-bot >/dev/null 2>&1
LOGIN="$("$NODE" -e 'try{console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).me?"sim":"nao")}catch(e){console.log("nao")}' "$DIR/auth_info/creds.json")"
if [ "$LOGIN" = nao ]; then echo "Falta conectar o WhatsApp do vôlei."; exec bash scripts/robo-parear.sh; fi
INI="$(date '+%Y-%m-%d %H:%M:%S')"
sudo systemctl start volei-bot
bash scripts/robo-status.sh "$INI"
