// Robô do WhatsApp do Vôlei Gran Felicitá: avisos do app nos grupos + atendente nas conversas privadas.
// Ele não tem senha de admin nem fala com o Gemini: só pergunta ao app, na própria máquina.
// Instalado em ~/volei-bot-v2/robo.mjs por scripts/atendente-setup.sh.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pino from 'pino';
let B; try { B = await import('@whiskeysockets/baileys'); } catch (e) { B = await import('baileys'); }
const makeWASocket = B.makeWASocket || B.default?.default || B.default;
const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion } = B;

const DIR = path.dirname(fileURLToPath(import.meta.url));
const AVISOS = { enabled: true, appUrl: process.env.VOLEI_APP || 'http://localhost:3077' };
const GRUPOS = { principal: 'lista do volei', quarta: 'volei quarta' }; // pedaço do nome de cada grupo
const agora = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });
const log = (...a) => console.log(agora(), '|', ...a), logErr = (...a) => console.error(agora(), '| ERRO', ...a);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const simplify = (v) => String(v || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
const ler = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(DIR, f), 'utf8')); } catch (e) { return d; } };
const gravar = (f, v) => { const p = path.join(DIR, f); fs.writeFileSync(p + '.tmp', JSON.stringify(v), { mode: 0o600 }); fs.renameSync(p + '.tmp', p); };

const primeiraVez = !fs.existsSync(path.join(DIR, 'state.json'));
const state = ler('state.json', {});
const saveState = () => gravar('state.json', state);
const contacts = ler('contatos.json', {});
const rt = { principal: {}, quarta: {} };
let sock = null, connected = false, pronto = !primeiraVez;

/* Primeira vez sem histórico: o que já está no app conta como avisado, pra não repetir aviso velho no grupo. */
async function semear() {
  const data = await (await fetch(AVISOS.appUrl + '/api/avisos')).json();
  state.avisos ||= {};
  for (const g of data.games || []) {
    const ks = [g.full && g.id, ...(g.promos || []).map((p) => p.key), g.aberto?.key, g.cancel?.key, g.vagas?.key, g.teams?.key, ...(g.semCpf || []).map((p) => p.key)];
    for (const k of ks) if (k) state.avisos[k] = Date.now();
  }
  saveState(); pronto = true;
}
async function acharGrupos() {
  const todos = Object.values(await sock.groupFetchAllParticipating());
  for (const [k, nome] of Object.entries(GRUPOS)) {
    const l = todos.filter((g) => simplify(g.subject).includes(nome));
    rt[k].groupId = l.length === 1 ? l[0].id : null;
    log(l.length === 1 ? `Grupo ${k}: ${l[0].subject}` : `Grupo ${k}: ${l.length ? 'achei mais de um' : 'não achei'} com "${nome}" no nome. Avisos dele ficam desligados.`);
  }
}
function guardaContatos(lista) {
  let mudou = false;
  for (const c of lista || []) {
    if (!c?.id || c.id.endsWith('@g.us')) continue;
    const o = contacts[c.id] ||= {}, antes = JSON.stringify(o);
    if (c.name) o.saved = c.name;
    if (c.notify) o.push = c.notify;
    const alt = [c.lid, c.phoneNumber && (String(c.phoneNumber).includes('@') ? c.phoneNumber : c.phoneNumber + '@s.whatsapp.net')].filter((x) => x && x !== c.id);
    if (alt.length) o.alt = [...new Set([...(o.alt || []), ...alt])];
    if (JSON.stringify(o) !== antes) mudou = true;
  }
  if (mudou) gravar('contatos.json', contacts);
}

