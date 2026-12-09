// =============================================================================
// Teste de carga direto na API de extração da Plataforma de IA (sem passar pelo CIN Digital).
// Serve para separar a capacidade da extração da capacidade do CIN Digital (seção 4.3 do relatório
// anterior: o CIN usa a rota assíncrona e deixa de aguardar o resultado em ~19 s).
//
//   IA_MODO=async  POST /v1/ai-platform/extraction/async  -> id
//                  GET  /v1/ai-platform/extraction/results/{id} a cada IA_POLL_INTERVALO_S (padrão 2 s)
//                  tempo medido = envio + espera do resultado (o que o CIN Digital deveria aguardar)
//   IA_MODO=sync   POST /v1/ai-platform/extraction/sync (limites: 20 MB, 15 páginas, 45 s)
//
// Execução: node executar.mjs <cenario> --alvo ia
// =============================================================================
import http from 'k6/http';
import { sleep } from 'k6';
import exec from 'k6/execution';
import { CFG, rotaIa } from './lib/config.js';
import { MASSA, escolherArquivo, lerArquivoComSufixo, nomeDeEnvio, categoriasDaMassa, resumoMassa, amostraPorCategoria } from './lib/massa.js';
import { analisarResposta, acharPrimeiro, descreverFormato } from './lib/ocr.js';
import { M, registrarResultado } from './lib/metricas.js';
import { planoDoCenario, montarOpcoes, faseAtual, textoDoPlano } from './lib/cenarios.js';
import { gerarResumo } from './lib/resumo.js';
import { lerJwt } from './lib/auth.js';

const ALVO = 'ia';
const PLANO = planoDoCenario(CFG.cenario);
const AMOSTRA = PLANO.sequencial ? amostraPorCategoria(15) : null;
if (PLANO.sequencial) {
  const it = CFG.carga.smokeIteracoes > 0 ? CFG.carga.smokeIteracoes : AMOSTRA.length;
  PLANO.cenarioK6.iterations = it;
  PLANO.total_planejado = it;
  PLANO.fases[0].planejado = it;
}
// Na rota assíncrona cada envio fica vivo até o resultado: estima VUs pela espera máxima.
if (PLANO.cenarioK6.preAllocatedVUs) {
  PLANO.cenarioK6.preAllocatedVUs = Math.min(CFG.carga.maxVus, Math.max(PLANO.cenarioK6.preAllocatedVUs, Math.ceil((PLANO.pico_rpm / 60) * 45)));
}

export const options = montarOpcoes(ALVO, PLANO, categoriasDaMassa());

const SYNC = CFG.ia.modo === 'sync';
const LIMITE_SYNC = CFG.ia.limiteSyncMb * 1000 * 1000;
let tokenIa = null;
let expIa = 0;
let avisouId = false;

function cabecalhos() {
  const h = { Accept: 'application/json' };
  if (CFG.ia.authModo === 'nenhum') return h;
  if (CFG.ia.authModo === 'client_credentials') {
    const agora = Date.now() / 1000;
    if (!tokenIa || expIa - agora < 45) {
      const corpo = { grant_type: 'client_credentials', client_id: CFG.ia.clientId, client_secret: CFG.ia.clientSecret };
      const r = http.post(CFG.ia.tokenUrl, corpo, { tags: { name: 'auth_ia', grupo: 'auth' }, timeout: '30s' });
      if (r.status !== 200) {
        M.authFalhas.add(1, { modo_auth: 'client_credentials' });
        return null;
      }
      tokenIa = r.json('access_token');
      const j = lerJwt(tokenIa);
      expIa = j && j.exp ? j.exp : agora + (r.json('expires_in') || 300);
    }
    h.Authorization = `Bearer ${tokenIa}`;
    return h;
  }
  if (CFG.ia.authValor) h[CFG.ia.authHeader] = CFG.ia.authValor;
  return h;
}

export function setup() {
  if (!CFG.ia.baseUrl) exec.test.abort('Defina IA_BASE_URL em config/ambiente.env (endereço da API da Plataforma de IA em HML).');
  console.log(textoDoPlano(PLANO, ALVO));
  console.log(`Massa: ${MASSA.length} arquivos | modo: ${CFG.ia.modo} | endpoint: ${rotaIa(SYNC ? CFG.ia.syncPath : CFG.ia.asyncPath)}`);
  if (!cabecalhos()) exec.test.abort('Falha ao obter token da Plataforma de IA (IA_AUTH_MODO=client_credentials).');
  return { inicio: new Date().toISOString() };
}

function extrairId(res) {
  let corpo = null;
  try {
    corpo = res.json();
  } catch (e) {
    corpo = null;
  }
  if (corpo && typeof corpo === 'object') {
    const id = acharPrimeiro(corpo, ['id', 'job_id', 'jobId', 'task_id', 'taskId', 'request_id', 'requestId', 'extraction_id', 'extractionId', 'uuid']);
    if (id !== undefined) return String(id);
  }
  const loc = res.headers.Location || res.headers.location;
  if (loc) return String(loc).split('/').filter(Boolean).pop();
  if (!avisouId) {
    avisouId = true;
    console.warn(`[ia] resposta do envio sem identificador. Formato: ${corpo ? descreverFormato(corpo) : res.body && String(res.body).slice(0, 200)}`);
  }
  return null;
}

