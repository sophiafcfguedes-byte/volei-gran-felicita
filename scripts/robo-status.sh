#!/usr/bin/env bash
# Espera o robô conectar e mostra a situação.
export SYSTEMD_PAGER=cat
D="${1:-$(date -d '-10 min' '+%Y-%m-%d %H:%M:%S')}"
echo "Conectando ao WhatsApp…"
for i in $(seq 1 25); do L="$(sudo journalctl -u volei-bot --no-pager -o cat --since "$D")"; printf %s "$L" | grep -qE "Grupo quarta|DESLOGADO|SEM LOGIN" && break; sleep 2; done
printf '%s\n' "$L" | tail -12 | cut -c1-200
if printf %s "$L" | grep -qE "DESLOGADO|SEM LOGIN"; then echo "⚠️  Falta conectar o número. Rode: bash ~/volei-gran-felicita/scripts/robo-parear.sh"
elif printf %s "$L" | grep -q "Conectado ao WhatsApp"; then echo "✅ Robô conectado."; bash "$(dirname "$0")/atendente.sh" status
else echo "⚠️  Ainda não conectou. Me mande o texto acima."; fi
