// =============================================================================
// Modelo de carga. Referência (e-mail da AGTIC/ATI): pico real de 7.000 a 8.000 requisições entre
// 08h e 12h. Cada "requisição" é tratada como um upload de certidão com OCR.
//
//   média da janela  = TOTAL / (HORAS x 60)                 -> 8.000 / 240 min = 33,3 uploads/min
//   hora de pico     = TOTAL x maior fatia da distribuição  -> 8.000 x 30% / 60 = 40 uploads/min
//   rajada           = hora de pico x PICO_FATOR_RAJADA     -> 40 x 2 = 80 uploads/min (1,33/s)
//
// Cenários (CENARIO=...):
//   smoke     1 VU, um arquivo por categoria da massa: valida autenticação, contrato e leitura
//   media     carga média da janela, sustentada (padrão 30 min)
//   pico      hora de pico sustentada + rajada de 10 min (x2) + retorno
//   spike     abertura do atendimento: salto súbito para SPIKE_RPM e recuperação
//   janela    as 4 horas (08h-12h) com a distribuição horária: reproduz o volume total (~8.000)
//   estresse  degraus crescentes até a ruptura (para sozinho se o sucesso cair abaixo de 50%)
//   constante taxa fixa TAXA_RPM por DURACAO (uso livre)
// =============================================================================
import exec from 'k6/execution';
import { CFG } from './config.js';
import { STATUS_CONHECIDOS } from './metricas.js';

export const CENARIOS_VALIDOS = ['smoke', 'media', 'pico', 'spike', 'janela', 'estresse', 'constante'];

export function referencias() {
  const c = CFG.carga;
  let dist = c.distribuicao.slice(0, Math.max(1, Math.round(c.horas)));
  while (dist.length < Math.round(c.horas)) dist.push(1 / c.horas);
  const soma = dist.reduce((a, b) => a + b, 0) || 1;
  dist = dist.map((p) => p / soma);
  const porHoraRpm = dist.map((p) => (c.total * p) / 60);
  const media = c.total / (c.horas * 60);
  const picoHora = Math.max.apply(null, porHoraRpm);
  return {
    total_janela: c.total,
    horas: c.horas,
    hora_inicio: c.horaInicio,
    distribuicao: dist,
    por_hora_rpm: porHoraRpm,
    media_rpm: media,
    pico_hora_rpm: picoHora,
    rajada_rpm: picoHora * c.fatorRajada,
    fator_rajada: c.fatorRajada,
  };
}

function r(x) {
  return Math.max(0, Math.round(x));
}

// estagios: [ [fase, duracao_s, alvo_rpm], ... ] -> plano com stages do k6 e fases para o relatório
function montarPlano(nome, descricao, objetivo, estagios, extras) {
  const stages = [];
  const fases = [];
  let t = 0;
  let anterior = 0;
  let total = 0;
  let maxRpm = 0;
  estagios.forEach(function (e) {
    const fase = e[0];
    const dur = Math.max(1, Math.round(e[1]));
    const alvo = r(e[2]);
    stages.push({ target: alvo, duration: `${dur}s` });
    const planejado = ((anterior + alvo) / 2) * (dur / 60);
    let f = fases.length ? fases[fases.length - 1] : null;
    if (!f || f.nome !== fase) {
      f = { nome: fase, inicio_s: t, fim_s: t, planejado: 0, alvo_rpm: null };
      fases.push(f);
    }
    f.fim_s = t + dur;
    f.planejado += planejado;
    if (anterior === alvo) f.alvo_rpm = alvo; // trecho sustentado
    else if (f.alvo_rpm === null) f.alvo_rpm_rampa = alvo;
    total += planejado;
    t += dur;
    anterior = alvo;
    if (alvo > maxRpm) maxRpm = alvo;
  });
  fases.forEach((f) => {
    f.planejado = Math.round(f.planejado);
    f.duracao_s = f.fim_s - f.inicio_s;
  });
  const pre = Math.min(CFG.carga.maxVus, Math.max(2, Math.ceil((maxRpm / 60) * CFG.carga.latenciaEstimadaS * 1.2)));
  return Object.assign(
    {
      nome: nome,
      descricao: descricao,
      objetivo: objetivo,
      executor: 'ramping-arrival-rate',
      fases: fases,
      total_planejado: Math.round(total),
      duracao_s: t,
      pico_rpm: maxRpm,
      referencias: referencias(),
      cenarioK6: {
        executor: 'ramping-arrival-rate',
        startRate: 0,
        timeUnit: '1m',
        preAllocatedVUs: pre,
        maxVUs: Math.max(pre, CFG.carga.maxVus),
        stages: stages,
        gracefulStop: CFG.carga.gracefulStop,
      },
    },
    extras || {}
  );
}