const enviadas = new Map(); // o WhatsApp pede de novo quando alguém não conseguiu abrir a mensagem
async function conectar() {
  const { state: auth, saveCreds } = await useMultiFileAuthState(path.join(DIR, 'auth_info'));
  if (!auth.creds.me) { logErr('SEM LOGIN no WhatsApp. Rode: bash ~/volei-gran-felicita/scripts/robo-parear.sh'); return; }
  let version; try { ({ version } = await fetchLatestBaileysVersion()); } catch (e) {}
  const s = makeWASocket({ auth, ...(version ? { version } : {}), logger: pino({ level: 'silent' }), syncFullHistory: false, shouldSyncHistoryMessage: () => false, markOnlineOnConnect: false, generateHighQualityLinkPreview: false, getMessage: async (k) => enviadas.get(k.id) });
  const enviar = s.sendMessage.bind(s);
  s.sendMessage = async (...a) => { const r = await enviar(...a); if (r?.key?.id && r.message) { enviadas.set(r.key.id, r.message); if (enviadas.size > 300) enviadas.delete(enviadas.keys().next().value); } return r; };
  sock = s;
  s.ev.on('creds.update', saveCreds);
  s.ev.on('contacts.upsert', guardaContatos);
  s.ev.on('contacts.update', guardaContatos);
  s.ev.on('connection.update', async ({ connection, lastDisconnect }) => {
    if (s !== sock) return;
    if (connection === 'open') {
      log('Conectado ao WhatsApp.');
      try { await s.sendPresenceUpdate('unavailable'); } catch (e) {}
      try { await acharGrupos(); } catch (e) { logErr('grupos:', e.message); }
      while (!pronto) { try { await semear(); } catch (e) { logErr('app fora do ar, tentando de novo:', e.message); await wait(10_000); } }
      if (s === sock) connected = true;
    }
    if (connection === 'close') {
      connected = false;
      const c = lastDisconnect?.error?.output?.statusCode;
      if (c === DisconnectReason.loggedOut) { logErr('DESLOGADO do WhatsApp. Rode: bash ~/volei-gran-felicita/scripts/robo-parear.sh'); return; }
      const t = c === DisconnectReason.connectionReplaced ? 60_000 : 5_000;
      log(`Conexão caiu (${c}). Tentando de novo em ${t / 1000}s.`);
      setTimeout(() => conectar().catch((e) => { logErr('conectar:', e.message); process.exit(1); }), t);
    }
  });
}

