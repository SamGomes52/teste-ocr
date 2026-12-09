// =============================================================================
// Preflight: verifica TUDO antes da carga, sem gerar carga.
//   1. configuração e massa       4. acesso de cada usuário à sua solicitação (GET /resumo)
//   2. contrato real (/v3/api-docs) 5. um upload de teste (mostra o formato da resposta, sem conteúdo)
//   3. token-broker / SSO
// Execução: node executar.mjs preflight      (PREFLIGHT_UPLOAD=0 pula o upload de teste)
// =============================================================================
import http from 'k6/http';
import { CFG, rotaCin, bool } from './lib/config.js';
import { obterToken, descreverJwt } from './lib/auth.js';
import { USUARIOS } from './lib/usuarios.js';
import { MASSA, resumoMassa, lerArquivoComSufixo, nomeDeEnvio } from './lib/massa.js';
import { analisarResposta, descreverFormato } from './lib/ocr.js';

export const options = {
  scenarios: { preflight: { executor: 'shared-iterations', vus: 1, iterations: 1, maxDuration: '10m' } },
};

const linhas = [];
const problemas = [];
const avisos = [];
function L(s) {
  linhas.push(s);
  console.log(s);
}
function ok(s) {
  L(`  [OK]    ${s}`);
}
function aviso(s) {
  avisos.push(s);
  L(`  [AVISO] ${s}`);
}
function erro(s) {
  problemas.push(s);
  L(`  [ERRO]  ${s}`);
}

function resolverRef(spec, o) {
  let atual = o;
  for (let i = 0; i < 5 && atual && atual.$ref; i++) {
    const partes = atual.$ref.replace(/^#\//, '').split('/');
    atual = partes.reduce((x, k) => (x ? x[k] : undefined), spec);
  }
  return atual || {};
}

function propriedades(spec, schema) {
  const s = resolverRef(spec, schema);
  if (s.properties) return Object.keys(s.properties).map((k) => {
    const p = resolverRef(spec, s.properties[k]);
    return `${k}${p.format === 'binary' ? ' (arquivo)' : p.type ? ' (' + p.type + ')' : ''}`;
  });
  if (s.allOf) return [].concat.apply([], s.allOf.map((x) => propriedades(spec, x)));
  return [];
}

function normalizarRota(p) {
  return String(p).replace(/\{[^}]+\}/g, '{}');
}

function verificarContrato() {
  L('');
  L('2) CONTRATO PUBLICADO (GET /v3/api-docs)');
  const r = http.get(`${CFG.cin.baseUrl}/v3/api-docs`, { timeout: '30s', tags: { name: 'api_docs' } });
  if (r.status !== 200) {
    aviso(`/v3/api-docs respondeu ${r.status}. Confira CIN_BASE_URL (${CFG.cin.baseUrl}). Seguindo sem o contrato.`);
    return;
  }
  let spec;
  try {
    spec = r.json();
  } catch (e) {
    aviso('/v3/api-docs não devolveu JSON.');
    return;
  }
  const paths = Object.keys(spec.paths || {});
  ok(`${paths.length} rotas publicadas`);
  const upload = paths.filter((p) => /documentos-certidao/.test(p));
  if (!upload.length) aviso('Nenhuma rota com "documentos-certidao" no contrato.');
  upload.forEach((p) => {
    Object.keys(spec.paths[p]).forEach((metodo) => {
      const op = spec.paths[p][metodo];
      const conteudo = (op.requestBody && op.requestBody.content) || {};
      L(`  - ${metodo.toUpperCase()} ${p}`);
      Object.keys(conteudo).forEach((ct) => {
        const props = propriedades(spec, conteudo[ct].schema);
        L(`      corpo ${ct}: ${props.length ? props.join(', ') : '(sem propriedades descritas)'}`);
      });
      (op.parameters || []).forEach((par) => {
        const pp = resolverRef(spec, par);
        if (pp.in !== 'path') L(`      parâmetro ${pp.in}: ${pp.name}${pp.required ? ' (obrigatório)' : ''}`);
      });
    });
  });
  L('      Obs.: no relatório anterior o contrato descreve application/json e camelCase, mas a API exige');
  L('      multipart/form-data e snake_case (A01/A07). Os nomes acima servem de pista para CIN_CAMPO_ARQUIVO/CIN_CAMPO_TIPO.');
  const configurada = normalizarRota(CFG.cin.prefixo + CFG.cin.uploadPath);
  const servidor = ((spec.servers || [])[0] || {}).url || '';
  const achou = paths.some((p) => normalizarRota(p) === configurada || normalizarRota(servidor.replace(/^https?:\/\/[^/]+/, '') + p).endsWith(configurada));
  if (achou) ok(`rota configurada encontrada no contrato: ${CFG.cin.prefixo}${CFG.cin.uploadPath}`);
  else if (upload.length) {
    const sugestao = upload[0].replace(/\/solicitacoes\/.*$/, '');
    aviso(`rota configurada (${CFG.cin.prefixo}${CFG.cin.uploadPath}) não aparece no contrato. Sugestão: CIN_PREFIXO=${sugestao || '(vazio)'}`);
  }
}

