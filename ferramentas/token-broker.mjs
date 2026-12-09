#!/usr/bin/env node
// =============================================================================
// Token-broker: mantém os tokens do SSO Gov.PE (login via gov.br) sempre válidos para o k6.
//
// Por que existe: o login gov.br tem captcha/2FA e não pode ser automatizado, e o access_token do
// SSO vale só 5 minutos. O login é feito UMA vez no navegador; o refresh_token vai para
// config/usuarios.json; este processo renova o access_token antes de vencer e o entrega ao k6 em
//   GET http://127.0.0.1:8787/token/<alias>
// Mantém a sessão viva entre execuções e guarda o refresh_token mais recente (o SSO pode girá-lo a
// cada renovação) em config/.broker-estado.json. Recarrega usuarios.json sozinho quando ele muda.
//
// Uso:  node executar.mjs broker              (deixe rodando em um terminal separado)
//       node executar.mjs broker --verificar  (renova uma vez cada usuário e sai)
// Nunca imprime tokens. Escuta só em 127.0.0.1.
// =============================================================================
import http from 'node:http';
import { readFileSync, writeFileSync, existsSync, watchFile } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { RAIZ, CAMINHOS, carregarAmbiente, lerUsuarios, lerJwt, agoraStr } from './comum.mjs';

const env = carregarAmbiente();
const ARQ_ESTADO = env.BROKER_ESTADO ? path.resolve(RAIZ, env.BROKER_ESTADO) : CAMINHOS.estadoBroker;
const TOKEN_URL = env.SSO_TOKEN_URL || '';
const CLIENT_ID = env.SSO_CLIENT_ID || '';
const SECRET = env.SSO_CLIENT_SECRET || '';
const URL_BROKER = new URL(env.BROKER_URL || 'http://127.0.0.1:8787');
const PORTA = Number(URL_BROKER.port || 8787);
const MARGEM_S = 60; // renova 60 s antes do vencimento
const AVISO_SESSAO_MIN = 30;
const VERIFICAR = process.argv.includes('--verificar');

function log(msg) {
  console.log(`[${agoraStr()}] ${msg}`);
}

if (!TOKEN_URL || !CLIENT_ID || /<|>/.test(TOKEN_URL + CLIENT_ID)) {
  console.error('Defina SSO_TOKEN_URL e SSO_CLIENT_ID em config/ambiente.env (veja o README, seção "Login gov.br").');
  process.exit(1);
}

const hash = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 16);
const estado = new Map();
let salvo = {};
try {
  if (existsSync(ARQ_ESTADO)) salvo = JSON.parse(readFileSync(ARQ_ESTADO, 'utf8'));
} catch {
  salvo = {};
}

function salvarEstado() {
  const o = {};
  for (const [alias, u] of estado) {
    if (u.refreshToken) o[alias] = { origemHash: u.origemHash, refresh_token: u.refreshToken, atualizado_em: new Date().toISOString() };
  }
  try {
    writeFileSync(ARQ_ESTADO, JSON.stringify(o, null, 2));
    salvo = o;
  } catch (e) {
    log(`aviso: não consegui gravar ${ARQ_ESTADO}: ${e.message}`);
  }
}

function agendar(u, segundos) {
  if (u.timer) clearTimeout(u.timer);
  if (VERIFICAR) return;
  u.timer = setTimeout(() => renovar(u), Math.max(5, segundos) * 1000);
  u.timer.unref?.();
}

async function renovar(u) {
  if (u.emAndamento) return u.emAndamento;
  u.emAndamento = (async () => {
    try {
      const corpo = new URLSearchParams({ grant_type: 'refresh_token', client_id: CLIENT_ID, refresh_token: u.refreshToken });
      if (SECRET) corpo.set('client_secret', SECRET);
      const r = await fetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: corpo,
        signal: AbortSignal.timeout(20000),
      });
      const texto = await r.text();
      let j = {};
      try {
        j = JSON.parse(texto);
      } catch {
        j = {};
      }
      if (!r.ok || !j.access_token) {
        const invalido = j.error === 'invalid_grant' || r.status === 400 || r.status === 401;
        u.status = invalido ? 'sessao_expirada' : 'erro';
        u.erro = `${r.status} ${j.error || ''} ${j.error_description || (j.error ? '' : texto.slice(0, 120))}`.replace(/\s+/g, ' ').trim();
        log(
          `[${u.alias}] falha na renovação: ${u.erro}` +
            (invalido ? ' -> faça novo login gov.br e cole o novo refresh_token em config/usuarios.json (recarrego sozinho)' : ' -> nova tentativa em 30 s')
        );
        if (!invalido) agendar(u, 30);
        return false;
      }
      const agora = Date.now() / 1000;
      const jwt = lerJwt(j.access_token);
      u.access = j.access_token;
      u.exp = jwt && jwt.exp ? jwt.exp : agora + (j.expires_in || 300);
      if (j.refresh_token) u.refreshToken = j.refresh_token;
      u.refreshExp = j.refresh_expires_in ? agora + Number(j.refresh_expires_in) : null;
      u.status = 'ok';
      u.erro = null;
      u.renovacoes++;
      u.ultimaRenovacao = Date.now();
      salvarEstado();
      agendar(u, u.exp - agora - MARGEM_S);
      const sessaoMin = u.refreshExp ? Math.round((u.refreshExp - agora) / 60) : null;
      if (u.renovacoes === 1 || (sessaoMin !== null && sessaoMin < AVISO_SESSAO_MIN)) {
        log(
          `[${u.alias}] token ok (expira em ${Math.round(u.exp - agora)} s, cliente ${jwt?.azp || '?'})` +
            (sessaoMin === null ? ' | sessão SSO sem limite informado' : ` | sessão SSO expira em ${sessaoMin} min`) +
            (sessaoMin !== null && sessaoMin < AVISO_SESSAO_MIN ? '  <-- ATENÇÃO: perto do limite máximo da sessão; faça novo login gov.br antes de testes longos' : '')
        );
      }
      return true;
    } catch (e) {
      u.status = 'erro';
      u.erro = String(e?.message || e);
      log(`[${u.alias}] erro de rede na renovação: ${u.erro} -> nova tentativa em 30 s`);
      agendar(u, 30);
      return false;
    } finally {
      u.emAndamento = null;
    }
  })();
  return u.emAndamento;
}

