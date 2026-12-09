# Teste de carga: CIN Digital (upload de certidões com OCR)

Teste de carga completo em **k6** do upload de certidões do CIN Digital (`POST /solicitacoes/{id}/documentos-certidao`), que dispara a leitura (OCR) na Plataforma de IA. Cobre:

- os cenários de carga calculados a partir do pico informado pela AGTIC/ATI (**7.000 a 8.000 requisições entre 08h e 12h**);
- o login pelo **gov.br** (sem VPN), com tokens de 5 minutos renovados automaticamente;
- a massa de certidões reais (pasta privada do Drive), multiplicada, mais certidões **sintéticas fictícias** geradas automaticamente;
- a **jornada pelo navegador** (k6 browser), que mede o que o cidadão vê na tela ao anexar a certidão (baseada no `ocr_load_test.js` de Samantha Gomes, repositório `teste-ocr`);
- a detecção automática de achados (inclusive o A17, uploads aceitos sem texto) e o **relatório executivo consolidado** (HTML, MD e PDF) no formato do relatório de 27/11/2026.

> **Colega usando o Claude Code:** abra esta pasta no Claude Code; ele lê o `CLAUDE.md` (contexto, regras de sigilo e estado atual) automaticamente.

## Atalhos (Windows): três arquivos .bat

| Arquivo | O que faz |
|---|---|
| `1-preparar-e-validar.bat` | confere o token, abre o token-broker em outra janela, monta a massa, roda o preflight (1 envio) e, se você confirmar, o smoke |
| `2-executar-carga.bat` | menu: pico, janela 08h-12h, spike, carga média, estresse (pede confirmação) e jornada pelo navegador; ao fim de cada um atualiza o relatório |
| `3-gerar-relatorio.bat` | gera `relatorios/RELATORIO-EXECUTIVO.pdf` (e .html/.md) com todas as execuções e abre o PDF |

Eles só chamam os comandos `node executar.mjs ...` abaixo; dá para usar um ou outro.

---

## 1. Passo a passo (resumo)

```powershell
# 0) uma vez: dependências das certidões sintéticas (as 104 padrão já estão geradas em massa/sinteticas)
python -m pip install pillow faker

# 1) configuração (o 1º comando cria config/ambiente.env e config/usuarios.json a partir dos exemplos)
node executar.mjs preflight
#    preencha SSO_TOKEN_URL e SSO_CLIENT_ID em config/ambiente.env e os usuários em config/usuarios.json (seção 3)

# 2) em um terminal separado, deixe rodando:
node executar.mjs broker

# 3) massa: copie as certidões reais para massa/reais e atualize o manifesto
node executar.mjs manifest

# 4) verificação e validação
node executar.mjs preflight
node executar.mjs smoke

# 5) carga (ordem sugerida, com pausa entre execuções)
node executar.mjs media
node executar.mjs pico
node executar.mjs spike
node executar.mjs janela        # 4 horas, ~8.000 envios
node executar.mjs estresse

# 6) relatório executivo com todos os achados
node executar.mjs relatorio --pdf

# opcional) jornada pelo navegador (seção 8.1), com cookies em config/cookies/
node executar.mjs navegador --priming
node executar.mjs navegador --contas 2
```

`node executar.mjs ajuda` lista todos os comandos e opções. O executor é em Node para não depender da política de execução de scripts do PowerShell.

---

## 2. Pré-requisitos

| Item | Situação nesta máquina | Observação |
| --- | --- | --- |
| k6 v2.4+ | instalado (v2.4.0) | `winget install k6 --source winget` em outra máquina |
| Node.js 18+ | instalado (v24) | executor, token-broker, manifesto e relatório |
| Python 3 + Pillow + Faker | instalado | só para gerar certidões sintéticas |
| Acesso a `hml.cin-digital-solicitacao.ati.pe.gov.br` | pela internet, sem VPN | os tempos medidos incluem a rede e o envio do arquivo |
| Usuários de teste gov.br | **providenciar** | 5 a 10 usuários, cada um com uma solicitação em preenchimento |

---

## 3. Login gov.br: como obter o refresh token

O gov.br exige captcha e às vezes segundo fator, então o k6 **não faz o login**. O login é feito **uma vez por usuário, no navegador**. Copiamos o `refresh_token` que o SSO Gov.PE devolve, e o **token-broker** (`node executar.mjs broker`) renova sozinho o token de 5 minutos e o entrega ao k6.

