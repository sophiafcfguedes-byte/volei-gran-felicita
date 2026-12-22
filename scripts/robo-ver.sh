#!/usr/bin/env bash
# Mostra a situação do robô e as últimas mensagens dele (sem conteúdo das conversas nem chaves).
export SYSTEMD_PAGER=cat
echo "== versão: $(git -C "$HOME/volei-gran-felicita" log -1 --format=%h)  robô: $(systemctl is-active volei-bot)"
bash "$(dirname "$0")/atendente.sh" status 2>/dev/null || echo "Atendente não configurado."
echo "== comissão (quem a Felice chama): $(curl -s -m 5 -X POST localhost:3077/api/atendente -d '{"evento":"status"}' | sed -E 's/.*"comissao":"([^"]*)".*/\1/')"
echo "== robô"; sudo journalctl -u volei-bot --no-pager -o cat -n 18 | cut -c1-180
echo "== app"; pm2 logs volei --nostream --lines 12 2>&1 | grep -iE "atendente|erro|error" | cut -c1-260 | tail -8
