// Usuários de teste (login gov.br) e as solicitações que pertencem a cada um.
// Cada solicitação só aceita upload do próprio dono (SEC-11), por isso o par usuário+solicitação.
import { SharedArray } from 'k6/data';
import exec from 'k6/execution';
import { CFG } from './config.js';

export const USUARIOS = new SharedArray('usuarios', function () {
  let bruto;
  try {
    bruto = JSON.parse(open(CFG.usuariosArquivo));
  } catch (e) {
    throw new Error(
      `Não consegui ler ${CFG.usuariosArquivo} (${e}). ` +
        'Copie config/usuarios.exemplo.json para config/usuarios.json e preencha.'
    );
  }
  let lista = Array.isArray(bruto) ? bruto : bruto.usuarios || [];
  lista = lista.filter((u) => u && u.alias && u.ativo !== false);
  if (CFG.usuariosAtivos.length) lista = lista.filter((u) => CFG.usuariosAtivos.indexOf(String(u.alias)) >= 0);
  lista.forEach((u) => {
    if (u.solicitacao_id === undefined || u.solicitacao_id === null || u.solicitacao_id === '') {
      throw new Error(`Usuário "${u.alias}" sem solicitacao_id em ${CFG.usuariosArquivo}`);
    }
  });
  if (!lista.length) throw new Error(`Nenhum usuário ativo em ${CFG.usuariosArquivo}`);
  return lista.map((u) => ({
    alias: String(u.alias),
    solicitacao_id: String(u.solicitacao_id),
    refresh_token: u.refresh_token || '',
    access_token: u.access_token || '',
  }));
});

// broker: distribui as iterações entre todos os usuários (espalha os documentos pelas solicitações);
// refresh/token: cada VU fica preso a um usuário, para não multiplicar renovações no SSO.
export function escolherUsuario() {
  const n = USUARIOS.length;
  if (CFG.auth.modo === 'broker') {
    const it = Math.max(0, exec.scenario.iterationInTest || 0);
    return USUARIOS[it % n];
  }
  const vu = Math.max(1, exec.vu.idInTest || 1);
  return USUARIOS[(vu - 1) % n];
}