Para cada usuário de teste:

1. Abra uma **janela anônima** do Chrome ou Edge e pressione **F12**. Na aba **Network (Rede)**, marque **Preserve log (Preservar log)**.
2. Abra o front-end do CIN Digital em HML e faça o login gov.br.
3. Na aba Network, filtre por `token` e clique na requisição `POST .../protocol/openid-connect/token`:
   - **Headers → Request URL**: vai em `SSO_TOKEN_URL` (`config/ambiente.env`). É o mesmo para todos os usuários.
   - **Payload → client_id**: vai em `SSO_CLIENT_ID`. Também é o mesmo para todos.
   - **Response/Preview → `refresh_token`**: cole no campo `refresh_token` desse usuário em `config/usuarios.json`.
4. Ainda logado, abra ou crie uma **solicitação em preenchimento** e anote o número dela em `solicitacao_id`. Cada upload do teste vira um documento nessa solicitação.
5. **Não clique em "Sair".** O logout encerra a sessão no SSO e invalida o refresh token. Feche **todas** as janelas anônimas e repita para o próximo usuário.

```json
{ "usuarios": [
  { "alias": "usuario01", "solicitacao_id": 23, "refresh_token": "eyJhbGciOi..." },
  { "alias": "usuario02", "solicitacao_id": 24, "refresh_token": "eyJhbGciOi..." }
] }
```

Como a sessão se comporta:

- O broker renova cada token cerca de 1 minuto antes de vencer e mostra quanto falta para a **sessão do SSO** acabar. A sessão continua ativa enquanto houver renovações, até o limite máximo configurado no SSO. Antes da janela de 4 horas, faça o login logo antes de começar.
- Se aparecer `sessao_expirada`, refaça o login daquele usuário e cole o novo `refresh_token` no `usuarios.json`. **O broker recarrega sozinho**, sem reiniciar.
- `node executar.mjs broker --verificar` renova cada usuário uma vez e mostra o status.
- Se o front-end não fizer essa requisição pelo navegador (token obtido no servidor), peça à equipe do SSO um cliente de teste em HML. Para um smoke rápido, use `AUTH_MODO=token` com o `access_token` em `usuarios.json`, que vale apenas 5 minutos.

> `config/usuarios.json` e `config/.broker-estado.json` contêm credenciais, e o token do SSO carrega o CPF (A05). Não compartilhe esses arquivos e apague-os ao final dos testes.

---

## 4. Massa de teste

| Pasta | Conteúdo |
| --- | --- |
| `massa/reais/` | certidões reais do Drive (**sigilo**): copie aqui, em qualquer estrutura de subpastas |
| `massa/sinteticas/` | 104 certidões fictícias já geradas (13 condições × nascimento/casamento × formatos) |
| `massa/manifest.json` | lista usada pelo k6 (`node executar.mjs manifest` após qualquer mudança) |
| `massa/classificacao.csv` | opcional: `caminho;tipo_certidao;categoria;peso` para classificar as reais |

- **Multiplicação da base**: cada envio recebe bytes únicos no fim do arquivo, porque a checagem de duplicidade do CIN é por hash exato (A22). Poucas dezenas de arquivos geram milhares de envios distintos, sem cópias em disco.
- **Tipo e categoria das reais**: são inferidos do nome do arquivo ou da pasta (`nasc`, `casam`, `foto`, `digitaliz`, `fax`...). Sem pista, o tipo é `MASSA_TIPO_PADRAO` e a categoria é `real_<formato>`. Para classificar com precisão, use `classificacao.csv`.
- **Proporção real × sintética**: `MASSA_PROPORCAO_SINTETICAS=0.5` (metade dos envios de cada origem).
- **Mais sintéticas**: `node executar.mjs sinteticas --quantidade 208 --limpar`. As certidões geradas usam dados inventados, CPF com dígito verificador inválido de propósito, cartórios fictícios e a marcação "DOCUMENTO FICTÍCIO PARA TESTE - SEM VALOR LEGAL". As condições são: PDF nativo, digitalizado bom/médio/ruim, foto boa/ruim/péssima, carimbo e marca d'água, rotacionado, dobras, fax e multidocumento (nativo e digitalizado), em PDF, JPG e PNG.
- **Sigilo**: o nome enviado no upload é anonimizado (`MASSA_ANONIMIZAR_NOME=1`). Nenhum script registra o conteúdo das respostas, só tamanhos e indicadores.

---

