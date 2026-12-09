#!/usr/bin/env node
// =============================================================================
// Ponto de entrada único do teste de carga do CIN Digital (OCR de certidões).
//   node executar.mjs ajuda
// =============================================================================
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, copyFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// --simulador: usa a configuração do ensaio local (simulador, usuários fictícios e resultados em relatorios/_ensaio).
// Precisa valer antes de carregar comum.mjs, que resolve os caminhos ao ser importado.
if (process.argv.includes('--simulador')) {
  const raiz = path.dirname(fileURLToPath(import.meta.url));
  process.env.AMBIENTE_ARQUIVO = path.join(raiz, 'config', 'ambiente.simulador.env');
  process.env.USUARIOS_ARQUIVO = path.join(raiz, 'config', 'usuarios.simulador.json');
  process.env.RELATORIOS_DIR = process.env.RELATORIOS_DIR || path.join(raiz, 'relatorios', '_ensaio');
}
const { RAIZ, CAMINHOS, carregarAmbiente } = await import('./ferramentas/comum.mjs');

const CENARIOS = ['smoke', 'media', 'pico', 'spike', 'janela', 'estresse', 'constante'];

const AJUDA = `
Teste de carga CIN Digital - upload de certidões com OCR (k6)

PREPARAÇÃO (uma vez)
  node executar.mjs broker                 inicia o token-broker (deixe rodando em outro terminal)
  node executar.mjs broker --verificar     renova o token de cada usuário uma vez e mostra o status
  node executar.mjs sinteticas [--quantidade 104] [--limpar] [--marcacao discreta|forte]
                                           gera certidões fictícias em massa/sinteticas
  node executar.mjs manifest               lista a massa (massa/reais + massa/sinteticas) em massa/manifest.json
  node executar.mjs preflight              verifica contrato, tokens, acesso às solicitações e faz 1 upload

CENÁRIOS (ordem sugerida)
  node executar.mjs smoke                  1 envio por categoria da massa (validação)
  node executar.mjs media                  carga média da janela 08h-12h (~33/min por 30 min)
  node executar.mjs pico                   hora de pico (~40/min) + rajada x2 (~80/min)
  node executar.mjs spike                  salto súbito (abertura do atendimento)
  node executar.mjs janela                 as 4 horas completas (~8.000 envios)
  node executar.mjs estresse               degraus até a ruptura
  node executar.mjs constante -e TAXA_RPM=60 -e DURACAO=15m

  opções:  --alvo ia            roda o mesmo cenário direto na Plataforma de IA
           --duracao 20m        sustentação dos cenários media/pico (DURACAO_SUSTENTACAO)
           -e CHAVE=valor       sobrescreve qualquer variável de config/ambiente.env
           --sem-dashboard      não gera o painel HTML do k6
           --abrir              abre o painel ao vivo no navegador
           --simulador          usa o simulador local em vez da HML (vale para broker, preflight, cenários e relatorio)

NAVEGADOR (o que o cidadão vê na tela; k6 browser, cookies em config/cookies/conta_001.json...)
  node executar.mjs navegador --priming    leva cada conta até a etapa da certidão (sem upload)
  node executar.mjs navegador              1 navegador por conta, 1 envio de cada tipo de certidão
  node executar.mjs navegador --contas 3 --iteracoes 20 [--ver]   3 contas em paralelo, 20 envios cada
                                           (--ver mostra a janela do navegador)

OUTROS
  node executar.mjs plano <cenario>        mostra o plano de carga sem executar nada
  node executar.mjs relatorio [--pdf] [--desde AAAA-MM-DD] [--dirs pasta1,pasta2]
                                           gera relatorios/RELATORIO-EXECUTIVO.html e .md (e .pdf com --pdf)
  node executar.mjs simulador              sobe um simulador local do CIN/SSO/IA (ensaio das ferramentas)

ENSAIO SEM CREDENCIAIS (3 terminais)
  node executar.mjs simulador
  node executar.mjs broker --simulador
  node executar.mjs smoke --simulador      (depois: pico --simulador, relatorio --simulador)
`;