export function planoDoCenario(nome) {
  const c = CFG.carga;
  const ref = referencias();
  const media = ref.media_rpm;
  const pico = ref.pico_hora_rpm;
  const rajada = ref.rajada_rpm;
  // Subida e pós-rajada acompanham a sustentação (30 min -> 5 min de subida e 10 min de pós-rajada).
  const subida = Math.max(60, Math.min(300, c.sustentacaoS / 6));
  const posRajada = Math.max(60, Math.min(540, c.sustentacaoS / 3));

  switch (nome) {
    case 'smoke': {
      const it = c.smokeIteracoes > 0 ? c.smokeIteracoes : 0; // 0 = decidido pelo script (1 por categoria)
      return {
        nome: 'smoke',
        descricao: '1 usuário virtual, envios sequenciais',
        objetivo: 'Validar autenticação, contrato do upload e leitura do OCR antes da carga',
        executor: 'per-vu-iterations',
        fases: [{ nome: 'smoke', inicio_s: 0, fim_s: 0, planejado: it, alvo_rpm: null }],
        total_planejado: it,
        duracao_s: 0,
        pico_rpm: 0,
        referencias: ref,
        sequencial: true,
        cenarioK6: { executor: 'per-vu-iterations', vus: 1, iterations: it || 1, maxDuration: '30m', gracefulStop: '2m' },
      };
    }
    case 'media':
      return montarPlano(
        'media',
        `Carga média da janela: ${fmt(media)} uploads/min sustentados por ${min(c.sustentacaoS)} min`,
        'Verificar o comportamento com a demanda média do período de pico (08h-12h)',
        [
          ['subida', subida, media],
          ['sustentacao', c.sustentacaoS, media],
          ['descida', 60, 0],
        ]
      );
    case 'pico':
      return montarPlano(
        'pico',
        `Hora de pico: ${fmt(pico)} uploads/min por ${min(c.sustentacaoS)} min, rajada de ${fmt(rajada)}/min por ${min(c.rajadaDuracaoS)} min`,
        'Verificar se a hora mais carregada e as rajadas dentro dela são atendidas dentro dos critérios',
        [
          ['subida', subida, pico],
          ['hora_pico', c.sustentacaoS, pico],
          ['rajada', 60, rajada],
          ['rajada', Math.max(60, c.rajadaDuracaoS - 60), rajada],
          ['pos_rajada', 60, pico],
          ['pos_rajada', posRajada, pico],
          ['descida', 60, 0],
        ]
      );
    case 'spike':
      return montarPlano(
        'spike',
        `Salto de ${fmt(media)} para ${fmt(c.spikeRpm)} uploads/min em 30 s, por ${min(c.spikeDuracaoS)} min`,
        'Simular a abertura do atendimento (todos chegando ao mesmo tempo) e medir a recuperação',
        [
          ['base', 60, media],
          ['base', 240, media],
          ['spike', 30, c.spikeRpm],
          ['spike', c.spikeDuracaoS, c.spikeRpm],
          ['recuperacao', 30, media],
          ['recuperacao', 270, media],
          ['descida', 60, 0],
        ]
      );
    case 'janela': {
      const h = c.horaS;
      const rampa = Math.max(30, Math.round((h * 2) / 60));
      const est = [];
      ref.por_hora_rpm.forEach(function (rpm, i) {
        const nomeFase = `h${String(Math.floor(c.horaInicio + i)).padStart(2, '0')}`;
        est.push([nomeFase, rampa, rpm]);
        est.push([nomeFase, h - rampa, rpm]);
      });
      est.push(['descida', 60, 0]);
      return montarPlano(
        'janela',
        `Janela completa de ${ref.horas} h (${String(c.horaInicio).padStart(2, '0')}h-${String(c.horaInicio + ref.horas).padStart(2, '0')}h), ` +
          `${ref.por_hora_rpm.map(fmt).join(' / ')} uploads/min por hora` +
          (h !== 3600 ? ` (hora comprimida para ${min(h)} min)` : ''),
        `Reproduzir o volume real do período de pico (${fmtInt(c.total)} requisições) e verificar estabilidade ao longo da janela`,
        est
      );
    }
    case 'estresse': {
      const est = [];
      c.estresseDegraus.forEach(function (rpm, i) {
        const f = `d${String(i + 1).padStart(2, '0')}_${Math.round(rpm)}rpm`;
        est.push([f, 60, rpm]);
        est.push([f, Math.max(30, c.estresseDegrauS - 60), rpm]);
      });
      est.push(['descida', 60, 0]);
      return montarPlano(
        'estresse',
        `Degraus de ${min(c.estresseDegrauS)} min: ${c.estresseDegraus.join(', ')} uploads/min`,
        'Encontrar a vazão máxima sustentada e o ponto de ruptura; comparar com a rajada de pico',
        est,
        { abortar: true }
      );
    }
    case 'constante':
      return montarPlano(
        'constante',
        `Taxa constante de ${fmt(c.constanteRpm)} uploads/min por ${min(c.constanteS)} min`,
        'Uso livre (ensaios pontuais)',
        [
          ['subida', 60, c.constanteRpm],
          ['constante', c.constanteS, c.constanteRpm],
          ['descida', 30, 0],
        ]
      );
    default:
      throw new Error(`CENARIO inválido: "${nome}". Use: ${CENARIOS_VALIDOS.join(', ')}`);
  }
}

