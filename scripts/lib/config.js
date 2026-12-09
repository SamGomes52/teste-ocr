// =============================================================================
// Configuração central dos testes de carga (CIN Digital / OCR de certidões).
// Todos os valores vêm de variáveis de ambiente. O executor `node executar.mjs`
// carrega config/ambiente.env automaticamente; rodando o k6 direto, use -e CHAVE=valor.
// =============================================================================

export function urlParaCaminho(u) {
  let s = decodeURIComponent(String(u));
  if (/^file:\/\/\/[A-Za-z]:/.test(s)) s = s.slice(8); // file:///C:/... -> C:/...
  else if (s.startsWith('file://')) s = s.slice(7); // file:///home -> /home
  return s.replace(/\\/g, '/');
}

function comBarra(d) {
  const s = String(d).replace(/\\/g, '/');
  return s.endsWith('/') ? s : s + '/';
}

export function txt(nome, padrao = '') {
  const v = __ENV[nome];
  return v === undefined || v === null || String(v).trim() === '' ? padrao : String(v).trim();
}

export function num(nome, padrao) {
  const v = parseFloat(txt(nome, '').replace(',', '.'));
  return Number.isFinite(v) ? v : padrao;
}

export function bool(nome, padrao = false) {
  const v = txt(nome, '').toLowerCase();
  if (!v) return padrao;
  return ['1', 'true', 'sim', 's', 'yes', 'y', 'on'].indexOf(v) >= 0;
}

export function lista(nome, padrao = '') {
  return txt(nome, padrao)
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

// "90s", "5m", "1h30m", "500ms", "45" (segundos) -> segundos
export function segundos(dur, padrao = 0) {
  if (dur === undefined || dur === null || String(dur).trim() === '') return padrao;
  const s = String(dur).trim();
  if (/^\d+(\.\d+)?$/.test(s)) return parseFloat(s);
  let total = 0;
  const re = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let m;
  let achou = false;
  while ((m = re.exec(s)) !== null) {
    achou = true;
    const v = parseFloat(m[1]);
    total += m[2] === 'h' ? v * 3600 : m[2] === 'm' ? v * 60 : m[2] === 's' ? v : v / 1000;
  }
  return achou ? total : padrao;
}

function jsonOuVazio(nome) {
  const t = txt(nome, '');
  if (!t) return {};
  try {
    const o = JSON.parse(t);
    return o && typeof o === 'object' ? o : {};
  } catch (e) {
    throw new Error(`${nome} não é um JSON válido: ${t}`);
  }
}

const RAIZ_PADRAO = comBarra(urlParaCaminho(import.meta.resolve('../../')));
export const PROJETO_DIR = comBarra(txt('PROJETO_DIR', RAIZ_PADRAO));

export const CFG = {
  cenario: txt('CENARIO', 'smoke').toLowerCase(),
  alvo: txt('ALVO', 'cin').toLowerCase(),
  jornada: bool('JORNADA', false), // 1 = antes do upload faz GET /resumo, como o front-end

  cin: {
    baseUrl: txt('CIN_BASE_URL', 'https://hml.cin-digital-solicitacao.ati.pe.gov.br/backend').replace(/\/$/, ''),
    prefixo: txt('CIN_PREFIXO', '/portal').replace(/\/$/, ''),
    uploadPath: txt('CIN_UPLOAD_PATH', '/solicitacoes/{id}/documentos-certidao'),
    resumoPath: txt('CIN_RESUMO_PATH', '/solicitacoes/{id}/resumo'),
    campoArquivo: txt('CIN_CAMPO_ARQUIVO', 'arquivo'),
    campoTipo: txt('CIN_CAMPO_TIPO', 'tipo_certidao'),
    camposExtras: jsonOuVazio('CIN_CAMPOS_EXTRAS'),
    timeout: txt('CIN_TIMEOUT', '180s'),
    campoTexto: txt('OCR_CAMPO_TEXTO', ''), // vazio = detecção automática
  },

  auth: {
    modo: txt('AUTH_MODO', 'broker').toLowerCase(), // broker | refresh | token
    brokerUrl: txt('BROKER_URL', 'http://127.0.0.1:8787').replace(/\/$/, ''),
    tokenUrl: txt('SSO_TOKEN_URL', ''),
    clientId: txt('SSO_CLIENT_ID', ''),
    clientSecret: txt('SSO_CLIENT_SECRET', ''),
    margemS: num('AUTH_MARGEM_S', 45), // renova quando faltar menos que isso para expirar
  },

  usuariosArquivo: txt('USUARIOS_ARQUIVO', PROJETO_DIR + 'config/usuarios.json'),
  usuariosAtivos: lista('USUARIOS_ATIVOS', ''), // aliases separados por vírgula (vazio = todos)

  massa: {
    dir: comBarra(txt('MASSA_DIR', PROJETO_DIR + 'massa/')),
    manifest: txt('MASSA_MANIFEST', ''), // vazio = <MASSA_DIR>/manifest.json
    origem: txt('MASSA_ORIGEM', 'todas').toLowerCase(), // todas | real | sintetica
    proporcaoSinteticas: num('MASSA_PROPORCAO_SINTETICAS', -1), // 0..1; -1 = usa os pesos do manifesto
    filtroCategoria: txt('MASSA_FILTRO_CATEGORIA', ''), // regex
    maxMb: num('MASSA_MAX_MB', 0), // 0 = sem limite
    anonimizarNome: bool('MASSA_ANONIMIZAR_NOME', true),
  },

  carga: {
    total: num('PICO_TOTAL_REQUISICOES', 8000),
    horas: num('PICO_JANELA_HORAS', 4),
    horaInicio: num('PICO_HORA_INICIO', 8),
    distribuicao: lista('PICO_DISTRIBUICAO', '0.20,0.30,0.30,0.20').map((x) => parseFloat(x)),
    fatorRajada: num('PICO_FATOR_RAJADA', 2),
    rajadaDuracaoS: segundos(txt('PICO_RAJADA_DURACAO', '10m'), 600),
    sustentacaoS: segundos(txt('DURACAO_SUSTENTACAO', '30m'), 1800),
    horaS: segundos(txt('DURACAO_HORA', '60m'), 3600),
    spikeRpm: num('SPIKE_RPM', 180),
    spikeDuracaoS: segundos(txt('SPIKE_DURACAO', '5m'), 300),
    estresseDegraus: lista('ESTRESSE_DEGRAUS_RPM', '30,60,90,120,180,240,300,420,600').map((x) => parseFloat(x)),
    estresseDegrauS: segundos(txt('ESTRESSE_DEGRAU', '5m'), 300),
    estresseAbortarAbaixo: num('ESTRESSE_ABORTAR_SUCESSO_ABAIXO', 0.5),
    constanteRpm: num('TAXA_RPM', 30),
    constanteS: segundos(txt('DURACAO', '10m'), 600),
    smokeIteracoes: num('SMOKE_ITERACOES', 0), // 0 = um envio por categoria da massa (máx. 15)
    latenciaEstimadaS: num('LATENCIA_ESTIMADA_S', 30),
    maxVus: num('MAX_VUS', 400),
    gracefulStop: txt('GRACEFUL_STOP', '3m'),
  },

  slo: {
    p95Ms: num('SLO_P95_MS', 30000),
    p99Ms: num('SLO_P99_MS', 60000),
    erroMax: num('SLO_ERRO_MAX', 0.01),
    semTextoMax: num('SLO_SEM_TEXTO_MAX', 0.05),
    checksMin: num('SLO_CHECKS_MIN', 0.95),
  },

  ia: {
    baseUrl: txt('IA_BASE_URL', '').replace(/\/$/, ''),
    modo: txt('IA_MODO', 'async').toLowerCase(), // async | sync
    syncPath: txt('IA_SYNC_PATH', '/v1/ai-platform/extraction/sync'),
    asyncPath: txt('IA_ASYNC_PATH', '/v1/ai-platform/extraction/async'),
    resultadoPath: txt('IA_RESULTADO_PATH', '/v1/ai-platform/extraction/results/{id}'),
    campoArquivo: txt('IA_CAMPO_ARQUIVO', 'file'),
    camposExtras: jsonOuVazio('IA_CAMPOS_EXTRAS'),
    authModo: txt('IA_AUTH_MODO', 'header').toLowerCase(), // header | client_credentials | nenhum
    authHeader: txt('IA_AUTH_HEADER', 'Authorization'),
    authValor: txt('IA_AUTH_VALOR', ''),
    tokenUrl: txt('IA_TOKEN_URL', ''),
    clientId: txt('IA_CLIENT_ID', ''),
    clientSecret: txt('IA_CLIENT_SECRET', ''),
    pollIntervaloS: num('IA_POLL_INTERVALO_S', 2),
    pollTimeoutS: num('IA_POLL_TIMEOUT_S', 180),
    timeout: txt('IA_TIMEOUT', '120s'),
    limiteSyncMb: num('IA_LIMITE_SYNC_MB', 20),
  },

  saida: {
    dir: txt('RESULTADOS_DIR', ''), // definido pelo executor; vazio = relatorios/manual_<cenario>_<data>
  },
};

export function rotaCin(caminho, id) {
  return CFG.cin.baseUrl + CFG.cin.prefixo + String(caminho).replace(/\{[^}]+\}/, String(id));
}

