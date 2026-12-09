# CLAUDE.md: teste de carga do OCR de certidões do CIN Digital

Contexto para o Claude Code (e para quem assumir o projeto). O passo a passo completo de uso está no `README.md`. Este arquivo traz o que **não** dá para deduzir do código: o porquê, as regras e o estado atual.

## O que é

Teste de carga em **k6** do serviço do **CIN Digital** (Governo de Pernambuco, ATI/AGTIC) em **homologação (HML)**. O foco é o upload de certidões (nascimento e casamento), que dispara a leitura por OCR/IA na Plataforma de IA.

- **Pedido da AGTIC/ATI:**
  - provar se o serviço aguenta o pico real de **7.000 a 8.000 requisições entre 08h e 12h**;
  - prioridade do "serviço": o fluxo do cidadão em HML vem antes da API de IA isolada.
- **Base:** o relatório "Testes de API e OCR: CIN Digital — Plataforma de IA" de 27/11/2026. Os achados citados no código (A17, A08, A22, A26, QA*, SEC*) vêm dele. O principal é o **A17**: o CIN responde **201 sem texto** quando a extração passa de ~19 s. Isso aconteceu em 29% dos casos mesmo sem carga.
- **Projeto unificado em 09/12/2026:**
  - este projeto (carga pela API, massa, broker, relatório);
  - o repositório `SamGomes52/teste-ocr` de Samantha Gomes (jornada pelo navegador), que virou `scripts/cin-navegador.js`.

## Regras que não se negociam

1. **Certidões reais são sigilosas.**
   - Ficam só em `massa/reais/` na máquina de quem testa; vieram de uma pasta privada do Drive.
   - Nunca abra, leia, copie, envie ou descreva o conteúdo delas.
   - Nunca as versione. Os nomes de arquivo também podem ter nomes de pessoas.
2. **Não registre o conteúdo das respostas do OCR.** Elas trazem nome, CPF e DNV. O código guarda só tamanhos, contagens e nomes de chaves. Mantenha assim: nada de `console.log(res.body)`.
3. **Credenciais nunca vão para o chat nem para o git.** Isso inclui:
   - `config/usuarios.json` (refresh tokens);
   - `config/ambiente.env`;
   - `config/cookies/` (cookies de sessão do gov.br);
   - `config/.broker-estado*.json`;
   - arquivos `.har`.

   Se alguém colar um token no chat, oriente a pôr no arquivo e trocar a sessão.
4. **A HML é compartilhada.**
   - Só rode carga (pico, janela, spike, média) com data combinada com a ATI.
   - O **estresse pode derrubar a HML**: só com aval explícito e alguém acompanhando o OpenShift.
   - Nunca dispare cenário contra a HML sem o pedido do usuário. Smoke e preflight também contam.
5. **O repositório `SamGomes52/teste-ocr` estava PÚBLICO em 09/12/2026.**
   - O projeto descreve vulnerabilidades da HML do Estado (por exemplo, a ausência de limite de requisições, A26) e traz endereços internos.
   - **Não faça push enquanto o repositório não for privado**, e só faça commit ou push quando o usuário pedir.
6. **Não "conserte" resultado mexendo nos critérios.** SLO, limites e a regra da capacidade com leitura (abaixo) existem para dizer a verdade ao cliente. Um 201 sem texto não é sucesso para o cidadão.

## Como rodar

- **Windows:**
  - `1-preparar-e-validar.bat` confere o token, abre o broker, roda o preflight e o smoke;
  - `2-executar-carga.bat` é o menu de cenários e do navegador;
  - `3-gerar-relatorio.bat` gera o PDF.
- **Qualquer sistema:** `node executar.mjs ajuda`. O executor é em Node porque a política do PowerShell da máquina bloqueia `.ps1`.
- **Ensaio sem credenciais:**
  1. `node executar.mjs simulador`
  2. `node executar.mjs broker --simulador`
  3. `node executar.mjs smoke --simulador`

  Os números do simulador não valem como resultado.
- **Ordem real:** `broker --verificar` → `broker` (fica aberto) → `preflight` → `smoke` → pico → janela → estresse (com aval) → `relatorio --pdf`.

## Autenticação: o login gov.br tem captcha e não é automatizável

- **Pela API:**
  - Um humano faz o login uma vez no navegador.
  - Copia do DevTools a requisição `.../protocol/openid-connect/token` (SSO Gov.PE, Keycloak): `SSO_TOKEN_URL`, `client_id` e `refresh_token`.
  - O **token-broker** local (`ferramentas/token-broker.mjs`, 127.0.0.1:8787) renova o access token de 5 min e mantém a sessão viva.
  - Fechar a aba sem clicar em "Sair" é obrigatório. Se o site continuar aberto, ele mesmo pode girar o refresh token.
- **Pelo navegador:** cookies da sessão exportados para `config/cookies/conta_NNN.json`, injetados no Chromium do k6 browser.
- **Plano B, se nada disso funcionar:** pedir à ATI o captcha desligado na HML ou um client técnico.

## Mapa e decisões que importam

