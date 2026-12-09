// Análise da resposta do OCR, sem registrar conteúdo: a resposta traz o texto completo da certidão,
// com CPF e DNV (A11). Nada aqui é logado; só tamanhos e indicadores.

// Os 7 campos estruturados citados no relatório anterior (seção 4.1).
export const CAMPOS_ESTRUTURADOS = ['matricula', 'livro', 'folha', 'termo', 'data_emissao', 'uf_cartorio', 'nome_cartorio'];

const CHAVES_TEXTO_PREFERIDAS = [
  'texto_extraido', 'textoExtraido', 'texto_ocr', 'ocr_texto', 'texto_completo', 'texto',
  'extracted_text', 'full_text', 'fullText', 'text', 'conteudo_texto',
];
const CHAVE_PARECE_TEXTO = /text/i; // cobre texto, text, texto_extraido, extracted_text...
const CHAVE_NAO_E_TEXTO = /context|tipo|type|mime|content.?type|status|mensagem|message|erro|error/i;

function camel(s) {
  return s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
}

function valorSimples(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && !Array.isArray(v)) {
    const k = ['valor', 'value', 'texto', 'text', 'conteudo'].filter((x) => v[x] !== undefined)[0];
    return k ? valorSimples(v[k]) : '';
  }
  return String(v);
}

function pegarCaminho(obj, caminho) {
  return caminho.split('.').reduce((o, k) => (o === null || o === undefined ? undefined : o[k]), obj);
}

function textoDe(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return v.map(textoDe).join('\n');
  if (typeof v === 'object') return Object.keys(v).map((k) => textoDe(v[k])).join('\n');
  return '';
}

// Procura o texto extraído: primeiro pelas chaves conhecidas; senão junta todas as strings sob chaves
// que parecem texto (ex.: texto por página na Plataforma de IA).
function procurarTexto(obj) {
  for (let i = 0; i < CHAVES_TEXTO_PREFERIDAS.length; i++) {
    const v = acharChave(obj, CHAVES_TEXTO_PREFERIDAS[i], 0);
    if (typeof v === 'string' && v.trim()) return v;
  }
  const partes = [];
  (function visitar(o, prof) {
    if (!o || typeof o !== 'object' || prof > 6) return;
    if (Array.isArray(o)) return o.forEach((x) => visitar(x, prof + 1));
    Object.keys(o).forEach((k) => {
      const v = o[k];
      if (typeof v === 'string' && CHAVE_PARECE_TEXTO.test(k) && !CHAVE_NAO_E_TEXTO.test(k) && CAMPOS_ESTRUTURADOS.indexOf(k) < 0) partes.push(v);
      else if (v && typeof v === 'object') visitar(v, prof + 1);
    });
  })(obj, 0);
  return partes.join('\n');
}

function acharChave(o, chave, prof) {
  if (!o || typeof o !== 'object' || prof > 6) return undefined;
  if (Array.isArray(o)) {
    for (let i = 0; i < o.length; i++) {
      const r = acharChave(o[i], chave, prof + 1);
      if (r !== undefined) return r;
    }
    return undefined;
  }
  if (Object.prototype.hasOwnProperty.call(o, chave)) return o[chave];
  const ks = Object.keys(o);
  for (let i = 0; i < ks.length; i++) {
    const r = acharChave(o[ks[i]], chave, prof + 1);
    if (r !== undefined) return r;
  }
  return undefined;
}

function todosValores(o, chave, prof, out) {
  if (!o || typeof o !== 'object' || prof > 6) return out;
  if (Array.isArray(o)) {
    o.forEach((x) => todosValores(x, chave, prof + 1, out));
    return out;
  }
  Object.keys(o).forEach((k) => {
    if (k === chave) out.push(o[k]);
    else todosValores(o[k], chave, prof + 1, out);
  });
  return out;
}

// Primeiro valor encontrado (em qualquer nível) para uma das chaves.
export function acharPrimeiro(obj, chaves) {
  for (let i = 0; i < chaves.length; i++) {
    const v = acharChave(obj, chaves[i], 0);
    if (v !== undefined && v !== null && v !== '') return v;
  }
  return undefined;
}