function fmt(x) {
  return (Math.round(x * 10) / 10).toString().replace('.', ',');
}
function fmtInt(x) {
  return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}
function min(s) {
  return fmt(s / 60);
}

// Monta as options do k6: cenário, critérios (SLO) e "submétricas" por fase/categoria/status
// (thresholds ">=0" sempre passam; servem só para o k6 entregar esses recortes ao resumo).
export function montarOpcoes(alvo, plano, categorias) {
  const th = {};
  const s = CFG.slo;
  th['ocr_upload_ok'] = [`rate>=${1 - s.erroMax}`];
  th['ocr_sem_texto'] = [`rate<=${s.semTextoMax}`];
  th['ocr_tempo_total'] = [`p(95)<=${s.p95Ms}`, `p(99)<=${s.p99Ms}`];
  th['checks'] = [`rate>=${s.checksMin}`];
  if (plano.executor === 'ramping-arrival-rate') {
    th['dropped_iterations'] = [`count<=${Math.max(1, Math.floor(plano.total_planejado * 0.01))}`];
  }
  if (plano.abortar) {
    th['ocr_upload_ok'].push({ threshold: `rate>=${CFG.carga.estresseAbortarAbaixo}`, abortOnFail: true, delayAbortEval: '3m' });
  }

  plano.fases.forEach(function (f) {
    th[`ocr_upload_ok{fase:${f.nome}}`] = ['rate>=0'];
    th[`ocr_tempo_total{fase:${f.nome}}`] = ['p(95)>=0'];
    th[`ocr_sem_texto{fase:${f.nome}}`] = ['rate>=0'];
    th[`upload_erro_conexao{fase:${f.nome}}`] = ['count>=0'];
  });
  (categorias || []).forEach(function (c) {
    th[`ocr_upload_ok{categoria:${c}}`] = ['rate>=0'];
    th[`ocr_tempo_total{categoria:${c}}`] = ['p(95)>=0'];
    th[`ocr_sem_texto{categoria:${c}}`] = ['rate>=0'];
    th[`ocr_nao_aprovado{categoria:${c}}`] = ['rate>=0'];
    th[`ocr_sem_campos{categoria:${c}}`] = ['rate>=0'];
    th[`ocr_duracao_sem_texto{categoria:${c}}`] = ['p(95)>=0'];
  });
  ['real', 'sintetica'].forEach(function (o) {
    th[`ocr_upload_ok{origem:${o}}`] = ['rate>=0'];
    th[`ocr_sem_texto{origem:${o}}`] = ['rate>=0'];
    th[`ocr_tempo_total{origem:${o}}`] = ['p(95)>=0'];
  });
  STATUS_CONHECIDOS.forEach(function (st) {
    th[`upload_status{status:${st}}`] = ['count>=0'];
  });

  const sc = {};
  sc[plano.nome] = Object.assign({ tags: { cenario: plano.nome } }, plano.cenarioK6);
  return {
    scenarios: sc,
    thresholds: th,
    summaryTrendStats: ['avg', 'min', 'med', 'max', 'p(90)', 'p(95)', 'p(99)', 'count'],
    tags: { alvo: alvo },
    setupTimeout: '3m',
    userAgent: 'k6-teste-carga-cin-ocr/1.0 (homologacao)',
  };
}

