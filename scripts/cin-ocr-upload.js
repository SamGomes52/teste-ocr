// =============================================================================
// Teste de carga: upload de certidão com OCR no CIN Digital
//   POST {CIN_BASE_URL}{CIN_PREFIXO}/solicitacoes/{id}/documentos-certidao  (multipart/form-data)
//
// Execução recomendada:  node executar.mjs <cenario>     (smoke, media, pico, spike, janela, estresse)
// Execução direta:       k6 run -e CENARIO=pico scripts/cin-ocr-upload.js
// =============================================================================
import http from 'k6/http';
import exec from 'k6/execution';
import { CFG, rotaCin } from './lib/config.js';
import { obterToken, invalidarToken } from './lib/auth.js';
import { USUARIOS, escolherUsuario } from './lib/usuarios.js';
import { MASSA, escolherArquivo, lerArquivoComSufixo, nomeDeEnvio, categoriasDaMassa, resumoMassa, amostraPorCategoria } from './lib/massa.js';
import { analisarResposta } from './lib/ocr.js';
import { M, registrarResultado } from './lib/metricas.js';
import { planoDoCenario, montarOpcoes, faseAtual, textoDoPlano } from './lib/cenarios.js';
import { gerarResumo } from './lib/resumo.js';

const ALVO = 'cin';
const PLANO = planoDoCenario(CFG.cenario);

// Smoke: um arquivo de cada categoria da massa, em sequência.
const AMOSTRA = PLANO.sequencial ? amostraPorCategoria(15) : null;
if (PLANO.sequencial) {
  const it = CFG.carga.smokeIteracoes > 0 ? CFG.carga.smokeIteracoes : AMOSTRA.length;
  PLANO.cenarioK6.iterations = it;
  PLANO.total_planejado = it;
  PLANO.fases[0].planejado = it;
}

export const options = montarOpcoes(ALVO, PLANO, categoriasDaMassa());

export function setup() {
  console.log(textoDoPlano(PLANO, ALVO));
  console.log(`Massa: ${MASSA.length} arquivos | usuários de teste: ${USUARIOS.length} | autenticação: ${CFG.auth.modo}`);
  console.log(`Endpoint: POST ${rotaCin(CFG.cin.uploadPath, '{id}')}`);
  const t = obterToken(USUARIOS[0]);
  if (!t) exec.test.abort('Não foi possível obter o token do primeiro usuário. Rode: node executar.mjs preflight');
  return { inicio: new Date().toISOString() };
}

function enviar(url, token, item, arq, tags) {
  const form = {};
  form[CFG.cin.campoArquivo] = http.file(arq.corpo, nomeDeEnvio(item), item.mime);
  if (CFG.cin.campoTipo) form[CFG.cin.campoTipo] = item.tipo_certidao;
  Object.keys(CFG.cin.camposExtras).forEach((k) => {
    form[k] = String(CFG.cin.camposExtras[k]);
  });
  return http.post(url, form, {
    headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
    timeout: CFG.cin.timeout,
    tags: Object.assign({ name: 'upload_certidao' }, tags),
    responseCallback: http.expectedStatuses({ min: 200, max: 299 }),
  });
}

export default async function () {
  const usuario = escolherUsuario();
  const fase = faseAtual(PLANO);
  const item = PLANO.sequencial ? AMOSTRA[exec.scenario.iterationInTest % AMOSTRA.length] : escolherArquivo(false);
  const tags = { fase: fase, categoria: item.categoria, formato: item.formato, origem: item.origem };

  let token = obterToken(usuario);
  if (!token) return; // contabilizado em auth_falhas

  const arq = await lerArquivoComSufixo(item);
  const url = rotaCin(CFG.cin.uploadPath, usuario.solicitacao_id);

  if (CFG.jornada) {
    // Leitura que o front-end faz antes do envio (não entra nas métricas de upload).
    http.get(rotaCin(CFG.cin.resumoPath, usuario.solicitacao_id), {
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
      tags: { name: 'resumo', fase: fase },
      timeout: '60s',
    });
  }

  let res = enviar(url, token, item, arq, tags);
  if (res.status === 401) {
    M.retry401.add(1, tags);
    invalidarToken(usuario.alias);
    token = obterToken(usuario, true);
    if (token) res = enviar(url, token, item, arq, tags);
  }
  M.bytesEnviados.add(arq.bytes, tags);
  const a = analisarResposta(res, CFG.cin.campoTexto);
  registrarResultado(res, tags, a);

  if (PLANO.sequencial) {
    console.log(
      `[smoke] ${item.origem}/${item.categoria}/${item.formato} (${(item.bytes / 1048576).toFixed(2)} MB): HTTP ${res.status} em ${(res.timings.duration / 1000).toFixed(1)} s` +
        ` | texto: ${a.temTexto ? a.tamanhoTexto + ' caracteres' : 'NÃO'}` +
        ` | aprovado: ${a.aprovado === undefined ? '?' : a.aprovado} | campos: ${a.campos}/7` +
        (a.falsos && a.falsos.length ? ` | verificações falsas: ${a.falsos.join(', ')}` : '') +
        (res.status === 0 ? ` | erro: ${res.error}` : '')
    );
  }
}

export function handleSummary(data) {
  return gerarResumo(data, {
    alvo: ALVO,
    plano: PLANO,
    endpoint: `POST ${CFG.cin.prefixo}${CFG.cin.uploadPath}`,
    urlAlvo: CFG.cin.baseUrl,
    usuarios: USUARIOS.length,
    massa: resumoMassa(),
  });
}