export function ehHtml(res) {
  const ct = String((res && res.headers && (res.headers['Content-Type'] || res.headers['content-type'])) || '');
  if (/text\/html/i.test(ct)) return true;
  const b = typeof res.body === 'string' ? res.body.slice(0, 200).trim() : '';
  return /^<(!doctype|html|head|body)/i.test(b);
}

export function analisarCorpo(corpo, campoTexto) {
  const a = { json: true, temTexto: false, tamanhoTexto: 0, aprovado: undefined, bestEffort: undefined, campos: 0, temQualidade: false, falsos: [] };
  if (corpo === null || typeof corpo !== 'object') {
    a.json = corpo !== null && corpo !== undefined;
    return a;
  }
  const texto = campoTexto ? textoDe(pegarCaminho(corpo, campoTexto)) : procurarTexto(corpo);
  a.tamanhoTexto = texto ? texto.trim().length : 0;
  a.temTexto = a.tamanhoTexto > 0;

  const aprov = todosValores(corpo, 'aprovado', 0, []).concat(todosValores(corpo, 'approved', 0, []));
  const aprovBool = aprov.filter((v) => typeof v === 'boolean');
  if (aprovBool.length) a.aprovado = aprovBool.every((v) => v === true);

  const be = acharChave(corpo, 'best_effort', 0);
  if (typeof be === 'boolean') a.bestEffort = be;
  a.temQualidade = acharChave(corpo, 'qualidade_leitura', 0) !== undefined;
  // nomes das verificações que vieram false (só o nome da chave, nunca valores): explicam uma leitura recusada
  a.falsos = chavesFalsas(corpo, '', 0, []).filter((k) => !/best_effort$/.test(k)).slice(0, 10);

  CAMPOS_ESTRUTURADOS.forEach((c) => {
    let v = acharChave(corpo, c, 0);
    if (v === undefined) v = acharChave(corpo, camel(c), 0);
    if (valorSimples(v).trim() !== '') a.campos++;
  });
  return a;
}

function chavesFalsas(o, caminho, prof, out) {
  if (!o || typeof o !== 'object' || prof > 6 || out.length > 20) return out;
  if (Array.isArray(o)) {
    o.forEach((x) => chavesFalsas(x, caminho + '[]', prof + 1, out));
    return out;
  }
  Object.keys(o).forEach((k) => {
    const c = caminho ? `${caminho}.${k}` : k;
    if (o[k] === false) out.push(c);
    else if (o[k] && typeof o[k] === 'object') chavesFalsas(o[k], c, prof + 1, out);
  });
  return out;
}

export function analisarResposta(res, campoTexto) {
  if (!res || res.status === 0) return { json: false, html: false, temTexto: false, tamanhoTexto: 0, campos: 0 };
  const html = ehHtml(res);
  let corpo;
  try {
    corpo = res.json();
  } catch (e) {
    return { json: false, html: html, temTexto: false, tamanhoTexto: 0, campos: 0 };
  }
  const a = analisarCorpo(corpo, campoTexto);
  a.html = html;
  return a;
}

// Formato da resposta (chaves e tipos, sem valores), para configurar OCR_CAMPO_TEXTO no preflight.
export function descreverFormato(o, prof, recuo) {
  prof = prof || 0;
  recuo = recuo || '';
  if (o === null) return 'null';
  if (Array.isArray(o)) return o.length ? `[${o.length} itens] de ${descreverFormato(o[0], prof + 1, recuo)}` : '[]';
  if (typeof o === 'string') return `texto(${o.length} caracteres)`;
  if (typeof o !== 'object') return typeof o === 'boolean' ? `booleano(${o})` : typeof o;
  if (prof > 4) return '{...}';
  const prox = recuo + '  ';
  return '{\n' + Object.keys(o).map((k) => `${prox}${k}: ${descreverFormato(o[k], prof + 1, prox)}`).join('\n') + `\n${recuo}}`;
}
