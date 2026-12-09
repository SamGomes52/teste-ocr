// Massa de teste: certidões reais (pasta privada do Drive) + sintéticas, listadas em massa/manifest.json
// (gerado por: node executar.mjs manifest).
//
// "Multiplicação da base": cada envio recebe bytes únicos no fim do arquivo, porque a checagem de
// duplicidade do CIN Digital é por hash exato do conteúdo (A22). Assim, uma base pequena gera milhares
// de envios distintos sem criar cópias em disco. PDF, JPG e PNG ignoram bytes após o fim do arquivo.
//
// Os arquivos são abertos com k6/experimental/fs: o conteúdo fica UMA vez na memória, compartilhado
// entre todos os VUs (open() comum copiaria a massa inteira para cada VU).
import { open as abrirArquivo, SeekMode } from 'k6/experimental/fs';
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { CFG } from './config.js';

const CAMINHO_MANIFESTO = CFG.massa.manifest || CFG.massa.dir + 'manifest.json';

function carregarManifesto() {
  let m;
  try {
    m = JSON.parse(open(CAMINHO_MANIFESTO));
  } catch (e) {
    throw new Error(`Manifesto da massa não encontrado/ inválido em ${CAMINHO_MANIFESTO} (${e}). Rode: node executar.mjs manifest`);
  }
  let arq = (m.arquivos || []).slice();
  if (CFG.massa.origem !== 'todas') arq = arq.filter((a) => a.origem === CFG.massa.origem);
  if (CFG.massa.filtroCategoria) {
    const re = new RegExp(CFG.massa.filtroCategoria, 'i');
    arq = arq.filter((a) => re.test(a.categoria));
  }
  if (CFG.massa.maxMb > 0) arq = arq.filter((a) => a.bytes <= CFG.massa.maxMb * 1048576);
  if (!arq.length) throw new Error('Nenhum arquivo da massa sobrou após os filtros (MASSA_ORIGEM / MASSA_FILTRO_CATEGORIA / MASSA_MAX_MB).');

  // Pesos: por padrão, os do manifesto; com MASSA_PROPORCAO_SINTETICAS, reequilibra real x sintética.
  const p = CFG.massa.proporcaoSinteticas;
  const somaOrigem = { real: 0, sintetica: 0 };
  arq.forEach((a) => {
    const o = a.origem === 'sintetica' ? 'sintetica' : 'real';
    somaOrigem[o] += a.peso || 1;
  });
  const usarProporcao = p >= 0 && p <= 1 && somaOrigem.real > 0 && somaOrigem.sintetica > 0;
  return arq.map((a, i) => {
    const o = a.origem === 'sintetica' ? 'sintetica' : 'real';
    const peso = usarProporcao ? ((o === 'sintetica' ? p : 1 - p) * (a.peso || 1)) / somaOrigem[o] : a.peso || 1;
    return {
      idx: i,
      caminho: a.caminho,
      origem: o,
      tipo_certidao: a.tipo_certidao || 'nascimento',
      categoria: a.categoria || 'sem_categoria',
      formato: a.formato || 'pdf',
      mime: a.mime || 'application/octet-stream',
      bytes: a.bytes,
      peso: peso,
    };
  });
}

export const MASSA = new SharedArray('massa', carregarManifesto);

const ACUMULADO = (function () {
  const out = [];
  let s = 0;
  for (let i = 0; i < MASSA.length; i++) {
    s += MASSA[i].peso;
    out.push(s);
  }
  return out;
})();

// Abre todos os arquivos no init (exigência do módulo fs). Erros ficam guardados e aparecem no 1º uso.
const ARQUIVOS = new Array(MASSA.length);
let erroAbertura = null;
(async function () {
  for (let i = 0; i < MASSA.length; i++) {
    try {
      ARQUIVOS[i] = await abrirArquivo(CFG.massa.dir + MASSA[i].caminho);
    } catch (e) {
      erroAbertura = `Falha ao abrir ${MASSA[i].caminho}: ${e}`;
      break;
    }
  }
})();