// ----------------------------------------------------------------------------- argumentos
const argv = process.argv.slice(2);
const comando = (argv[0] || 'ajuda').toLowerCase();
const flags = { e: {}, resto: [] };
for (let i = 1; i < argv.length; i++) {
  const a = argv[i];
  if (a === '-e' && argv[i + 1]) {
    const [k, ...v] = argv[++i].split('=');
    flags.e[k] = v.join('=');
  } else if (a === '--alvo') flags.alvo = argv[++i];
  else if (a === '--duracao') flags.duracao = argv[++i];
  else if (a === '--quantidade') flags.quantidade = argv[++i];
  else if (a === '--sem-dashboard') flags.semDashboard = true;
  else if (a === '--abrir') flags.abrir = true;
  else if (a === '--limpar') flags.limpar = true;
  else if (a === '--verificar') flags.verificar = true;
  else if (a === '--simulador') flags.simulador = true;
  else if (a === '--marcacao') flags.marcacao = argv[++i];
  else if (a === '--contas') flags.contas = argv[++i];
  else if (a === '--iteracoes') flags.iteracoes = argv[++i];
  else if (a === '--priming') flags.priming = true;
  else if (a === '--ver') flags.ver = true;
  else flags.resto.push(a);
}

function sair(msg, codigo = 1) {
  console.error(`\n${msg}\n`);
  process.exit(codigo);
}

function rodar(cmd, args, env = process.env) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: 'inherit', env, cwd: RAIZ });
    const ignorar = () => {}; // Ctrl+C: o k6 encerra com elegância e ainda grava o resumo
    process.on('SIGINT', ignorar);
    p.on('error', (e) => {
      process.off('SIGINT', ignorar);
      resolve({ codigo: -1, erro: e });
    });
    p.on('exit', (codigo) => {
      process.off('SIGINT', ignorar);
      resolve({ codigo });
    });
  });
}

function exigirConfig() {
  let faltou = false;
  if (!existsSync(CAMINHOS.ambiente)) {
    copyFileSync(CAMINHOS.ambienteExemplo, CAMINHOS.ambiente);
    console.log(`Criei ${CAMINHOS.ambiente} a partir do exemplo. Preencha SSO_TOKEN_URL e SSO_CLIENT_ID (README, "Login gov.br").`);
    faltou = true;
  }
  if (!existsSync(CAMINHOS.usuarios)) {
    copyFileSync(CAMINHOS.usuariosExemplo, CAMINHOS.usuarios);
    console.log(`Criei ${CAMINHOS.usuarios} a partir do exemplo. Preencha alias, solicitacao_id e refresh_token de cada usuário de teste.`);
    faltou = true;
  }
  if (faltou) sair('Complete a configuração e rode o comando de novo.');
}

async function exigirManifesto() {
  if (existsSync(CAMINHOS.manifesto)) return;
  console.log('massa/manifest.json não existe: gerando agora...');
  const r = await rodar(process.execPath, [path.join(CAMINHOS.ferramentas, 'gerar-manifest.mjs')]);
  if (r.codigo !== 0) sair('Sem massa de teste. Coloque certidões em massa/reais e/ou rode: node executar.mjs sinteticas');
}

async function brokerNoAr(url) {
  try {
    const r = await fetch(`${url.replace(/\/$/, '')}/saude`, { signal: AbortSignal.timeout(2500) });
    return r.ok;
  } catch {
    return false;
  }
}

function barra(p) {
  return p.split(path.sep).join('/');
}

function ambienteK6(extra) {
  const env = { ...process.env, ...carregarAmbiente(), ...extra };
  env.PROJETO_DIR = barra(RAIZ) + '/';
  env.USUARIOS_ARQUIVO = barra(CAMINHOS.usuarios); // sempre absoluto (o k6 resolveria relativo ao script)
  env.MASSA_DIR = barra(CAMINHOS.massa) + '/';
  return env;
}

