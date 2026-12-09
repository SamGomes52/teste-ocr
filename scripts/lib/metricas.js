// Métricas customizadas. Os nomes são os mesmos no teste do CIN Digital e no teste direto da
// Plataforma de IA, para que o relatório compare os dois caminhos (seção 4.3 do relatório anterior).
import { check } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

export const M = {
  // Resultado do envio
  uploadOk: new Rate('ocr_upload_ok'), // 2xx com JSON (IA: job concluído)
  tempoTotal: new Trend('ocr_tempo_total', true), // CIN: duração do upload; IA async: envio -> resultado
  status: new Counter('upload_status'), // tag "status"
  erroConexao: new Counter('upload_erro_conexao'), // status 0: timeout, reset, conexão recusada
  respostaHtml: new Counter('upload_resposta_html'), // WAF/proxy devolvendo HTML em vez de JSON (A15, QA2-07)
  bytesEnviados: new Counter('upload_bytes_enviados'),

  // Qualidade da leitura (só entre respostas 2xx)
  semTexto: new Rate('ocr_sem_texto'), // 2xx sem texto extraído (A17)
  naoAprovado: new Rate('ocr_nao_aprovado'), // com texto, mas aprovado=false
  semCampos: new Rate('ocr_sem_campos'), // com texto, mas nenhum dos 7 campos estruturados (A08)
  camposPreenchidos: new Trend('ocr_campos_preenchidos'),
  tamanhoTexto: new Trend('ocr_tamanho_texto'),
  duracaoComTexto: new Trend('ocr_duracao_com_texto', true),
  duracaoSemTexto: new Trend('ocr_duracao_sem_texto', true), // faixa estreita (~19 s) = tempo-limite (A17)

  // Autenticação
  authFalhas: new Counter('auth_falhas'),
  authRenovacoes: new Counter('auth_renovacoes'),
  retry401: new Counter('upload_retry_401'),

  // Plataforma de IA (rota assíncrona)
  iaConsultas: new Trend('ia_consultas_resultado'),
  iaTimeoutPolling: new Counter('ia_timeout_polling'),
  iaJobFalhou: new Counter('ia_job_falhou'),
};

export const STATUS_CONHECIDOS = [0, 200, 201, 202, 400, 401, 403, 404, 405, 408, 409, 413, 415, 422, 429, 500, 502, 503, 504];

// Registra o resultado de um envio (upload no CIN ou extração na IA).
//   res      -> resposta HTTP final
//   tags     -> { fase, categoria, formato, origem }
//   a        -> análise da resposta (lib/ocr.js)
//   duracao  -> ms (opcional; padrão = res.timings.duration)
//   okExtra  -> condição adicional de sucesso (ex.: job da IA concluído)
export function registrarResultado(res, tags, a, duracao, okExtra) {
  const st = res ? res.status : 0;
  M.status.add(1, Object.assign({ status: String(st) }, tags));

  if (st === 0) {
    M.erroConexao.add(1, tags);
    M.uploadOk.add(false, tags);
    check(res, { 'envio respondeu 2xx': () => false }, tags);
    return false;
  }

  const d = duracao !== undefined && duracao !== null ? duracao : res.timings.duration;
  M.tempoTotal.add(d, tags);
  if (a.html) M.respostaHtml.add(1, tags);

  const ok = st >= 200 && st < 300 && a.json && okExtra !== false;
  M.uploadOk.add(ok, tags);

  if (ok) {
    M.semTexto.add(!a.temTexto, tags);
    if (a.temTexto) {
      M.duracaoComTexto.add(d, tags);
      M.tamanhoTexto.add(a.tamanhoTexto, tags);
      M.camposPreenchidos.add(a.campos, tags);
      M.semCampos.add(a.campos === 0, tags);
      if (a.aprovado !== undefined) M.naoAprovado.add(a.aprovado === false, tags);
    } else {
      M.duracaoSemTexto.add(d, tags);
    }
  }

  check(
    res,
    {
      'envio respondeu 2xx': () => st >= 200 && st < 300,
      'resposta em JSON (não HTML)': () => a.json === true,
      'OCR retornou texto': () => ok && a.temTexto === true,
    },
    tags
  );
  return ok;
}
