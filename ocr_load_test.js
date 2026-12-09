import { browser } from 'k6/browser';
import { check, sleep } from 'k6';
import encoding from 'k6/encoding';

const BASE_URL = __ENV.BASE_URL || 'https://hml.pe.gov.br/app/cin-digital/emissao-cin/';
const NUM_CONTAS = Number(__ENV.NUM_CONTAS || '2');
const COOKIES_DIR = __ENV.COOKIES_DIR || './cookies';

const sessions = [];
for (let i = 1; i <= NUM_CONTAS; i++) {
  const arquivo = `${COOKIES_DIR}/conta_${String(i).padStart(3, '0')}.json`;
  try {
    sessions.push(JSON.parse(open(arquivo)));
  } catch (e) {
    throw new Error(`Não consegui ler ${arquivo}: ${e}`);
  }
}

// CALIBRAR_SUCESSO=1 restringe a rotação só a arquivos de boa qualidade,
// pra medir o tempo de ciclo de um upload bem-sucedido isoladamente.
const CALIBRAR_SUCESSO = __ENV.CALIBRAR_SUCESSO === '1';
const ARQUIVOS_CERTIDAO_PATHS = CALIBRAR_SUCESSO
  ? [
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\1000169463.pdf',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\1000169464.pdf',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\02_Samuel.pdf',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\05_certidao_de_nascimento_fernanda.pdf',
    ]
  : [
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\arquivos_gerados_teste\\CERTIDAO_NASCIMENTO_BAIXA_QUALIDADE_FAKE.jpg',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\arquivos_gerados_teste\\CERTIDAO_NASCIMENTO_ILEGIVEL_FAKE.jpg',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\1000169463.pdf',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\1000169464.pdf',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\02_Samuel.pdf',
      'C:\\Users\\user\\Documents\\ATI-PE\\IITB\\certidões\\05_certidao_de_nascimento_fernanda.pdf',
    ];