function carimbo() {
  const d = new Date();
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

async function k6Disponivel() {
  const r = await new Promise((resolve) => {
    const p = spawn('k6', ['version'], { stdio: 'ignore' });
    p.on('error', () => resolve(false));
    p.on('exit', (c) => resolve(c === 0));
  });
  if (!r) sair('k6 não encontrado no PATH. Instale: winget install k6 --source winget  (ou https://grafana.com/docs/k6/latest/set-up/install-k6/)');
}

// ----------------------------------------------------------------------------- comandos
async function cenario(nome) {
  exigirConfig();
  await exigirManifesto();
  await k6Disponivel();
  const alvo = (flags.alvo || 'cin').toLowerCase();
  if (!['cin', 'ia'].includes(alvo)) sair('--alvo deve ser cin ou ia');
  const extra = { CENARIO: nome, ALVO: alvo, ...flags.e };
  if (flags.duracao) {
    extra.DURACAO_SUSTENTACAO = flags.duracao;
    extra.DURACAO = flags.duracao;
  }
  const env = ambienteK6(extra);
  if (alvo === 'cin' && (env.AUTH_MODO || 'broker') === 'broker' && !(await brokerNoAr(env.BROKER_URL || 'http://127.0.0.1:8787'))) {
    sair('O token-broker não está rodando. Abra outro terminal e execute: node executar.mjs broker');
  }
  if (alvo === 'ia' && !env.IA_BASE_URL) sair('Defina IA_BASE_URL (e a credencial IA_AUTH_*) em config/ambiente.env para testar a Plataforma de IA.');

  const dir = path.join(CAMINHOS.relatorios, `${carimbo()}_${alvo}_${nome}`);
  mkdirSync(dir, { recursive: true });
  env.RESULTADOS_DIR = barra(dir) + '/';
  if (!flags.semDashboard) {
    env.K6_WEB_DASHBOARD = 'true';
    env.K6_WEB_DASHBOARD_EXPORT = path.join(dir, 'dashboard.html');
    env.K6_WEB_DASHBOARD_OPEN = flags.abrir ? 'true' : 'false';
    env.K6_WEB_DASHBOARD_PERIOD = env.K6_WEB_DASHBOARD_PERIOD || '10s';
  }
  writeFileSync(path.join(dir, 'execucao.json'), JSON.stringify({ comando: argv.join(' '), cenario: nome, alvo, inicio: new Date().toISOString(), sobrescritas: Object.keys(flags.e) }, null, 2));

  const script = path.join(CAMINHOS.scripts, alvo === 'ia' ? 'ia-extracao-direta.js' : 'cin-ocr-upload.js');
  return executarK6(script, dir, env);
}

async function executarK6(script, dir, env) {
  console.log(`\nResultados em: ${dir}`);
  if (!flags.semDashboard) console.log('Painel ao vivo: http://127.0.0.1:5665  (o HTML final fica em dashboard.html)');
  const r = await rodar('k6', ['run', '--log-format', 'raw', script], env);
  const resumo = path.join(dir, 'resumo.json');
  if (r.codigo === 0) console.log('\nExecução concluída: todos os critérios atendidos.');
  else if (r.codigo === 99) console.log('\nExecução concluída: um ou mais critérios NÃO foram atendidos (veja o resumo acima). Isso é um resultado, não um erro.');
  else if (r.codigo === 108) console.log('\nExecução interrompida por critério de segurança (ex.: sucesso abaixo do limite no estresse). O resumo foi gravado.');
  else console.log(`\nk6 terminou com código ${r.codigo}.`);
  if (existsSync(resumo)) console.log(`Resumo: ${resumo}\nRelatório consolidado: node executar.mjs relatorio`);
  process.exit(r.codigo === 0 || r.codigo === 99 || r.codigo === 108 ? 0 : r.codigo || 1);
}

// Jornada pelo navegador (k6 browser): usa cookies de sessão em config/cookies/conta_NNN.json.
async function navegador() {
  if (!existsSync(CAMINHOS.ambiente)) copyFileSync(CAMINHOS.ambienteExemplo, CAMINHOS.ambiente);
  await exigirManifesto();
  await k6Disponivel();
  const nome = flags.priming ? 'priming' : 'jornada';
  const extra = { ALVO: 'navegador', CENARIO: nome, ...flags.e };
  if (flags.contas) extra.NAVEGADOR_CONTAS = String(flags.contas);
  if (flags.iteracoes) extra.NAVEGADOR_ITERACOES = String(flags.iteracoes);
  if (flags.priming) extra.NAVEGADOR_PRIMING = '1';
  if (flags.ver) extra.K6_BROWSER_HEADLESS = 'false';
  const env = ambienteK6(extra);
  const pastaCookies = env.NAVEGADOR_COOKIES_DIR ? path.resolve(RAIZ, env.NAVEGADOR_COOKIES_DIR) : path.join(RAIZ, 'config', 'cookies');
  env.NAVEGADOR_COOKIES_DIR = barra(pastaCookies) + '/';
  const contas = Number(env.NAVEGADOR_CONTAS || 1);
  for (let i = 1; i <= contas; i++) {
    const arq = path.join(pastaCookies, `conta_${String(i).padStart(3, '0')}.json`);
    if (!existsSync(arq)) sair(`Falta ${arq}.\nFaça o login gov.br no navegador, exporte os cookies da sessão (JSON) para esse arquivo e rode de novo (README, "Teste pelo navegador").`);
  }
  const dir = path.join(CAMINHOS.relatorios, `${carimbo()}_navegador_${nome}`);
  mkdirSync(dir, { recursive: true });
  env.RESULTADOS_DIR = barra(dir) + '/';
  if (!flags.semDashboard) {
    env.K6_WEB_DASHBOARD = 'true';
    env.K6_WEB_DASHBOARD_EXPORT = path.join(dir, 'dashboard.html');
    env.K6_WEB_DASHBOARD_OPEN = flags.abrir ? 'true' : 'false';
    env.K6_WEB_DASHBOARD_PERIOD = env.K6_WEB_DASHBOARD_PERIOD || '10s';
  }
  writeFileSync(path.join(dir, 'execucao.json'), JSON.stringify({ comando: argv.join(' '), cenario: nome, alvo: 'navegador', inicio: new Date().toISOString(), sobrescritas: Object.keys(flags.e) }, null, 2));
  return executarK6(path.join(CAMINHOS.scripts, 'cin-navegador.js'), dir, env);
}

async function preflight() {
  exigirConfig();
  await exigirManifesto();
  await k6Disponivel();
  const env = ambienteK6({ CENARIO: 'smoke', ALVO: 'cin', ...flags.e });
  if ((env.AUTH_MODO || 'broker') === 'broker' && !(await brokerNoAr(env.BROKER_URL || 'http://127.0.0.1:8787'))) {
    console.log('\nAviso: o token-broker não está rodando (node executar.mjs broker). O preflight vai apontar o erro.');
  }
  const r = await rodar('k6', ['run', '--quiet', '--log-format', 'raw', path.join(CAMINHOS.scripts, '00-preflight.js')], env);
  process.exit(r.codigo || 0);
}

async function plano(nome) {
  if (!CENARIOS.includes(nome)) sair(`Informe o cenário: node executar.mjs plano <${CENARIOS.join('|')}>`);
  await exigirManifesto();
  const env = ambienteK6({ CENARIO: nome, ALVO: flags.alvo || 'cin', ...flags.e });
  if (flags.duracao) env.DURACAO_SUSTENTACAO = env.DURACAO = flags.duracao;
  if (!existsSync(CAMINHOS.usuarios)) env.USUARIOS_ARQUIVO = barra(CAMINHOS.usuariosExemplo); // o plano não usa tokens
  const script = path.join(CAMINHOS.scripts, (flags.alvo || 'cin') === 'ia' ? 'ia-extracao-direta.js' : 'cin-ocr-upload.js');
  const saida = await new Promise((resolve) => {
    let txt = '';
    const p = spawn('k6', ['inspect', '--include-system-env-vars', '--execution-requirements', script], { env, cwd: RAIZ });
    p.stdout.on('data', (d) => (txt += d));
    p.stderr.on('data', (d) => process.stderr.write(d));
    p.on('exit', () => resolve(txt));
  });
  let opcoes;
  try {
    opcoes = JSON.parse(saida);
  } catch {
    sair('Não consegui ler o plano (veja os erros acima).');
  }
  for (const [n, s] of Object.entries(opcoes.scenarios || {})) {
    console.log(`\nCenário ${n} (${s.executor})`);
    if (!s.stages) {
      console.log(`  ${s.vus} VU, ${s.iterations} envios`);
      continue;
    }
    let t = 0;
    let ant = s.startRate || 0;
    let total = 0;
    const durGo = (txt) => {
      let total = 0;
      for (const m of String(txt).matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) total += Number(m[1]) * { h: 3600, m: 60, s: 1, ms: 0.001 }[m[2]];
      return total || parseFloat(txt) || 0;
    };
    for (const st of s.stages) {
      const dur = durGo(st.duration);
      total += ((ant + st.target) / 2) * (dur / 60);
      console.log(`  ${String(Math.round(t / 60)).padStart(4)} min  ${ant === st.target ? 'mantém ' : 'rampa  '} ${String(st.target).padStart(4)} envios/min por ${(dur / 60).toFixed(1)} min`);
      t += dur;
      ant = st.target;
    }
    console.log(`  Total: ${(t / 60).toFixed(0)} min, ~${Math.round(total)} envios | VUs: ${s.preAllocatedVUs} pré-alocados, até ${s.maxVUs}`);
  }
}

async function principal() {
  if (comando === 'ajuda' || comando === '--help' || comando === '-h' || comando === 'help') return console.log(AJUDA);
  if (CENARIOS.includes(comando)) return cenario(comando);
  switch (comando) {
    case 'broker': {
      exigirConfig();
      const r = await rodar(process.execPath, [path.join(CAMINHOS.ferramentas, 'token-broker.mjs'), ...(flags.verificar ? ['--verificar'] : [])]);
      process.exit(r.codigo || 0);
      break;
    }
    case 'manifest': {
      const r = await rodar(process.execPath, [path.join(CAMINHOS.ferramentas, 'gerar-manifest.mjs')]);
      process.exit(r.codigo || 0);
      break;
    }
    case 'sinteticas': {
      const args = [path.join(CAMINHOS.ferramentas, 'gerar_sinteticas.py'), '--quantidade', String(flags.quantidade || 104), '--saida', path.join(CAMINHOS.massa, 'sinteticas')];
      if (flags.limpar) args.push('--limpar');
      if (flags.marcacao) args.push('--marcacao', flags.marcacao);
      const env = { ...process.env, PYTHONIOENCODING: 'utf-8' };
      let r = await rodar('python', args, env);
      if (r.codigo === -1) r = await rodar('py', args, env);
      if (r.codigo !== 0) sair('Falha ao gerar as sintéticas. Requer Python 3 com: python -m pip install pillow faker');
      const m = await rodar(process.execPath, [path.join(CAMINHOS.ferramentas, 'gerar-manifest.mjs')]);
      process.exit(m.codigo || 0);
      break;
    }
    case 'preflight':
      return preflight();
    case 'navegador':
      return navegador();
    case 'plano':
      return plano((flags.resto[0] || '').toLowerCase());
    case 'relatorio': {
      const r = await rodar(process.execPath, [path.join(CAMINHOS.ferramentas, 'gerar-relatorio.mjs'), ...flags.resto]);
      process.exit(r.codigo || 0);
      break;
    }
    case 'simulador': {
      const r = await rodar(process.execPath, [path.join(CAMINHOS.ferramentas, 'simulador-local.mjs'), ...flags.resto]);
      process.exit(r.codigo || 0);
      break;
    }
    default:
      console.log(AJUDA);
      sair(`Comando desconhecido: ${comando}`);
  }
}

principal();
