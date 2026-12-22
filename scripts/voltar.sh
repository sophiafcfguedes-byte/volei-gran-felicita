#!/usr/bin/env bash
# Volta a Felice, o robô e o servidor para a versão marcada como boa (felice-ok). Não mexe nos dados.
set -e
cd "$HOME/volei-gran-felicita"
git fetch -q origin felice-ok
T="$(mktemp -d)"; git archive FETCH_HEAD bot lib server.js public/logic.js src build.js assets | tar -x -C "$T"
P="$(grep -oE "PAUSA_ATE = Date.parse\('[^']+'\)" public/logic.js | head -1 || true)"
mkdir -p "$HOME/volei-antes-de-voltar"; cp -r bot lib server.js public/logic.js src "$HOME/volei-antes-de-voltar/"
cp -r "$T"/. .; rm -rf "$T"
[ -z "$P" ] || sed -i -E "s/PAUSA_ATE = Date.parse\('[^']+'\)/$P/" public/logic.js   # mantém as férias como estavam
node build.js
bash scripts/robo-atualizar.sh
echo "↩️  Voltou para a versão boa. O que estava antes ficou em ~/volei-antes-de-voltar"
