// =============================================================================
// Jornada pelo NAVEGADOR (k6 browser): o que o cidadão vê na tela ao anexar a certidão.
//   Front-end: {NAVEGADOR_URL} (padrão https://hml.pe.gov.br/app/cin-digital/emissao-cin/)
//
// Baseado no ocr_load_test.js de Samantha Gomes (repositório teste-ocr), integrado à massa, às métricas
// e ao relatório deste projeto. Complementa o teste de carga pela API (cin-ocr-upload.js):
//   - API: gera o volume da janela 08h-12h (milhares de envios) com pouco recurso da máquina;
//   - navegador: poucos usuários reais em paralelo, medindo a mensagem e o tempo que a tela mostra.
//
// Autenticação: cookies de sessão de cada conta, exportados do navegador logo após o login gov.br,
// em config/cookies/conta_001.json, conta_002.json... (formato: lista de cookies, como o k6 browser espera).
//
// Execução recomendada:  node executar.mjs navegador [--contas 2] [--iteracoes 13] [--priming] [--ver]
// =============================================================================
import { browser } from 'k6/browser';
import { check } from 'k6';
import encoding from 'k6/encoding';
import exec from 'k6/execution';
import { Counter } from 'k6/metrics';
import { CFG, PROJETO_DIR, txt, num, bool } from './lib/config.js';
import { MASSA, escolherArquivo, lerArquivoComSufixo, nomeDeEnvio, categoriasDaMassa, resumoMassa, amostraPorCategoria } from './lib/massa.js';
import { M } from './lib/metricas.js';
import { referencias, montarOpcoes } from './lib/cenarios.js';
import { gerarResumo } from './lib/resumo.js';

const ALVO = 'navegador';
const comBarra = (p) => (p.endsWith('/') ? p : p + '/');
const NAV = {
  url: txt('NAVEGADOR_URL', 'https://hml.pe.gov.br/app/cin-digital/emissao-cin/'),
  contas: Math.max(1, num('NAVEGADOR_CONTAS', 1)),
  cookiesDir: comBarra(txt('NAVEGADOR_COOKIES_DIR', `${PROJETO_DIR}config/cookies`).replace(/\\/g, '/')),
  timeoutS: num('NAVEGADOR_TIMEOUT_S', 65), // espera pela mensagem do OCR na tela
  esperaInicialMs: num('NAVEGADOR_ESPERA_INICIAL_MS', 10000), // redirect client-side para /acompanhar/<id>
  priming: bool('NAVEGADOR_PRIMING', false), // só leva a conta até a etapa da certidão, sem upload
};
NAV.vus = num('NAVEGADOR_VUS', 0) || NAV.contas; // 1 navegador por conta (contas não devem ser compartilhadas)

// Envios por navegador: 0 (padrão) = um de cada categoria da massa, como no smoke.
const AMOSTRA = amostraPorCategoria(15);
const ITERACOES = NAV.priming ? 0 : num('NAVEGADOR_ITERACOES', 0) || AMOSTRA.length;

// Cookies de cada conta (lidos no init; nunca impressos).
const SESSOES = [];
for (let i = 1; i <= NAV.contas; i++) {
  const arq = `${NAV.cookiesDir}conta_${String(i).padStart(3, '0')}.json`;
  try {
    SESSOES.push(JSON.parse(open(arq)));
  } catch (e) {
    throw new Error(`Não consegui ler ${arq}. Exporte os cookies da conta logada no gov.br para esse arquivo (README, seção "Teste pelo navegador"). Detalhe: ${e}`);
  }
}