// ---------- avisos do app (início) ----------
// Acha o WhatsApp da pessoa: celular cadastrado no app; senão o contato salvo no WhatsApp do robô.
// Contato bate se o nome salvo for igual ao do app, ou começar por ele, ou tiver todas as palavras dele
// (ex.: app "Ana Souza", contato "Ana Souza Vôlei"). Se bater mais de um contato, não arrisca.
function jidFor(p) {
  if (p.phone) return p.phone + '@s.whatsapp.net';
  const words = (v) => simplify(v).replace(/[^a-z0-9 ]/g, ' ').split(/s+/).filter(Boolean);
  const want = words(p.fullName || p.name), short = words(p.name);
  const score = (nm) => {
    const w = words(nm);
    if (!w.length) return 0;
    const j = w.join(' ');
    if (j === want.join(' ') || j === short.join(' ')) return 3;
    if (want.length > 1 && want.every((x) => w.includes(x))) return 2;
    if (short.length > 1 && short.every((x) => w.includes(x))) return 2;
    if (short.length === 1 && w[0] === short[0]) return 1;
    return 0;
  };
  let best = 0, hits = [];
  for (const [id, c] of Object.entries(contacts)) {
    const sc = Math.max(score(c.saved), score(c.push) >= 3 ? 3 : 0);
    if (!sc) continue;
    const phone = [id, ...(c.alt || [])].find((j) => String(j).endsWith('@s.whatsapp.net')) || id;
    if (sc > best) { best = sc; hits = [phone]; } else if (sc === best && !hits.includes(phone)) hits.push(phone);
  }
  return hits.length === 1 ? hits[0] : null;
}
// Troca "N. Nome" por "N. @pessoa" na lista. Convidado: marca quem trouxe ao lado.
function tagLine(text, pr, mentions) {
  if (pr.guest) return text; /* convidado: só o nome, sem marcar quem trouxe */
  const target = pr;
  const jid = jidFor(target);
  if (jid) mentions.push(jid);
  const tag = jid ? '@' + jid.split('@')[0] : '@' + target.name;
  const shown = pr.name;
  const esc = shown.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('^(\\d+\\. )' + esc + '$', 'm');
  const repl = '$1' + tag;
  return re.test(text) ? text.replace(re, repl) : text;
}
let avisosDoDisco = false;
async function avisosTick() {
  if (!connected || !AVISOS.enabled) return;
  let data;
  try { data = await (await fetch(AVISOS.appUrl + '/api/avisos')).json(); } catch (e) { return; }
  const plain = (o) => o && typeof o === 'object' && !ArrayBuffer.isView(o) && !Array.isArray(o);
  if (!plain(state.avisos)) state.avisos = {};
  if (!plain(state.avisoMsgs)) state.avisoMsgs = {};
  // Ao ligar, o robô não trazia do disco o que já tinha mandado (e repetia o "check-in aberto"). Junta com o arquivo uma vez.
  if (!avisosDoDisco) {
    avisosDoDisco = true;
    try {
      const fsm = await import('node:fs');
      const d = JSON.parse(fsm.readFileSync((process.env.HOME || '/home/ubuntu') + '/volei-bot-v2/state.json', 'utf8'));
      for (const k of ['avisos', 'avisoMsgs', 'tagged']) if (plain(d[k])) state[k] = Object.assign({}, d[k], plain(state[k]) ? state[k] : {});
    } catch (e) {}
  }
  // Quem já foi marcado em cada jogo (por pessoa): nunca marca a mesma pessoa duas vezes no mesmo jogo.
  if (!plain(state.tagged)) state.tagged = {};
  for (const g of data.games || []) {
    const groupId = rt[g.group]?.groupId;
    if (!groupId) continue;
    const newPromos = (g.promos || []).filter((p) => !state.avisos[p.key]);
    const firstTime = g.full && !state.avisos[g.id];
    const resend = newPromos.length && state.avisoMsgs[g.id];
    if (!firstTime && !resend) {
      for (const p of newPromos) state.avisos[p.key] = Date.now(); // lista ainda não foi pro grupo: nada a refazer
      if (newPromos.length) saveState();
      continue;
    }
    const mentions = [];
    let text = g.text;
    const tg = (state.tagged[g.id] ||= {});
    // Quem já teve aviso enviado antes (versões antigas) conta como marcado.
    for (const p of g.promos || []) if (state.avisos[p.key] && !newPromos.includes(p)) tg[p.pid] = 1;
    for (const p of newPromos) { if (p.again || tg[p.pid]) continue; text = tagLine(text, p, mentions); tg[p.pid] = 1; }
    state.avisos[g.id] = Date.now();
    for (const p of newPromos) state.avisos[p.key] = Date.now();
    saveState();
    try {
      const sent = await sock.sendMessage(groupId, { text, mentions });
      const old = state.avisoMsgs[g.id];
      state.avisoMsgs[g.id] = sent.key; saveState();
      log((resend ? 'Lista reenviada (subiu da espera)' : 'Lista completa enviada') + ' (' + g.id + ').');
      if (old) { await wait(1500); try { await sock.sendMessage(groupId, { delete: old }); } catch (e) { logErr('Não consegui apagar a lista anterior:', e.message); } }
    } catch (e) { logErr('Não consegui mandar a lista:', e.message); }
  }
  // Fez check-in sem CPF cadastrado: marca a pessoa no grupo pra preencher (uma vez por jogo).
  for (const g of data.games || []) {
    const groupId = rt[g.group]?.groupId;
    const novos = (g.semCpf || []).filter((p) => !state.avisos[p.key]);
    if (!groupId || !novos.length) continue;
    for (const p of novos) state.avisos[p.key] = Date.now();
    saveState();
    const mentions = [];
    const linhas = novos.map((p) => { const jid = jidFor(p); if (jid) { mentions.push(jid); return p.name + ' @' + jid.split('@')[0]; } return p.name; });
    const text = '🛡️ Falta cadastrar o CPF pra liberar na portaria:\n' + linhas.join('\n') + '\n\nPreencha no app em *Perfil → Entrada no condomínio* (nome completo e CPF).';
    try { await sock.sendMessage(groupId, { text, mentions }); try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {} log('Cobrança de CPF enviada (' + g.id + '): ' + novos.map((p) => p.name).join(', ')); }
    catch (e) { logErr('Não consegui mandar a cobrança de CPF:', e.message); }
  }
  // Abriu o check-in: "@all check-in aberto" no grupo do jogo (uma vez).
  for (const g of data.games || []) {
    const groupId = rt[g.group]?.groupId;
    if (!groupId || !g.aberto || state.avisos[g.aberto.key]) continue;
    state.avisos[g.aberto.key] = Date.now(); saveState();
    try {
      let text = '@all ' + g.aberto.text;
      await sock.sendMessage(groupId, { text, mentionAll: true, contextInfo: { nonJidMentions: 1 } });
      try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {}
      log('Aviso de check-in aberto enviado (' + g.id + ').');
    } catch (e) { logErr('Não consegui mandar o check-in aberto:', e.message); }
  }
  // Quarta sem 12 pessoas às 17h: "@all vôlei cancelado" no grupo da quarta (uma vez).
  for (const g of data.games || []) {
    const groupId = rt[g.group]?.groupId;
    if (!groupId || !g.cancel || state.avisos[g.cancel.key]) continue;
    state.avisos[g.cancel.key] = Date.now(); saveState();
    try {
      await sock.sendMessage(groupId, { text: '@all ' + g.cancel.text + (g.cancel.title ? '\n\n' + g.cancel.title : ''), mentionAll: true, contextInfo: { nonJidMentions: 1 } });
      try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {}
      log('Aviso de cancelamento enviado (' + g.id + ').');
    } catch (e) { logErr('Não consegui mandar o cancelamento:', e.message); }
  }
  // 13h de segunda/quinta com vaga sobrando: "@todos faltam X vagas", marcando todo mundo do grupo.
  for (const g of data.games || []) {
    const groupId = rt[g.group]?.groupId;
    if (!groupId || !g.vagas || state.avisos[g.vagas.key]) continue;
    state.avisos[g.vagas.key] = Date.now(); saveState();
    try {
      // @all nativo do WhatsApp (o "@todos" verde): mentionAll no Baileys novo = contextInfo.nonJidMentions = 1.
      let text = '@all ' + g.vagas.text;
      await sock.sendMessage(groupId, { text, mentionAll: true, contextInfo: { nonJidMentions: 1 } });
      try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {}
      log('Aviso de vagas enviado (' + g.id + ').');
    } catch (e) { logErr('Não consegui mandar o aviso de vagas:', e.message); }
  }
  // Times sorteados às 17h: manda uma vez no grupo do jogo.
  for (const g of data.games || []) {
    const groupId = rt[g.group]?.groupId;
    if (!groupId || !g.teams || state.avisos[g.teams.key]) continue;
    state.avisos[g.teams.key] = Date.now(); saveState();
    try { await sock.sendMessage(groupId, { text: g.teams.text }); try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {} log('Times enviados (' + g.id + ').'); }
    catch (e) { logErr('Não consegui mandar os times:', e.message); }
  }
  // Mensagens agendadas (Natal, Ano Novo, recados): uma vez por grupo. Grupo pelo apelido (principal/quarta) ou pelo nome ("nome:...").
  for (const m of data.extras || []) {
    if (state.avisos[m.key]) continue;
    let groupId = rt[m.group]?.groupId;
    if (!groupId && String(m.group).startsWith('nome:')) {
      const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, '');
      try { const all = await sock.groupFetchAllParticipating(); const alvo = norm(m.group.slice(5)); const g = Object.values(all).find((x) => norm(x.subject) === alvo); groupId = g && g.id; } catch (e) { logErr('Não consegui listar os grupos:', e.message); }
    }
    state.avisos[m.key] = Date.now(); saveState();
    if (!groupId) { logErr('Grupo não encontrado: ' + m.group); continue; }
    try { await sock.sendMessage(groupId, { text: m.text }); try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {} log('Mensagem agendada enviada (' + m.key + ').'); }
    catch (e) { logErr('Não consegui mandar a mensagem agendada:', e.message); }
  }
  for (const k of Object.keys(state.avisos)) if (Date.now() - state.avisos[k] > 10 * 864e5) { delete state.avisos[k]; delete state.avisoMsgs[k]; delete state.tagged[k]; }
}
setInterval(() => avisosTick().catch((e) => logErr('avisos:', e.message)), 30_000);
// ---------- avisos do app (fim) ----------