export function categoriasDaMassa() {
  const s = {};
  for (let i = 0; i < MASSA.length; i++) s[MASSA[i].categoria] = true;
  return Object.keys(s).sort();
}

export function resumoMassa() {
  const r = { total_arquivos: MASSA.length, bytes_total: 0, por_origem: {}, por_categoria: {}, por_formato: {}, por_tipo: {} };
  for (let i = 0; i < MASSA.length; i++) {
    const a = MASSA[i];
    r.bytes_total += a.bytes;
    r.por_origem[a.origem] = (r.por_origem[a.origem] || 0) + 1;
    r.por_categoria[a.categoria] = (r.por_categoria[a.categoria] || 0) + 1;
    r.por_formato[a.formato] = (r.por_formato[a.formato] || 0) + 1;
    r.por_tipo[a.tipo_certidao] = (r.por_tipo[a.tipo_certidao] || 0) + 1;
  }
  return r;
}

// sequencial=true percorre a massa em ordem (smoke); senão, sorteio ponderado pelos pesos.
export function escolherArquivo(sequencial, indice) {
  if (sequencial) {
    const i = indice !== undefined ? indice : Math.max(0, exec.scenario.iterationInTest || 0);
    return MASSA[i % MASSA.length];
  }
  const alvo = Math.random() * ACUMULADO[ACUMULADO.length - 1];
  let lo = 0;
  let hi = ACUMULADO.length - 1;
  while (lo < hi) {
    const meio = (lo + hi) >> 1;
    if (ACUMULADO[meio] < alvo) lo = meio + 1;
    else hi = meio;
  }
  return MASSA[lo];
}

// Um arquivo por categoria (até "limite"), para o smoke cobrir todas as condições da massa.
export function amostraPorCategoria(limite) {
  const vistos = {};
  const out = [];
  for (let i = 0; i < MASSA.length && out.length < limite; i++) {
    if (!vistos[MASSA[i].categoria]) {
      vistos[MASSA[i].categoria] = true;
      out.push(MASSA[i]);
    }
  }
  return out;
}

function bytesAscii(s) {
  const b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i) & 0x7f;
  return b;
}

// Lê o arquivo e acrescenta um sufixo único. Retorna { corpo: ArrayBuffer, bytes }.
export async function lerArquivoComSufixo(item) {
  if (erroAbertura) throw new Error(erroAbertura);
  const f = ARQUIVOS[item.idx];
  if (!f) throw new Error(`Arquivo ${item.caminho} não foi aberto no init`);
  const tam = item.bytes;
  const dados = new Uint8Array(tam);
  await f.seek(0, SeekMode.Start);
  let lidos = 0;
  while (lidos < tam) {
    const parte = new Uint8Array(tam - lidos);
    const n = await f.read(parte);
    if (n === null || n === 0) break;
    dados.set(n === parte.length ? parte : parte.subarray(0, n), lidos);
    lidos += n;
  }
  if (lidos !== tam) throw new Error(`Leitura incompleta de ${item.caminho}: ${lidos}/${tam} bytes (manifesto desatualizado? rode node executar.mjs manifest)`);

  const id = `${exec.vu.idInTest}-${exec.scenario.iterationInTest}-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;
  const sufixo = bytesAscii(item.formato === 'pdf' ? `\n%k6-carga ${id}\n` : `k6-carga ${id}`);
  const final = new Uint8Array(tam + sufixo.length);
  final.set(dados, 0);
  final.set(sufixo, tam);
  return { corpo: final.buffer, bytes: final.length };
}

// Nome enviado no multipart. Anonimizado por padrão: nomes de arquivos reais podem conter dados pessoais.
export function nomeDeEnvio(item) {
  if (!CFG.massa.anonimizarNome) {
    const partes = item.caminho.split('/');
    return partes[partes.length - 1];
  }
  return `certidao_${item.tipo_certidao}_${item.idx}.${item.formato}`;
}
