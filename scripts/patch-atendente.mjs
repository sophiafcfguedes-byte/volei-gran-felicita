// Liga o robô do WhatsApp ao atendente do app: conversa privada chega, o app responde, o robô entrega.
// Grupos são ignorados. Se alguém da comissão responder a pessoa pelo celular, o atendente fica quieto 2 h naquela conversa.
// Uso: node patch-atendente.mjs /caminho/index.js   (pode rodar de novo: troca pela versão nova)
import fs from 'node:fs';
const file = process.argv[2];
let s = fs.readFileSync(file, 'utf8');
const INI = '// ---------- atendente (início) ----------', FIM = '// ---------- atendente (fim) ----------', AV = '// ---------- avisos do app (fim) ----------';
const BLOCK = `${INI}
const atd = { sock: null, buf: new Map(), pausa: new Map(), meus: new Set() };
function atdTexto(m) {
  for (let i = 0; i < 4 && m; i++) { const w = m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.deviceSentMessage || m.documentWithCaptionMessage; if (!w) break; m = w.message; }
  if (!m) return null;
  const foto = m.imageMessage || m.documentMessage ? '[mandou uma foto ou arquivo]' : '';
  const t = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption;
  if (t || foto) return [foto, t].filter(Boolean).join(' ');
  return m.audioMessage || m.videoMessage ? '' : null; // reação, figurinha etc.: ignora
}
async function atdResponde(jid) {
  const b = atd.buf.get(jid); atd.buf.delete(jid);
  if (!b || (atd.pausa.get(jid) || 0) > Date.now()) return;
  try {
    const r = await fetch(AVISOS.appUrl + '/api/atendente', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: jid, phone: b.phone, name: b.name, text: b.textos.filter(Boolean).join('\\n').slice(0, 4000) }) });
    const { reply } = await r.json();
    if (!reply || (atd.pausa.get(jid) || 0) > Date.now()) return;
    const sent = await sock.sendMessage(jid, { text: reply });
    if (sent?.key?.id) { atd.meus.add(sent.key.id); if (atd.meus.size > 500) atd.meus.delete(atd.meus.values().next().value); }
    try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {}
    log('Atendente respondeu uma conversa.');
  } catch (e) { logErr('atendente:', e.message); }
}
function atdChegou({ messages, type }) {
  if (type !== 'notify') return;
  for (const m of messages || []) {
    const k = m.key || {}, jid = k.remoteJid || '';
    if (!/@(s\\.whatsapp\\.net|lid)$/.test(jid)) continue; // só conversa privada
    if (Date.now() / 1000 - Number(m.messageTimestamp || 0) > 900) continue; // mensagem velha
    const texto = atdTexto(m.message);
    if (texto === null) continue;
    if (k.fromMe) { if (!atd.meus.has(k.id)) { atd.pausa.set(jid, Date.now() + 2 * 3600e3); clearTimeout(atd.buf.get(jid)?.timer); atd.buf.delete(jid); } continue; }
    const pn = [jid, k.remoteJidAlt, k.senderPn].find((x) => String(x || '').endsWith('@s.whatsapp.net')) || (contacts[jid]?.alt || []).find((x) => String(x).endsWith('@s.whatsapp.net')) || '';
    const b = atd.buf.get(jid) || { textos: [] };
    b.textos.push(texto); b.name = m.pushName || ''; b.phone = String(pn).split('@')[0].split(':')[0];
    clearTimeout(b.timer); b.timer = setTimeout(() => atdResponde(jid), 4000); // espera a pessoa terminar de escrever
    atd.buf.set(jid, b);
  }
}
// O robô cria uma conexão nova quando cai: religa o ouvido sozinho.
setInterval(() => { try { if (sock && sock !== atd.sock && sock.ev) { atd.sock = sock; sock.ev.on('messages.upsert', (u) => { try { atdChegou(u); } catch (e) { logErr('atendente:', e.message); } }); } } catch (e) {} }, 1000);
${FIM}`;
const a = s.indexOf(INI), b = s.indexOf(FIM);
if (a >= 0 && b > a) s = s.slice(0, a) + BLOCK + s.slice(b + FIM.length);
else if (s.split(AV).length === 2) s = s.replace(AV, () => AV + '\n\n' + BLOCK);
else { console.error('Não achei o bloco de avisos no robô. Rode antes: bash ~/volei-gran-felicita/scripts/bot-avisos.sh'); process.exit(1); }
fs.writeFileSync(file, s);
console.log('Robô ligado ao atendente.');