## 5. Modelo de carga

Cada "requisição" do e-mail é tratada como **um upload de certidão com OCR**.

| Referência | Cálculo | Valor |
| --- | --- | --- |
| Média da janela | 8.000 ÷ 240 min | **33,3 uploads/min** |
| Hora de pico | 8.000 × 30% ÷ 60 (distribuição 20/30/30/20%) | **40 uploads/min** |
| Rajada | hora de pico × 2 | **80 uploads/min (1,33/s)** |

| Cenário | Comando | Perfil | Duração | Envios |
| --- | --- | --- | ---: | ---: |
| Smoke | `smoke` | 1 envio por categoria, sequencial | ~2 min | 13+ |
| Carga média | `media` | 33/min sustentados por 30 min | 36 min | ~1.090 |
| Hora de pico + rajada | `pico` | 40/min por 30 min, 80/min por 10 min, 40/min por 10 min | 56 min | ~2.520 |
| Pico súbito | `spike` | 33/min, salto para 180/min por 5 min, recuperação | 17 min | ~1.320 |
| Janela 08h–12h | `janela` | 27 / 40 / 40 / 27 por hora | 4 h | ~8.030 |
| Estresse | `estresse` | degraus de 5 min: 30, 60, 90, 120, 180, 240, 300, 420, 600/min | até 46 min | até ~10.200 |

- `node executar.mjs plano <cenario>` mostra o plano sem executar nada.
- Para encurtar ou mudar: `--duracao 20m`, `-e DURACAO_HORA=15m` (janela comprimida em 1 h com as mesmas taxas) ou `-e ESTRESSE_DEGRAUS_RPM=30,60,120,240`. Todos os parâmetros estão em `config/ambiente.env`.
- Se a ATI tiver a curva real por hora, ajuste `PICO_DISTRIBUICAO`.
- O **estresse para sozinho** se o sucesso acumulado cair abaixo de 50% (`ESTRESSE_ABORTAR_SUCESSO_ABAIXO`), para proteger o HML.

---

## 6. O que é medido e os critérios

| Métrica | O que indica | Critério padrão |
| --- | --- | --- |
| `ocr_upload_ok` | envio com resposta 2xx em JSON | ≥ 99% |
| `ocr_sem_texto` | upload aceito **sem texto extraído** (A17) | ≤ 5% |
| `ocr_tempo_total` | tempo do upload (na IA assíncrona: do envio ao resultado) | p95 ≤ 30 s, p99 ≤ 60 s |
| `ocr_duracao_sem_texto` | tempos das respostas sem texto: faixa estreita indica tempo-limite | — |
| `ocr_nao_aprovado`, `ocr_sem_campos` | leitura com `aprovado=false`; texto sem nenhum dos 7 campos (A08) | — |
| `upload_status`, `upload_erro_conexao`, `upload_resposta_html` | códigos HTTP, timeouts e resets, páginas HTML do WAF | — |
| `dropped_iterations` | envios planejados que não começaram por falta de VUs livres (saturação) | ≤ 1% do planejado |

Tudo é medido também **por fase** do cenário (para achar o ponto de ruptura), **por categoria** da massa e **por origem** (real × sintética). Os critérios são propostas: confirme-os com a AGTIC/ATI (`SLO_*` em `config/ambiente.env`). Quando o k6 informa "thresholds crossed", isso é um resultado do teste, não um erro de execução.

---

## 7. Resultados e relatório executivo

Cada execução gera `relatorios/<data-hora>_<alvo>_<cenario>/` com:

- `resumo.json`: métricas, fases, categorias, capacidade e **achados detectados automaticamente**, com gravidade;
- `resumo.md`: leitura rápida da execução;
- `dashboard.html`: painel do k6 com gráficos ao longo do tempo. Durante a execução, o painel fica ao vivo em http://127.0.0.1:5665.

Para o relatório final:

```powershell
node executar.mjs relatorio --pdf              # todas as execuções, já com o PDF
node executar.mjs relatorio --desde 2026-12-10 # só a partir de uma data
```

O comando gera `relatorios/RELATORIO-EXECUTIVO.html` e `RELATORIO-EXECUTIVO.md`; com `--pdf`, também `RELATORIO-EXECUTIVO.pdf` (impresso pelo Edge ou Chrome, com número de página; sem navegador, use Ctrl+P → Salvar como PDF no HTML). A estrutura segue a do relatório de 27/11:

