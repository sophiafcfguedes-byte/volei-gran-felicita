#!/usr/bin/env bash
# Liga o atendente do WhatsApp. Começa em modo teste: só responde ao número que você informar.
set -e
cd "$HOME/volei-gran-felicita"
BOT="$HOME/volei-bot-v2/index.js"
[ -f "$BOT" ] || { echo "Não achei $BOT"; exit 1; }
read -r -s -p "Chave do Gemini (não aparece enquanto cola): " GKEY; echo
[ -n "$GKEY" ] || { echo "Precisa da chave."; exit 1; }
read -r -p "Seu celular pra testar, com DDD (ex.: 31987654321): " GTEST
[ "$(printf %s "$GTEST" | tr -cd 0-9 | wc -c)" -ge 10 ] || { echo "Número inválido."; exit 1; }
cp "$BOT" "$BOT.bak-$(date +%Y%m%d%H%M%S)"
cp "$BOT" "$BOT.novo.mjs"
node scripts/patch-atendente.mjs "$BOT.novo.mjs"
node --check "$BOT.novo.mjs"
umask 077
GKEY="$GKEY" GTEST="$GTEST" node -e 'require("fs").writeFileSync(process.env.HOME + "/.volei-atendente.json", JSON.stringify({ key: process.env.GKEY.trim(), ligado: true, testes: [process.env.GTEST.replace(/\D/g, "")] }, null, 1), { mode: 0o600 })'
chmod 600 "$HOME/.volei-atendente.json"
cat "$BOT.novo.mjs" > "$BOT"; rm "$BOT.novo.mjs"
pm2 restart volei --update-env >/dev/null
bash scripts/bot-sempre.sh
sudo systemctl restart volei-bot
echo "✅ Atendente em modo TESTE: só responde a $GTEST. Mande um oi pro número do vôlei."
echo "   Liberar pra todo mundo:  bash ~/volei-gran-felicita/scripts/atendente.sh liberar"
echo "   Desligar:                bash ~/volei-gran-felicita/scripts/atendente.sh desligar"
