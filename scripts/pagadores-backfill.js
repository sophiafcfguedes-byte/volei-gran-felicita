// Lê de novo os comprovantes aprovados por admin no mês e guarda o nome de quem pagou. Uso (app parado):
//   pm2 stop volei && node scripts/pagadores-backfill.js 2026-11; pm2 start volei
const fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const C = require('../lib/comprovante.js');
const { execFileSync } = require('child_process');
const file = path.join(__dirname, '..', 'data.json'), s = JSON.parse(fs.readFileSync(file, 'utf8'));
const mk = process.argv[2] || '2026-11', up = path.join(os.homedir(), 'volei-gran-felicita', 'uploads', mk);
const fold = v => String(v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const ler = f => { try { if (f.endsWith('.pdf')) return execFileSync('pdftotext', [f, '-']).toString(); return execFileSync('tesseract', [f, '-', '-l', 'por'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString(); } catch (e) { return ''; } };
const achar = base => ['pdf', 'jpg', 'png'].map(e => path.join(up, base + '.' + e)).find(f => fs.existsSync(f));
const guarda = (keys, nome) => { s.pagadores ||= {}; for (const k of keys.filter(Boolean)) { const l = s.pagadores[k] ||= []; if (!l.some(x => fold(x) === fold(nome))) l.push(nome); } };
let n = 0;
for (const [pid, e] of Object.entries((s.pag || {})[mk] || {})) {
  if (e.st !== 'ok' || !e.okTs) continue; const f = achar(pid); if (!f) continue;
  const nome = e.pagador || C.lerPagador(ler(f)); if (!nome) continue;
  guarda([pid], nome); n++; console.log('jogador', (s.players.find(p => p.id === pid) || {}).name || pid, '→', nome);
}
for (const [k, e] of Object.entries((s.pagGuests || {})[mk] || {})) {
  if (e.st !== 'ok' || !e.okTs) continue; const f = achar('g-' + crypto.createHash('sha1').update(k).digest('hex').slice(0, 16)); if (!f) continue;
  const nome = e.pagador || C.lerPagador(ler(f)); if (!nome) continue;
  guarda(['g:' + k, e.by], nome); n++; console.log('convidado', e.name || k, '→', nome);
}
fs.writeFileSync(file, JSON.stringify(s));
console.log('✅ ' + n + ' pagador(es) guardado(s).');