function carregarUsuarios() {
  let lista;
  try {
    lista = lerUsuarios();
  } catch (e) {
    log(`erro lendo usuários: ${e.message}`);
    return [];
  }
  const vistos = new Set();
  const novos = [];
  for (const u of lista) {
    vistos.add(u.alias);
    const h = hash(u.refresh_token || '');
    const atual = estado.get(u.alias);
    if (atual && atual.origemHash === h) continue;
    const persistido = salvo[u.alias];
    const rt = persistido && persistido.origemHash === h && persistido.refresh_token ? persistido.refresh_token : u.refresh_token;
    if (atual?.timer) clearTimeout(atual.timer);
    const reg = {
      alias: u.alias,
      origemHash: h,
      refreshToken: rt,
      access: null,
      exp: 0,
      refreshExp: null,
      status: rt && !/COLE_AQUI/.test(rt) ? 'iniciando' : 'sem_refresh_token',
      erro: rt && !/COLE_AQUI/.test(rt) ? null : 'refresh_token vazio em config/usuarios.json',
      renovacoes: 0,
      ultimaRenovacao: 0,
      emAndamento: null,
      timer: null,
    };
    estado.set(u.alias, reg);
    if (atual) log(`[${u.alias}] refresh_token alterado em usuarios.json: recarregando`);
    if (reg.status === 'iniciando') novos.push(renovar(reg));
    else log(`[${u.alias}] sem refresh_token: preencha config/usuarios.json`);
  }
  for (const alias of [...estado.keys()]) {
    if (!vistos.has(alias)) {
      const u = estado.get(alias);
      if (u.timer) clearTimeout(u.timer);
      estado.delete(alias);
      log(`[${alias}] removido de usuarios.json`);
    }
  }
  return novos;
}

function statusPublico() {
  const agora = Date.now() / 1000;
  return {
    sso_token_url: TOKEN_URL,
    client_id: CLIENT_ID,
    usuarios: [...estado.values()].map((u) => ({
      alias: u.alias,
      status: u.status,
      token_expira_em_s: u.access ? Math.round(u.exp - agora) : null,
      sessao_expira_em_min: u.refreshExp ? Math.round((u.refreshExp - agora) / 60) : null,
      renovacoes: u.renovacoes,
      erro: u.erro,
    })),
  };
}

function responder(res, codigo, obj) {
  res.writeHead(codigo, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}

if (VERIFICAR) {
  const tarefas = carregarUsuarios();
  await Promise.all(tarefas);
  const st = statusPublico();
  for (const u of st.usuarios) {
    console.log(`${u.status === 'ok' ? '[OK]  ' : '[ERRO]'} ${u.alias}: ${u.status}${u.erro ? ' | ' + u.erro : ''}${u.sessao_expira_em_min !== null ? ` | sessão SSO expira em ${u.sessao_expira_em_min} min` : ''}`);
  }
  process.exit(st.usuarios.length && st.usuarios.every((u) => u.status === 'ok') ? 0 : 1);
}

const servidor = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://127.0.0.1');
    if (url.pathname === '/saude') return responder(res, 200, { ok: true });
    if (url.pathname === '/status') return responder(res, 200, statusPublico());
    const m = /^\/token\/([^/]+)$/.exec(url.pathname);
    if (m && req.method === 'GET') {
      const alias = decodeURIComponent(m[1]);
      const u = estado.get(alias);
      if (!u) return responder(res, 404, { erro: `usuário "${alias}" não está em config/usuarios.json` });
      const agora = Date.now() / 1000;
      const forcar = url.searchParams.get('forcar') === '1' && Date.now() - u.ultimaRenovacao > 5000;
      if (u.status !== 'sessao_expirada' && u.status !== 'sem_refresh_token' && (forcar || !u.access || u.exp - agora < 20)) await renovar(u);
      if (u.access && u.exp - Date.now() / 1000 > 5) return responder(res, 200, { access_token: u.access, exp: u.exp });
      return responder(res, 503, { erro: u.erro || 'token indisponível', status: u.status });
    }
    responder(res, 404, { erro: 'rota inexistente (use /token/<alias>, /status ou /saude)' });
  } catch (e) {
    responder(res, 500, { erro: String(e?.message || e) });
  }
});

servidor.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `A porta ${PORTA} já está em uso (outro broker rodando?).` : e.message);
  process.exit(1);
});

servidor.listen(PORTA, '127.0.0.1', async () => {
  log(`token-broker ouvindo em http://127.0.0.1:${PORTA}  (SSO: ${TOKEN_URL} | cliente: ${CLIENT_ID})`);
  await Promise.all(carregarUsuarios());
  const st = statusPublico();
  const okCount = st.usuarios.filter((u) => u.status === 'ok').length;
  log(`${okCount}/${st.usuarios.length} usuário(s) com token válido. Deixe este terminal aberto durante os testes (Ctrl+C para sair).`);
  watchFile(CAMINHOS.usuarios, { interval: 2000 }, () => carregarUsuarios());
});