function verificarBroker() {
  L('');
  L(`3) AUTENTICAÇÃO (modo ${CFG.auth.modo})`);
  if (CFG.auth.modo !== 'broker') {
    if (CFG.auth.modo === 'token') aviso('modo "token": o access_token dura 5 minutos. Use só para o smoke.');
    if (CFG.auth.modo === 'refresh') aviso('modo "refresh": se o SSO revogar o refresh_token a cada uso, use o broker.');
    return;
  }
  const r = http.get(`${CFG.auth.brokerUrl}/status`, { timeout: '10s', tags: { name: 'auth_broker_status' } });
  if (r.status !== 200) {
    erro(`token-broker não respondeu em ${CFG.auth.brokerUrl}. Em outro terminal: node executar.mjs broker`);
    return;
  }
  const st = r.json();
  (st.usuarios || []).forEach((u) => {
    const sessao = u.sessao_expira_em_min === null ? 'sem limite informado' : `${u.sessao_expira_em_min} min`;
    const txt = `${u.alias}: ${u.status} | token expira em ${u.token_expira_em_s} s | sessão SSO: ${sessao} | renovações: ${u.renovacoes}`;
    if (u.status === 'ok') ok(txt);
    else erro(`${txt}${u.erro ? ' | ' + u.erro : ''}`);
  });
}

function verificarUsuarios() {
  L('');
  L('4) ACESSO DOS USUÁRIOS ÀS SOLICITAÇÕES (GET /resumo)');
  USUARIOS.slice(0, 20).forEach((u) => {
    const t = obterToken(u);
    if (!t) {
      erro(`${u.alias}: não consegui obter token`);
      return;
    }
    L(`  ${u.alias}: ${descreverJwt(t)}`);
    const r = http.get(rotaCin(CFG.cin.resumoPath, u.solicitacao_id), {
      headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' },
      timeout: '30s',
      tags: { name: 'resumo' },
    });
    if (r.status === 200) ok(`${u.alias} -> solicitação ${u.solicitacao_id}: acessível (200)`);
    else if (r.status === 404) erro(`${u.alias} -> solicitação ${u.solicitacao_id}: 404 (não existe ou não pertence a este usuário; SEC-11)`);
    else if (r.status === 401) erro(`${u.alias}: 401 (token recusado). Confira o client_id/realm do SSO.`);
    else erro(`${u.alias} -> solicitação ${u.solicitacao_id}: HTTP ${r.status}`);
  });
  if (USUARIOS.length > 20) L(`  (+${USUARIOS.length - 20} usuários não verificados)`);
}

