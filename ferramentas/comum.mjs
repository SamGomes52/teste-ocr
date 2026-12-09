// Utilitários compartilhados pelas ferramentas Node (executor, broker, manifesto, relatório).
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Cada caminho pode ser trocado por variável de ambiente (útil para ensaios e para rodar em CI).
const ou = (variavel, padrao) => (process.env[variavel] ? path.resolve(process.env[variavel]) : padrao);
const MASSA = ou('MASSA_DIR', path.join(RAIZ, 'massa'));

export const CAMINHOS = {
  ambiente: ou('AMBIENTE_ARQUIVO', path.join(RAIZ, 'config', 'ambiente.env')),
  ambienteExemplo: path.join(RAIZ, 'config', 'ambiente.exemplo.env'),
  usuarios: ou('USUARIOS_ARQUIVO', path.join(RAIZ, 'config', 'usuarios.json')),
  usuariosExemplo: path.join(RAIZ, 'config', 'usuarios.exemplo.json'),
  relatorioCfg: ou('RELATORIO_CONFIG', path.join(RAIZ, 'config', 'relatorio.json')),
  relatorioCfgExemplo: path.join(RAIZ, 'config', 'relatorio.exemplo.json'),
  estadoBroker: ou('BROKER_ESTADO', path.join(RAIZ, 'config', '.broker-estado.json')),
  massa: MASSA,
  manifesto: path.join(MASSA, 'manifest.json'),
  relatorios: ou('RELATORIOS_DIR', path.join(RAIZ, 'relatorios')),
  scripts: path.join(RAIZ, 'scripts'),
  ferramentas: path.join(RAIZ, 'ferramentas'),
};

// Lê um arquivo KEY=VALUE (aceita comentários com #, aspas simples/duplas e "export ").
export function lerEnv(arquivo) {
  const out = {};
  if (!existsSync(arquivo)) return out;
  const texto = readFileSync(arquivo, 'utf8').replace(/^﻿/, '');
  for (const bruta of texto.split(/\r?\n/)) {
    const linha = bruta.trim();
    if (!linha || linha.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(linha);
    if (!m) continue;
    let v = m[2];
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '').trim();
    out[m[1]] = v;
  }
  return out;
}

// Ambiente efetivo: config/ambiente.env, sobrescrito pelas variáveis do processo.
export function carregarAmbiente() {
  const base = lerEnv(CAMINHOS.ambiente);
  const out = { ...base };
  for (const k of Object.keys(process.env)) {
    if (k in base || /^(CIN_|SSO_|AUTH_|BROKER_|MASSA_|PICO_|SLO_|IA_|ESTRESSE_|SPIKE_|DURACAO|TAXA_|SMOKE_|MAX_VUS|JORNADA|USUARIOS_|PREFLIGHT_|OCR_|LATENCIA_|GRACEFUL_)/.test(k)) {
      out[k] = process.env[k];
    }
  }
  return out;
}

export function lerUsuarios(arquivo = CAMINHOS.usuarios) {
  if (!existsSync(arquivo)) throw new Error(`Arquivo ${arquivo} não existe. Copie config/usuarios.exemplo.json para config/usuarios.json e preencha.`);
  const bruto = JSON.parse(readFileSync(arquivo, 'utf8').replace(/^﻿/, ''));
  const lista = (Array.isArray(bruto) ? bruto : bruto.usuarios || []).filter((u) => u && u.alias && u.ativo !== false);
  return lista.map((u) => ({ alias: String(u.alias), solicitacao_id: u.solicitacao_id, refresh_token: u.refresh_token || '', access_token: u.access_token || '' }));
}

export function lerJwt(token) {
  try {
    return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

export function agoraStr() {
  return new Date().toLocaleTimeString('pt-BR', { hour12: false });
}
