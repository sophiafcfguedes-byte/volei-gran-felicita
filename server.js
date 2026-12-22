/* Servidor do app do vôlei. Sem dependências: só Node 18+.
   Uso: ADMIN_PASSWORD=suaSenha PORT=3000 node server.js */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const L = require('./public/logic.js');
const Auth = require('./lib/auth.js');
const VDS = require('./lib/vds.js');
const Comprovante = require('./lib/comprovante.js');
const Push = require('./lib/push.js');
const Atendente = require('./lib/atendente.js');
const UPLOADS = process.env.UPLOADS_DIR || path.join(__dirname, 'uploads');

const PORT = Number(process.env.PORT) || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const DATA_FILE = process.env.DATA_FILE || path.join(__dirname, 'data.json');
const PUBLIC = path.join(__dirname, 'public');

if (!ADMIN_PASSWORD) console.warn('⚠️  Defina ADMIN_PASSWORD, senão ninguém consegue entrar como admin.');

let state = L.initialState();
try { state = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { /* primeiro uso */ }
L.normalize(state, Date.now());
let version = Date.now();

let lastSaved = '';
function save() {
  const json = JSON.stringify(state);
  const tmp = DATA_FILE + '.tmp';
  fs.writeFileSync(tmp, json);
  fs.renameSync(tmp, DATA_FILE);
  lastSaved = json;
  /* Apareceu aprovação nova (comprovante ou convidado): avisa os admins no celular. */
  const n = Push.pendentes(state);
  if (n > pendAntes) Push.notifyAll({ body: 'Tem aprovação esperando por você: comprovante ou convidado.' }, true).catch(() => {});
  pendAntes = n;
}
let pendAntes = 0;
try { pendAntes = Push.pendentes(state); } catch (e) {}
/* A cada 20 s: fecha listas às 17h, sorteia os times e vira o jogo, mesmo sem ninguém abrir o app. */
setInterval(() => {
  try {
    L.normalize(state, Date.now());
    if (JSON.stringify(state) !== lastSaved) { version = Date.now(); save(); }
  } catch (e) { console.error('normalize', e); }
}, 20000);

/* A cada 30 min: busca as reservas da quadra no Vida de Síndico (se o login estiver configurado). */
async function syncReservas() {
  const cfg = VDS.readConfig();
  if (!cfg || !cfg.user || !cfg.pass) return;
  try {
    const list = await VDS.fetchReservas(cfg);
    state.reservas = { ts: Date.now(), ok: true, list };
  } catch (e) {
    state.reservas = Object.assign({}, state.reservas || { list: [] }, { ok: false, err: String(e.message || e).slice(0, 200), errTs: Date.now() });
    console.error('reservas:', e.message);
  }
  version = Date.now(); save();
}
setTimeout(syncReservas, 5000);
setInterval(syncReservas, 30 * 60000);

/* 17h (lista fechada): libera na portaria quem vai jogar e não mora no condomínio. Admin pode pedir na hora. */
let acessoBusy = false;
async function syncAcessos() {
  if (acessoBusy || L.pausado(Date.now())) return; /* férias: não libera portaria */
  const cfg = VDS.readConfig();
  if (!cfg || !cfg.user || !cfg.pass) return;
  const now = Date.now();
  state.acessos ||= {};
  const req = state.acessoReq;
  const todo = Object.values(state.games).filter(g => {
    const a = state.acessos[g.meta.id];
    if (req && req.game === g.meta.id && (!a || a.ts < req.ts)) return true;
    return g.frozen && now - g.meta.cutoffAt < 4 * 3600e3 && now < g.meta.startAt + 6 * 3600e3 && (!a || (!a.done && (a.tries || 0) < 3 && now - a.ts > 5 * 60e3));
  });
  if (!todo.length) return;
  acessoBusy = true;
  try {
    let existentes = null;
    try { existentes = await VDS.listarAutorizacoes(cfg); } catch (e) { existentes = []; console.error('acessos/lista:', e.message); }
    for (const g of todo) {
      const id = g.meta.id, d = L.derive(L.view(state, id)), pm = Object.fromEntries(state.players.map(p => [p.id, p]));
      const prev = state.acessos[id] || {};
      const items = [];
      for (const pid of d.confirmed) {
        const p = pm[pid];
        if (!p) continue;
        const it = { pid, name: p.name };
        if (p.morador) it.st = 'morador';
        else if (p.cadastrado) it.st = 'cadastrado';
        else if (p.guest && !p.cpf && (() => { const pr = (state.games[id].presences || []).find(x => x.pid === pid); return pr && pm[pr.by] && pm[pr.by].morador; })()) it.st = 'convmorador';
        else if (!p.cpf) it.st = 'semcpf';
        else {
          try { it.st = await VDS.garantirAcesso(cfg, { cpf: p.cpf, nome: p.fullName || p.name }, id, existentes); }
          catch (e) { it.st = 'erro'; it.msg = String(e.message || e).slice(0, 160); }
        }
        items.push(it);
      }
      const errs = items.filter(x => x.st === 'erro').length;
      state.acessos[id] = { ts: Date.now(), done: !errs, tries: (prev.tries || 0) + 1, items };
      console.log(`acessos ${id}: ` + items.map(x => x.name + '=' + x.st).join(', '));
    }
    if (req && todo.some(g => g.meta.id === req.game)) delete state.acessoReq;
  } catch (e) { console.error('acessos:', e.message); }
  finally { acessoBusy = false; version = Date.now(); save(); }
}
setInterval(() => syncAcessos().catch(e => console.error('acessos:', e.message)), 60000);

/* Segredo das sessões dos jogadores: fica fixo num arquivo (trocar a senha de admin não desloga ninguém). */
const os = require('os');
const SECRET_FILE = path.join(os.homedir(), '.volei-secret');
let SECRET;
try { SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch (e) { SECRET = 'gf-auth:' + ADMIN_PASSWORD; try { fs.writeFileSync(SECRET_FILE, SECRET, { mode: 0o600 }); } catch (e2) {} }
/* Senhas de admin: ~/.volei-admins (uma por linha); se não existir, usa ADMIN_PASSWORD. Lido a cada pedido. */
const ADMINS_FILE = path.join(os.homedir(), '.volei-admins');
const hashPw = pw => crypto.createHash('sha256').update('volei:' + pw).digest('hex');
function adminPasswords() {
  try { const l = fs.readFileSync(ADMINS_FILE, 'utf8').split(/\r?\n/).map(x => x.trim()).filter(Boolean); if (l.length) return l; } catch (e) {}
  return ADMIN_PASSWORD ? [ADMIN_PASSWORD] : [];
}
const isAdmin = req => { const t = req.headers['x-admin-token']; return !!t && adminPasswords().some(pw => hashPw(pw) === t); };

function send(res, code, body, type) {
  res.writeHead(code, { 'Content-Type': type || 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req, max = 1e6) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => { size += c.length; if (size > max) { reject(new Error('grande demais')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
  });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon' };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname === '/api/state' && req.method === 'GET') {
      const adm = isAdmin(req);
      L.normalize(state, Date.now());
      const asked = url.searchParams.get('me');
      const me = Auth.who(state, SECRET, asked, url.searchParams.get('auth')) || (adm ? asked : null);
      return send(res, 200, { meOk: !asked || !!me, version: version + ':' + (me || ''), isAdmin: adm, now: Date.now(), state: L.publicState(state, adm, me) });
    }
    if (url.pathname === '/api/action' && req.method === 'POST') {
      const a = await readBody(req);
      if (a.type === 'login') {
        if (a.password && adminPasswords().includes(a.password)) return send(res, 200, { ok: true, token: hashPw(a.password) });
        await new Promise(r => setTimeout(r, 800));
        return send(res, 200, { ok: false, error: 'Senha incorreta.' });
      }
      const adm = isAdmin(req);
      if (a.type !== 'loginPlayer' && a.by && !adm && !Auth.who(state, SECRET, a.by, a.auth))
        return send(res, 200, { ok: false, authFail: true, error: 'Entre de novo com sua senha.', version, isAdmin: adm, now: Date.now(), state: L.publicState(state, adm, null) });
      const r = L.apply(state, a, { isAdmin: adm, now: Date.now() });
      if (r.ok && a.type === 'loginPlayer') r.auth = Auth.token(SECRET, r.pid, state.players.find(x => x.id === r.pid).pin);
      const meId = r.ok && a.type === 'loginPlayer' ? r.pid : (r.ok ? a.by : a.by);
      if (r.ok || a.type === 'loginPlayer') { version = Date.now(); save(); }
      /* Gasto lançado na caixinha: avisa todo mundo que ativou as notificações. */
      if (r.ok && a.type === 'caixaAdd' && a.tipo !== 'entrada') { const x = state.caixa.lanc[0]; Push.notifyAll({ title: '💸 Gasto da caixinha', body: `${x.desc}: R$ ${Math.abs(x.valor).toFixed(2).replace('.', ',')}` }, false).catch(() => {}); }
      return send(res, 200, Object.assign(r, { version: version + ':' + (meId || ''), isAdmin: adm, now: Date.now(), state: L.publicState(state, adm, meId) }));
    }
    /* Caixinha: o jogador manda o comprovante (foto ou PDF) do mês. */
    if (url.pathname === '/api/comprovante' && req.method === 'POST') {
      const a = await readBody(req, 9e6);
      const pid = Auth.who(state, SECRET, a.by, a.auth);
      if (!pid) return send(res, 200, { ok: false, authFail: true, error: 'Entre de novo com sua senha.' });
      const ext = /pdf/.test(a.type || '') ? 'pdf' : /png/.test(a.type || '') ? 'png' : 'jpg';
      const buf = Buffer.from(String(a.data || '').replace(/^data:[^,]*,/, ''), 'base64');
      if (buf.length < 500 || buf.length > 6e6) return send(res, 200, { ok: false, error: 'Arquivo inválido ou grande demais (máx. 6 MB).' });
      /* Mesmo arquivo de novo (de qualquer pessoa, no mês): não analisa outra vez. */
      const hash = crypto.createHash('sha256').update(buf).digest('hex');
      const dup = [state.pag, state.pagGuests].flatMap(m => Object.values(m || {}).flatMap(x => Object.values(x || {}))).find(e => e && e.hash === hash);
      if (dup) return send(res, 200, { ok: false, error: dup.st === 'ok' ? 'Esse comprovante já foi anexado e aprovado.' : 'Esse comprovante já foi anexado, aguarde aprovação.' });
      const now = Date.now(), cur = L.monthKey(now), nxt = L.monthKey(now + 20 * 864e5);
      const mk = [cur, nxt].includes(a.month) ? a.month : cur, [y, m] = mk.split('-').map(Number); /* mês do jogo (pode ser o próximo, no fim do mês) */
      const jogo = (state.games[a.game] || {}).meta || L.activeGames(state, now).find(g => !g.private);
      const eu = state.players.find(x => x.id === pid);
      /* Cadastro novo: paga um jogo ou o mês inteiro. Confere antes de guardar; comprovante do plano errado volta com explicação. */
      if (!a.guest && L.cadastroNovo(eu)) {
        if (!jogo) return send(res, 200, { ok: false, error: 'Não achei o jogo. Recarregue a página.' });
        if (!L.devePagarVaquinha(eu, jogo)) return send(res, 200, { ok: false, error: 'Você não precisa pagar este jogo.' });
        const mes = L.monthKey(jogo.startAt), total = L.valorMes(state, mes), noMes = a.plano === 'mes', k = noMes ? mes : jogo.id, brl = v => 'R$ ' + v.toFixed(2).replace('.', ',');
        if (L.emDia(state, eu, jogo) && !(noMes && !(((state.pag || {})[mes] || {})[pid] || {}).ts)) return send(res, 200, { ok: false, error: 'Esse pagamento já está aprovado.' });
        const dir = path.join(UPLOADS, k), tmp = path.join(UPLOADS, `tmp-${pid}-${now}.${ext}`);
        fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(tmp, buf, { mode: 0o600 });
        let r;
        try { r = await Comprovante.analisar(tmp, ext, { y: +k.slice(0, 4), m: +k.slice(5, 7) - 1, dias: L.diasPagamento(state, k), min: noMes ? total : L.REGRA_NOVOS.porJogo, nome: [eu.fullName, eu.name, ...L.pagadoresDe(state, [pid])], cpf: eu.cpf }); }
        catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
        const erro = noMes && r.valor >= 5 && r.valor < total ? `O mês inteiro custa ${brl(total)} e o comprovante é de ${brl(r.valor)}. Para pagar um jogo, escolha "Só este jogo".`
          : !noMes && r.valor >= total && total > L.REGRA_NOVOS.porJogo ? `Esse comprovante é de ${brl(r.valor)}, o valor do mês. Escolha "Mês inteiro" e anexe de novo.` : '';
        if (erro) { fs.rmSync(tmp, { force: true }); return send(res, 200, { ok: false, error: erro }); }
        for (const e of ['pdf', 'png', 'jpg']) fs.rmSync(path.join(dir, pid + '.' + e), { force: true });
        fs.renameSync(tmp, path.join(dir, pid + '.' + ext));
        state.pag ||= {}; state.pag[k] ||= {};
        state.pag[k][pid] = { ts: now, st: r.st, why: r.why || '', ext, valor: r.valor || 0, hash, pagador: r.pagador || '' };
        version = Date.now(); save();
        return send(res, 200, { ok: true, st: r.st, why: r.why || '', version: version + ':' + pid, isAdmin: false, now, state: L.publicState(state, false, pid) });
      }
      if (a.guest && !jogo) return send(res, 200, { ok: false, error: 'Não achei o jogo. Recarregue a página.' });
      if (a.guest && jogo.private) return send(res, 200, { ok: false, error: 'Neste jogo o convidado não paga. É só adicionar, sem comprovante.' });
      const gk = a.guest ? L.chaveConvidado(jogo) : mk; /* convidado paga por jogo */
      fs.mkdirSync(path.join(UPLOADS, gk), { recursive: true });
      /* Convidado: comprovante fica pelo nome dele, no jogo que ele pagou. */
      const gName = a.guest ? String(a.guest).replace(/\s+/g, ' ').trim().slice(0, 60) : '';
      const gKey = gName ? gName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') : '';
      if (a.guest && gName.split(' ').filter(w => w.length >= 2).length < 2) return send(res, 200, { ok: false, error: 'Coloque nome e sobrenome do convidado.' });
      const base = gName ? 'g-' + crypto.createHash('sha1').update(gKey).digest('hex').slice(0, 16) : pid;
      const file = path.join(UPLOADS, gk, base + '.' + ext);
      for (const e of ['pdf', 'png', 'jpg']) { try { fs.unlinkSync(path.join(UPLOADS, gk, base + '.' + e)); } catch (er) {} }
      fs.writeFileSync(file, buf, { mode: 0o600 });
      if (gName) {
        const bringer = state.players.find(x => x.id === pid);
        const rg = await Comprovante.analisar(file, ext, { y, m: m - 1, dias: gk.length === 10 ? L.diasPagamento(state, gk) : undefined, nome: [gName, bringer && bringer.fullName, bringer && bringer.name, ...L.pagadoresDe(state, [pid, 'g:' + gKey])], cpf: [bringer && bringer.cpf] });
        state.pagGuests ||= {}; state.pagGuests[gk] ||= {};
        if (rg.st !== 'ok' && L.juHoje && L.juHoje(bringer, now)) rg.st = 'ok'; /* só 25/11: convidado da Ju vale com qualquer comprovante */
        state.pagGuests[gk][gKey] = { ts: now, st: rg.st, by: pid, name: gName, valor: rg.valor || 0, hash, pagador: rg.pagador || '' };
        version = Date.now(); save();
        return send(res, 200, { ok: rg.st === 'ok', st: rg.st, why: rg.why || '', error: rg.st === 'ok' ? '' : (rg.why || '').replace('Um admin vai conferir.', 'Confira e anexe outro.') });
      }
      const p = state.players.find(x => x.id === pid);
      const r = await Comprovante.analisar(file, ext, { y, m: m - 1, nome: [p && p.fullName, p && p.name, ...L.pagadoresDe(state, [pid])], cpf: p && p.cpf });
      state.pag ||= {}; state.pag[mk] ||= {};
      state.pag[mk][pid] = { ts: now, st: r.st, why: r.why || '', ext, valor: r.valor || 0, hash, pagador: r.pagador || '' };
      version = Date.now(); save();
      return send(res, 200, { ok: true, st: r.st, why: r.why || '', version: version + ':' + pid, isAdmin: false, now, state: L.publicState(state, false, pid) });
    }
    /* Admin vê o comprovante. */
    /* Comprovante de gasto da caixinha: admin anexa, todo mundo pode ver. */
    if (url.pathname === '/api/caixa-anexo' && req.method === 'POST') {
      if (!isAdmin(req)) return send(res, 200, { ok: false, error: 'Só admin anexa comprovante de gasto.' });
      const a = await readBody(req, 9e6);
      const x = ((state.caixa || {}).lanc || []).find(l => l.id === a.id);
      if (!x) return send(res, 200, { ok: false, error: 'Lançamento não encontrado.' });
      const ext = /pdf/.test(a.type || '') ? 'pdf' : 'jpg';
      const buf = Buffer.from(String(a.data || '').replace(/^data:[^,]*,/, ''), 'base64');
      if (buf.length < 500 || buf.length > 6e6) return send(res, 200, { ok: false, error: 'Arquivo inválido ou grande demais (máx. 6 MB).' });
      fs.mkdirSync(path.join(UPLOADS, 'caixa'), { recursive: true });
      for (const e of ['pdf', 'jpg']) { try { fs.unlinkSync(path.join(UPLOADS, 'caixa', x.id + '.' + e)); } catch (er) {} }
      fs.writeFileSync(path.join(UPLOADS, 'caixa', x.id + '.' + ext), buf);
      x.anexo = ext; version = Date.now(); save();
      return send(res, 200, { ok: true });
    }
    if (url.pathname === '/api/caixa-anexo' && req.method === 'GET') {
      const id = String(url.searchParams.get('id') || '');
      const x = ((state.caixa || {}).lanc || []).find(l => l.id === id);
      if (!x || !x.anexo || !/^[\w-]+$/.test(id)) return send(res, 404, 'não encontrado', 'text/plain');
      const f = path.join(UPLOADS, 'caixa', id + '.' + x.anexo);
      if (!fs.existsSync(f)) return send(res, 404, 'não encontrado', 'text/plain');
      return send(res, 200, fs.readFileSync(f), x.anexo === 'pdf' ? 'application/pdf' : 'image/jpeg');
    }
    if (url.pathname === '/api/comprovante' && req.method === 'GET') {
      if (!isAdmin(req)) return send(res, 403, 'proibido', 'text/plain');
      const mk = String(url.searchParams.get('month') || ''), gq = url.searchParams.get('guest');
      const pid = gq ? 'g-' + crypto.createHash('sha1').update(String(gq)).digest('hex').slice(0, 16) : String(url.searchParams.get('pid') || '');
      if (!/^\d{4}-\d{2}(-\d{2})?$/.test(mk) || !/^[\w-]+$/.test(pid)) return send(res, 400, 'inválido', 'text/plain');
      for (const e of ['pdf', 'png', 'jpg']) {
        const f = path.join(UPLOADS, mk, pid + '.' + e);
        if (fs.existsSync(f)) return send(res, 200, fs.readFileSync(f), e === 'pdf' ? 'application/pdf' : 'image/' + (e === 'png' ? 'png' : 'jpeg'));
      }
      return send(res, 404, 'não encontrado', 'text/plain');
    }
    /* Resumo em texto — útil para o robô do WhatsApp mandar no grupo. */
    if (url.pathname === '/api/push/key' && req.method === 'GET') return send(res, 200, JSON.stringify({ key: Push.publicKey() }), 'application/json');
    if (url.pathname === '/api/push/sub' && req.method === 'POST') {
      let sub = null; try { sub = await readBody(req, 1e4); } catch (e) {}
      return send(res, 200, JSON.stringify({ ok: Push.addSub(sub, isAdmin(req)) }), 'application/json');
    }
    if (url.pathname === '/api/push/msg' && req.method === 'GET') return send(res, 200, Push.ultima());
    if (url.pathname === '/api/atendente' && req.method === 'POST') {
      /* Só para o robô, na própria máquina (mesma trava do /api/avisos). */
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
      if (!local) return send(res, 404, { error: 'não encontrado' });
      const m = await readBody(req, 2e4);
      if (m.evento === 'status') return send(res, 200, { comissao: Atendente.statusComissao(state) });
      delete m.avisos;
      const reply = await Atendente.atender({ state, save: () => { version = Date.now(); save(); }, push: x => Push.notifyAll(x, true).catch(() => {}) }, m);
      return send(res, 200, { reply, motivo: m.motivo, avisos: m.avisos });
    }
    if (url.pathname === '/api/avisos' && req.method === 'GET') {
      /* Só para o robô, na própria máquina: quem vem de fora passa pelo Caddy, que manda X-Forwarded-For. */
      const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) && !req.headers['x-forwarded-for'];
      if (!local) return send(res, 404, { error: 'não encontrado' });
      L.normalize(state, Date.now());
      return send(res, 200, L.avisos(state));
    }
    if (url.pathname === '/api/resumo' && req.method === 'GET') {
      L.normalize(state, Date.now());
      return send(res, 200, L.resumo(state), 'text/plain; charset=utf-8');
    }
    if (req.method !== 'GET') return send(res, 405, { error: 'método não permitido' });
    let file = path.normalize(path.join(PUBLIC, url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname)));
    if (!file.startsWith(PUBLIC)) return send(res, 403, 'proibido', 'text/plain');
    fs.readFile(file, (err, buf) => err ? send(res, 404, 'não encontrado', 'text/plain') : send(res, 200, buf, TYPES[path.extname(file)] || 'application/octet-stream'));
  } catch (e) {
    send(res, 400, { ok: false, error: 'Pedido inválido.' });
  }
}).listen(PORT, () => console.log(`🏐 App do vôlei rodando em http://localhost:${PORT}`));