// Plano no mesmo formato dos outros cenários, para o resumo e o relatório executivo.
const TOTAL = NAV.vus * ITERACOES;
const PLANO = {
  nome: NAV.priming ? 'priming' : 'jornada',
  descricao: NAV.priming ? `${NAV.vus} navegador(es) preparando as contas (sem upload)` : `${NAV.vus} navegador(es) em paralelo, ${ITERACOES} envio(s) cada, pela tela`,
  objetivo: 'Medir o que o cidadão vê na tela (mensagem e tempo até o resultado da leitura) com usuários reais em paralelo',
  executor: 'per-vu-iterations',
  sequencial: false,
  fases: [{ nome: 'jornada', inicio_s: 0, fim_s: 0, planejado: TOTAL, alvo_rpm: null }],
  total_planejado: TOTAL,
  duracao_s: 0,
  pico_rpm: 0,
  referencias: referencias(),
  cenarioK6: {
    executor: 'per-vu-iterations',
    vus: NAV.vus,
    iterations: 1, // cada navegador abre uma sessão e faz ITERACOES envios nela
    maxDuration: `${Math.ceil((120 + ITERACOES * (NAV.timeoutS + 20)) / 60)}m`,
    options: { browser: { type: 'chromium' } },
  },
};
const opcoes = montarOpcoes(ALVO, PLANO, categoriasDaMassa());
delete opcoes.userAgent; // só vale para k6/http; o navegador usa o próprio
export const options = opcoes;

const RESULTADO = new Counter('navegador_resultado'); // tag "resultado"

// k6 browser não suporta :has-text(); XPath com contains().
const SELETOR_SUCESSO = '//div[@role="status"][contains(.,"Leitura Concluída")]';
const SELETOR_BAIXA_QUALIDADE = '//div[@role="alert"][contains(.,"qualidade da leitura automática")]';
const SELETOR_FALHA_TOTAL = '//div[@role="alert"][contains(.,"Não foi possível ler sua certidão")]';
const SELETOR_QUALQUER_RESULTADO = `xpath=${SELETOR_SUCESSO} | ${SELETOR_BAIXA_QUALIDADE} | ${SELETOR_FALHA_TOTAL}`;
const CAMPOS_CERTIDAO = ['matricula', 'nome_cartorio', 'livro', 'folha', 'termo'];
const MIME = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

export function setup() {
  console.log(`\nJornada pelo navegador: ${NAV.url}`);
  console.log(`Contas: ${NAV.contas} | navegadores em paralelo: ${NAV.vus} | envios por navegador: ${ITERACOES}${NAV.priming ? ' (preparação, sem upload)' : ''}`);
  console.log(`Massa: ${MASSA.length} arquivos | espera pelo resultado na tela: até ${NAV.timeoutS} s`);
  if (NAV.vus > NAV.contas) console.log('Aviso: mais navegadores do que contas; duas sessões na mesma conta disputam a mesma solicitação.');
  return { inicio: new Date().toISOString() };
}

async function camposPreenchidos(page) {
  let n = 0;
  for (const campo of CAMPOS_CERTIDAO) {
    const v = await page.locator(`input[name="${campo}"]`).inputValue().catch(() => '');
    if (v && v.trim()) n++;
  }
  return n;
}

async function clicarComRetry(page, seletor, tentativas) {
  let ultimo;
  for (let t = 0; t < tentativas; t++) {
    try {
      await page.locator(seletor).first().click({ timeout: 10000 });
      return;
    } catch (e) {
      ultimo = e;
      await page.waitForTimeout(500);
    }
  }
  throw ultimo;
}

async function marcarComRetry(page, seletor, tentativas) {
  let ultimo;
  for (let t = 0; t < tentativas; t++) {
    try {
      // force: o checkbox do MUI tem caixa 0x0 (o visual é um SVG irmão)
      await page.locator(seletor).check({ timeout: 10000, force: true });
      return;
    } catch (e) {
      ultimo = e;
      await page.waitForTimeout(500);
    }
  }
  throw ultimo;
}