// Fase do plano em que a iteração começou (tag "fase" das métricas).
export function faseAtual(plano) {
  if (plano.executor !== 'ramping-arrival-rate') return plano.fases[0].nome;
  const t = (Date.now() - exec.scenario.startTime) / 1000;
  for (let i = 0; i < plano.fases.length; i++) if (t < plano.fases[i].fim_s) return plano.fases[i].nome;
  return plano.fases[plano.fases.length - 1].nome;
}

export function textoDoPlano(plano, alvo) {
  const ref = plano.referencias;
  const linhas = [];
  linhas.push('');
  linhas.push('==================== PLANO DE CARGA ====================');
  linhas.push(`Alvo: ${alvo === 'ia' ? 'Plataforma de IA (extração direta)' : 'CIN Digital (upload de certidão + OCR)'}`);
  linhas.push(`Cenário: ${plano.nome} | ${plano.descricao}`);
  linhas.push(`Objetivo: ${plano.objetivo}`);
  linhas.push(
    `Referência: ${fmtInt(ref.total_janela)} req em ${ref.horas} h | média ${fmt(ref.media_rpm)}/min | hora de pico ${fmt(ref.pico_hora_rpm)}/min | rajada ${fmt(
      ref.rajada_rpm
    )}/min (${fmt(ref.rajada_rpm / 60)}/s)`
  );
  if (plano.executor === 'ramping-arrival-rate') {
    linhas.push(`Duração: ${min(plano.duracao_s)} min | envios planejados: ~${fmtInt(plano.total_planejado)} | VUs: ${plano.cenarioK6.preAllocatedVUs} a ${plano.cenarioK6.maxVUs}`);
    linhas.push('Fases:');
    plano.fases.forEach((f) => {
      linhas.push(
        `  - ${f.nome.padEnd(14)} ${min(f.inicio_s).padStart(6)} a ${min(f.fim_s).padStart(6)} min | ` +
          `${f.alvo_rpm !== null ? fmt(f.alvo_rpm) + '/min' : 'rampa'} | ~${fmtInt(f.planejado)} envios`
      );
    });
  } else {
    linhas.push(`Envios: ${plano.cenarioK6.iterations} (sequenciais)`);
  }
  linhas.push(`Critérios: sucesso >= ${(1 - CFG.slo.erroMax) * 100}% | sem texto <= ${CFG.slo.semTextoMax * 100}% | p95 <= ${CFG.slo.p95Ms / 1000} s | p99 <= ${CFG.slo.p99Ms / 1000} s`);
  linhas.push('========================================================');
  return linhas.join('\n');
}