// pendente | concluido | falhou
function estadoDoJob(res) {
  if (res.status === 202 || res.status === 404 || res.status === 0 || res.status >= 500) return 'pendente';
  if (res.status < 200 || res.status >= 300) return 'falhou';
  let corpo;
  try {
    corpo = res.json();
  } catch (e) {
    return 'pendente';
  }
  const st = String(acharPrimeiro(corpo, ['status', 'state', 'situacao', 'estado']) || '');
  if (/fail|falh|erro|error|cancel/i.test(st)) return 'falhou';
  if (/conclu|complet|done|succe|sucesso|finish|processed|ready|pronto|finaliz/i.test(st)) return 'concluido';
  if (st) return 'pendente';
  return analisarResposta(res, CFG.cin.campoTexto).temTexto ? 'concluido' : 'pendente';
}

function escolher() {
  if (PLANO.sequencial) return AMOSTRA[exec.scenario.iterationInTest % AMOSTRA.length];
  for (let i = 0; i < 20; i++) {
    const it = escolherArquivo(false);
    if (!SYNC || it.bytes <= LIMITE_SYNC) return it;
  }
  return null;
}

export default async function () {
  const fase = faseAtual(PLANO);
  const item = escolher();
  if (!item) return;
  const tags = { fase: fase, categoria: item.categoria, formato: item.formato, origem: item.origem };
  const h = cabecalhos();
  if (!h) return;

  const arq = await lerArquivoComSufixo(item);
  const form = {};
  form[CFG.ia.campoArquivo] = http.file(arq.corpo, nomeDeEnvio(item), item.mime);
  Object.keys(CFG.ia.camposExtras).forEach((k) => {
    form[k] = String(CFG.ia.camposExtras[k]);
  });
  M.bytesEnviados.add(arq.bytes, tags);
  const t0 = Date.now();

  if (SYNC) {
    const res = http.post(rotaIa(CFG.ia.syncPath), form, {
      headers: h,
      timeout: CFG.ia.timeout,
      tags: Object.assign({ name: 'ia_extracao_sync' }, tags),
      responseCallback: http.expectedStatuses({ min: 200, max: 299 }),
    });
    const a = analisarResposta(res, CFG.cin.campoTexto);
    registrarResultado(res, tags, a);
    if (PLANO.sequencial) logSmoke(item, res.status, Date.now() - t0, a, 0);
    return;
  }

  const envio = http.post(rotaIa(CFG.ia.asyncPath), form, {
    headers: h,
    timeout: CFG.ia.timeout,
    tags: Object.assign({ name: 'ia_extracao_envio' }, tags),
    responseCallback: http.expectedStatuses({ min: 200, max: 299 }),
  });
  if (envio.status < 200 || envio.status >= 300) {
    registrarResultado(envio, tags, analisarResposta(envio, CFG.cin.campoTexto));
    if (PLANO.sequencial) logSmoke(item, envio.status, Date.now() - t0, { temTexto: false, campos: 0 }, 0);
    return;
  }
  const id = extrairId(envio);
  if (!id) {
    registrarResultado(envio, tags, { json: true, temTexto: false, tamanhoTexto: 0, campos: 0 }, Date.now() - t0, false);
    return;
  }

  let final = null;
  let estado = 'pendente';
  let consultas = 0;
  while ((Date.now() - t0) / 1000 < CFG.ia.pollTimeoutS) {
    sleep(CFG.ia.pollIntervaloS);
    const r = http.get(rotaIa(CFG.ia.resultadoPath, id), {
      headers: cabecalhos() || h,
      timeout: '60s',
      tags: Object.assign({ name: 'ia_extracao_resultado' }, tags),
      responseCallback: http.expectedStatuses({ min: 200, max: 299 }, 404),
    });
    consultas++;
    estado = estadoDoJob(r);
    if (estado !== 'pendente') {
      final = r;
      break;
    }
  }
  const total = Date.now() - t0;
  M.iaConsultas.add(consultas, tags);

  if (!final) {
    M.iaTimeoutPolling.add(1, tags);
    registrarResultado(envio, tags, { json: true, temTexto: false, tamanhoTexto: 0, campos: 0 }, total, false);
  } else if (estado === 'falhou') {
    M.iaJobFalhou.add(1, tags);
    registrarResultado(final, tags, analisarResposta(final, CFG.cin.campoTexto), total, false);
  } else {
    const a = analisarResposta(final, CFG.cin.campoTexto);
    registrarResultado(final, tags, a, total, true);
    if (PLANO.sequencial) logSmoke(item, final.status, total, a, consultas);
    return;
  }
  if (PLANO.sequencial) logSmoke(item, final ? final.status : envio.status, total, { temTexto: false, campos: 0 }, consultas, estado);
}

function logSmoke(item, status, ms, a, consultas, estado) {
  console.log(
    `[smoke-ia] ${item.origem}/${item.categoria}/${item.formato}: HTTP ${status} em ${(ms / 1000).toFixed(1)} s` +
      (consultas ? ` (${consultas} consultas)` : '') +
      ` | texto: ${a.temTexto ? a.tamanhoTexto + ' caracteres' : 'NÃO'} | aprovado: ${a.aprovado === undefined ? '?' : a.aprovado}` +
      (a.falsos && a.falsos.length ? ` | verificações falsas: ${a.falsos.join(', ')}` : '') +
      (estado && estado !== 'concluido' ? ` | job: ${estado}` : '')
  );
}

export function handleSummary(data) {
  return gerarResumo(data, {
    alvo: ALVO,
    plano: PLANO,
    endpoint: SYNC ? `POST ${CFG.ia.syncPath}` : `POST ${CFG.ia.asyncPath} + GET ${CFG.ia.resultadoPath}`,
    urlAlvo: CFG.ia.baseUrl,
    usuarios: null,
    massa: resumoMassa(),
  });
}