// Leva a conta até a etapa da Certidão. Retorna false se só fez a preparação (priming).
async function irParaCertidao(page, vu) {
  await page.goto(NAV.url, { waitUntil: 'networkidle' });
  await page.waitForTimeout(NAV.esperaInicialMs);
  const url = page.url();

  if (url.includes('/require-login')) {
    M.authFalhas.add(1);
    throw new Error('caiu na tela de login: os cookies não autenticaram ou a sessão expirou (exporte os cookies de novo)');
  }
  if (NAV.priming && (url.includes('/acompanhar/') || /\/emissao-cin\/\d+/.test(url))) {
    console.log(`[navegador ${vu}] conta já preparada.`);
    return false;
  }

  if (url.includes('/acompanhar/')) {
    // Solicitação com rascunho ou já agendada. "Cancelar agendamento" abre um confirm() nativo;
    // o k6 browser não trata page.on('dialog'), então o confirm é sobrescrito antes do clique.
    await page.evaluate(() => {
      window.confirm = () => true;
      window.alert = () => {};
    });
    let avancou = false;
    try {
      await page.locator('xpath=//button[contains(.,"Cancelar agendamento e escolher outro horário")]').click({ timeout: 5000 });
      avancou = true;
    } catch (e) {
      /* sem agendamento: segue para "Editar solicitação" */
    }
    if (!avancou) await page.locator('xpath=//button[contains(.,"Editar solicitação")]').click();
    await page.waitForTimeout(1500);
    // Reabre no Resumo com as seções recolhidas: expande "Certidão" (2ª ocorrência; a 1ª é a barra de progresso)
    await page.locator('xpath=//*[normalize-space(text())="Certidão"]').nth(1).click();
    await page.waitForTimeout(500);
    await page.locator('xpath=//button[contains(.,"Editar")]').nth(1).click();
    await page.waitForTimeout(1000);
  } else if (/\/emissao-cin\/\d+/.test(url)) {
    console.log(`[navegador ${vu}] solicitação em andamento; assumindo a etapa da Certidão.`);
  } else {
    // Conta sem solicitação: Etapa 1 do zero (nome e CPF vêm do gov.br, desabilitados). Dados fictícios.
    const d = {
      dataNascimento: '01/01/1995',
      email: `teste.carga.ocr+${vu}-${Date.now()}@example.com`,
      telefone: '81900000000',
      cep: '50010000',
      logradouro: 'Rua Teste de Carga',
      numero: '100',
      bairro: 'Centro',
      cidade: 'Recife',
    };
    await page.locator('#data_nascimento input').fill(d.dataNascimento);
    await page.locator('input[name="email"]').fill(d.email);
    await page.locator('xpath=//label[contains(.,"Telefone")]/following::input[1]').fill(d.telefone);
    await page.locator('xpath=//label[normalize-space()="CEP *"]/following::input[1]').fill(d.cep);
    await page.locator('input[name="logradouro"]').fill(d.logradouro);
    await page.locator('xpath=//label[normalize-space()="Número *"]/following::input[1]').fill(d.numero);
    await page.locator('input[name="bairro"]').fill(d.bairro);
    await page.locator('input[name="cidade"]').fill(d.cidade);
    // cliques logo após preencher ficam instáveis (animação ainda assentando): retry
    await clicarComRetry(page, '#estado', 3);
    await page.waitForTimeout(300);
    await clicarComRetry(page, 'xpath=//li[contains(.,"Pernambuco")]', 3);
    await marcarComRetry(page, 'xpath=//span[starts-with(normalize-space(),"Li e aceito")]/preceding::input[@type="checkbox"][1]', 3);
    await clicarComRetry(page, 'xpath=//button[@type="submit"][contains(.,"Próxima etapa")]', 3);
    await page.waitForTimeout(1500);
    if (NAV.priming) {
      console.log(`[navegador ${vu}] preparação concluída (Etapa 1 enviada).`);
      return false;
    }
  }
  return !NAV.priming;
}

