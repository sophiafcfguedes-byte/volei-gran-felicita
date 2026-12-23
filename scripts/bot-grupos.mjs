// Lista os grupos em que o robô (Felice) está. Uso: sudo systemctl stop volei-bot; node scripts/bot-grupos.mjs
import os from 'os'; import fs from 'fs'; import path from 'path'; import { execSync } from 'child_process'; import { pathToFileURL } from 'url';
const BOT = path.join(os.homedir(), 'volei-bot-v2'), NM = path.join(BOT, 'node_modules');
const pkg = ['@whiskeysockets/baileys', 'baileys'].find(p => fs.existsSync(path.join(NM, p)));
if (!pkg) { console.log('Não achei o Baileys em ' + NM); process.exit(1); }
const imp = async p => { const dir = path.join(NM, p), j = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'))); const e = typeof j.exports === 'string' ? j.exports : (j.exports?.['.']?.import || j.exports?.['.']?.default || j.exports?.['.']?.require || j.main || 'index.js'); return import(pathToFileURL(path.join(dir, typeof e === 'string' ? e : (e.default || e.import || 'index.js'))).href); };
const B = await imp(pkg); const pino = (await imp('pino')).default;
const creds = execSync(`find ${BOT} -name creds.json -not -path '*/node_modules/*'`).toString().split('\n')[0];
const { state } = await B.useMultiFileAuthState(path.dirname(creds));
const mk = B.default?.default || B.default || B.makeWASocket;
const s = mk({ auth: state, logger: pino({ level: 'silent' }), shouldSyncHistoryMessage: () => false, syncFullHistory: false, markOnlineOnConnect: false });
s.ev.on('connection.update', async u => {
  if (u.connection === 'open') { const g = await s.groupFetchAllParticipating(); console.log('Grupos da Felice:\n' + Object.values(g).map(x => '• ' + x.subject).join('\n')); process.exit(0); }
  if (u.connection === 'close') { console.log('Conexão fechou (' + (u.lastDisconnect?.error?.message || '') + ')'); process.exit(1); }
});
setTimeout(() => { console.log('Demorou demais.'); process.exit(1); }, 60000);
