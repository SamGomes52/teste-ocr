#!/usr/bin/env node
// =============================================================================
// Gera massa/manifest.json a partir dos arquivos em massa/reais e massa/sinteticas.
//
// Classificação de cada arquivo (tipo de certidão e categoria/condição):
//   1. massa/classificacao.csv, se existir:  caminho;tipo_certidao;categoria;peso
//      (caminho relativo a massa/, ex.: reais/lote1/arquivo07.pdf;casamento;foto_ruim;1)
//   2. nome no padrão das sintéticas:        <tipo>__<categoria>__<n>.<ext>
//   3. pastas/nome do arquivo: "nasc", "casam", "obito"... e condições ("foto", "fax", "digitaliz"...)
//   4. sem pista: tipo = MASSA_TIPO_PADRAO (nascimento) e categoria = real_<formato>
// =============================================================================
import { readdirSync, statSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { CAMINHOS, carregarAmbiente } from './comum.mjs';

const env = carregarAmbiente();
const TIPO_PADRAO = env.MASSA_TIPO_PADRAO || 'nascimento';
const EXT = { '.pdf': ['pdf', 'application/pdf'], '.jpg': ['jpg', 'image/jpeg'], '.jpeg': ['jpg', 'image/jpeg'], '.png': ['png', 'image/png'] };
const CONHECIDAS = [
  'multidocumento_digitalizado', 'multidocumento_nativo', 'carimbo_marca_dagua', 'digitalizado_bom', 'digitalizado_medio',
  'digitalizado_ruim', 'foto_pessima', 'foto_boa', 'foto_ruim', 'pdf_nativo', 'rotacionado', 'dobras', 'fax',
];
const PALAVRAS = [
  [/multi/i, 'multidocumento'], [/carimb|marca.?d.?agua|watermark/i, 'carimbo_marca_dagua'], [/fax/i, 'fax'],
  [/rotac|girad/i, 'rotacionado'], [/dobr|amass/i, 'dobras'], [/foto|celular|camera|whats/i, 'foto'],
  [/digitaliz|scan|escane/i, 'digitalizado'], [/nativo|original/i, 'pdf_nativo'],
];

const limpa = (s) => String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');

function listar(dir) {
  if (!existsSync(dir)) return [];
  const out = [];
  for (const nome of readdirSync(dir)) {
    if (nome.startsWith('.') || nome.startsWith('_') || /^(leia-?me|readme)/i.test(nome)) continue;
    const p = path.join(dir, nome);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...listar(p));
    else out.push(p);
  }
  return out;
}

function lerClassificacao() {
  const arq = path.join(CAMINHOS.massa, 'classificacao.csv');
  const mapa = new Map();
  if (!existsSync(arq)) return mapa;
  for (const linha of readFileSync(arq, 'utf8').replace(/^﻿/, '').split(/\r?\n/)) {
    const c = linha.split(/[;,]/).map((x) => x.trim());
    if (!c[0] || /^caminho$/i.test(c[0]) || c[0].startsWith('#')) continue;
    mapa.set(c[0].replace(/\\/g, '/'), { tipo: c[1] ? limpa(c[1]) : null, categoria: c[2] ? limpa(c[2]) : null, peso: c[3] ? parseFloat(c[3].replace(',', '.')) : null });
  }
  return mapa;
}

function tipoPorNome(rel) {
  if (/nasc/i.test(rel)) return 'nascimento';
  if (/casam/i.test(rel)) return 'casamento';
  if (/obito|óbito/i.test(rel)) return 'obito';
  if (/uniao|união|estavel|estável/i.test(rel)) return 'uniao_estavel';
  return null;
}

function categoriaPorNome(rel) {
  const r = limpa(rel);
  for (const c of CONHECIDAS) if (r.includes(c)) return c;
  for (const [re, c] of PALAVRAS) if (re.test(rel)) return c;
  return null;
}

const classificacao = lerClassificacao();
const arquivos = [];
const ignorados = [];
const hashes = new Map();
let semTipo = 0;

for (const abs of listar(CAMINHOS.massa)) {
  const rel = path.relative(CAMINHOS.massa, abs).split(path.sep).join('/');
  if (rel === 'manifest.json' || rel === 'classificacao.csv') continue;
  const ext = path.extname(abs).toLowerCase();
  if (!EXT[ext]) {
    ignorados.push(rel);
    continue;
  }
  const [formato, mime] = EXT[ext];
  const origem = rel.startsWith('sinteticas/') ? 'sintetica' : 'real';
  const base = path.basename(abs, path.extname(abs));
  const padrao = /^([a-z_]+)__([a-z0-9_]+)__/.exec(base);
  const cls = classificacao.get(rel) || {};
  let tipo = cls.tipo || (padrao && padrao[1]) || tipoPorNome(rel);
  if (!tipo) {
    tipo = TIPO_PADRAO;
    if (origem === 'real') semTipo++;
  }
  let categoria = cls.categoria || (padrao && padrao[2]) || categoriaPorNome(rel) || `${origem}_${formato}`;
  if (origem === 'real' && !categoria.startsWith('real')) categoria = `real_${categoria}`;
  const bytes = statSync(abs).size;
  const h = createHash('sha1').update(readFileSync(abs)).digest('hex');
  hashes.set(h, (hashes.get(h) || 0) + 1);
  arquivos.push({ caminho: rel, origem, tipo_certidao: limpa(tipo), categoria: limpa(categoria), formato, mime, bytes, peso: cls.peso || 1 });
}

arquivos.sort((a, b) => a.caminho.localeCompare(b.caminho));
writeFileSync(CAMINHOS.manifesto, JSON.stringify({ gerado_em: new Date().toISOString(), total: arquivos.length, arquivos }, null, 2));

const contar = (campo) => arquivos.reduce((o, a) => ((o[a[campo]] = (o[a[campo]] || 0) + 1), o), {});
const mb = arquivos.reduce((s, a) => s + a.bytes, 0) / 1048576;
console.log(`\nManifesto gerado: ${CAMINHOS.manifesto}`);
console.log(`Arquivos: ${arquivos.length} (${mb.toFixed(1)} MB)`);
console.log('Por origem:   ', contar('origem'));
console.log('Por tipo:     ', contar('tipo_certidao'));
console.log('Por formato:  ', contar('formato'));
console.log('Por categoria:', contar('categoria'));
const dup = [...hashes.values()].filter((n) => n > 1).length;
if (dup) console.log(`Aviso: ${dup} conteúdo(s) repetido(s) na base. Não atrapalha: cada envio recebe bytes únicos.`);
if (semTipo) console.log(`Aviso: ${semTipo} certidão(ões) real(is) sem tipo identificado no nome: assumido "${TIPO_PADRAO}". Para classificar, use massa/classificacao.csv.`);
const grandes = arquivos.filter((a) => a.bytes > 50e6).length;
if (grandes) console.log(`Aviso: ${grandes} arquivo(s) acima de 50 MB (serão recusados com 413).`);
const acimaSync = arquivos.filter((a) => a.bytes > 20e6).length;
if (acimaSync) console.log(`Aviso: ${acimaSync} arquivo(s) acima de 20 MB: ficam de fora do teste da IA em modo sync.`);
if (ignorados.length) console.log(`Ignorados (extensão não suportada: use PDF, JPG ou PNG): ${ignorados.length}`);
if (!arquivos.length) {
  console.log('\nNenhum arquivo encontrado. Coloque as certidões em massa/reais e/ou gere sintéticas: node executar.mjs sinteticas');
  process.exit(1);
}
