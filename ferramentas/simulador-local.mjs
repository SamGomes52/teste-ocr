#!/usr/bin/env node
// =============================================================================
// Simulador LOCAL do CIN Digital + SSO + Plataforma de IA, só para ensaiar as ferramentas
// (broker, preflight, cenários e relatório) sem tocar em homologação. NÃO mede nada real.
//
// Comportamentos imitados do relatório anterior:
//   - upload exige multipart com o campo "arquivo" (sem ele: 500, como o A12)
//   - fila de extração com N "workers": sob carga o tempo cresce
//   - tempo-limite interno de ~19 s: se a leitura não terminar, responde 201 SEM texto (A17)
//   - SSO com refresh_token (access_token de 5 min) e /v3/api-docs público
//
// Uso: node executar.mjs simulador   (porta 8090; SIM_ESCALA=0.2 acelera todos os tempos 5x)
// Configure o ensaio com config/ambiente.simulador.env (veja o README, "Ensaio local").
// =============================================================================
import http from 'node:http';
import { randomUUID } from 'node:crypto';

const PORTA = Number(process.env.SIM_PORTA || 8090);
const ESCALA = Number(process.env.SIM_ESCALA || 0.2);
const WORKERS = Number(process.env.SIM_WORKERS || 4);
const TIMEOUT_S = Number(process.env.SIM_TIMEOUT_S || 19);
const BASE = `http://127.0.0.1:${PORTA}`;

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt(sub) {
  const agora = Math.floor(Date.now() / 1000);
  return `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ iss: `${BASE}/realms/teste`, aud: 'account', azp: 'cin-front-simulado', sub, exp: agora + 300, iat: agora })}.sim`;
}

// Fila de extração compartilhada (CIN e IA disputam os mesmos workers, como na plataforma real).
let ocupados = 0;
const fila = [];
function adquirir() {
  if (ocupados < WORKERS) {
    ocupados++;
    return Promise.resolve();
  }
  return new Promise((r) => fila.push(r));
}
function liberar() {
  const prox = fila.shift();
  if (prox) prox();
  else ocupados--;
}
const dormir = (ms) => new Promise((r) => setTimeout(r, ms));

function tempoDeLeituraS(tamanho, mime) {
  if (mime === 'application/pdf' && tamanho < 30000) return 1.5 + Math.random() * 1.5; // PDF nativo
  if (tamanho < 40000) return 4 + Math.random() * 4; // fax / foto péssima: pequeno
  return 8 + Math.random() * 22; // PDFs de imagem e fotos: 8 a 30 s
}

function textoFicticio(n) {
  const base = 'REPUBLICA FEDERATIVA DO BRASIL REGISTRO CIVIL DAS PESSOAS NATURAIS CERTIDAO SIMULADA ';
  return base.repeat(Math.ceil(n / base.length)).slice(0, n);
}

function lerCorpo(req) {
  return new Promise((resolve) => {
    const partes = [];
    req.on('data', (c) => partes.push(c));
    req.on('end', () => resolve(Buffer.concat(partes)));
  });
}

function campoArquivo(corpo, nome) {
  const s = corpo.toString('latin1');
  const m = new RegExp(`name="${nome}"; filename="[^"]*"\\r\\nContent-Type: ([^\\r]+)`).exec(s);
  return m ? { mime: m[1].trim(), tamanho: corpo.length } : null;
}