1. **Sumário executivo**: veredito (atende ou não ao pico) e indicadores (capacidade com leitura, % sem texto, p95, falhas);
2. **Escopo e metodologia**: alvo, autenticação, massa, modelo de carga, critérios e lista de execuções;
3. **Resultados por cenário**; 4. **Vazão e capacidade por fase** (ruptura); 5. **Qualidade da leitura sob carga**, por categoria;

   A capacidade sai de duas formas: **com leitura** (respostas dentro dos critérios *e* sem aumento das certidões devolvidas sem texto) e **só de resposta** (inclui 201 sem texto). A que vale para "o serviço aguenta o pico?" é a com leitura; a diferença entre as duas é carga que o serviço aceita mas não lê (A17).
6. **CIN Digital × Plataforma de IA**, quando as duas foram testadas;
7. **Achados** consolidados (`CARGA-01`...), por gravidade, com detalhe dos de gravidade Crítica e Alta e os controles que funcionaram bem;
8. **Comparação com a rodada anterior** (29% sem texto, 265/min, p95 6,8 s...);
9. **Recomendações**; 10. **Ressalvas** (HML, internet sem VPN); apêndices com evidências e glossário.

Autoria, equipe, observações, métricas do OpenShift e **achados manuais** entram em `config/relatorio.json` (copie de `relatorio.exemplo.json`).

---

## 8. Teste direto na Plataforma de IA (opcional, recomendado)

Repete o mesmo cenário direto na API de extração, sem passar pelo CIN Digital, para separar a capacidade da extração do tempo-limite do CIN (A17, seção 4.3 do relatório anterior).

1. Em `config/ambiente.env`, preencha `IA_BASE_URL` e a credencial de serviço de HML (`IA_AUTH_MODO=header` com `IA_AUTH_HEADER`/`IA_AUTH_VALOR`, ou `client_credentials`).
2. `node executar.mjs smoke --alvo ia` e depois `node executar.mjs pico --alvo ia`.

Na rota assíncrona (padrão), o tempo medido vai do envio até o resultado, com consulta a cada 2 s, que é o que o CIN Digital deveria aguardar. Use `IA_MODO=sync` para a rota síncrona (limites de 20 MB e 45 s).

---

### 8.1 Teste pelo navegador (o que o cidadão vê)

`scripts/cin-navegador.js` abre o front-end real (`https://hml.pe.gov.br/app/cin-digital/emissao-cin/`, troque em `NAVEGADOR_URL`) num Chromium controlado pelo k6, anexa certidões da massa e registra a mensagem da tela: **"Leitura Concluída"**, aviso de **"qualidade da leitura automática"** ou **"Não foi possível ler sua certidão"**, com o tempo até ela aparecer e quantos campos vieram preenchidos. Os resultados entram no mesmo resumo e no relatório executivo (seção "Jornada pelo navegador").

Cada navegador consome CPU e memória da máquina: use poucas contas (2 a 5) em paralelo, **ao mesmo tempo** que um cenário pela API gera o volume. Assim o relatório mostra a experiência do cidadão sob a carga real.

1. Faça o login gov.br de cada conta de teste no Chrome (uma janela anônima por conta).
2. Exporte os cookies da sessão em JSON (extensão de exportação de cookies ou DevTools) para `config/cookies/conta_001.json`, `conta_002.json`... A pasta está no `.gitignore`: **cookies valem como senha**.
3. `node executar.mjs navegador --priming`: leva cada conta até a etapa da certidão (preenche a etapa 1 com dados fictícios, sem upload).
4. `node executar.mjs navegador --contas 2`: um navegador por conta, um envio de cada tipo de certidão. `--iteracoes 20` faz 20 envios sorteados por navegador; `--ver` mostra a janela.

Opções em `config/ambiente.env`: `NAVEGADOR_URL`, `NAVEGADOR_TIMEOUT_S` (espera pela mensagem, padrão 65 s), `NAVEGADOR_ESPERA_INICIAL_MS`, `NAVEGADOR_COOKIES_DIR`. Em erro, a captura da tela vai para a pasta da execução (pode mostrar nome e CPF da conta: não compartilhe).

---

## 9. Cuidados antes de rodar em homologação

