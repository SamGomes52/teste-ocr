#!/usr/bin/env node
// =============================================================================
// Relatório executivo consolidado: junta todas as execuções (relatorios/*/resumo.json) e gera
//   relatorios/RELATORIO-EXECUTIVO.html  (abrir no navegador e "Imprimir > Salvar como PDF")
//   relatorios/RELATORIO-EXECUTIVO.md
//   relatorios/RELATORIO-EXECUTIVO.pdf  (com --pdf: impresso pelo Edge/Chrome sem abrir janela)
// Estrutura igual à do relatório de testes de API e OCR: sumário executivo, escopo e metodologia,
// resultados, achados por gravidade, comparação com a rodada anterior, recomendações e ressalvas.
//
// Uso: node executar.mjs relatorio [--pdf] [--desde 2026-12-10] [--dirs pasta1,pasta2] [--incluir-exemplos]
// Textos de capa, autoria e achados manuais: config/relatorio.json (modelo em relatorio.exemplo.json)
// =============================================================================
import { readdirSync, readFileSync, writeFileSync, existsSync, statSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { CAMINHOS, RAIZ } from './comum.mjs';

// ----------------------------------------------------------------------------- argumentos e dados
const argv = process.argv.slice(2);
const arg = (nome) => {
  const i = argv.indexOf(nome);
  return i >= 0 ? argv[i + 1] : undefined;
};
const incluirExemplos = argv.includes('--incluir-exemplos');
const desde = arg('--desde');
const dirsPedidos = (arg('--dirs') || '').split(',').map((s) => s.trim()).filter(Boolean);
const pastaRelatorios = path.resolve(arg('--origem') || CAMINHOS.relatorios);
const pastaSaida = path.resolve(arg('--saida') || pastaRelatorios);

function lerJson(p, padrao) {
  try {
    return JSON.parse(readFileSync(p, 'utf8').replace(/^﻿/, ''));
  } catch {
    return padrao;
  }
}

const cfg = Object.assign(
  {
    titulo: 'Teste de carga: CIN Digital — upload de certidões com OCR',
    subtitulo: 'Relatório técnico de teste de carga e capacidade em ambiente de homologação',
    autoria: '',
    equipe: '',
    ambiente: 'homologação (HML)',
    alvo: 'cin-digital-solicitacao-service, upload de certidão com OCR',
    relacionados: 'Testes de API e OCR: CIN Digital — Plataforma de IA (27/11/2026); relatório de métricas do OpenShift',
    observacoes_sumario: [],
    metricas_openshift: [],
    achados_manuais: [],
    ressalvas_extras: [],
  },
  lerJson(CAMINHOS.relatorioCfgExemplo, {}),
  lerJson(CAMINHOS.relatorioCfg, {})
);

const execucoes = [];
if (existsSync(pastaRelatorios)) {
  for (const nome of readdirSync(pastaRelatorios)) {
    const dir = path.join(pastaRelatorios, nome);
    if (!statSync(dir).isDirectory()) continue;
    if (nome.startsWith('_') && !incluirExemplos) continue;
    if (dirsPedidos.length && !dirsPedidos.includes(nome)) continue;
    const arq = path.join(dir, 'resumo.json');
    if (!existsSync(arq)) continue;
    const r = lerJson(arq, null);
    if (!r || !r.meta) continue;
    if (desde && r.meta.inicio < desde) continue;
    execucoes.push({ nome, dir, r, dashboard: existsSync(path.join(dir, 'dashboard.html')) ? path.relative(pastaSaida, path.join(dir, 'dashboard.html')).split(path.sep).join('/') : null });
  }
}
execucoes.sort((a, b) => String(a.r.meta.inicio).localeCompare(String(b.r.meta.inicio)));
if (!execucoes.length) {
  console.error(`Nenhuma execução com resumo.json em ${pastaRelatorios}. Rode os cenários antes (ex.: node executar.mjs smoke).`);
  process.exit(1);
}

// ----------------------------------------------------------------------------- formatação pt-BR
const ok = (x) => x !== null && x !== undefined && Number.isFinite(Number(x));
const nf = (x, c) => {
  if (!ok(x)) return '—';
  if (c === undefined) c = Math.abs(Number(x) - Math.round(Number(x))) < 0.05 ? 0 : 1; // 40 e não 40,0
  return Number(x).toLocaleString('pt-BR', { minimumFractionDigits: c, maximumFractionDigits: c });
};
const int = (x) => (ok(x) ? Math.round(x).toLocaleString('pt-BR') : '—');
const pct = (x, c = 1) => (ok(x) ? nf(x * 100, c) + '%' : '—');
const seg = (ms) => (ok(ms) ? nf(ms / 1000, 1) + ' s' : '—');
const dataBR = (iso) => (iso ? new Date(iso).toLocaleDateString('pt-BR') : '—');
const horaBR = (iso) => (iso ? new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '');
const minutos = (s) => (!ok(s) ? '—' : s < 60 ? `${Math.round(s)} s` : nf(s / 60, 0) + ' min');
const GRAV = ['Crítica', 'Alta', 'Média', 'Baixa', 'Informativa'];
const NOME_CENARIO = { jornada: 'Jornada no navegador', priming: 'Preparação das contas (navegador)', smoke: 'Smoke', media: 'Carga média', pico: 'Hora de pico + rajada', spike: 'Pico súbito (spike)', janela: 'Janela 08h–12h', estresse: 'Estresse (degraus)', constante: 'Taxa constante' };
const nomeCen = (c) => NOME_CENARIO[c] || c;
const nomeAlvo = (a) => (a === 'ia' ? 'Plataforma de IA' : a === 'navegador' ? 'CIN Digital (navegador)' : 'CIN Digital');
const PREFIXO = { ia: ['IA_', 'Plataforma de IA (direto): '], navegador: ['NAV_', 'Navegador: '] };

// ----------------------------------------------------------------------------- seleção
const cin = execucoes.filter((e) => e.r.meta.alvo === 'cin');
const ia = execucoes.filter((e) => e.r.meta.alvo === 'ia');
const nav = execucoes.filter((e) => e.r.meta.alvo === 'navegador' && e.r.meta.cenario !== 'priming' && e.r.resultado.tentativas > 0);
const ultima = (lista, cen) => [...lista].reverse().find((e) => e.r.meta.cenario === cen);
const cinCarga = cin.filter((e) => e.r.meta.cenario !== 'smoke');
const principal = ultima(cin, 'janela') || ultima(cin, 'pico') || cinCarga[cinCarga.length - 1] || cin[cin.length - 1];
const estresse = ultima(cin, 'estresse');
const ref = (principal || execucoes[execucoes.length - 1]).r.plano.referencias;
const slo = (principal || execucoes[execucoes.length - 1]).r.config.slo;
const simulacao = execucoes.some((e) => e.r.meta.simulacao);
const ultimasPorCenario = (lista) => {
  const m = new Map();
  for (const e of lista) m.set(`${e.r.meta.alvo}:${e.r.meta.cenario}`, e);
  return [...m.values()];
};

// ----------------------------------------------------------------------------- consolidação de achados
const grupos = new Map();
for (const e of execucoes) {
  for (const a of e.r.achados || []) {
    const pre = PREFIXO[e.r.meta.alvo] || ['', ''];
    const chave = pre[0] + a.chave;
    const g = grupos.get(chave) || {
      chave,
      titulo: pre[1] + a.titulo,
      gravidade: a.gravidade,
      recomendacao: a.recomendacao,
      relacionados: new Set(),
      ocorrencias: [],
      primeira: e.r.meta.inicio,
    };
    if (GRAV.indexOf(a.gravidade) < GRAV.indexOf(g.gravidade)) g.gravidade = a.gravidade;
    (a.relacionados || []).forEach((x) => g.relacionados.add(x));
    g.ocorrencias.push({ cenario: e.r.meta.cenario, data: e.r.meta.inicio, gravidade: a.gravidade, titulo: a.titulo, recomendacao: a.recomendacao, descricao: a.descricao, exec: e.nome });
    grupos.set(chave, g);
  }
}
// o título, a recomendação e o "Problema" vêm da ocorrência mais grave (empate: a mais recente)
for (const g of grupos.values()) {
  const d = g.ocorrencias.reduce((a, o) => (GRAV.indexOf(o.gravidade) <= GRAV.indexOf(a.gravidade) ? o : a), g.ocorrencias[0]);
  g.destaque = d;
  const pre = Object.values(PREFIXO).find(([k]) => g.chave.startsWith(k)) || ['', ''];
  g.titulo = pre[1] + d.titulo;
  if (d.recomendacao) g.recomendacao = d.recomendacao;
}
const achados = [...grupos.values()].sort((a, b) => GRAV.indexOf(a.gravidade) - GRAV.indexOf(b.gravidade) || String(a.primeira).localeCompare(String(b.primeira)));
achados.forEach((a, i) => (a.id = `CARGA-${String(i + 1).padStart(2, '0')}`));
const manuais = (cfg.achados_manuais || []).map((m, i) => ({ id: m.id || `MAN-${String(i + 1).padStart(2, '0')}`, titulo: m.titulo || m.resumo || '', gravidade: m.gravidade || 'Informativa', descricao: m.descricao || '', recomendacao: m.recomendacao || '' }));

// ----------------------------------------------------------------------------- veredito e KPIs
function avaliar(e) {
  if (!e) return null;
  const R = e.r.resultado;
  const s = e.r.config.slo;
  const motivos = [];
  const tf = R.tentativas ? R.falhas / R.tentativas : null;
  if (ok(tf) && tf > s.erroMax) motivos.push(`${pct(tf)} dos envios falharam (limite ${pct(s.erroMax, 0)})`);
  if (ok(R.sem_texto.taxa) && R.sem_texto.taxa > s.semTextoMax) motivos.push(`${pct(R.sem_texto.taxa)} dos uploads aceitos voltaram sem texto (limite ${pct(s.semTextoMax, 0)})`);
  if (R.tempo && R.tempo.p95 > s.p95Ms) motivos.push(`p95 de ${seg(R.tempo.p95)} (limite ${seg(s.p95Ms)})`);
  if (ok(R.atingimento) && R.atingimento < 0.9) motivos.push(`só ${pct(R.atingimento, 0)} dos envios planejados foram concluídos com sucesso`);
  return { atende: motivos.length === 0, motivos };
}
const avPrincipal = avaliar(principal);
const cap = estresse && estresse.r.capacidade;
// capacidade com leitura (resumos antigos não têm: cai para a só de resposta)
const capLeit = (c) => (c && c.com_leitura_rpm !== undefined ? c.com_leitura_rpm : c ? c.sustentada_rpm : null);
const ruptLeit = (c) => (c && c.com_leitura_rpm !== undefined ? c.ruptura_leitura : c ? c.ruptura : null);
// "80 uploads/min" ou, se nem a 1ª fase avaliada cumpriu o critério, "abaixo de 40 uploads/min"
const capTxt = (rpm, fase, rupt) => (!fase && rupt ? `abaixo de ${nf(rupt.alvo_rpm)} uploads/min` : `${nf(rpm)} uploads/min`);
const textoCapacidade = (c) => {
  const partes = [];
  const rl = ruptLeit(c);
  const novo = c.com_leitura_rpm !== undefined;
  partes.push(
    `**Capacidade com leitura: ${capTxt(capLeit(c), novo ? c.fase_com_leitura : c.fase_sustentada, rl)}**` +
      ((novo ? c.fase_com_leitura : c.fase_sustentada) ? ` (${nf(capLeit(c) / 60, 2)}/s)` : '') +
      (c.fase_com_leitura ? `, na fase ${c.fase_com_leitura}` : '') +
      (rl ? `. Ruptura na fase ${rl.fase}: ${rl.motivos.join('; ')}.` : '. Sem ruptura nas fases testadas.') +
      (novo && c.limite_sem_texto !== null && c.limite_sem_texto !== undefined ? ` Critério: falhas, p95 e vazão dentro dos limites e sem texto até ${pct(c.limite_sem_texto)} (taxa da 1ª fase + 10 p.p., no mínimo o critério geral).` : '')
  );
  if (novo)
    partes.push(
      `**Capacidade só de resposta: ${capTxt(c.sustentada_rpm, c.fase_sustentada, c.ruptura)}**` +
        (c.ruptura ? `. Ruptura na fase ${c.ruptura.fase}: ${c.ruptura.motivos.join('; ')}.` : '. Sem ruptura nas fases testadas.') +
        (c.sustentada_rpm > c.com_leitura_rpm ? ' A diferença entre as duas é carga que o serviço aceita e responde, mas sem ler a certidão.' : '')
    );
  return partes;
};
let veredito;
if (!principal || principal.r.meta.cenario === 'smoke') {
  veredito = 'Inconclusivo: ainda não há execução dos cenários de pico ou da janela 08h–12h.';
} else if (avPrincipal.atende) {
  veredito = `No cenário **${nomeCen(principal.r.meta.cenario)}** (${principal.r.meta.descricao}), o CIN Digital **atendeu** a todos os critérios.`;
} else {
  veredito = `No cenário **${nomeCen(principal.r.meta.cenario)}** (${principal.r.meta.descricao}), o CIN Digital **não atendeu** aos critérios: ${avPrincipal.motivos.join('; ')}.`;
}
if (cap) {
  const cl = capLeit(cap);
  const rl = ruptLeit(cap);
  const fator = ref.rajada_rpm ? cl / ref.rajada_rpm : null;
  veredito += ` No estresse, o serviço sustentou **${nf(cl)} uploads/min com leitura das certidões** (${nf(fator, 1)}× a rajada de pico de ${nf(ref.rajada_rpm)}/min)` + (rl ? `, com ruptura em ${nf(rl.alvo_rpm)}/min (${rl.motivos.join('; ')})` : ', sem ruptura nos degraus testados') + (cap.com_leitura_rpm !== undefined && cap.sustentada_rpm > cl ? `; só em tempo de resposta e erros, chegou a ${nf(cap.sustentada_rpm)}/min, mas acima de ${nf(cl)}/min parte das certidões volta sem texto.` : '.');
}

// ----------------------------------------------------------------------------- blocos de conteúdo
const B = [];
const h2 = (t) => B.push({ t: 'h2', v: t });
const h3 = (t) => B.push({ t: 'h3', v: t });
const p = (t, cls) => B.push({ t: 'p', v: t, cls });
const lista = (itens, ordenada) => B.push({ t: ordenada ? 'ol' : 'ul', v: itens.filter(Boolean) });
const tabela = (cab, linhas, alinhar) => B.push({ t: 'table', cab, linhas, alinhar });
const destaque = (t) => B.push({ t: 'callout', v: t });
const kpis = (itens) => B.push({ t: 'kpis', v: itens });
const nota = (t) => B.push({ t: 'p', v: t, cls: 'nota' });

const datas = execucoes.map((e) => e.r.meta.inicio).sort();
const totalEnvios = execucoes.reduce((s, e) => s + (e.r.resultado.tentativas || 0), 0);
const massa = (principal || execucoes[execucoes.length - 1]).r.massa || {};
const cenariosExecutados = [...new Set(execucoes.map((e) => `${nomeCen(e.r.meta.cenario)}${e.r.meta.alvo === 'ia' ? ' (IA)' : ''}`))];

// 1. Sumário executivo
h2('1. Sumário executivo');
if (simulacao) destaque('**Atenção: há execuções contra o simulador local (127.0.0.1).** Os números dessas execuções não representam o CIN Digital; servem apenas para validar as ferramentas.');
p(
  `Foram executados ${int(execucoes.length)} testes (${cenariosExecutados.join(', ')}) ${dataBR(datas[0]) === dataBR(datas[datas.length - 1]) ? `em ${dataBR(datas[0])}` : `entre ${dataBR(datas[0])} e ${dataBR(datas[datas.length - 1])}`} sobre o upload de certidões com OCR do CIN Digital (\`${(principal || execucoes[0]).r.meta.endpoint}\`)` +
    (ia.length ? ' e, para comparação, diretamente sobre a API de extração da Plataforma de IA' : '') +
    `, totalizando ${int(totalEnvios)} envios de certidões. A massa tem ${int(massa.total_arquivos)} arquivos (${int((massa.por_origem || {}).real || 0)} certidões reais e ${int((massa.por_origem || {}).sintetica || 0)} sintéticas fictícias), multiplicados com bytes únicos por envio.`
);
p(
  `A demanda de referência informada pela AGTIC/ATI é de 7.000 a 8.000 requisições entre 08h e 12h. Com ${int(ref.total_janela)} requisições em ${nf(ref.horas, 0)} h, a média é de ${nf(ref.media_rpm)} uploads/min; com a distribuição horária adotada (${ref.distribuicao.map((x) => pct(x, 0)).join(' / ')}), a hora de pico tem ${nf(ref.pico_hora_rpm)} uploads/min e, com rajadas de ${nf(ref.fator_rajada, 0)}×, ${nf(ref.rajada_rpm)} uploads/min (${nf(ref.rajada_rpm / 60, 2)}/s).`
);
destaque(veredito);
(cfg.observacoes_sumario || []).forEach((o) => p(o));
const RP = principal ? principal.r.resultado : null;
kpis([
  cap
    ? { valor: `${nf(capLeit(cap), 0)}/min`, texto: `capacidade com leitura no estresse (uploads/min respondidos dentro dos critérios e com texto); a rajada de pico exige ${nf(ref.rajada_rpm, 0)}/min` }
    : { valor: RP ? `${nf(RP.vazao_ok_rpm, 0)}/min` : '—', texto: `uploads concluídos com sucesso por minuto no cenário ${principal ? nomeCen(principal.r.meta.cenario) : '—'} (sem cenário de estresse)` },
  { valor: RP ? pct(RP.sem_texto.taxa, 0) : '—', texto: `dos uploads aceitos (2xx) voltaram sem texto no cenário ${principal ? nomeCen(principal.r.meta.cenario) : '—'}; em 20/11, sem carga, eram 29% (A17)` },
  { valor: RP && RP.tempo ? seg(RP.tempo.p95) : '—', texto: `tempo de resposta p95 do upload (critério: até ${seg(slo.p95Ms)}); o front-end desiste em 25 s` },
  { valor: RP ? pct(RP.tentativas ? RP.falhas / RP.tentativas : null, 1) : '—', texto: RP ? `dos envios falharam (${int(RP.status_5xx)} respostas 5xx e ${int(RP.erros_conexao)} sem resposta em ${int(RP.tentativas)} envios)` : 'dos envios falharam' },
]);
nota('Escala de gravidade: Crítica, Alta, Média, Baixa e Informativa. IDs CARGA-xx são achados deste teste de carga; IDs A, QA e SEC referem-se ao relatório de testes de API e OCR de 27/11/2026.');

// 2. Escopo e metodologia
h2('2. Escopo e metodologia');
p(`Alvo: \`${(principal || execucoes[0]).r.config.cin.base_url}\`, endpoint \`${(principal || cin[0] || execucoes[0]).r.meta.endpoint}\` (multipart/form-data). O back-end do CIN Digital recebe a certidão e delega a extração de texto à Plataforma de IA pela rota assíncrona.` + (ia.length ? ` A extração também foi exercitada direto em \`${ia[ia.length - 1].r.config.ia ? ia[ia.length - 1].r.config.ia.base_url : ''}\` (${ia[ia.length - 1].r.meta.endpoint}).` : ''));
p(`Autenticação: login pelo gov.br no SSO Gov.PE, feito uma vez por usuário no navegador; os tokens Bearer (validade de 5 minutos) foram renovados automaticamente pelo refresh token. Foram usados ${int((principal || execucoes[0]).r.meta.usuarios)} usuário(s) de teste, cada um com a sua solicitação em preenchimento. O acesso foi feito pela internet, sem VPN, a partir da máquina de teste: os tempos incluem a rede e o envio do arquivo.`);
const nReais = (massa.por_origem || {}).real || 0;
const nSint = (massa.por_origem || {}).sintetica || 0;
const descSint = 'certidões fictícias geradas automaticamente nas mesmas condições de qualidade do relatório anterior (PDF nativo, digitalizado, foto, carimbo, rotação, dobras, fax e multidocumento), marcadas como "documento fictício, sem valor legal"';
p(
  'Massa de teste: ' +
    (nReais && nSint
      ? `${int(nReais)} certidões reais fornecidas pela AGTIC/ATI (pasta privada, sob sigilo) e ${int(nSint)} ${descSint}.`
      : nReais
        ? `${int(nReais)} certidões reais fornecidas pela AGTIC/ATI (pasta privada, sob sigilo).`
        : `somente ${int(nSint)} ${descSint}; as certidões reais fornecidas pela AGTIC/ATI ainda não foram incluídas.`) +
    ' Cada envio recebe bytes únicos ao final do arquivo, porque a checagem de duplicidade é por hash exato (A22); os nomes de arquivo enviados são anonimizados.'
);
const cats = Object.entries(massa.por_categoria || {}).sort((a, b) => b[1] - a[1]);
if (cats.length) tabela(['Categoria da massa', 'Arquivos'], cats.map(([c, n]) => [c, int(n)]), ['l', 'r']);
h3('Modelo de carga');
tabela(
  ['Cenário', 'Objetivo', 'Perfil', 'Duração', 'Envios planejados'],
  ultimasPorCenario(execucoes).map((e) => [`${nomeCen(e.r.meta.cenario)}${e.r.meta.alvo === 'ia' ? ' (IA)' : ''}`, e.r.meta.objetivo, e.r.meta.descricao, e.r.plano.duracao_s ? minutos(e.r.plano.duracao_s) : '—', int(e.r.plano.total_planejado)]),
  ['l', 'l', 'l', 'r', 'r']
);
h3('Critérios de aceitação');
tabela(
  ['Critério', 'Limite'],
  [
    ['Envios com sucesso (2xx com JSON)', `≥ ${pct(1 - slo.erroMax, 0)}`],
    ['Uploads aceitos sem texto extraído', `≤ ${pct(slo.semTextoMax, 0)}`],
    ['Tempo de resposta p95 / p99', `≤ ${seg(slo.p95Ms)} / ≤ ${seg(slo.p99Ms)}`],
    ['Envios planejados concluídos com sucesso (vazão)', '≥ 90%'],
  ],
  ['l', 'r']
);
nota('Os limites de tempo e de leituras sem texto são propostas deste teste e devem ser confirmados com a AGTIC/ATI e a equipe do CIN Digital.');
h3('Execuções');
tabela(
  ['Data e hora', 'Alvo', 'Cenário', 'Duração', 'Envios', 'Critérios', 'Evidência'],
  execucoes.map((e) => [`${dataBR(e.r.meta.inicio)} ${horaBR(e.r.meta.inicio)}`, nomeAlvo(e.r.meta.alvo), nomeCen(e.r.meta.cenario), minutos(e.r.meta.duracao_s), int(e.r.resultado.tentativas), e.r.meta.thresholds_ok ? 'atendidos' : '**não atendidos**', e.dashboard ? `[painel](${e.dashboard})` : e.nome]),
  ['l', 'l', 'l', 'r', 'r', 'l', 'l']
);

// 3. Resultados por cenário
h2('3. Resultados por cenário');
const linhaRes = (e) => {
  const R = e.r.resultado;
  return [`${nomeCen(e.r.meta.cenario)} (${dataBR(e.r.meta.inicio)})`, int(R.tentativas), pct(R.taxa_sucesso), nf(R.vazao_ok_rpm), seg(R.tempo && R.tempo.med), seg(R.tempo && R.tempo.p95), seg(R.tempo && R.tempo.p99), pct(R.sem_texto.taxa), int(R.status_5xx), int(R.erros_conexao)];
};
const cabRes = ['Cenário', 'Envios', 'Sucesso', 'Vazão (/min)', 'p50', 'p95', 'p99', 'Sem texto', '5xx', 'Sem resposta'];
const alRes = ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r'];
if (cin.length) tabela(cabRes, cin.map(linhaRes), alRes);
if (nav.length) {
  h3('Jornada pelo navegador (o que o cidadão vê na tela)');
  tabela(cabRes, nav.map(linhaRes), alRes);
  nota('No navegador, "Sem texto" é a mensagem "Não foi possível ler sua certidão" na tela; "Sem resposta" é nenhuma mensagem dentro da espera configurada; o tempo vai da escolha do arquivo até a mensagem aparecer.');
}
if (ia.length) {
  h3('Plataforma de IA (extração direta)');
  tabela(cabRes, ia.map(linhaRes), alRes);
  nota('Na rota assíncrona, o tempo da Plataforma de IA vai do envio até o resultado disponível (consulta a cada 2 s).');
}
nota('Vazão = envios concluídos com sucesso por minuto de execução planejada. "Sem texto" é calculado só entre respostas 2xx.');

// 4. Vazão e capacidade
const comFases = ultimasPorCenario(cinCarga).filter((e) => (e.r.resultado.por_fase || []).length > 1);
if (comFases.length) {
  h2('4. Vazão e capacidade por fase');
  for (const e of comFases) {
    h3(`${nomeCen(e.r.meta.cenario)} — ${dataBR(e.r.meta.inicio)}`);
    tabela(
      ['Fase', 'Alvo (/min)', 'Planejado', 'Sucesso', 'Média planejada (/min)', 'Vazão obtida (/min)', 'Atingido', 'Falhas', 'Sem texto', 'p95'],
      e.r.resultado.por_fase.map((f) => [f.nome, f.alvo_rpm === null ? 'rampa' : nf(f.alvo_rpm), int(f.planejado), int(f.sucessos), nf(f.media_planejada_rpm !== undefined ? f.media_planejada_rpm : f.planejado && f.duracao_s ? f.planejado / (f.duracao_s / 60) : null), nf(f.vazao_ok_rpm), pct(f.atingimento, 0), pct(f.taxa_falha), pct(f.sem_texto), seg(f.p95_ms)]),
      ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r', 'r']
    );
    nota('Alvo = taxa do patamar da fase. A média planejada inclui a rampa vinda da fase anterior; é ela que se compara com a vazão obtida.');
    const c = e.r.capacidade;
    if (c) textoCapacidade(c).forEach((t) => p(t));
    if (e.r.resultado.iteracoes_descartadas > 0) nota(`${int(e.r.resultado.iteracoes_descartadas)} envios planejados não chegaram a ser iniciados (todos os usuários virtuais ocupados esperando respostas, até ${int(e.r.resultado.vus_max)} simultâneos). Isso indica respostas lentas no serviço ou limite da máquina de teste: confira CPU e banda da máquina de teste e as métricas do OpenShift no mesmo intervalo.`);
  }
  p(`Referência de demanda: média de ${nf(ref.media_rpm)}/min, hora de pico ${nf(ref.pico_hora_rpm)}/min e rajada ${nf(ref.rajada_rpm)}/min. No relatório anterior, a maior vazão medida foi de 4,42 uploads/s (265/min) com 25 envios simultâneos de um PDF nativo pequeno, sem leitura difícil; aqui a massa mistura todos os tipos de arquivo.`);
}

// 5. Qualidade da leitura sob carga
const baseQualidade = principal && (principal.r.resultado.por_categoria || []).length ? principal : cinCarga.find((e) => (e.r.resultado.por_categoria || []).length) || cin[0];
if (baseQualidade && (baseQualidade.r.resultado.por_categoria || []).length) {
  h2(`${comFases.length ? 5 : 4}. Qualidade da leitura sob carga (OCR)`);
  p(`Resultados por categoria da massa no cenário ${nomeCen(baseQualidade.r.meta.cenario)} (${dataBR(baseQualidade.r.meta.inicio)}). "Sem texto" é o achado A17: o CIN Digital responde 201 sem texto extraído.`);
  tabela(
    ['Categoria', 'Envios', 'Falhas', 'Sem texto', 'Não aprovado', 'Sem campos', 'p95', 'p95 sem texto'],
    baseQualidade.r.resultado.por_categoria.map((c) => [c.categoria, int(c.tentativas), pct(c.taxa_falha), pct(c.sem_texto), pct(c.nao_aprovado), pct(c.sem_campos), seg(c.p95_ms), seg(c.p95_sem_texto_ms)]),
    ['l', 'r', 'r', 'r', 'r', 'r', 'r', 'r']
  );
  const ori = baseQualidade.r.resultado.por_origem || [];
  if (ori.length > 1) tabela(['Origem', 'Envios', 'Sucesso', 'Sem texto', 'p95'], ori.map((o) => [o.origem === 'real' ? 'Certidões reais' : 'Sintéticas (fictícias)', int(o.tentativas), int(o.sucessos), pct(o.sem_texto), seg(o.p95_ms)]), ['l', 'r', 'r', 'r', 'r']);
  const ts = baseQualidade.r.resultado.tempo_sem_texto;
  if (ts && ts.count) p(`As ${int(ts.count)} respostas sem texto chegaram entre ${seg(ts.min)} e ${seg(ts.max)} (mediana ${seg(ts.med)}, p90 ${seg(ts.p90)}). Em 20/11 elas se concentravam entre 18,2 e 19,2 s, o que indicou um tempo-limite do lado do CIN Digital.`);
}

// 6. CIN x IA
let nSec = 4 + (comFases.length ? 1 : 0) + (baseQualidade && (baseQualidade.r.resultado.por_categoria || []).length ? 1 : 0);
if (ia.length && cin.length) {
  h2(`${nSec++}. CIN Digital × Plataforma de IA`);
  const pares = ultimasPorCenario(ia).map((ei) => [ei, ultima(cin, ei.r.meta.cenario)]).filter(([, ec]) => ec);
  if (pares.length) {
    tabela(
      ['Cenário', 'Caminho', 'Envios', 'Sucesso', 'Sem texto', 'p50', 'p95', 'Vazão (/min)'],
      pares.flatMap(([ei, ec]) => [ec, ei].map((e) => [nomeCen(e.r.meta.cenario), nomeAlvo(e.r.meta.alvo), int(e.r.resultado.tentativas), pct(e.r.resultado.taxa_sucesso), pct(e.r.resultado.sem_texto.taxa), seg(e.r.resultado.tempo && e.r.resultado.tempo.med), seg(e.r.resultado.tempo && e.r.resultado.tempo.p95), nf(e.r.resultado.vazao_ok_rpm)])),
      ['l', 'l', 'r', 'r', 'r', 'r', 'r', 'r']
    );
    p('Leitura: se a extração direta devolve texto com tempos acima do ponto em que o CIN Digital responde sem texto, a perda está no tempo-limite do CIN Digital (A17), e não na capacidade da Plataforma de IA. Se a extração direta também degrada sob a mesma carga, o gargalo está na extração.');
  } else p('As execuções da Plataforma de IA não têm um cenário equivalente no CIN Digital para comparação direta; veja a seção 3.');
}

// 7. Achados
h2(`${nSec++}. Achados`);
if (!achados.length && !manuais.length) p('Nenhum achado automático nas execuções consideradas.');
else {
  tabela(
    ['ID', 'Resumo', 'Gravidade', 'Cenários', 'Relacionados'],
    [
      ...achados.map((a) => [a.id, a.titulo, a.gravidade, [...new Set(a.ocorrencias.map((o) => nomeCen(o.cenario)))].join(', '), [...a.relacionados].join(', ') || '—']),
      ...manuais.map((m) => [m.id, m.titulo, m.gravidade, 'manual', '—']),
    ],
    ['l', 'l', 'l', 'l', 'l']
  );
  const principais = achados.filter((a) => ['Crítica', 'Alta'].includes(a.gravidade));
  if (principais.length) {
    h3('Principais achados');
    for (const a of principais) {
      const ult = a.destaque || a.ocorrencias[a.ocorrencias.length - 1];
      B.push({
        t: 'achado',
        titulo: `Achado ${a.id}: ${a.titulo}`,
        linhas: [
          `**Gravidade:** ${a.gravidade}. **Onde:** ${[...new Set(a.ocorrencias.map((o) => `${nomeCen(o.cenario)} (${dataBR(o.data)})`))].join(', ')}.`,
          `**Problema:** ${ult.descricao}`,
          a.ocorrencias.length > 1 ? `**Outras ocorrências:** ${a.ocorrencias.filter((o) => o !== ult).map((o) => `${nomeCen(o.cenario)}: ${o.descricao}`).join(' ')}` : '',
          a.recomendacao ? `**Recomendação:** ${a.recomendacao}` : '',
          a.relacionados.size ? `**Relacionados (relatório anterior):** ${[...a.relacionados].join(', ')}.` : '',
        ].filter(Boolean),
      });
    }
  }
  if (manuais.length) {
    h3('Achados registrados manualmente');
    manuais.forEach((m) => B.push({ t: 'achado', titulo: `${m.id}: ${m.titulo}`, linhas: [`**Gravidade:** ${m.gravidade}.`, m.descricao, m.recomendacao ? `**Recomendação:** ${m.recomendacao}` : ''].filter(Boolean) }));
  }
}
const positivos = [];
for (const e of ultimasPorCenario(execucoes)) for (const t of e.r.positivos || []) positivos.push(`**${nomeCen(e.r.meta.cenario)}${e.r.meta.alvo === 'ia' ? ' (IA)' : ''}:** ${t}`);
if (positivos.length) {
  h3('Controles que funcionaram bem');
  lista(positivos);
}
if ((cfg.metricas_openshift || []).length) {
  h3('Métricas do OpenShift no período');
  cfg.metricas_openshift.forEach((t) => p(t));
}

// 8. Comparação com a rodada anterior
h2(`${nSec++}. Comparação com a rodada anterior (relatório de 27/11/2026)`);
const todosCin = cin.map((e) => e.r.resultado);
const tsAny = (principal || cin[0] || execucoes[0]).r.resultado.tempo_sem_texto;
const maiorVazao = Math.max(0, ...cinCarga.flatMap((e) => (e.r.resultado.por_fase || []).map((f) => f.vazao_ok_rpm || 0)), ...cinCarga.map((e) => e.r.resultado.vazao_ok_rpm || 0));
tabela(
  ['Indicador', 'Rodada anterior (20 a 27/11)', 'Esta rodada'],
  [
    ['Uploads aceitos sem texto (A17)', '29% (10 de 35, sem carga)', RP ? `${pct(RP.sem_texto.taxa)} no cenário ${nomeCen(principal.r.meta.cenario)}` : '—'],
    ['Faixa de tempo das respostas sem texto', '18,2 a 19,2 s', tsAny && tsAny.count ? `${seg(tsAny.min)} a ${seg(tsAny.p90)} (p90)` : '—'],
    [
      'Maior vazão medida',
      '265/min (4,42/s), 25 simultâneos, PDF nativo pequeno',
      cap
        ? `com leitura: ${nf(capLeit(cap))}/min; só de resposta: ${nf(cap.sustentada_rpm)}/min (estresse, massa mista)`
        : cinCarga.length
          ? `${nf(maiorVazao)}/min com a massa mista (sem cenário de estresse)`
          : '—',
    ],
    ['p95 do upload', '6,8 s (25 simultâneos, PDF nativo)', RP && RP.tempo ? `${seg(RP.tempo.p95)} (${nomeCen(principal.r.meta.cenario)})` : '—'],
    ['Respostas 5xx sob carga', '0 em 196 uploads', `${int(todosCin.reduce((s, r) => s + (r.status_5xx || 0), 0))} em ${int(todosCin.reduce((s, r) => s + (r.tentativas || 0), 0))} envios`],
    ['Limite de taxa (429)', 'não observado (A26)', `${int(todosCin.reduce((s, r) => s + ((r.status || {})['429'] || 0), 0))} respostas 429`],
  ],
  ['l', 'l', 'l']
);
nota('Na rodada anterior a rampa usou um único PDF nativo pequeno; aqui a massa mistura fotos, digitalizações e PDFs de imagem, que levam mais tempo na extração. Os números não são diretamente comparáveis.');

// 9. Recomendações
h2(`${nSec++}. Recomendações`);
const recs = [];
const vistos = new Set();
for (const a of [...achados, ...manuais]) {
  if (a.recomendacao && !vistos.has(a.recomendacao)) {
    vistos.add(a.recomendacao);
    recs.push(`${a.recomendacao} (${a.id})`);
  }
}
recs.push('Repetir os cenários de pico e da janela 08h–12h após as correções, com a mesma massa e configuração, e comparar com esta rodada.');
recs.push('Anexar as métricas do OpenShift (CPU, memória, réplicas e reinícios do cin-digital-solicitacao-service e do processador de extração) do mesmo intervalo das execuções.');
recs.push('Confirmar com a equipe do CIN Digital se os comportamentos observados em HML se repetem em produção (seção de ressalvas).');
lista(recs, true);

// 10. Ressalvas
h2(`${nSec++}. Ressalvas`);
p('Todos os testes foram executados em homologação. Parte dos resultados pode refletir características do ambiente (réplicas, limites de CPU e memória, integrações e regras de WAF diferentes das de produção). A classificação de cada achado como característica do ambiente ou defeito da aplicação depende de validação pela equipe responsável pelo CIN Digital; enquanto isso, as gravidades refletem o impacto observado em HML.');
p('A carga foi gerada de uma única máquina, pela internet e sem VPN: os tempos incluem a rede e o envio dos arquivos, e a banda de envio da máquina de teste pode limitar a vazão em cenários com arquivos grandes. As certidões reais foram tratadas sob sigilo: nenhum conteúdo de resposta foi registrado, só tamanhos e indicadores.');
(cfg.ressalvas_extras || []).forEach((t) => p(t));

// Apêndices
h2('Apêndice A. Evidências e configuração');
lista(execucoes.map((e) => `${dataBR(e.r.meta.inicio)} ${horaBR(e.r.meta.inicio)} — ${nomeAlvo(e.r.meta.alvo)} / ${nomeCen(e.r.meta.cenario)}: \`${path.relative(RAIZ, e.dir).split(path.sep).join('/')}/\` (resumo.json, resumo.md${e.dashboard ? ', dashboard.html' : ''})`));
const crit = execucoes.flatMap((e) => (e.r.thresholds || []).filter((t) => !t.ok).map((t) => [`${nomeCen(e.r.meta.cenario)} (${dataBR(e.r.meta.inicio)})`, `\`${t.metrica}\` ${t.expressao}`]));
if (crit.length) {
  h3('Critérios não atendidos (thresholds do k6)');
  tabela(['Execução', 'Critério'], crit, ['l', 'l']);
}
const c0 = (principal || execucoes[execucoes.length - 1]).r.config;
p(`Configuração da execução principal: campo do arquivo \`${c0.cin.campo_arquivo}\`, campo do tipo \`${c0.cin.campo_tipo}\`, tempo-limite do cliente ${c0.cin.timeout}, autenticação \`${c0.auth.modo}\`, massa ${c0.massa.origem}${c0.massa.proporcao_sinteticas >= 0 ? ` (${pct(c0.massa.proporcao_sinteticas, 0)} sintéticas)` : ''}, até ${int(c0.carga.maxVus)} usuários virtuais.`);
h2('Apêndice B. Glossário');
tabela(
  ['Termo', 'Significado'],
  [
    ['Vazão', 'Uploads concluídos com sucesso por minuto'],
    ['p50 / p95 / p99', 'Tempo abaixo do qual ficam 50%, 95% e 99% dos envios'],
    ['Rajada', 'Pico de curta duração dentro da hora mais carregada (aqui, a hora de pico multiplicada pelo fator de rajada)'],
    ['Capacidade com leitura', 'Maior taxa de chegada atendida dentro dos critérios de erro, tempo e vazão e sem aumento das respostas sem texto, antes da primeira fase que os viola'],
    ['Capacidade só de resposta', 'O mesmo, sem olhar se a certidão foi lida: inclui respostas 201 sem texto (A17)'],
    ['Ruptura', 'Primeira fase do estresse que viola os critérios'],
    ['Sem texto', 'Upload aceito (2xx) sem texto extraído na resposta (A17)'],
    ['Usuário virtual (VU)', 'Simulação de um cidadão enviando certidões no k6'],
    ['Iteração descartada', 'Envio planejado que não começou porque todos os VUs estavam ocupados'],
    ['Token-broker', 'Processo local que mantém os tokens do SSO renovados a partir do login gov.br'],
    ['HML', 'Ambiente de homologação'],
  ],
  ['l', 'l']
);

// ----------------------------------------------------------------------------- renderização
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const inline = (s) =>
  esc(s)
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');

const cssTexto = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');

function html() {
  const corpo = B.map((b) => {
    if (b.t === 'h2') return `<h2>${inline(b.v)}</h2>`;
    if (b.t === 'h3') return `<h3>${inline(b.v)}</h3>`;
    if (b.t === 'p') return `<p${b.cls ? ` class="${b.cls}"` : ''}>${inline(b.v)}</p>`;
    if (b.t === 'ul' || b.t === 'ol') return `<${b.t}>${b.v.map((i) => `<li>${inline(i)}</li>`).join('')}</${b.t}>`;
    if (b.t === 'callout') return `<blockquote>${inline(b.v)}</blockquote>`;
    if (b.t === 'kpis') return `<div class="kpis">${b.v.map((k) => `<div class="kpi"><b>${inline(k.valor)}</b><span>${inline(k.texto)}</span></div>`).join('')}</div>`;
    if (b.t === 'achado') return `<div class="achado"><h4>${inline(b.titulo)}</h4>${b.linhas.map((l) => `<p>${inline(l)}</p>`).join('')}</div>`;
    if (b.t === 'table') {
      const al = (i) => (b.alinhar && b.alinhar[i] === 'r' ? ' class="r"' : '');
      return `<table><thead><tr>${b.cab.map((c, i) => `<th${al(i)}>${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.linhas.map((l) => `<tr>${l.map((c, i) => `<td${al(i)}>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
    }
    return '';
  }).join('\n');
  const meta = [
    cfg.autoria && `<b>Autoria:</b> ${esc(cfg.autoria)}`,
    cfg.equipe && `<b>Equipe:</b> ${esc(cfg.equipe)}`,
    `<b>Data:</b> ${dataBR(new Date().toISOString())}`,
  ].filter(Boolean).join(' &nbsp;&nbsp; ');
  const rodape = simulacao ? 'SIMULAÇÃO: execuções contra o simulador local; os números não representam o CIN Digital' : cfg.titulo;
  return `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(cfg.titulo)}</title>
<style>
@page { size: A4; margin: 16mm 15mm 18mm;
  @bottom-left { content: "${cssTexto(rodape)}"; font: 7.5pt 'Segoe UI', Arial, sans-serif; color: ${simulacao ? '#a00' : '#777'}; }
  @bottom-right { content: "Página " counter(page) " de " counter(pages); font: 7.5pt 'Segoe UI', Arial, sans-serif; color: #777; } }
:root { --t: #1b1b1b; --s: #5a5a5a; --l: #cfcfcf; }
body { font-family: Georgia, 'Times New Roman', serif; color: var(--t); font-size: 10.5pt; line-height: 1.5; max-width: 185mm; margin: 24px auto; padding: 0 12px; }
header { border-top: 3px solid var(--t); padding-top: 14px; margin-bottom: 8px; }
h1 { font-size: 25pt; line-height: 1.15; margin: 0 0 6px; }
.sub { color: var(--s); font-size: 12pt; margin: 0 0 10px; font-family: 'Segoe UI', Arial, sans-serif; }
.meta { font-family: 'Segoe UI', Arial, sans-serif; font-size: 8.5pt; color: var(--s); border-bottom: 1px solid var(--l); padding-bottom: 10px; }
.meta b { color: var(--t); }
h2 { font-family: 'Segoe UI', Arial, sans-serif; font-size: 13.5pt; border-top: 1px solid #999; padding-top: 10px; margin: 26px 0 8px; page-break-after: avoid; }
h3 { font-family: 'Segoe UI', Arial, sans-serif; font-size: 10.5pt; margin: 16px 0 6px; page-break-after: avoid; }
h4 { font-family: 'Segoe UI', Arial, sans-serif; font-size: 9.5pt; margin: 0 0 4px; }
p { margin: 6px 0; text-align: left; }
p.nota { font-family: 'Segoe UI', Arial, sans-serif; font-size: 8pt; color: var(--s); text-align: left; }
code { font-family: Consolas, 'Courier New', monospace; font-size: 8.5pt; background: #f2f2f2; padding: 0 2px; }
blockquote { border-left: 4px solid var(--t); margin: 12px 0; padding: 4px 12px; font-weight: bold; }
table { width: 100%; border-collapse: collapse; font-family: 'Segoe UI', Arial, sans-serif; font-size: 8pt; margin: 8px 0 10px; page-break-inside: auto; }
th { text-align: left; border-bottom: 1.5px solid var(--t); padding: 4px 5px; vertical-align: bottom; }
td { border-bottom: 1px solid var(--l); padding: 3px 5px; vertical-align: top; }
tr { page-break-inside: avoid; }
.r { text-align: right; white-space: nowrap; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); border-top: 2px solid var(--t); border-bottom: 1px solid var(--l); margin: 14px 0; page-break-inside: avoid; }
.kpi { padding: 8px 10px; border-right: 1px solid var(--l); font-family: 'Segoe UI', Arial, sans-serif; }
.kpi:last-child { border-right: 0; }
.kpi b { display: block; font-family: Georgia, serif; font-size: 18pt; margin-bottom: 4px; }
.kpi span { font-size: 7.8pt; color: var(--s); line-height: 1.35; display: block; }
.achado { font-family: 'Segoe UI', Arial, sans-serif; font-size: 8.5pt; margin: 10px 0 14px; page-break-inside: avoid; }
.achado p { margin: 2px 0; text-align: left; }
ul, ol { margin: 6px 0 6px 20px; padding: 0; } li { margin: 3px 0; }
a { color: inherit; }
@media print { body { margin: 0; max-width: none; } a { text-decoration: none; } }
</style></head><body>
<header><h1>${esc(cfg.titulo)}</h1><p class="sub">${esc(cfg.subtitulo)}</p>
<div class="meta">${meta}<br><b>Ambiente:</b> ${esc(cfg.ambiente)} &nbsp;&nbsp; <b>Alvo:</b> ${esc(cfg.alvo)}<br><b>Relacionados:</b> ${esc(cfg.relacionados)}</div></header>
${corpo}
</body></html>`;
}

function md() {
  const L = [`# ${cfg.titulo}`, '', `_${cfg.subtitulo}_`, ''];
  const meta = [cfg.autoria && `**Autoria:** ${cfg.autoria}`, cfg.equipe && `**Equipe:** ${cfg.equipe}`, `**Data:** ${dataBR(new Date().toISOString())}`, `**Ambiente:** ${cfg.ambiente}`, `**Alvo:** ${cfg.alvo}`].filter(Boolean);
  L.push(meta.join(' · '), '', `**Relacionados:** ${cfg.relacionados}`, '');
  for (const b of B) {
    if (b.t === 'h2') L.push(`## ${b.v}`, '');
    else if (b.t === 'h3') L.push(`### ${b.v}`, '');
    else if (b.t === 'p') L.push(b.cls === 'nota' ? `_${b.v}_` : b.v, '');
    else if (b.t === 'ul') L.push(...b.v.map((i) => `- ${i}`), '');
    else if (b.t === 'ol') L.push(...b.v.map((i, k) => `${k + 1}. ${i}`), '');
    else if (b.t === 'callout') L.push(`> ${b.v}`, '');
    else if (b.t === 'kpis') L.push('| ' + b.v.map((k) => `**${k.valor}**`).join(' | ') + ' |', '|' + b.v.map(() => ' --- ').join('|') + '|', '| ' + b.v.map((k) => k.texto).join(' | ') + ' |', '');
    else if (b.t === 'achado') L.push(`#### ${b.titulo}`, '', ...b.linhas.flatMap((l) => [l, '']));
    else if (b.t === 'table') {
      L.push('| ' + b.cab.join(' | ') + ' |');
      L.push('|' + b.cab.map((_, i) => (b.alinhar && b.alinhar[i] === 'r' ? ' ---: ' : ' --- ')).join('|') + '|');
      b.linhas.forEach((l) => L.push('| ' + l.map((c) => String(c).replace(/\|/g, '\\|')).join(' | ') + ' |'));
      L.push('');
    }
  }
  return L.join('\n');
}

const arqHtml = path.join(pastaSaida, 'RELATORIO-EXECUTIVO.html');
const arqMd = path.join(pastaSaida, 'RELATORIO-EXECUTIVO.md');
mkdirSync(pastaSaida, { recursive: true });
writeFileSync(arqHtml, html());
writeFileSync(arqMd, md());
console.log(`\nRelatório executivo gerado a partir de ${execucoes.length} execução(ões):`);
console.log(`  ${arqHtml}   (abra no navegador${argv.includes('--pdf') ? '' : '; para PDF: --pdf ou Ctrl+P > Salvar como PDF'})`);
console.log(`  ${arqMd}`);
console.log(`Achados: ${achados.length} automáticos${manuais.length ? ` + ${manuais.length} manuais` : ''} | ${achados.filter((a) => ['Crítica', 'Alta'].includes(a.gravidade)).length} de gravidade Crítica/Alta`);

// ----------------------------------------------------------------------------- PDF (opcional)
if (argv.includes('--pdf')) {
  const arqPdf = path.join(pastaSaida, 'RELATORIO-EXECUTIVO.pdf');
  const r = gerarPdf(arqHtml, arqPdf);
  if (r.ok) console.log(`  ${arqPdf}   (PDF, ${r.kb} KB)`);
  else {
    console.error(`Não foi possível gerar o PDF: ${r.msg}`);
    console.error('Alternativa: abra o HTML no navegador e use Ctrl+P > Salvar como PDF.');
    process.exitCode = 1;
  }
}

function acharNavegador() {
  const pf = process.env.ProgramFiles || 'C:/Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:/Program Files (x86)';
  const local = process.env.LOCALAPPDATA || '';
  return [
    process.env.NAVEGADOR_PDF,
    path.join(pf86, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(pf, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(pf, 'Google/Chrome/Application/chrome.exe'),
    path.join(pf86, 'Google/Chrome/Application/chrome.exe'),
    local && path.join(local, 'Google/Chrome/Application/chrome.exe'),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/microsoft-edge',
  ].find((c) => c && existsSync(c));
}

function gerarPdf(arqHtml, arqPdf) {
  const nav = acharNavegador();
  if (!nav) return { ok: false, msg: 'Edge/Chrome não encontrado (defina NAVEGADOR_PDF com o caminho do executável).' };
  try {
    if (existsSync(arqPdf)) rmSync(arqPdf);
  } catch {
    return { ok: false, msg: `${arqPdf} está aberto em outro programa; feche-o e rode de novo.` };
  }
  // perfil temporário: não interfere no navegador que estiver aberto
  const perfil = mkdtempSync(path.join(os.tmpdir(), 'relatorio-pdf-'));
  const r = spawnSync(
    nav,
    ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', `--user-data-dir=${perfil}`, '--no-pdf-header-footer', '--print-to-pdf-no-header', `--print-to-pdf=${arqPdf}`, pathToFileURL(arqHtml).href],
    { encoding: 'utf8', timeout: 180000 }
  );
  try {
    rmSync(perfil, { recursive: true, force: true });
  } catch {
    /* o navegador pode demorar a soltar o perfil; é só uma pasta temporária */
  }
  if (!existsSync(arqPdf)) return { ok: false, msg: `${path.basename(nav)} não gerou o arquivo (${(r.error && r.error.message) || (r.stderr || '').trim().split('\n').slice(-2).join(' ') || 'sem detalhes'}).` };
  return { ok: true, kb: Math.round(statSync(arqPdf).size / 1024) };
}
