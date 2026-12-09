// Autenticação no CIN Digital: token Bearer do SSO Gov.PE (login via gov.br), válido por 5 minutos.
//
// O login gov.br tem captcha/2FA e não pode ser automatizado. Por isso o login é feito uma vez,
// no navegador, e o refresh_token do SSO é usado para renovar o access_token:
//   broker  (recomendado) -> ferramentas/token-broker.mjs guarda o refresh_token e renova sozinho;
//                            o k6 só pede o token atual em http://127.0.0.1:8787/token/<alias>
//   refresh               -> cada VU renova direto no SSO com o refresh_token de config/usuarios.json
//                            (só funciona se o SSO não revogar o refresh_token a cada uso)
//   token                 -> access_token fixo em usuarios.json (dura 5 min: só para smoke rápido)
import http from 'k6/http';
import encoding from 'k6/encoding';
import { CFG } from './config.js';
import { M } from './metricas.js';

const cache = {}; // por VU: alias -> { token, exp, refresh }
let avisos = 0;

function avisar(msg) {
  if (avisos++ < 5) console.warn(msg);
}

export function lerJwt(token) {
  try {
    const parte = String(token).split('.')[1];
    return JSON.parse(encoding.b64decode(parte.replace(/=+$/, ''), 'rawurl', 's'));
  } catch (e) {
    return null;
  }
}

function guardar(alias, access, refresh) {
  const jwt = lerJwt(access);
  const exp = jwt && jwt.exp ? jwt.exp : Date.now() / 1000 + 240;
  const anterior = cache[alias];
  cache[alias] = { token: access, exp: exp, refresh: refresh || (anterior && anterior.refresh) || '' };
  return access;
}

export function invalidarToken(alias) {
  delete cache[alias];
}

// Retorna o access_token válido do usuário (ou null se não conseguir).
export function obterToken(usuario, forcar) {
  const alias = usuario.alias;
  const c = cache[alias];
  const agora = Date.now() / 1000;
  if (!forcar && c && c.exp - agora > CFG.auth.margemS) return c.token;

  const modo = CFG.auth.modo;
  const tags = { grupo: 'auth', modo_auth: modo };

  if (modo === 'token') {
    const t = usuario.access_token || __ENV.TOKEN || '';
    if (!t) {
      M.authFalhas.add(1, tags);
      avisar(`[auth] usuário ${alias}: sem access_token em usuarios.json (AUTH_MODO=token)`);
      return null;
    }
    const jwt = lerJwt(t);
    if (jwt && jwt.exp && jwt.exp < agora) {
      M.authFalhas.add(1, tags);
      avisar(`[auth] usuário ${alias}: access_token expirado. No modo "token" ele dura só 5 minutos.`);
      return null;
    }
    return guardar(alias, t);
  }

  if (modo === 'broker') {
    const url = `${CFG.auth.brokerUrl}/token/${encodeURIComponent(alias)}${forcar ? '?forcar=1' : ''}`;
    const r = http.get(url, {
      tags: Object.assign({ name: 'auth_broker' }, tags),
      timeout: '40s',
      responseCallback: http.expectedStatuses(200),
    });
    if (r.status !== 200) {
      M.authFalhas.add(1, tags);
      avisar(
        r.status === 0
          ? `[auth] broker inacessível em ${CFG.auth.brokerUrl}. Inicie com: node executar.mjs broker`
          : `[auth] broker respondeu ${r.status} para ${alias}: ${String(r.body || '').slice(0, 200)}`
      );
      return null;
    }
    M.authRenovacoes.add(1, tags);
    return guardar(alias, r.json('access_token'));
  }

  if (modo === 'refresh') {
    const rt = (c && c.refresh) || usuario.refresh_token;
    if (!rt || !CFG.auth.tokenUrl || !CFG.auth.clientId) {
      M.authFalhas.add(1, tags);
      avisar('[auth] AUTH_MODO=refresh exige SSO_TOKEN_URL, SSO_CLIENT_ID e refresh_token em usuarios.json');
      return null;
    }
    const corpo = { grant_type: 'refresh_token', client_id: CFG.auth.clientId, refresh_token: rt };
    if (CFG.auth.clientSecret) corpo.client_secret = CFG.auth.clientSecret;
    const r = http.post(CFG.auth.tokenUrl, corpo, {
      tags: Object.assign({ name: 'auth_sso_refresh' }, tags),
      timeout: '30s',
      responseCallback: http.expectedStatuses(200),
    });
    if (r.status !== 200) {
      M.authFalhas.add(1, tags);
      let erro = '';
      try {
        const j = r.json();
        erro = `${j.error || ''} ${j.error_description || ''}`;
      } catch (e) {
        erro = String(r.body || '').slice(0, 120);
      }
      avisar(`[auth] SSO recusou a renovação de ${alias} (${r.status} ${erro}). Faça novo login gov.br e atualize o refresh_token.`);
      return null;
    }
    M.authRenovacoes.add(1, tags);
    return guardar(alias, r.json('access_token'), r.json('refresh_token'));
  }

  throw new Error(`AUTH_MODO inválido: ${modo} (use broker, refresh ou token)`);
}

// Resumo do JWT sem dados pessoais (o token do SSO carrega o CPF em claro: A05).
export function descreverJwt(token) {
  const j = lerJwt(token);
  if (!j) return 'token não é um JWT legível';
  const restante = j.exp ? Math.round(j.exp - Date.now() / 1000) : null;
  return `emissor=${j.iss || '?'} | cliente(azp)=${j.azp || '?'} | audiência=${JSON.stringify(j.aud || '?')} | expira em ${
    restante === null ? '?' : restante + ' s'
  }`;
}