function mimeTypeFor(caminho) {
  const nome = caminho.toLowerCase();
  if (nome.endsWith('.pdf')) return 'application/pdf';
  if (nome.endsWith('.png')) return 'image/png';
  if (nome.endsWith('.jpg') || nome.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

// Binário cru (não codificado ainda) — cada upload gera seu próprio
// sufixo único em runtime, pra não bater no 409 DOCUMENTO_DUPLICADO
// (checagem de duplicidade é por hash exato de conteúdo).
const ARQUIVOS_CERTIDAO = ARQUIVOS_CERTIDAO_PATHS.map((caminho) => ({
  name: caminho.split('\\').pop(),
  mimeType: mimeTypeFor(caminho),
  binario: open(caminho, 'b'),
}));

function bytesDeTexto(s) {
  const arr = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) arr[i] = s.charCodeAt(i) & 0xff;
  return arr;
}

function arquivoComSufixoUnico(base, sufixoTexto) {
  const sufixo = bytesDeTexto(sufixoTexto);
  const original = new Uint8Array(base.binario);
  const combinado = new Uint8Array(original.length + sufixo.length);
  combinado.set(original, 0);
  combinado.set(sufixo, original.length);
  return { name: base.name, mimeType: base.mimeType, buffer: encoding.b64encode(combinado.buffer) };
}

const ITERACOES_POR_VU = Number(__ENV.ITERACOES_POR_VU || '1');

// PRIMING=1: só leva a conta até sair da Etapa 1 e para (sem upload),
// pra "aquecer" as contas antes do teste de carga valendo.
const PRIMING = __ENV.PRIMING === '1';
const VUS = Number(__ENV.VUS || '2');

export const options = {
  scenarios: {
    smoke_ocr_upload: {
      executor: 'shared-iterations',
      vus: VUS,
      iterations: VUS,
      maxDuration: '15m',
      options: { browser: { type: 'chromium' } },
    },
  },
  thresholds: { checks: ['rate>0.0'] },
};

// k6 browser não suporta :has-text(), por isso XPath com contains().
const SELETOR_SUCESSO = '//div[@role="status"][contains(.,"Leitura Concluída")]';
const SELETOR_BAIXA_QUALIDADE = '//div[@role="alert"][contains(.,"qualidade da leitura automática")]';
const SELETOR_FALHA_TOTAL = '//div[@role="alert"][contains(.,"Não foi possível ler sua certidão")]';
const SELETOR_QUALQUER_RESULTADO = `xpath=${SELETOR_SUCESSO} | ${SELETOR_BAIXA_QUALIDADE} | ${SELETOR_FALHA_TOTAL}`;

// Campos estruturados da Certidão, usados só pra registrar se vieram
// preenchidos, independente da mensagem 
const CAMPOS_CERTIDAO = ['matricula', 'nome_cartorio', 'livro', 'folha', 'termo'];

async function algumCampoPreenchido(page) {
  for (const campo of CAMPOS_CERTIDAO) {
    const valor = await page.locator(`input[name="${campo}"]`).inputValue().catch(() => '');
    if (valor && valor.trim()) return true;
  }
  return false;
}

export default async function () {
  const sessao = sessions[(__VU - 1) % sessions.length];
  const context = await browser.newContext();
  await context.addCookies(sessao);
  const page = await context.newPage();

  try {
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    // Redirect client-side pra /acompanhar/<id> pode acontecer após o load.
    await page.waitForTimeout(10000);
    const url = page.url();

    if (url.includes('/require-login')) {
      throw new Error('Caiu na tela de login — cookies não autenticaram ou sessão expirou.');
    }

    if (PRIMING && (url.includes('/acompanhar/') || /\/emissao-cin\/\d+/.test(url))) {
      console.log(`[VU ${__VU}] já estava primed, nada a fazer.`);
      return;
    }

    if (url.includes('/acompanhar/')) {
      // Solicitação com rascunho ou já agendada. "Cancelar agendamento"
      // abre um confirm() nativo; k6 browser não suporta page.on('dialog'),
      // por isso sobrescrevemos window.confirm antes de clicar.
      await page.evaluate(() => {
        window.confirm = () => true;
        window.alert = () => {};
      });

      const btnCancelar = page.locator(
        'xpath=//button[contains(.,"Cancelar agendamento e escolher outro horário")]'
      );
      let avancou = false;
      try {
        await btnCancelar.click({ timeout: 5000 });
        avancou = true;
      } catch (e) {}
      if (!avancou) {
        await page.locator('xpath=//button[contains(.,"Editar solicitação")]').click();
      }
      await page.waitForTimeout(1500);

      // Reabre no Resumo com as seções recolhidas; expandir "Certidão"
      // (2ª ocorrência: a 1ª é o rótulo da barra de progresso) antes do
      // botão "Editar" dela ficar clicável.
      await page.locator('xpath=//*[normalize-space(text())="Certidão"]').nth(1).click();
      await page.waitForTimeout(500);
      await page.locator('xpath=//button[contains(.,"Editar")]').nth(1).click();
      await page.waitForTimeout(1000);
    } else if (/\/emissao-cin\/\d+/.test(url)) {
      // Rascunho já passou da Etapa 1 — reabre direto na 1ª etapa
      // incompleta, que pra uma conta primed é a Certidão.
      console.log(`[VU ${__VU}] solicitação em andamento, assumindo que já está na Certidão.`);
    } else {
      // Conta sem solicitação: Etapa 1 do zero. Nome/CPF vêm do gov.br e
      // ficam disabled.
      const dados = {
        dataNascimento: '01/01/1995',
        email: `teste.carga.ocr+${__VU}-${Date.now()}@example.com`,
        telefone: '81900000000',
        cep: '50010000',
        logradouro: 'Rua Teste de Carga',
        numero: '100',
        bairro: 'Centro',
        cidade: 'Recife',
      };

      await page.locator('#data_nascimento input').fill(dados.dataNascimento);
      await page.locator('input[name="email"]').fill(dados.email);
      await page.locator('xpath=//label[contains(.,"Telefone")]/following::input[1]').fill(dados.telefone);
      await page.locator('xpath=//label[normalize-space()="CEP *"]/following::input[1]').fill(dados.cep);
      await page.locator('input[name="logradouro"]').fill(dados.logradouro);
      await page.locator('xpath=//label[normalize-space()="Número *"]/following::input[1]').fill(dados.numero);
      await page.locator('input[name="bairro"]').fill(dados.bairro);
      await page.locator('input[name="cidade"]').fill(dados.cidade);

      // Retry: cliques logo após preencher os campos acima ficam flaky
      // (overlay/animação ainda assentando).
      await clicarComRetry(page, '#estado', 3);
      await page.waitForTimeout(300);
      await clicarComRetry(page, 'xpath=//li[contains(.,"Pernambuco")]', 3);

      const SELETOR_ACEITE =
        'xpath=//span[starts-with(normalize-space(),"Li e aceito")]/preceding::input[@type="checkbox"][1]';
      await marcarComRetry(page, SELETOR_ACEITE, 3);

      await clicarComRetry(page, 'xpath=//button[@type="submit"][contains(.,"Próxima etapa")]', 3);
      await page.waitForTimeout(1500);

      if (PRIMING) {
        console.log(`[VU ${__VU}] priming concluído (Etapa 1 enviada com sucesso).`);
        return;
      }
    }

    // --- Etapa 2: Certidão — loop de remover + enviar ---
    for (let i = 0; i < ITERACOES_POR_VU; i++) {
      const base = ARQUIVOS_CERTIDAO[i % ARQUIVOS_CERTIDAO.length];
      const arquivo = arquivoComSufixoUnico(base, `-${__VU}-${i}-${Date.now()}`);

      const btnRemover = page.locator('button[aria-label^="Remover "]');
      if (await btnRemover.count()) {
        await btnRemover.first().click();
        await page.waitForTimeout(300);
      }

      // Bug do k6 browser (v2.4.0): setInputFiles() não aplica o mimeType
      // ao File resultante. Corrige interceptando o 'change' nativo na
      // fase de captura e reconstruindo o File com o type certo.
      await page.evaluate((mimeType) => {
        const input = document.querySelector('input[type="file"]');
        const handler = (ev) => {
          input.removeEventListener('change', handler, true);
          ev.stopImmediatePropagation();
          ev.preventDefault();
          const antigo = input.files[0];
          const corrigido = new File([antigo], antigo.name, { type: mimeType, lastModified: antigo.lastModified });
          const dt = new DataTransfer();
          dt.items.add(corrigido);
          input.files = dt.files;
          input.dispatchEvent(new Event('change', { bubbles: true }));
        };
        input.addEventListener('change', handler, true);
      }, arquivo.mimeType);

      const t0 = Date.now();
      await page.setInputFiles('input[type="file"]', [arquivo]);

      const resultado = page.locator(SELETOR_QUALQUER_RESULTADO).first();
      await resultado.waitFor({ state: 'visible', timeout: 65000 });
      const tempoRespostaMs = Date.now() - t0;
      const textoResultado = (await resultado.innerText()).slice(0, 120);
      const camposPreenchidos = await algumCampoPreenchido(page);

      check(null, { [`iter ${i}: resposta do OCR apareceu (arquivo=${arquivo.name})`]: () => true });

      console.log(
        `[VU ${__VU} iter ${i}] arquivo=${arquivo.name} tempoResposta=${tempoRespostaMs}ms ` +
          `camposPreenchidos=${camposPreenchidos} resultado="${textoResultado}"`
      );

      sleep(1);
    }
  } catch (err) {
    console.error(`[VU ${__VU}] ERRO: ${err}`);
    try {
      await page.screenshot({ path: 'debug_erro.png', fullPage: true });
      console.error(`[VU ${__VU}] screenshot salvo em debug_erro.png, url=${page.url()}`);
    } catch (e2) {
      console.error(`[VU ${__VU}] falha ao tirar screenshot: ${e2}`);
    }
    check(null, { 'execução sem erro': () => false });
  } finally {
    await page.close();
  }
}

async function clicarComRetry(page, seletor, tentativas) {
  let ultimoErro;
  for (let t = 0; t < tentativas; t++) {
    try {
      await page.locator(seletor).first().click({ timeout: 10000 });
      return;
    } catch (e) {
      ultimoErro = e;
      await page.waitForTimeout(500);
    }
  }
  throw ultimoErro;
}

async function marcarComRetry(page, seletor, tentativas) {
  let ultimoErro;
  for (let t = 0; t < tentativas; t++) {
    try {
      // force:true: o <input type="checkbox"> do MUI tem bounding box 0x0
      // (visual desenhado por um SVG irmão), Playwright recusa sem forçar.
      await page.locator(seletor).check({ timeout: 10000, force: true });
      return;
    } catch (e) {
      ultimoErro = e;
      await page.waitForTimeout(500);
    }
  }
  throw ultimoErro;
}