- **Agende com as equipes do CIN Digital e da Plataforma de IA.** O HML é compartilhado, e o `spike` e o `estresse` podem degradá-lo para outras equipes. Peça que acompanhem o OpenShift (CPU, memória, réplicas, reinícios) durante as execuções e anexe essas métricas ao relatório.
- **Custo e cota da leitura por visão**: a extração usa um modelo de IA quando o OCR convencional não basta. Milhares de leituras podem consumir cota ou gerar custo; confirme antes da janela e do estresse.
- **Resíduos**: cada upload vira um documento na solicitação de teste. Espalhe a carga entre 5 a 10 usuários e solicitações (`GET /documentos` não tem paginação: QA1-01), não finalize as solicitações e combine a limpeza com a equipe do CIN Digital.
- **Banda de envio da máquina**: a 80 envios/min com arquivos de 3 MB, são cerca de 32 Mbps de upload contínuo. Se a banda saturar, o gargalo passa a ser a máquina de teste (o relatório indica iterações descartadas).
- **Sempre rode `preflight` e `smoke` antes de cada bateria.**

---

## 10. Ensaio local com o simulador (opcional)

Para treinar o fluxo sem tocar no HML, há um simulador do CIN, do SSO e da IA que reproduz a fila e o A17. Os números do simulador não valem nada; o relatório marca essas execuções como simulação.

```powershell
# terminal 1
node executar.mjs simulador
# terminal 2
node executar.mjs broker --simulador
# terminal 3
node executar.mjs preflight --simulador
node executar.mjs smoke --simulador
node executar.mjs pico --simulador        # 8 min no simulador
node executar.mjs relatorio --simulador   # gera relatorios/_ensaio/RELATORIO-EXECUTIVO.html
```

`--simulador` aponta para `config/ambiente.simulador.env` e `config/usuarios.simulador.json` e grava os resultados em `relatorios/_ensaio/`, separados dos resultados reais.

Um modelo do relatório, gerado no ensaio com o simulador (números fictícios), está em `relatorios/_exemplo-simulado/RELATORIO-EXECUTIVO.pdf` (e `.html`).

---

## 11. Solução de problemas

| Sintoma | Causa provável | O que fazer |
| --- | --- | --- |
| Upload do preflight devolve **500** | nome do campo do arquivo errado (A12) | ajuste `CIN_CAMPO_ARQUIVO`/`CIN_CAMPO_TIPO` com as pistas do contrato mostradas no preflight |
| **404** no `/resumo` ou no upload | prefixo errado ou solicitação de outro usuário (SEC-11) | use o `CIN_PREFIXO` sugerido pelo preflight e confira o `solicitacao_id` |
| **401** | `SSO_CLIENT_ID` ou realm diferentes do front-end | refaça a captura da seção 3 |
| Broker com `sessao_expirada` | sessão do SSO acabou ou houve logout | novo login gov.br e novo `refresh_token` (o broker recarrega sozinho) |
| Smoke 100% "sem texto" | texto em outra chave da resposta, ou A17 real | veja o formato da resposta no preflight; se preciso, defina `OCR_CAMPO_TEXTO` |
| Muitas iterações descartadas | VUs insuficientes ou respostas muito lentas | aumente `MAX_VUS` e confira CPU e banda da máquina de teste |
| `dashboard.html` não foi gerado | execução curta demais | normal no smoke; os cenários de carga geram o painel |

---

## 12. Estrutura

```
CLAUDE.md                     contexto para o Claude Code (regras, decisões, estado atual)
1-preparar-e-validar.bat      atalho: token, broker, preflight e smoke
2-executar-carga.bat          atalho: menu dos cenários de carga e do navegador
3-gerar-relatorio.bat         atalho: relatório executivo em PDF
executar.mjs                  ponto de entrada (node executar.mjs ajuda)
config/                       ambiente.exemplo.env, usuarios.exemplo.json, relatorio.exemplo.json (+ arquivos do simulador)
scripts/00-preflight.js       verificação do ambiente
scripts/cin-ocr-upload.js     teste de carga do upload no CIN Digital
scripts/ia-extracao-direta.js teste de carga direto na Plataforma de IA
scripts/cin-navegador.js      jornada pelo navegador (k6 browser), o que o cidadão vê
scripts/lib/                  configuração, autenticação, massa, análise do OCR, cenários, métricas, resumo
ferramentas/                  token-broker, gerador de manifesto, gerador de sintéticas, relatório, simulador
massa/                        reais/ (sigilo), sinteticas/, manifest.json (gerado)
config/cookies/               cookies de sessão do navegador (não versionar)
relatorios/                   uma pasta por execução + RELATORIO-EXECUTIVO.html/.md
```