const json = (res, codigo, obj) => {
  res.writeHead(codigo, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
};

let seq = 1000;
const jobsIa = new Map();

const servidor = http.createServer(async (req, res) => {
  const url = new URL(req.url, BASE);
  const p = url.pathname;
  try {
    // ---------------- SSO
    if (p === '/realms/teste/protocol/openid-connect/token' && req.method === 'POST') {
      const corpo = new URLSearchParams((await lerCorpo(req)).toString());
      if (corpo.get('grant_type') !== 'refresh_token' || !corpo.get('refresh_token')) return json(res, 400, { error: 'invalid_request' });
      if (corpo.get('refresh_token') === 'expirado') return json(res, 400, { error: 'invalid_grant', error_description: 'Session not active' });
      return json(res, 200, { access_token: jwt(corpo.get('refresh_token').slice(0, 8)), expires_in: 300, refresh_token: `rt-${randomUUID()}`, refresh_expires_in: 1800, token_type: 'Bearer' });
    }
    // ---------------- CIN Digital
    if (p === '/backend/v3/api-docs') {
      return json(res, 200, {
        openapi: '3.0.1',
        paths: {
          '/portal/solicitacoes/{solicitacaoId}/documentos-certidao': {
            post: { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { arquivo: { type: 'string', format: 'binary' }, tipoCertidao: { type: 'string' } } } } } } },
          },
          '/portal/solicitacoes/{solicitacaoId}/resumo': { get: {} },
        },
      });
    }
    const autenticado = /^Bearer .+\..+\..+/.test(req.headers.authorization || '');
    if (/^\/backend\/portal\/solicitacoes\/\d+\/resumo$/.test(p)) {
      if (!autenticado) return json(res, 401, { erro: 'NAO_AUTENTICADO' });
      return json(res, 200, { pode_finalizar: true, pendencias: [] });
    }
    if (/^\/backend\/portal\/solicitacoes\/\d+\/documentos-certidao$/.test(p) && req.method === 'POST') {
      if (!autenticado) return json(res, 401, { erro: 'NAO_AUTENTICADO' });
      const corpo = await lerCorpo(req);
      const arq = campoArquivo(corpo, 'arquivo');
      if (!arq) return json(res, 500, { codigo: 'ERRO_INESPERADO' });
      const inicio = Date.now();
      const limite = TIMEOUT_S * 1000 * ESCALA;
      await adquirir();
      const leitura = tempoDeLeituraS(arq.tamanho, arq.mime) * 1000 * ESCALA;
      const restante = limite - (Date.now() - inicio);
      if (leitura > restante) {
        await dormir(Math.max(0, restante));
        liberar();
        return json(res, 201, { id: ++seq, texto_extraido: '', campos_sugeridos: { matricula: null, livro: null, folha: null, termo: null, data_emissao: null, uf_cartorio: null, nome_cartorio: null } });
      }
      await dormir(leitura);
      liberar();
      const aprovado = arq.tamanho > 40000 || arq.mime === 'application/pdf';
      return json(res, 201, {
        id: ++seq,
        texto_extraido: textoFicticio(aprovado ? 1200 + Math.floor(Math.random() * 400) : 60),
        qualidade_leitura: { aprovado, confianca: aprovado ? 0.93 : 0.41, best_effort: !aprovado },
        campos_sugeridos: { matricula: aprovado ? '000000 01 55 2020 1 00001 001 0000001 00' : null, livro: aprovado ? '00001' : null, folha: null, termo: null, data_emissao: null, uf_cartorio: null, nome_cartorio: null },
      });
    }
    // ---------------- Plataforma de IA
    if (p === '/ia/v1/ai-platform/extraction/async' && req.method === 'POST') {
      const corpo = await lerCorpo(req);
      const arq = campoArquivo(corpo, 'file');
      if (!arq) return json(res, 422, { detail: 'campo file ausente' });
      const id = randomUUID();
      jobsIa.set(id, { status: 'PROCESSING' });
      (async () => {
        await adquirir();
        await dormir(tempoDeLeituraS(arq.tamanho, arq.mime) * 1000 * ESCALA);
        liberar();
        jobsIa.set(id, { status: 'COMPLETED', paginas: [{ pagina: 1, texto: textoFicticio(1300), aprovado: true, confianca: 0.92 }] });
      })();
      return json(res, 202, { id, status: 'PROCESSING' });
    }
    const mr = /^\/ia\/v1\/ai-platform\/extraction\/results\/([\w-]+)$/.exec(p);
    if (mr) {
      const j = jobsIa.get(mr[1]);
      return j ? json(res, 200, { id: mr[1], ...j }) : json(res, 404, { detail: 'not found' });
    }
    json(res, 404, { erro: 'rota inexistente no simulador' });
  } catch (e) {
    json(res, 500, { erro: String(e) });
  }
});

servidor.listen(PORTA, '127.0.0.1', () => {
  console.log(`Simulador local em ${BASE} (escala de tempo ${ESCALA}, ${WORKERS} workers, tempo-limite ${TIMEOUT_S} s x escala)`);
  console.log(`  CIN:  ${BASE}/backend   | SSO: ${BASE}/realms/teste/protocol/openid-connect/token | IA: ${BASE}/ia`);
});
