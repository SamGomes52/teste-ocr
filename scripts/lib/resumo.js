// =============================================================================
// Resumo de cada execução (handleSummary): grava resumo.json (lido pelo gerador do relatório
// executivo), resumo.md (leitura rápida) e imprime um resumo em português no console.
// Também detecta achados automaticamente (sem texto, erros, latência, vazão, capacidade...).
// =============================================================================
import { CFG, PROJETO_DIR, configPublica } from './config.js';
import { STATUS_CONHECIDOS } from './metricas.js';

const ORDEM_GRAVIDADE = ['Crítica', 'Alta', 'Média', 'Baixa', 'Informativa'];

function separarSubmetrica(nome) {
  const m = /^([^{]+)\{(.+)\}$/.exec(nome);
  if (!m) return null;
  const tags = {};
  m[2].split(',').forEach(function (p) {
    const i = p.indexOf(':');
    if (i > 0) tags[p.slice(0, i).trim()] = p.slice(i + 1).trim();
  });
  return { base: m[1], tags: tags };
}

function pct(x, casas) {
  if (x === null || x === undefined || !isFinite(x)) return '—';
  return (x * 100).toFixed(casas === undefined ? 1 : casas).replace('.', ',') + '%';
}
function seg(ms) {
  if (ms === null || ms === undefined || !isFinite(ms)) return '—';
  return (ms / 1000).toFixed(1).replace('.', ',') + ' s';
}
function n1(x) {
  if (x === null || x === undefined || !isFinite(x)) return '—';
  return (Math.round(x * 10) / 10).toString().replace('.', ',');
}
function int(x) {
  if (x === null || x === undefined || !isFinite(x)) return '—';
  return String(Math.round(x)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

function estatTrend(vals) {
  if (!vals) return null;
  return { count: vals.count || 0, min: vals.min, med: vals.med, avg: vals.avg, p90: vals['p(90)'], p95: vals['p(95)'], p99: vals['p(99)'], max: vals.max };
}

export function gerarResumo(data, ctx) {
  const metr = data.metrics || {};
  const plano = ctx.plano;
  const val = (nome) => (metr[nome] ? metr[nome].values : null);
  const sub = {}; // sub[base][tag][valor] = values
  Object.keys(metr).forEach(function (k) {
    const s = separarSubmetrica(k);
    if (!s) return;
    const chaves = Object.keys(s.tags);
    if (chaves.length !== 1) return;
    const t = chaves[0];
    sub[s.base] = sub[s.base] || {};
    sub[s.base][t] = sub[s.base][t] || {};
    sub[s.base][t][s.tags[t]] = metr[k].values;
  });
  const subv = (base, tag, valor) => (sub[base] && sub[base][tag] && sub[base][tag][valor]) || null;

  const duracaoS = (data.state && data.state.testRunDurationMs ? data.state.testRunDurationMs : 0) / 1000;
  const ok = val('ocr_upload_ok') || { passes: 0, fails: 0, rate: 0 };
  const tentativas = (ok.passes || 0) + (ok.fails || 0);
  const sucessos = ok.passes || 0;
  const semTexto = val('ocr_sem_texto') || { passes: 0, fails: 0, rate: 0 };
  const baseTexto = (semTexto.passes || 0) + (semTexto.fails || 0);
  const naoAprov = val('ocr_nao_aprovado') || { passes: 0, fails: 0, rate: 0 };
  const semCampos = val('ocr_sem_campos') || { passes: 0, fails: 0, rate: 0 };
  const dropped = (val('dropped_iterations') || {}).count || 0;
  const janelaAtivaS = plano.executor === 'ramping-arrival-rate' && plano.duracao_s > 0 ? plano.duracao_s : duracaoS;

  const status = {};
  let totalStatus = 0;
  STATUS_CONHECIDOS.forEach(function (st) {
    const v = subv('upload_status', 'status', String(st));
    if (v && v.count) {
      status[String(st)] = v.count;
      totalStatus += v.count;
    }
  });
  const totalUpload = (val('upload_status') || {}).count || 0;
  if (totalUpload > totalStatus) status['outros'] = totalUpload - totalStatus;
  const soma = (filtro) => Object.keys(status).filter(filtro).reduce((a, k) => a + status[k], 0);

  const porFase = plano.fases
    .map(function (f) {
      const o = subv('ocr_upload_ok', 'fase', f.nome) || { passes: 0, fails: 0 };
      const tent = (o.passes || 0) + (o.fails || 0);
      const st = subv('ocr_sem_texto', 'fase', f.nome);
      const tt = subv('ocr_tempo_total', 'fase', f.nome);
      const dur = f.duracao_s || janelaAtivaS;
      return {
        nome: f.nome,
        inicio_s: f.inicio_s,
        fim_s: f.fim_s,
        duracao_s: dur,
        alvo_rpm: f.alvo_rpm,
        planejado: f.planejado || null,
        // média planejada na fase (inclui a rampa vinda da fase anterior); compare com vazao_ok_rpm
        media_planejada_rpm: f.planejado && dur > 0 ? f.planejado / (dur / 60) : null,
        tentativas: tent,
        sucessos: o.passes || 0,
        vazao_ok_rpm: dur > 0 ? (o.passes || 0) / (dur / 60) : null,
        atingimento: f.planejado ? (o.passes || 0) / f.planejado : null,
        taxa_falha: tent ? (o.fails || 0) / tent : null,
        sem_texto: st && st.passes + st.fails ? st.rate : null,
        p95_ms: tt && tt.count ? tt['p(95)'] : null,
        erros_conexao: (subv('upload_erro_conexao', 'fase', f.nome) || {}).count || 0,
      };
    })
    .filter((f) => f.tentativas > 0 || f.alvo_rpm !== null);

  const categorias = Object.keys((sub['ocr_upload_ok'] && sub['ocr_upload_ok'].categoria) || {});
  const porCategoria = categorias
    .map(function (c) {
      const o = subv('ocr_upload_ok', 'categoria', c) || {};
      const tent = (o.passes || 0) + (o.fails || 0);
      const st = subv('ocr_sem_texto', 'categoria', c);
      const na = subv('ocr_nao_aprovado', 'categoria', c);
      const sc = subv('ocr_sem_campos', 'categoria', c);
      const tt = subv('ocr_tempo_total', 'categoria', c);
      const tst = subv('ocr_duracao_sem_texto', 'categoria', c);
      return {
        categoria: c,
        tentativas: tent,
        sucessos: o.passes || 0,
        taxa_falha: tent ? (o.fails || 0) / tent : null,
        sem_texto: st && st.passes + st.fails ? st.rate : null,
        nao_aprovado: na && na.passes + na.fails ? na.rate : null,
        sem_campos: sc && sc.passes + sc.fails ? sc.rate : null,
        p95_ms: tt && tt.count ? tt['p(95)'] : null,
        p95_sem_texto_ms: tst && tst.count ? tst['p(95)'] : null,
      };
    })
    .filter((c) => c.tentativas > 0)
    .sort((a, b) => (b.sem_texto || 0) - (a.sem_texto || 0));

  const porOrigem = ['real', 'sintetica']
    .map(function (o) {
      const u = subv('ocr_upload_ok', 'origem', o) || {};
      const tent = (u.passes || 0) + (u.fails || 0);
      const st = subv('ocr_sem_texto', 'origem', o);
      const tt = subv('ocr_tempo_total', 'origem', o);
      return { origem: o, tentativas: tent, sucessos: u.passes || 0, sem_texto: st && st.passes + st.fails ? st.rate : null, p95_ms: tt && tt.count ? tt['p(95)'] : null };
    })
    .filter((o) => o.tentativas > 0);

  const thresholds = [];
  Object.keys(metr).forEach(function (k) {
    const th = metr[k].thresholds;
    if (!th) return;
    Object.keys(th).forEach(function (expr) {
      if (/>=0$/.test(expr.replace(/\s/g, ''))) return; // recortes auxiliares
      thresholds.push({ metrica: k, expressao: expr, ok: th[expr].ok });
    });
  });

  const R = {
    tentativas: tentativas,
    sucessos: sucessos,
    falhas: ok.fails || 0,
    taxa_sucesso: tentativas ? sucessos / tentativas : null,
    vazao_ok_rpm: janelaAtivaS > 0 ? sucessos / (janelaAtivaS / 60) : null,
    planejado: plano.total_planejado || null,
    iteracoes_descartadas: dropped,
    atingimento: plano.total_planejado ? sucessos / plano.total_planejado : null,
    tempo: estatTrend(val('ocr_tempo_total')),
    tempo_com_texto: estatTrend(val('ocr_duracao_com_texto')),
    tempo_sem_texto: estatTrend(val('ocr_duracao_sem_texto')),
    sem_texto: { taxa: baseTexto ? semTexto.rate : null, qtd: semTexto.passes || 0, base: baseTexto },
    nao_aprovado: { taxa: naoAprov.passes + naoAprov.fails ? naoAprov.rate : null, qtd: naoAprov.passes || 0, base: naoAprov.passes + naoAprov.fails },
    sem_campos: { taxa: semCampos.passes + semCampos.fails ? semCampos.rate : null, qtd: semCampos.passes || 0, base: semCampos.passes + semCampos.fails },
    campos_medio: (val('ocr_campos_preenchidos') || {}).avg,
    tamanho_texto_medio: (val('ocr_tamanho_texto') || {}).avg,
    status: status,
    status_5xx: soma((k) => /^5/.test(k)),
    status_4xx: soma((k) => /^4/.test(k)),
    erros_conexao: (val('upload_erro_conexao') || {}).count || 0,
    respostas_html: (val('upload_resposta_html') || {}).count || 0,
    auth_falhas: (val('auth_falhas') || {}).count || 0,
    retry_401: (val('upload_retry_401') || {}).count || 0,
    ia_timeout_polling: (val('ia_timeout_polling') || {}).count || 0,
    ia_job_falhou: (val('ia_job_falhou') || {}).count || 0,
    dados_enviados_mb: ((val('upload_bytes_enviados') || {}).count || 0) / 1048576,
    vus_max: (val('vus_max') || {}).max || (val('vus_max') || {}).value || null,
    checks: val('checks') ? { taxa: val('checks').rate, passes: val('checks').passes, fails: val('checks').fails } : null,
    por_fase: porFase,
    por_categoria: porCategoria,
    por_origem: porOrigem,
  };

  const capacidade = calcularCapacidade(porFase, plano);
  const det = detectarAchados(R, plano, capacidade);
  const agora = new Date();
  const inicio = (data.setup_data && data.setup_data.inicio) || new Date(agora.getTime() - duracaoS * 1000).toISOString();

  const resumo = {
    versao: 1,
    meta: {
      alvo: ctx.alvo,
      cenario: plano.nome,
      descricao: plano.descricao,
      objetivo: plano.objetivo,
      inicio: inicio,
      fim: agora.toISOString(),
      duracao_s: duracaoS,
      endpoint: ctx.endpoint,
      url_alvo: ctx.urlAlvo,
      usuarios: ctx.usuarios || null,
      simulacao: /127\.0\.0\.1|localhost/i.test(ctx.urlAlvo || ''),
      thresholds_ok: thresholds.every((t) => t.ok),
    },
    config: configPublica(),
    massa: ctx.massa,
    plano: {
      executor: plano.executor,
      total_planejado: plano.total_planejado,
      duracao_s: plano.duracao_s,
      pico_rpm: plano.pico_rpm,
      fases: plano.fases,
      referencias: plano.referencias,
    },
    resultado: R,
    capacidade: capacidade,
    thresholds: thresholds,
    achados: det.achados,
    positivos: det.positivos,
  };

  const dir = diretorioSaida(ctx, agora);
  const saida = {};
  saida[dir + 'resumo.json'] = JSON.stringify(resumo, null, 2);
  saida[dir + 'resumo.md'] = markdownDaExecucao(resumo);
  saida.stdout = textoConsole(resumo, dir);
  return saida;
}

function diretorioSaida(ctx, agora) {
  if (CFG.saida.dir) {
    const d = CFG.saida.dir.replace(/\\/g, '/');
    return d.endsWith('/') ? d : d + '/';
  }
  const ts = agora.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  return `${PROJETO_DIR}relatorios/${ts}_${ctx.alvo}_${ctx.plano.nome}_manual/`;
}

// Capacidade, avaliada fase a fase a partir da 1ª (só enquanto a carga sobe), parando na primeira que não cumpre o critério:
// - de resposta: falhas <= SLO, p95 <= SLO e >= 90% dos envios planejados concluídos com sucesso;
// - com leitura: o mesmo e, além disso, "sem texto" sem piorar em relação à 1ª fase
//   (até a taxa da 1ª fase + 10 p.p., ou o critério absoluto, o que for maior). É a que importa para o
//   cidadão: um 201 sem texto (A17) conta como resposta, mas não como certidão lida.
// quando o valor arredondado coincide com o limite, mostra 2 casas (ex.: 6,01 s > 6,0 s)
function segPreciso(ms, limite) {
  return seg(ms) === seg(limite) ? `${(ms / 1000).toFixed(2).replace('.', ',')} s` : seg(ms);
}

// "80 uploads/min" ou, se nem a 1ª fase cumpriu o critério, "abaixo de 40 uploads/min"
export function textoCap(rpm, fase, ruptura) {
  if (!fase && ruptura) return `abaixo de ${n1(ruptura.alvo_rpm)} uploads/min`;
  return `${n1(rpm)} uploads/min`;
}

function calcularCapacidade(porFase, plano) {
  // só o trecho em que a carga sobe: fases depois de uma queda (pós-rajada, descida) são de recuperação, não degraus
  const avaliaveis = [];
  for (const f of porFase) {
    if (f.alvo_rpm === null || !(f.alvo_rpm > 0) || f.nome === 'descida') continue;
    if (avaliaveis.length && f.alvo_rpm < avaliaveis[avaliaveis.length - 1].alvo_rpm) break;
    if (f.tentativas >= 5) avaliaveis.push(f);
  }
  if (avaliaveis.length < 2 && plano.nome !== 'estresse') return null;
  if (!avaliaveis.length) return null;
  const base = avaliaveis[0].sem_texto;
  const limiteSemTexto = base === null ? null : Math.max(CFG.slo.semTextoMax, base + 0.1);
  const resumoFase = (f) => ({ fase: f.nome, alvo_rpm: f.alvo_rpm, vazao_ok_rpm: f.vazao_ok_rpm, p95_ms: f.p95_ms, sem_texto: f.sem_texto });
  let sustentada = null;
  let ruptura = null;
  let leitura = null;
  let rupturaLeitura = null;
  for (let i = 0; i < avaliaveis.length && !ruptura; i++) {
    const f = avaliaveis[i];
    const motivos = [];
    if (f.taxa_falha !== null && f.taxa_falha > CFG.slo.erroMax) motivos.push(`falhas ${pct(f.taxa_falha)}`);
    if (f.p95_ms !== null && f.p95_ms > CFG.slo.p95Ms) motivos.push(`p95 ${segPreciso(f.p95_ms, CFG.slo.p95Ms)} (limite ${seg(CFG.slo.p95Ms)})`);
    if (f.atingimento !== null && f.atingimento < 0.9) motivos.push(`só ${pct(f.atingimento, 0)} dos envios planejados concluídos`);
    if (motivos.length) ruptura = { fase: f.nome, alvo_rpm: f.alvo_rpm, motivos: motivos };
    else if (!sustentada || f.alvo_rpm >= sustentada.alvo_rpm) sustentada = resumoFase(f);
    if (!rupturaLeitura) {
      const ml = motivos.slice();
      if (limiteSemTexto !== null && f.sem_texto !== null && f.sem_texto > limiteSemTexto + 1e-9) ml.push(`sem texto ${pct(f.sem_texto)} (limite ${pct(limiteSemTexto)})`);
      if (ml.length) rupturaLeitura = { fase: f.nome, alvo_rpm: f.alvo_rpm, motivos: ml };
      else if (!leitura || f.alvo_rpm >= leitura.alvo_rpm) leitura = resumoFase(f);
    }
  }
  return {
    sustentada_rpm: sustentada ? sustentada.alvo_rpm : 0,
    fase_sustentada: sustentada ? sustentada.fase : null,
    sustentada: sustentada,
    ruptura: ruptura,
    com_leitura_rpm: leitura ? leitura.alvo_rpm : 0,
    fase_com_leitura: leitura ? leitura.fase : null,
    ruptura_leitura: rupturaLeitura,
    limite_sem_texto: limiteSemTexto,
    fases_avaliadas: avaliaveis.length,
    criterio: `falhas <= ${pct(CFG.slo.erroMax)}, p95 <= ${seg(CFG.slo.p95Ms)} e >= 90% dos envios planejados concluídos com sucesso`,
    criterio_leitura:
      limiteSemTexto === null
        ? 'mesmo critério (sem dado de texto por fase)'
        : `mesmo critério e sem texto até ${pct(limiteSemTexto)} (o da 1ª fase + 10 p.p., ou ${pct(CFG.slo.semTextoMax, 0)}, o que for maior)`,
  };
}

// No teste pelo navegador não há status HTTP: "sem texto" é a mensagem "Não foi possível ler sua certidão" na tela.
const NAVEG = () => CFG.alvo === 'navegador';

function detectarAchados(R, plano, cap) {
  const A = [];
  const P = [];
  const s = CFG.slo;
  const ref = plano.referencias;
  const nome = plano.nome;
  const add = (chave, gravidade, titulo, descricao, recomendacao, relacionados) =>
    A.push({ chave: chave, gravidade: gravidade, titulo: titulo, descricao: descricao, recomendacao: recomendacao || '', relacionados: relacionados || [], cenario: nome });

  if (!R.tentativas) {
    add('SEM_ENVIOS', 'Alta', 'Nenhum envio foi concluído', 'A execução terminou sem nenhum envio registrado (verifique autenticação, massa e conectividade).', 'Rodar o preflight e o smoke antes da carga.');
    return { achados: A, positivos: P };
  }

  // Sem texto (A17)
  const st = R.sem_texto;
  if (st.base > 0 && st.taxa > s.semTextoMax) {
    const piores = R.por_categoria.filter((c) => c.sem_texto > 0).slice(0, 4).map((c) => `${c.categoria} (${pct(c.sem_texto, 0)})`);
    add(
      'SEM_TEXTO',
      st.taxa >= 0.1 ? 'Alta' : 'Média',
      NAVEG() ? 'A tela informou "Não foi possível ler sua certidão"' : 'Uploads com sucesso (201) sem texto extraído',
      (NAVEG()
        ? `Em ${pct(st.taxa)} dos ${int(st.base)} envios com resultado na tela, o cidadão viu "Não foi possível ler sua certidão" (${int(st.qtd)} casos), acima do critério de ${pct(s.semTextoMax, 0)}. `
        : `${pct(st.taxa)} dos ${int(st.base)} envios com resposta 2xx voltaram sem texto (${int(st.qtd)} casos), acima do critério de ${pct(s.semTextoMax, 0)}. `) +
        (piores.length ? `Mais afetadas: ${piores.join(', ')}. ` : '') +
        'No relatório anterior (20/11, sem carga) eram 29% (A17).',
      'Ajustar o tempo-limite do CIN Digital para o resultado da extração assíncrona e não responder sucesso quando o resultado não chegar (A17).',
      ['A17']
    );
  } else if (st.base > 0) {
    P.push(NAVEG() ? `Certidão lida em ${pct(1 - st.taxa)} dos ${int(st.base)} envios com resultado na tela.` : `Leitura com texto em ${pct(1 - st.taxa)} dos ${int(st.base)} envios com resposta 2xx (critério: até ${pct(s.semTextoMax, 0)} sem texto).`);
  }

  // Padrão de tempo-limite nas respostas sem texto
  const ts = R.tempo_sem_texto;
  if (ts && ts.count >= 5 && ts.p90 - ts.min <= 3000) {
    add(
      'TEMPO_LIMITE',
      'Alta',
      'Respostas sem texto concentradas em faixa estreita de tempo',
      `As ${int(ts.count)} respostas sem texto chegaram entre ${seg(ts.min)} e ${seg(ts.p90)} (p90; mediana ${seg(ts.med)}), ` +
        'padrão compatível com um tempo-limite fixo do lado do CIN Digital, como no A17 (18,2 a 19,2 s em 20/11).',
      'Confirmar o tempo-limite configurado no back-end e nos componentes intermediários e ampliá-lo acima do tempo real da extração (até ~37 s medidos).',
      ['A17']
    );
  }

  // Sem texto crescendo com a carga
  const fs = R.por_fase.filter((f) => f.alvo_rpm !== null && f.tentativas >= 10 && f.sem_texto !== null);
  if (fs.length >= 2) {
    const primeira = fs[0];
    const pior = fs.reduce((a, b) => (b.sem_texto > a.sem_texto ? b : a), fs[0]);
    if (pior.sem_texto - primeira.sem_texto >= 0.1) {
      add(
        'SEM_TEXTO_CARGA',
        'Alta',
        'A proporção de leituras sem texto aumenta com a carga',
        `Sem texto passou de ${pct(primeira.sem_texto)} (fase ${primeira.nome}, ${n1(primeira.alvo_rpm)}/min) para ${pct(pior.sem_texto)} ` +
          `(fase ${pior.nome}, ${n1(pior.alvo_rpm)}/min): sob carga a extração demora mais e mais envios estouram o tempo-limite.`,
        'Dimensionar a extração (réplicas/fila) para a rajada de pico e corrigir o tempo-limite (A17).',
        ['A17']
      );
    }
  }

  // Falhas
  const tf = R.tentativas ? R.falhas / R.tentativas : 0;
  const topErros = Object.keys(R.status)
    .filter((k) => !/^2/.test(k))
    .sort((a, b) => R.status[b] - R.status[a])
    .slice(0, 5)
    .map((k) => `${k === '0' ? 'sem resposta' : 'HTTP ' + k}: ${int(R.status[k])}`);
  if (tf > s.erroMax) {
    add(
      'FALHAS',
      tf > 0.05 ? 'Alta' : 'Média',
      'Taxa de falha dos envios acima do critério',
      `${pct(tf)} dos ${int(R.tentativas)} envios falharam (critério: até ${pct(s.erroMax, 0)}). ${topErros.length ? 'Distribuição: ' + topErros.join('; ') + '.' : ''}`,
      'Investigar os erros nos logs do back-end e nas métricas do OpenShift no mesmo intervalo.',
      []
    );
  }
  if (R.status_5xx > 0) {
    const t5 = R.status_5xx / R.tentativas;
    add(
      'ERRO_5XX',
      t5 > 0.01 ? 'Alta' : 'Média',
      'Respostas 5xx durante a carga',
      `${int(R.status_5xx)} respostas 5xx em ${int(R.tentativas)} envios (${pct(t5, 2)}). Na rampa do relatório anterior (até 25 simultâneos, PDF nativo) não houve 5xx.`,
      'Correlacionar com CPU, memória, reinícios de pod e filas do serviço e do processador de extração.',
      []
    );
  } else if (!NAVEG()) {
    P.push(`Nenhuma resposta 5xx em ${int(R.tentativas)} envios.`);
  }
  if (R.erros_conexao > 0) {
    const tc = R.erros_conexao / R.tentativas;
    add(
      'ERRO_CONEXAO',
      tc > 0.01 ? 'Alta' : 'Média',
      NAVEG() ? 'Envios sem resultado na tela dentro do tempo de espera' : 'Envios sem resposta (tempo-limite do cliente ou conexão encerrada)',
      NAVEG()
        ? `${int(R.erros_conexao)} envios (${pct(tc, 2)}) não mostraram nenhuma mensagem de resultado na tela dentro da espera configurada (NAVEGADOR_TIMEOUT_S).`
        : `${int(R.erros_conexao)} envios (${pct(tc, 2)}) terminaram sem resposta HTTP (limite do cliente: ${CFG.alvo === 'ia' ? CFG.ia.timeout : CFG.cin.timeout}). ` +
          'No relatório anterior houve 0,8% de erros de conexão em uma rajada com arquivo repetido.',
      'Verificar tempos-limite do proxy/WAF e do back-end e se há conexões derrubadas sob carga.',
      []
    );
  } else {
    P.push(NAVEG() ? 'Todos os envios mostraram um resultado na tela dentro da espera.' : 'Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).');
  }

  // Latência
  if (R.tempo && R.tempo.p95 > s.p95Ms) {
    const lentas = R.por_categoria.filter((c) => c.p95_ms > s.p95Ms).slice(0, 4).map((c) => `${c.categoria} (${seg(c.p95_ms)})`);
    add(
      'LATENCIA',
      R.tempo.p95 > 2 * s.p95Ms ? 'Alta' : 'Média',
      NAVEG() ? 'Tempo até o resultado aparecer na tela acima do critério' : 'Tempo de resposta do upload acima do critério',
      `p95 de ${seg(R.tempo.p95)} (mediana ${seg(R.tempo.med)}, p99 ${seg(R.tempo.p99)}, máximo ${seg(R.tempo.max)}); critério: p95 até ${seg(s.p95Ms)}.` +
        (lentas.length ? ` Categorias acima do critério: ${lentas.join(', ')}.` : ''),
      'Avaliar fila e paralelismo da extração; o front-end corta o envio em 25 s (relatório anterior), então respostas acima disso não chegam ao cidadão.',
      []
    );
  } else if (R.tempo) {
    P.push(`Tempo de resposta dentro do critério: p95 de ${seg(R.tempo.p95)} (limite ${seg(s.p95Ms)}).`);
  }

  // Vazão planejada x atingida
  if (plano.executor === 'ramping-arrival-rate' && plano.total_planejado > 0) {
    const desc = R.iteracoes_descartadas;
    if (desc > plano.total_planejado * 0.01 || (R.atingimento !== null && R.atingimento < 0.9)) {
      add(
        'VAZAO',
        'Alta',
        'A taxa de chegada planejada não foi sustentada',
        `Planejados ~${int(plano.total_planejado)} envios; ${int(R.sucessos)} concluídos com sucesso (${pct(R.atingimento, 0)}) e ${int(desc)} não iniciados por falta de usuários virtuais livres ` +
          `(máximo de ${int(R.vus_max)} VUs em uso): as respostas ficaram lentas a ponto de esgotar o gerador de carga ou o serviço recusou envios.`,
        'Comparar com as métricas do OpenShift; se o gerador for o gargalo (CPU/banda da máquina de teste), aumentar MAX_VUS ou distribuir a geração de carga.',
        []
      );
    } else {
      P.push(`Vazão planejada sustentada: ${pct(R.atingimento, 0)} dos ~${int(plano.total_planejado)} envios planejados concluídos com sucesso.`);
    }
  }

  // Capacidade (degraus). A gravidade segue a capacidade COM leitura, que é o que o cidadão percebe.
  if (cap && (nome === 'estresse' || cap.ruptura || cap.ruptura_leitura)) {
    const sust = cap.sustentada_rpm || 0;
    const leit = cap.com_leitura_rpm || 0;
    let grav = 'Informativa';
    if (leit < ref.pico_hora_rpm) grav = 'Crítica';
    else if (leit < ref.rajada_rpm) grav = 'Alta';
    const rupt = (r) => `ruptura na fase ${r.fase} (${n1(r.alvo_rpm)}/min): ${r.motivos.join('; ')}`;
    add(
      'CAPACIDADE',
      grav,
      leit >= ref.rajada_rpm ? 'Capacidade com leitura acima da rajada de pico' : 'Capacidade com leitura abaixo da demanda de pico',
      `Com leitura (resposta dentro dos critérios e sem aumento de "sem texto"): ${textoCap(leit, cap.fase_com_leitura, cap.ruptura_leitura)}` +
        (cap.fase_com_leitura ? ` (fase ${cap.fase_com_leitura})` : '') +
        (cap.ruptura_leitura ? `; ${rupt(cap.ruptura_leitura)}` : '') +
        `. Só de resposta (falhas, p95 e vazão, mesmo que sem texto): ${textoCap(sust, cap.fase_sustentada, cap.ruptura)}` +
        (cap.ruptura ? `; ${rupt(cap.ruptura)}` : '; sem ruptura nos degraus testados') +
        `. Referência: hora de pico ${n1(ref.pico_hora_rpm)}/min, rajada ${n1(ref.rajada_rpm)}/min.`,
      leit < ref.rajada_rpm
        ? (sust > leit
            ? 'O serviço continua respondendo acima desse ponto, mas sem ler as certidões: dimensionar a extração (réplicas/fila) e corrigir o tempo-limite (A17) até sustentar a rajada de pico com leitura.'
            : 'Escalar o serviço e a extração (réplicas, fila, limites de CPU) até sustentar ao menos a rajada de pico com margem.')
        : '',
      sust > leit ? ['A17'] : []
    );
  }

  if (R.status['409']) {
    add('DUPLICADO_409', 'Média', 'Respostas 409 mesmo com conteúdo único', `${int(R.status['409'])} respostas 409, embora cada envio tenha bytes finais únicos. O relatório anterior mostra 409 REGISTRO_DUPLICADO devolvido para outros erros de gravação (QA2-10).`, 'Verificar o código de erro devolvido e o motivo real nos logs.', ['QA2-10', 'A22']);
  }
  if (R.status['429']) {
    add('RATE_LIMIT', 'Informativa', 'Limite de taxa (429) observado', `${int(R.status['429'])} respostas 429: há limite de taxa ativo, diferente do observado em 20/11 (A26, nenhum limite). Isso limita a carga que um usuário consegue gerar.`, 'Confirmar o limite configurado e, se necessário, distribuir a carga entre mais usuários de teste.', ['A26']);
  }
  if (R.status['413']) {
    add('LIMITE_413', 'Informativa', 'Arquivos recusados por tamanho (413)', `${int(R.status['413'])} envios recusados com 413.`, 'Conferir os arquivos da massa acima de 50 MB (A24/A25).', ['A24', 'A25']);
  }
  if (R.respostas_html > 0) {
    add('RESPOSTA_HTML', 'Média', 'Respostas em HTML em vez de JSON', `${int(R.respostas_html)} respostas vieram em HTML (página do WAF/proxy), quebrando o contrato de erro da API.`, 'Devolver bloqueios em JSON com código 4xx (A15, QA2-07, SEC-03).', ['A15', 'QA2-07']);
  } else if (!NAVEG()) {
    P.push('Nenhuma resposta em HTML do WAF/proxy durante a carga.');
  }
  if (R.auth_falhas > 0) {
    add('AUTH', 'Média', 'Falhas de autenticação durante o teste', `${int(R.auth_falhas)} falhas ao obter token; os envios desses momentos não foram feitos e a carga real ficou abaixo da planejada.`, 'Conferir o token-broker e a sessão gov.br dos usuários de teste antes de repetir.', ['SEC-01']);
  }
  if (R.retry_401 > 0) {
    add('TOKEN_401', 'Baixa', 'Token recusado (401) antes do vencimento', `${int(R.retry_401)} envios receberam 401 e foram repetidos com token novo.`, 'Verificar a tolerância de relógio e a renovação de tokens (SEC-01).', ['SEC-01']);
  }
  // campos estruturados são preenchidos pelo CIN Digital; na extração direta (alvo ia) não se aplicam
  if (CFG.alvo !== 'ia' && R.sem_campos.base >= 5 && R.sem_campos.taxa > 0.5) {
    add('SEM_CAMPOS', 'Média', 'Leituras com texto mas sem campos estruturados', `${pct(R.sem_campos.taxa)} das leituras com texto não preencheram nenhum dos 7 campos estruturados (matrícula, livro, folha, termo, data de emissão, UF, cartório).`, 'Revisar o preenchimento dos campos a partir do texto (A08).', ['A08']);
  }
  if (R.nao_aprovado.base > 0 && R.nao_aprovado.qtd > 0) {
    add('NAO_APROVADO', 'Informativa', NAVEG() ? 'Leituras com aviso de baixa qualidade' : 'Leituras não aprovadas', NAVEG() ? `${pct(R.nao_aprovado.taxa)} das leituras mostraram o aviso de qualidade da leitura automática (${int(R.nao_aprovado.qtd)} casos), esperado em fotos ruins/péssimas.` : `${pct(R.nao_aprovado.taxa)} das leituras com texto vieram com aprovado=false (${int(R.nao_aprovado.qtd)} casos), esperado em fotos ruins/péssimas.`, '', []);
  }

  A.sort((a, b) => ORDEM_GRAVIDADE.indexOf(a.gravidade) - ORDEM_GRAVIDADE.indexOf(b.gravidade));
  return { achados: A, positivos: P };
}

function linhaTabela(cols) {
  return '| ' + cols.join(' | ') + ' |';
}

function markdownDaExecucao(r) {
  const R = r.resultado;
  const L = [];
  L.push(`# Execução: ${r.meta.alvo.toUpperCase()} / ${r.meta.cenario}`);
  L.push('');
  L.push(`- Início: ${r.meta.inicio} | Fim: ${r.meta.fim} | Duração: ${n1(r.meta.duracao_s / 60)} min`);
  L.push(`- Endpoint: \`${r.meta.endpoint}\``);
  L.push(`- Perfil: ${r.meta.descricao}`);
  L.push(`- Critérios atendidos: ${r.meta.thresholds_ok ? 'sim' : 'NÃO'}`);
  L.push('');
  L.push('## Resultado geral');
  L.push(linhaTabela(['Indicador', 'Valor']));
  L.push(linhaTabela(['---', '---:']));
  L.push(linhaTabela(['Envios (tentativas)', int(R.tentativas)]));
  L.push(linhaTabela(['Sucesso (2xx com JSON)', `${int(R.sucessos)} (${pct(R.taxa_sucesso)})`]));
  L.push(linhaTabela(['Vazão com sucesso', `${n1(R.vazao_ok_rpm)} uploads/min`]));
  L.push(linhaTabela(['Sem texto (entre 2xx)', `${pct(R.sem_texto.taxa)} (${int(R.sem_texto.qtd)})`]));
  L.push(linhaTabela(['Tempo p50 / p95 / p99', `${seg(R.tempo && R.tempo.med)} / ${seg(R.tempo && R.tempo.p95)} / ${seg(R.tempo && R.tempo.p99)}`]));
  L.push(linhaTabela(['5xx / sem resposta', `${int(R.status_5xx)} / ${int(R.erros_conexao)}`]));
  L.push(linhaTabela(['Iterações descartadas', int(R.iteracoes_descartadas)]));
  L.push('');
  if (R.por_fase.length > 1) {
    L.push('## Por fase');
    L.push(linhaTabela(['Fase', 'Alvo (/min)', 'Planejado', 'Sucesso', 'Média planejada (/min)', 'Vazão obtida (/min)', 'Falhas', 'Sem texto', 'p95']));
    L.push(linhaTabela(['---', '---:', '---:', '---:', '---:', '---:', '---:', '---:', '---:']));
    R.por_fase.forEach((f) => L.push(linhaTabela([f.nome, f.alvo_rpm === null ? 'rampa' : n1(f.alvo_rpm), int(f.planejado), int(f.sucessos), n1(f.media_planejada_rpm), n1(f.vazao_ok_rpm), pct(f.taxa_falha), pct(f.sem_texto), seg(f.p95_ms)])));
    L.push('');
    L.push('Alvo = taxa do patamar; a média planejada inclui a rampa vinda da fase anterior e é a que se compara com a vazão obtida.');
    L.push('');
  }
  if (R.por_categoria.length) {
    L.push('## Por categoria da massa');
    L.push(linhaTabela(['Categoria', 'Envios', 'Falhas', 'Sem texto', 'Não aprovado', 'p95']));
    L.push(linhaTabela(['---', '---:', '---:', '---:', '---:', '---:']));
    R.por_categoria.forEach((c) => L.push(linhaTabela([c.categoria, int(c.tentativas), pct(c.taxa_falha), pct(c.sem_texto), pct(c.nao_aprovado), seg(c.p95_ms)])));
    L.push('');
  }
  L.push('## Achados');
  if (!r.achados.length) L.push('Nenhum achado automático.');
  r.achados.forEach((a) => L.push(`- **[${a.gravidade}] ${a.titulo}.** ${a.descricao}`));
  L.push('');
  L.push('## Funcionou bem');
  r.positivos.forEach((p) => L.push(`- ${p}`));
  L.push('');
  L.push('## Critérios (thresholds)');
  r.thresholds.forEach((t) => L.push(`- ${t.ok ? '✅' : '❌'} \`${t.metrica}\` ${t.expressao}`));
  return L.join('\n');
}

function textoConsole(r, dir) {
  const R = r.resultado;
  const L = [];
  L.push('');
  L.push('==================== RESUMO DA EXECUÇÃO ====================');
  L.push(`${r.meta.alvo.toUpperCase()} / cenário ${r.meta.cenario} | ${n1(r.meta.duracao_s / 60)} min`);
  L.push(`Envios: ${int(R.tentativas)} | sucesso: ${pct(R.taxa_sucesso)} | vazão: ${n1(R.vazao_ok_rpm)} uploads/min | descartados: ${int(R.iteracoes_descartadas)}`);
  L.push(`Tempo: p50 ${seg(R.tempo && R.tempo.med)} | p95 ${seg(R.tempo && R.tempo.p95)} | p99 ${seg(R.tempo && R.tempo.p99)} | máx ${seg(R.tempo && R.tempo.max)}`);
  L.push(`OCR: sem texto ${pct(R.sem_texto.taxa)} (${int(R.sem_texto.qtd)}) | não aprovado ${pct(R.nao_aprovado.taxa)}${r.meta.alvo === 'ia' ? '' : ' | sem campos ' + pct(R.sem_campos.taxa)}`);
  L.push(`Status: ${Object.keys(R.status).map((k) => `${k === '0' ? 'sem resposta' : k}=${R.status[k]}`).join(' ')}`);
  if (R.por_fase.length > 1) {
    L.push('Fases (alvo do patamar | média planejada -> obtida, por min | falhas | sem texto | p95):');
    R.por_fase.forEach((f) =>
      L.push(`  ${f.nome.padEnd(14)} ${(f.alvo_rpm === null ? 'rampa' : n1(f.alvo_rpm)).padStart(6)} | ${n1(f.media_planejada_rpm).padStart(6)} -> ${n1(f.vazao_ok_rpm).padStart(6)} | ${pct(f.taxa_falha).padStart(6)} | ${pct(f.sem_texto).padStart(6)} | ${seg(f.p95_ms)}`)
    );
  }
  if (r.capacidade) {
    const c = r.capacidade;
    L.push(`Capacidade com leitura: ${textoCap(c.com_leitura_rpm, c.fase_com_leitura, c.ruptura_leitura)}${c.ruptura_leitura ? ' (ruptura em ' + c.ruptura_leitura.fase + ': ' + c.ruptura_leitura.motivos.join('; ') + ')' : ''}`);
    L.push(`Capacidade só de resposta: ${textoCap(c.sustentada_rpm, c.fase_sustentada, c.ruptura)}${c.ruptura ? ' (ruptura em ' + c.ruptura.fase + ': ' + c.ruptura.motivos.join('; ') + ')' : ''}`);
  }
  L.push('Critérios:');
  r.thresholds.forEach((t) => L.push(`  ${t.ok ? '[ok]   ' : '[FALHOU]'} ${t.metrica} ${t.expressao}`));
  L.push('Achados:');
  if (!r.achados.length) L.push('  nenhum');
  r.achados.forEach((a) => L.push(`  [${a.gravidade}] ${a.titulo}`));
  L.push(`Arquivos: ${dir}resumo.json e resumo.md`);
  L.push('=============================================================');
  L.push('');
  return L.join('\n');
}