async function enviarCertidao(page, vu, i) {
  const item = ITERACOES === AMOSTRA.length && !__ENV.NAVEGADOR_ITERACOES ? AMOSTRA[(i + vu - 1) % AMOSTRA.length] : escolherArquivo(false);
  const tags = { fase: 'jornada', categoria: item.categoria, formato: item.formato, origem: item.origem };
  const arq = await lerArquivoComSufixo(item); // bytes únicos: a duplicidade é checada por hash (A22)
  const nome = nomeDeEnvio(item);
  const mime = MIME[item.formato] || 'application/octet-stream';

  const remover = page.locator('button[aria-label^="Remover "]');
  if (await remover.count()) {
    await remover.first().click();
    await page.waitForTimeout(300);
  }

  // k6 browser 2.4: setInputFiles() não aplica o mimeType ao File. Corrige no evento 'change' (fase de captura).
  await page.evaluate((tipo) => {
    const input = document.querySelector('input[type="file"]');
    const handler = (ev) => {
      input.removeEventListener('change', handler, true);
      ev.stopImmediatePropagation();
      ev.preventDefault();
      const antigo = input.files[0];
      const corrigido = new File([antigo], antigo.name, { type: tipo, lastModified: antigo.lastModified });
      const dt = new DataTransfer();
      dt.items.add(corrigido);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };
    input.addEventListener('change', handler, true);
  }, mime);

  const t0 = Date.now();
  await page.setInputFiles('input[type="file"]', [{ name: nome, mimeType: mime, buffer: encoding.b64encode(arq.corpo) }]);
  M.bytesEnviados.add(arq.bytes, tags);

  let resultado = 'sem_resultado';
  let mensagem = '';
  try {
    const r = page.locator(SELETOR_QUALQUER_RESULTADO).first();
    await r.waitFor({ state: 'visible', timeout: NAV.timeoutS * 1000 });
    mensagem = (await r.innerText()).replace(/\s+/g, ' ').slice(0, 120);
    if (/Leitura Conclu/i.test(mensagem)) resultado = 'concluida';
    else if (/qualidade da leitura/i.test(mensagem)) resultado = 'baixa_qualidade';
    else resultado = 'nao_leu';
  } catch (e) {
    /* nenhuma mensagem dentro do tempo: conta como sem resposta */
  }
  const ms = Date.now() - t0;
  const campos = resultado === 'sem_resultado' ? 0 : await camposPreenchidos(page);

  // Mesmas métricas do teste pela API, para o relatório comparar os caminhos.
  RESULTADO.add(1, Object.assign({ resultado }, tags));
  if (resultado === 'sem_resultado') {
    M.erroConexao.add(1, tags);
    M.uploadOk.add(false, tags);
  } else {
    M.uploadOk.add(true, tags);
    M.tempoTotal.add(ms, tags);
    const naoLeu = resultado === 'nao_leu';
    M.semTexto.add(naoLeu, tags); // "Não foi possível ler sua certidão" = A17 visto pelo cidadão
    if (naoLeu) M.duracaoSemTexto.add(ms, tags);
    else {
      M.duracaoComTexto.add(ms, tags);
      M.naoAprovado.add(resultado === 'baixa_qualidade', tags);
      M.semCampos.add(campos === 0, tags);
      M.camposPreenchidos.add(campos, tags);
    }
  }
  check(null, {
    'tela mostrou o resultado da leitura': () => resultado !== 'sem_resultado',
    'certidão lida (sem "Não foi possível ler")': () => resultado === 'concluida' || resultado === 'baixa_qualidade',
  }, tags);
  console.log(`[navegador ${vu} envio ${i + 1}/${ITERACOES}] ${item.origem}/${item.categoria}/${item.formato}: ${resultado} em ${(ms / 1000).toFixed(1)} s | campos: ${campos}/${CAMPOS_CERTIDAO.length}${mensagem ? ` | tela: "${mensagem}"` : ''}`);
}

export default async function () {
  const vu = exec.vu.idInTest;
  const sessao = SESSOES[(vu - 1) % SESSOES.length];
  const context = await browser.newContext();
  await context.addCookies(sessao);
  const page = await context.newPage();
  try {
    if (!(await irParaCertidao(page, vu))) return;
    for (let i = 0; i < ITERACOES; i++) {
      await enviarCertidao(page, vu, i);
      await page.waitForTimeout(1000);
    }
  } catch (err) {
    console.error(`[navegador ${vu}] ERRO: ${err}`);
    check(null, { 'jornada sem erro': () => false });
    // A captura pode mostrar nome e CPF da conta (vêm do gov.br): fica só na pasta da execução, fora do git.
    try {
      const pasta = CFG.saida.dir ? comBarra(CFG.saida.dir) : `${PROJETO_DIR}relatorios/`;
      await page.screenshot({ path: `${pasta}erro_navegador_${vu}.png`, fullPage: true });
      console.error(`[navegador ${vu}] captura da tela salva em ${pasta}erro_navegador_${vu}.png`);
    } catch (e2) {
      /* sem captura */
    }
  } finally {
    await page.close();
    await context.close();
  }
}

export function handleSummary(data) {
  return gerarResumo(data, {
    alvo: ALVO,
    plano: PLANO,
    endpoint: `navegador: ${NAV.url}`,
    urlAlvo: NAV.url,
    usuarios: NAV.contas,
    massa: resumoMassa(),
  });
}
