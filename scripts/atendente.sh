#!/usr/bin/env bash
# atendente.sh liberar | desligar | ligar   (vale na hora, sem reiniciar nada)
set -e
case "$1" in liberar|desligar|ligar|status) ;; *) echo "Use: atendente.sh liberar | desligar | ligar"; exit 1;; esac
ACAO="$1" node -e '
const fs = require("fs"), f = process.env.HOME + "/.volei-atendente.json", c = JSON.parse(fs.readFileSync(f, "utf8")), a = process.env.ACAO;
if (a === "liberar") { c.testes = []; c.ligado = true; } else if (a !== "status") c.ligado = a === "ligar";
if (a !== "status") fs.writeFileSync(f, JSON.stringify(c, null, 1), { mode: 0o600 });
console.log(!c.ligado ? "Atendente desligado." : c.testes && c.testes.length ? "Atendente ligado, só pra teste: " + c.testes.join(", ") : "Atendente respondendo a todo mundo.");'