export function rotaIa(caminho, id) {
  return CFG.ia.baseUrl + String(caminho).replace(/\{[^}]+\}/, String(id || ''));
}

// Configuração "limpa" (sem segredos) para registrar no resumo da execução.
export function configPublica() {
  return {
    cenario: CFG.cenario,
    alvo: CFG.alvo,
    jornada: CFG.jornada,
    cin: {
      base_url: CFG.cin.baseUrl,
      prefixo: CFG.cin.prefixo,
      upload_path: CFG.cin.uploadPath,
      campo_arquivo: CFG.cin.campoArquivo,
      campo_tipo: CFG.cin.campoTipo,
      timeout: CFG.cin.timeout,
    },
    auth: { modo: CFG.auth.modo, sso_token_url: CFG.auth.tokenUrl, client_id: CFG.auth.clientId },
    massa: {
      origem: CFG.massa.origem,
      proporcao_sinteticas: CFG.massa.proporcaoSinteticas,
      filtro_categoria: CFG.massa.filtroCategoria,
      max_mb: CFG.massa.maxMb,
      anonimizar_nome: CFG.massa.anonimizarNome,
    },
    carga: CFG.carga,
    slo: CFG.slo,
    ia: CFG.ia.baseUrl
      ? { base_url: CFG.ia.baseUrl, modo: CFG.ia.modo, auth_modo: CFG.ia.authModo, poll_intervalo_s: CFG.ia.pollIntervaloS }
      : null,
  };
}