- **`scripts/cin-ocr-upload.js`:** carga pela API, `POST {CIN_BASE_URL}/portal/solicitacoes/{id}/documentos-certidao`, multipart (`arquivo`, `tipo_certidao`). Os cenários estão em `scripts/lib/cenarios.js`:
  - média: 33/min;
  - hora de pico: 40/min (distribuição horária 20/30/30/20%);
  - rajada ×2: 80/min;
  - spike: 180/min;
  - janela: 4 h;
  - estresse: degraus até a ruptura, com `abortOnFail`.
- **`scripts/cin-navegador.js`:** a jornada da Samantha (seletores, preparação das contas, correção do mimeType do `setInputFiles`), ligada à massa e às métricas do projeto. Como cada navegador é pesado, use 2 a 5 em paralelo com um cenário pela API.
- **`scripts/ia-extracao-direta.js`:** o mesmo cenário direto na Plataforma de IA (async + polling), para separar a capacidade da extração do tempo-limite do CIN.
- **Massa (`scripts/lib/massa.js`):**
  - `k6/experimental/fs` compartilha os arquivos entre os VUs (`k6/fs` não existe no k6 2.4).
  - Cada envio ganha **bytes únicos no fim do arquivo**, porque a duplicidade é checada por hash exato (A22).
  - O nome do arquivo enviado é anonimizado.
- **Sintéticas (`ferramentas/gerar_sinteticas.py`):** 13 condições de qualidade × nascimento/casamento, todas fictícias, com CPF de dígito inválido de propósito e o rodapé "DOCUMENTO FICTÍCIO ... SEM VALOR LEGAL".
  - Em 09/12 a geração foi corrigida para não ser recusada por incoerência: emissão depois do registro, dígito verificador da matrícula pelo módulo 11 do CNJ, sobrenome de casada e marcação discreta (`--marcacao forte` volta ao modo antigo).
  - Ainda **não se sabe** se a HML recusava as sintéticas pela marcação ou pelo A17. O smoke mostra por categoria o tempo e as "verificações falsas" da resposta: use isso para diagnosticar.
- **Resumo e achados (`scripts/lib/resumo.js`):**
  - submétricas por fase, categoria e origem via thresholds fictícios `>=0`;
  - achados automáticos com gravidade Crítica, Alta, Média, Baixa ou Informativa.
  - **Capacidade com leitura** é a maior taxa que atende erros, p95 e vazão **sem aumentar** a taxa de leituras sem texto (1ª fase + 10 p.p.). A capacidade **só de resposta** aparece ao lado e inclui 201 sem texto. Só conta o trecho em que a carga sobe.
- **Relatório (`ferramentas/gerar-relatorio.mjs`):**
  - junta `relatorios/*/resumo.json` em `RELATORIO-EXECUTIVO.html`, `.md` e `.pdf` (`--pdf` imprime pelo Edge ou Chrome);
  - textos de capa e achados manuais ficam em `config/relatorio.json`;
  - execuções no simulador recebem aviso no sumário e no rodapé de cada página.
- **Códigos de saída do k6:**
  - 99 = critérios não atendidos. É resultado, não erro.
  - 108 = estresse abortado pelo critério de segurança.

## Estado em 09/12/2026

- Tudo foi validado **só contra o simulador local**: smoke, pico, estresse, IA e o relatório PDF de exemplo em `relatorios/_exemplo-simulado/`.
- **Nenhuma execução real na HML ainda.** O `scripts/cin-navegador.js` passou no `k6 inspect`, mas ainda não rodou contra a HML.
- **Num teste manual pela tela,** uma sintética antiga (condição carimbo e marca d'água) deu "Não foi possível ler sua certidão". A massa foi regenerada e o motivo ainda precisa ser confirmado com o smoke.
- **Para a primeira execução real, falta:**
  - `SSO_TOKEN_URL` e `SSO_CLIENT_ID` em `config/ambiente.env`;
  - usuários com `solicitacao_id` e `refresh_token` em `config/usuarios.json`;
  - as certidões reais em `massa/reais/`;
  - a janela combinada com a ATI.
- **Ainda fora do teste:**
  - a jornada completa da API: confirmar a certidão (`POST /certidoes`), cruzamento e `GET /documentos/{id}/conteudo`;
  - a paginação de `GET /documentos` (QA1-01), que pesa com milhares de documentos numa solicitação: espalhe os envios por 5 a 10 usuários.

## Como ajudar quem está rodando

- **Comece pelo diagnóstico:**
  - peça a saída do `preflight` e do `smoke`, que não têm tokens nem CPF;
  - se o preflight falhar, as dicas por status (401, 404, 415, 422, 500) estão no próprio script e no README, seção "Solução de problemas".
- **"Não foi possível ler" ou 201 sem texto:**
  - tempo perto de 19 s = tempo-limite do CIN (A17). Isso é achado, não problema da massa;
  - resposta rápida com verificações falsas = conteúdo ou validação recusada.
- **Ao mudar o código,** valide no simulador (`--simulador`) antes de qualquer coisa na HML.
- **Escreva em português do Brasil,** de forma direta. O público final do relatório é a AGTIC/ATI.