// ---------- atendente (início) ----------
const ATD_QUIETO = Number(process.env.ATD_QUIETO) || 10 * 60_000; // sem resposta por 10 min: pergunta se pode encerrar
const atd = { fim: new Map(), sock: null, buf: new Map(), pausa: new Map(), meus: new Set() };
function atdTexto(m) {
  for (let i = 0; i < 4 && m; i++) { const w = m.ephemeralMessage || m.viewOnceMessage || m.viewOnceMessageV2 || m.deviceSentMessage || m.documentWithCaptionMessage; if (!w) break; m = w.message; }
  if (!m) return null;
  const foto = m.imageMessage || m.documentMessage ? '[mandou uma foto ou arquivo]' : '';
  const t = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || m.videoMessage?.caption || m.documentMessage?.caption;
  if (t || foto) return [foto, t].filter(Boolean).join(' ');
  return m.audioMessage || m.videoMessage ? '' : null; // reação, figurinha etc.: ignora
}
async function atdEnvia(jid, text) {
  const sent = await sock.sendMessage(jid, { text });
  if (sent?.key?.id) { atd.meus.add(sent.key.id); if (atd.meus.size > 500) atd.meus.delete(atd.meus.values().next().value); }
  try { await sock.sendPresenceUpdate('unavailable'); } catch (e) {}
}
// A Felice não resolveu: manda no WhatsApp da comissão. Confere o número antes (tem conta brasileira sem o 9).
async function atdAvisa(a) {
  try {
    const tel = a.phone.length <= 11 ? '55' + a.phone : a.phone;
    let l = []; try { l = (await sock.onWhatsApp(tel)) || []; } catch (e) {}
    if (l.length && !l.some((x) => x.exists)) return logErr(`o celular de ${a.nome} no app não tem WhatsApp.`);
    await atdEnvia(l.find((x) => x.exists)?.jid || tel + '@s.whatsapp.net', a.text);
    log(`Comissão avisada no WhatsApp: ${a.nome}.`);
  } catch (e) { logErr(`não consegui avisar ${a.nome}:`, e.message); }
}
function atdPara(jid) { clearTimeout(atd.fim.get(jid)); atd.fim.delete(jid); }
async function atdEncerra(jid, b) {
  atd.fim.delete(jid);
  if (!connected || (atd.pausa.get(jid) || 0) > Date.now()) return;
  try {
    const r = await fetch(AVISOS.appUrl + '/api/atendente', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: jid, phone: b.phone, name: b.name, evento: 'inatividade' }) });
    const { reply } = await r.json();
    if (reply && !atd.buf.has(jid)) { await atdEnvia(jid, reply); log('Perguntou se pode encerrar uma conversa.'); }
  } catch (e) { logErr('atendente:', e.message); }
}
async function atdResponde(jid) {
  const b = atd.buf.get(jid); atd.buf.delete(jid);
  if (!b || (atd.pausa.get(jid) || 0) > Date.now()) return;
  try {
    // O WhatsApp às vezes manda só um código (@lid) no lugar do número: pergunta à biblioteca qual é o número.
    if (!b.phone && jid.endsWith('@lid')) { try { b.phone = String((await sock.signalRepository?.lidMapping?.getPNForLID?.(jid)) || '').split('@')[0].split(':')[0]; } catch (e) {} }
    const quem = b.phone ? 'final ' + b.phone.slice(-4) : 'número escondido pelo WhatsApp';
    log(`Mensagem privada recebida (${quem}).`);
    const r = await fetch(AVISOS.appUrl + '/api/atendente', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat: jid, phone: b.phone, name: b.name, text: b.textos.filter(Boolean).join('\n').slice(0, 4000) }) });
    const { reply, motivo, avisos } = await r.json();
    for (const a of avisos || []) atdAvisa(a);
    if (!reply) log(`Sem resposta (${quem}): ${motivo || 'motivo desconhecido, HTTP ' + r.status}.`);
    if (!reply || (atd.pausa.get(jid) || 0) > Date.now()) return;
    await atdEnvia(jid, reply);
    atdPara(jid); if (!atd.buf.has(jid)) atd.fim.set(jid, setTimeout(() => atdEncerra(jid, b), ATD_QUIETO));
    log('Atendente respondeu uma conversa.');
  } catch (e) { logErr('atendente:', e.message); }
}
function atdChegou({ messages, type }) {
  if (type !== 'notify' && type !== 'append') return; // 'append' = chegou enquanto o robô estava desligado
  for (const m of messages || []) {
    const k = m.key || {}, jid = k.remoteJid || '';
    if (!/@(s\.whatsapp\.net|lid)$/.test(jid)) continue; // só conversa privada
    if (Date.now() / 1000 - Number(m.messageTimestamp || 0) > 900) continue; // mensagem velha
    const texto = atdTexto(m.message);
    if (texto === null) continue;
    if (k.fromMe) { if (!atd.meus.has(k.id)) { atdPara(jid); log('Alguém respondeu pelo celular do vôlei: atendente quieto 2 h nessa conversa.'); atd.pausa.set(jid, Date.now() + 2 * 3600e3); clearTimeout(atd.buf.get(jid)?.timer); atd.buf.delete(jid); } continue; }
    const pn = [jid, k.remoteJidAlt, k.senderPn].find((x) => String(x || '').endsWith('@s.whatsapp.net')) || (contacts[jid]?.alt || []).find((x) => String(x).endsWith('@s.whatsapp.net')) || '';
    const b = atd.buf.get(jid) || { textos: [] };
    atdPara(jid);
    b.textos.push(texto); b.name = m.pushName || ''; b.phone = String(pn).split('@')[0].split(':')[0];
    clearTimeout(b.timer); b.timer = setTimeout(() => atdResponde(jid), 4000); // espera a pessoa terminar de escrever
    atd.buf.set(jid, b);
  }
}
// O robô cria uma conexão nova quando cai: religa o ouvido sozinho.
setInterval(() => { try { if (sock && sock !== atd.sock && sock.ev) { atd.sock = sock; sock.ev.on('messages.upsert', (u) => { try { atdChegou(u); } catch (e) { logErr('atendente:', e.message); } }); } } catch (e) {} }, 1000);
// ---------- atendente (fim) ----------

process.on('unhandledRejection', (e) => logErr('promessa:', e?.message || e));
setInterval(() => {}, 3600_000); // sem login, fica parado esperando (não reinicia sem parar)
await conectar();