async function uploadDeTeste() {
  L('');
  L('5) UPLOAD DE TESTE (1 arquivo; mostra só o formato da resposta, sem conteúdo)');
  if (!bool('PREFLIGHT_UPLOAD', true)) {
    L('  pulado (PREFLIGHT_UPLOAD=0)');
    return;
  }
  const item =
    MASSA.filter((a) => a.origem === 'sintetica' && a.categoria === 'pdf_nativo')[0] ||
    MASSA.filter((a) => a.origem === 'sintetica' && /nativo/.test(a.categoria))[0] ||
    MASSA.slice().sort((a, b) => a.bytes - b.bytes)[0];
  const u = USUARIOS[0];
  const t = obterToken(u);
  if (!t) {
    erro('sem token para o upload de teste');
    return;
  }
  const arq = await lerArquivoComSufixo(item);
  const form = {};
  form[CFG.cin.campoArquivo] = http.file(arq.corpo, nomeDeEnvio(item), item.mime);
  if (CFG.cin.campoTipo) form[CFG.cin.campoTipo] = item.tipo_certidao;
  Object.keys(CFG.cin.camposExtras).forEach((k) => (form[k] = String(CFG.cin.camposExtras[k])));
  const url = rotaCin(CFG.cin.uploadPath, u.solicitacao_id);
  L(`  POST ${url}`);
  L(`  campos: ${CFG.cin.campoArquivo}=<${item.formato}, ${(item.bytes / 1024).toFixed(0)} KB, ${item.origem}/${item.categoria}>` + (CFG.cin.campoTipo ? `, ${CFG.cin.campoTipo}=${item.tipo_certidao}` : ''));
  const r = http.post(url, form, { headers: { Authorization: `Bearer ${t}`, Accept: 'application/json' }, timeout: CFG.cin.timeout, tags: { name: 'upload_preflight' } });
  L(`  resposta: HTTP ${r.status} em ${(r.timings.duration / 1000).toFixed(1)} s | content-type: ${r.headers['Content-Type'] || '?'}`);
  const a = analisarResposta(r, CFG.cin.campoTexto);
  if (r.status >= 200 && r.status < 300) {
    let corpo = null;
    try {
      corpo = r.json();
    } catch (e) {
      corpo = null;
    }
    if (corpo) L('  formato da resposta (chaves e tipos):\n    ' + descreverFormato(corpo, 0, '    '));
    ok(`upload aceito (${r.status})`);
    if (a.temTexto) ok(`texto detectado (${a.tamanhoTexto} caracteres) | aprovado: ${a.aprovado} | campos estruturados: ${a.campos}/7`);
    else aviso('upload aceito, mas não encontrei texto na resposta. Pode ser leitura perdida (A17) ou o texto está em outra chave: veja o formato acima e, se preciso, defina OCR_CAMPO_TEXTO (ex.: dados.texto_extraido).');
  } else {
    const corpo = String(r.body || '').slice(0, 600);
    erro(`upload recusado: HTTP ${r.status}${r.status === 0 ? ' (' + r.error + ')' : ''}`);
    if (corpo) L(`  corpo (até 600 caracteres): ${corpo}`);
    if (r.status === 500) L('  Dica: campo ausente ou com nome errado gera 500 (A12). Ajuste CIN_CAMPO_ARQUIVO / CIN_CAMPO_TIPO conforme o contrato acima.');
    if (r.status === 415) L('  Dica: tipo de conteúdo recusado. O upload precisa ser multipart/form-data.');
    if (r.status === 422 || r.status === 400) L('  Dica: veja a mensagem de validação acima; os campos são em snake_case (A07).');
    if (r.status === 404) L('  Dica: rota errada (CIN_PREFIXO) ou solicitação de outro usuário.');
    if (r.status === 409) L('  Dica: 409 com conteúdo único pode ser outro erro de gravação (QA2-10).');
  }
}

export default async function () {
  L('');
  L('==================== PREFLIGHT ====================');
  L('1) CONFIGURAÇÃO E MASSA');
  L(`  CIN Digital: ${CFG.cin.baseUrl}${CFG.cin.prefixo}`);
  L(`  usuários de teste: ${USUARIOS.length} | autenticação: ${CFG.auth.modo}`);
  const m = resumoMassa();
  if (!m.total_arquivos) erro('massa vazia');
  else ok(`massa: ${m.total_arquivos} arquivos, ${(m.bytes_total / 1048576).toFixed(1)} MB | origem: ${JSON.stringify(m.por_origem)} | formato: ${JSON.stringify(m.por_formato)}`);
  L(`  categorias: ${Object.keys(m.por_categoria).map((c) => `${c}(${m.por_categoria[c]})`).join(', ')}`);
  const grandes = MASSA.filter((a) => a.bytes > 50 * 1000 * 1000).length;
  if (grandes) aviso(`${grandes} arquivo(s) acima de 50 MB: serão recusados (A24/A25). Use MASSA_MAX_MB=50 para excluí-los.`);
  if (!m.por_origem.real) aviso('nenhuma certidão real na massa (massa/reais). O teste rodará só com sintéticas.');

  verificarContrato();
  verificarBroker();
  verificarUsuarios();
  await uploadDeTeste();

  L('');
  L('==================== RESULTADO ====================');
  if (!problemas.length) L(`Tudo pronto${avisos.length ? ` (${avisos.length} aviso(s) acima)` : ''}. Próximo passo: node executar.mjs smoke`);
  else {
    L(`${problemas.length} problema(s) a resolver antes da carga:`);
    problemas.forEach((p) => L(`  - ${p}`));
  }
  L('===================================================');
}

export function handleSummary() {
  return { stdout: '' };
}
