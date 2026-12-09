# Teste de carga: CIN Digital — upload de certidões com OCR

_MODELO do relatório final, gerado no ensaio com simulador local. Os números são fictícios; o relatório real sai com o mesmo formato após os testes em homologação._

**Data:** 09/12/2026 · **Ambiente:** simulador local (127.0.0.1); nenhuma requisição foi feita à homologação · **Alvo:** simulação do cin-digital-solicitacao-service, upload de certidão com OCR

**Relacionados:** Testes de API e OCR: CIN Digital — Plataforma de IA (27/11/2026); relatório de métricas do OpenShift

## 1. Sumário executivo

> **Atenção: há execuções contra o simulador local (127.0.0.1).** Os números dessas execuções não representam o CIN Digital; servem apenas para validar as ferramentas.

Foram executados 5 testes (Smoke, Estresse (degraus), Smoke (IA), Hora de pico + rajada (IA), Hora de pico + rajada) em 09/12/2026 sobre o upload de certidões com OCR do CIN Digital (`POST /portal/solicitacoes/{id}/documentos-certidao`) e, para comparação, diretamente sobre a API de extração da Plataforma de IA, totalizando 2.093 envios de certidões. A massa tem 104 arquivos (0 certidões reais e 104 sintéticas fictícias), multiplicados com bytes únicos por envio.

A demanda de referência informada pela AGTIC/ATI é de 7.000 a 8.000 requisições entre 08h e 12h. Com 8.000 requisições em 4 h, a média é de 33,3 uploads/min; com a distribuição horária adotada (20% / 30% / 30% / 20%), a hora de pico tem 40 uploads/min e, com rajadas de 2×, 80 uploads/min (1,33/s).

> No cenário **Hora de pico + rajada** (Hora de pico: 40 uploads/min por 2 min, rajada de 80/min por 2 min), o CIN Digital **não atendeu** aos critérios: 34,0% dos uploads aceitos voltaram sem texto (limite 5%). No estresse, o serviço sustentou **60 uploads/min com leitura das certidões** (0,8× a rajada de pico de 80/min), com ruptura em 120/min (sem texto 52,7% (limite 40,5%)); só em tempo de resposta e erros, chegou a 480/min, mas acima de 60/min parte das certidões volta sem texto.

| **60/min** | **34%** | **3,8 s** | **0,0%** |
| --- | --- | --- | --- |
| capacidade com leitura no estresse (uploads/min respondidos dentro dos critérios e com texto); a rajada de pico exige 80/min | dos uploads aceitos (2xx) voltaram sem texto no cenário Hora de pico + rajada; em 20/11, sem carga, eram 29% (A17) | tempo de resposta p95 do upload (critério: até 6,0 s); o front-end desiste em 25 s | dos envios falharam (0 respostas 5xx e 0 sem resposta em 359 envios) |

_Escala de gravidade: Crítica, Alta, Média, Baixa e Informativa. IDs CARGA-xx são achados deste teste de carga; IDs A, QA e SEC referem-se ao relatório de testes de API e OCR de 27/11/2026._

## 2. Escopo e metodologia

Alvo: `http://127.0.0.1:8090/backend`, endpoint `POST /portal/solicitacoes/{id}/documentos-certidao` (multipart/form-data). O back-end do CIN Digital recebe a certidão e delega a extração de texto à Plataforma de IA pela rota assíncrona. A extração também foi exercitada direto em `http://127.0.0.1:8090/ia` (POST /v1/ai-platform/extraction/async + GET /v1/ai-platform/extraction/results/{id}).

Autenticação: login pelo gov.br no SSO Gov.PE, feito uma vez por usuário no navegador; os tokens Bearer (validade de 5 minutos) foram renovados automaticamente pelo refresh token. Foram usados 3 usuário(s) de teste, cada um com a sua solicitação em preenchimento. O acesso foi feito pela internet, sem VPN, a partir da máquina de teste: os tempos incluem a rede e o envio do arquivo.

Massa de teste: somente 104 certidões fictícias geradas automaticamente nas mesmas condições de qualidade do relatório anterior (PDF nativo, digitalizado, foto, carimbo, rotação, dobras, fax e multidocumento), marcadas como "documento fictício, sem valor legal"; as certidões reais fornecidas pela AGTIC/ATI ainda não foram incluídas. Cada envio recebe bytes únicos ao final do arquivo, porque a checagem de duplicidade é por hash exato (A22); os nomes de arquivo enviados são anonimizados.

| Categoria da massa | Arquivos |
| --- | ---: |
| carimbo_marca_dagua | 8 |
| digitalizado_bom | 8 |
| digitalizado_medio | 8 |
| digitalizado_ruim | 8 |
| dobras | 8 |
| fax | 8 |
| foto_boa | 8 |
| foto_pessima | 8 |
| foto_ruim | 8 |
| multidocumento_digitalizado | 8 |
| multidocumento_nativo | 8 |
| pdf_nativo | 8 |
| rotacionado | 8 |

### Modelo de carga

| Cenário | Objetivo | Perfil | Duração | Envios planejados |
| --- | --- | --- | ---: | ---: |
| Smoke | Validar autenticação, contrato do upload e leitura do OCR antes da carga | 1 usuário virtual, envios sequenciais | — | 13 |
| Estresse (degraus) | Encontrar a vazão máxima sustentada e o ponto de ruptura; comparar com a rajada de pico | Degraus de 1,5 min: 60, 120, 240, 480 uploads/min | 7 min | 1.350 |
| Smoke (IA) | Validar autenticação, contrato do upload e leitura do OCR antes da carga | 1 usuário virtual, envios sequenciais | — | 13 |
| Hora de pico + rajada (IA) | Verificar se a hora mais carregada e as rajadas dentro dela são atendidas dentro dos critérios | Hora de pico: 40 uploads/min por 2 min, rajada de 80/min por 2 min | 8 min | 360 |
| Hora de pico + rajada | Verificar se a hora mais carregada e as rajadas dentro dela são atendidas dentro dos critérios | Hora de pico: 40 uploads/min por 2 min, rajada de 80/min por 2 min | 8 min | 360 |

### Critérios de aceitação

| Critério | Limite |
| --- | ---: |
| Envios com sucesso (2xx com JSON) | ≥ 99% |
| Uploads aceitos sem texto extraído | ≤ 5% |
| Tempo de resposta p95 / p99 | ≤ 6,0 s / ≤ 12,0 s |
| Envios planejados concluídos com sucesso (vazão) | ≥ 90% |

_Os limites de tempo e de leituras sem texto são propostas deste teste e devem ser confirmados com a AGTIC/ATI e a equipe do CIN Digital._

### Execuções

| Data e hora | Alvo | Cenário | Duração | Envios | Critérios | Evidência |
| --- | --- | --- | ---: | ---: | --- | --- |
| 09/12/2026 13:05 | CIN Digital | Smoke | 26 s | 13 | **não atendidos** | 20261209-130545_cin_smoke |
| 09/12/2026 13:40 | CIN Digital | Estresse (degraus) | 7 min | 1.349 | **não atendidos** | [painel](execucoes/20261209-134003_cin_estresse/dashboard.html) |
| 09/12/2026 13:47 | Plataforma de IA | Smoke | 44 s | 13 | **não atendidos** | [painel](execucoes/20261209-134706_ia_smoke/dashboard.html) |
| 09/12/2026 13:47 | Plataforma de IA | Hora de pico + rajada | 8 min | 359 | **não atendidos** | [painel](execucoes/20261209-134753_ia_pico/dashboard.html) |
| 09/12/2026 13:57 | CIN Digital | Hora de pico + rajada | 8 min | 359 | **não atendidos** | [painel](execucoes/20261209-135702_cin_pico/dashboard.html) |

## 3. Resultados por cenário

| Cenário | Envios | Sucesso | Vazão (/min) | p50 | p95 | p99 | Sem texto | 5xx | Sem resposta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Smoke (09/12/2026) | 13 | 100,0% | 30 | 1,9 s | 3,8 s | 3,8 s | 15,4% | 0 | 0 |
| Estresse (degraus) (09/12/2026) | 1.349 | 100,0% | 192,7 | 3,8 s | 3,8 s | 3,8 s | 74,6% | 0 | 0 |
| Hora de pico + rajada (09/12/2026) | 359 | 100,0% | 44,9 | 2,9 s | 3,8 s | 3,8 s | 34,0% | 0 | 0 |

### Plataforma de IA (extração direta)

| Cenário | Envios | Sucesso | Vazão (/min) | p50 | p95 | p99 | Sem texto | 5xx | Sem resposta |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Smoke (09/12/2026) | 13 | 100,0% | 17,7 | 4,0 s | 6,0 s | 6,0 s | 0,0% | 0 | 0 |
| Hora de pico + rajada (09/12/2026) | 359 | 100,0% | 44,9 | 4,0 s | 6,1 s | 8,0 s | 0,0% | 0 | 0 |

_Na rota assíncrona, o tempo da Plataforma de IA vai do envio até o resultado disponível (consulta a cada 2 s)._

_Vazão = envios concluídos com sucesso por minuto de execução planejada. "Sem texto" é calculado só entre respostas 2xx._

## 4. Vazão e capacidade por fase

### Estresse (degraus) — 09/12/2026

| Fase | Alvo (/min) | Planejado | Sucesso | Média planejada (/min) | Vazão obtida (/min) | Atingido | Falhas | Sem texto | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| d01_60rpm | 60 | 60 | 59 | 40 | 39,3 | 98% | 0,0% | 30,5% | 3,8 s |
| d02_120rpm | 120 | 150 | 150 | 100 | 100 | 100% | 0,0% | 52,7% | 3,8 s |
| d03_240rpm | 240 | 300 | 300 | 200 | 200 | 100% | 0,0% | 77,0% | 3,8 s |
| d04_480rpm | 480 | 600 | 600 | 400 | 400 | 100% | 0,0% | 82,7% | 3,8 s |
| descida | rampa | 240 | 240 | 240 | 240 | 100% | 0,0% | 76,3% | 3,8 s |

_Alvo = taxa do patamar da fase. A média planejada inclui a rampa vinda da fase anterior; é ela que se compara com a vazão obtida._

**Capacidade com leitura: 60 uploads/min** (1,00/s), na fase d01_60rpm. Ruptura na fase d02_120rpm: sem texto 52,7% (limite 40,5%). Critério: falhas, p95 e vazão dentro dos limites e sem texto até 40,5% (taxa da 1ª fase + 10 p.p., no mínimo o critério geral).

**Capacidade só de resposta: 480 uploads/min**. Sem ruptura nas fases testadas. A diferença entre as duas é carga que o serviço aceita e responde, mas sem ler a certidão.

### Hora de pico + rajada — 09/12/2026

| Fase | Alvo (/min) | Planejado | Sucesso | Média planejada (/min) | Vazão obtida (/min) | Atingido | Falhas | Sem texto | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| subida | rampa | 20 | 19 | 20 | 19 | 95% | 0,0% | 31,6% | 3,8 s |
| hora_pico | 40 | 80 | 80 | 40 | 40 | 100% | 0,0% | 37,5% | 3,8 s |
| rajada | 80 | 140 | 140 | 70 | 70 | 100% | 0,0% | 31,4% | 3,8 s |
| pos_rajada | 40 | 100 | 100 | 50 | 50 | 100% | 0,0% | 38,0% | 3,8 s |
| descida | rampa | 20 | 20 | 20 | 20 | 100% | 0,0% | 20,0% | 3,8 s |

_Alvo = taxa do patamar da fase. A média planejada inclui a rampa vinda da fase anterior; é ela que se compara com a vazão obtida._

**Capacidade com leitura: 80 uploads/min** (1,33/s), na fase rajada. Sem ruptura nas fases testadas. Critério: falhas, p95 e vazão dentro dos limites e sem texto até 47,5% (taxa da 1ª fase + 10 p.p., no mínimo o critério geral).

**Capacidade só de resposta: 80 uploads/min**. Sem ruptura nas fases testadas.

Referência de demanda: média de 33,3/min, hora de pico 40/min e rajada 80/min. No relatório anterior, a maior vazão medida foi de 4,42 uploads/s (265/min) com 25 envios simultâneos de um PDF nativo pequeno, sem leitura difícil; aqui a massa mistura todos os tipos de arquivo.

## 5. Qualidade da leitura sob carga (OCR)

Resultados por categoria da massa no cenário Hora de pico + rajada (09/12/2026). "Sem texto" é o achado A17: o CIN Digital responde 201 sem texto extraído.

| Categoria | Envios | Falhas | Sem texto | Não aprovado | Sem campos | p95 | p95 sem texto |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| dobras | 29 | 0,0% | 62,1% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| foto_ruim | 31 | 0,0% | 61,3% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| digitalizado_medio | 34 | 0,0% | 58,8% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| foto_boa | 21 | 0,0% | 47,6% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| carimbo_marca_dagua | 33 | 0,0% | 45,5% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| digitalizado_ruim | 29 | 0,0% | 44,8% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| digitalizado_bom | 29 | 0,0% | 41,4% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| multidocumento_digitalizado | 26 | 0,0% | 34,6% | 0,0% | 0,0% | 3,8 s | 3,8 s |
| rotacionado | 19 | 0,0% | 31,6% | 0,0% | 0,0% | 3,8 s | 3,9 s |
| fax | 27 | 0,0% | 0,0% | 29,6% | 29,6% | 1,6 s | — |
| foto_pessima | 26 | 0,0% | 0,0% | 50,0% | 50,0% | 1,6 s | — |
| multidocumento_nativo | 22 | 0,0% | 0,0% | 0,0% | 0,0% | 0,9 s | — |
| pdf_nativo | 33 | 0,0% | 0,0% | 0,0% | 0,0% | 0,9 s | — |

As 122 respostas sem texto chegaram entre 3,8 s e 3,9 s (mediana 3,8 s, p90 3,8 s). Em 20/11 elas se concentravam entre 18,2 e 19,2 s, o que indicou um tempo-limite do lado do CIN Digital.

## 6. CIN Digital × Plataforma de IA

| Cenário | Caminho | Envios | Sucesso | Sem texto | p50 | p95 | Vazão (/min) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Smoke | CIN Digital | 13 | 100,0% | 15,4% | 1,9 s | 3,8 s | 30 |
| Smoke | Plataforma de IA | 13 | 100,0% | 0,0% | 4,0 s | 6,0 s | 17,7 |
| Hora de pico + rajada | CIN Digital | 359 | 100,0% | 34,0% | 2,9 s | 3,8 s | 44,9 |
| Hora de pico + rajada | Plataforma de IA | 359 | 100,0% | 0,0% | 4,0 s | 6,1 s | 44,9 |

Leitura: se a extração direta devolve texto com tempos acima do ponto em que o CIN Digital responde sem texto, a perda está no tempo-limite do CIN Digital (A17), e não na capacidade da Plataforma de IA. Se a extração direta também degrada sob a mesma carga, o gargalo está na extração.

## 7. Achados

| ID | Resumo | Gravidade | Cenários | Relacionados |
| --- | --- | --- | --- | --- |
| CARGA-01 | Plataforma de IA (direto): Capacidade com leitura abaixo da demanda de pico | Crítica | Hora de pico + rajada | — |
| CARGA-02 | Uploads com sucesso (201) sem texto extraído | Alta | Smoke, Estresse (degraus), Hora de pico + rajada | A17 |
| CARGA-03 | Respostas sem texto concentradas em faixa estreita de tempo | Alta | Estresse (degraus), Hora de pico + rajada | A17 |
| CARGA-04 | A proporção de leituras sem texto aumenta com a carga | Alta | Estresse (degraus) | A17 |
| CARGA-05 | Capacidade com leitura abaixo da demanda de pico | Alta | Estresse (degraus) | A17 |
| CARGA-06 | Plataforma de IA (direto): Tempo de resposta do upload acima do critério | Média | Smoke, Hora de pico + rajada | — |
| CARGA-07 | Leituras não aprovadas | Informativa | Smoke, Estresse (degraus), Hora de pico + rajada | — |

### Principais achados

#### Achado CARGA-01: Plataforma de IA (direto): Capacidade com leitura abaixo da demanda de pico

**Gravidade:** Crítica. **Onde:** Hora de pico + rajada (09/12/2026).

**Problema:** Com leitura (resposta dentro dos critérios e sem aumento de "sem texto"): 0 uploads/min; ruptura na fase hora_pico (40/min): p95 6,0 s. Só de resposta (falhas, p95 e vazão, mesmo que sem texto): 0 uploads/min; ruptura na fase hora_pico (40/min): p95 6,0 s. Referência: hora de pico 40/min, rajada 80/min.

**Recomendação:** Escalar o serviço e a extração (réplicas, fila, limites de CPU) até sustentar ao menos a rajada de pico com margem.

#### Achado CARGA-02: Uploads com sucesso (201) sem texto extraído

**Gravidade:** Alta. **Onde:** Smoke (09/12/2026), Estresse (degraus) (09/12/2026), Hora de pico + rajada (09/12/2026).

**Problema:** 34,0% dos 359 envios com resposta 2xx voltaram sem texto (122 casos), acima do critério de 5%. Mais afetadas: dobras (62%), foto_ruim (61%), digitalizado_medio (59%), foto_boa (48%). No relatório anterior (20/11, sem carga) eram 29% (A17).

**Outras ocorrências:** Smoke: 15,4% dos 13 envios com resposta 2xx voltaram sem texto (2 casos), acima do critério de 5%. Mais afetadas: carimbo_marca_dagua (100%), rotacionado (100%). No relatório anterior (20/11, sem carga) eram 29% (A17). Estresse (degraus): 74,6% dos 1.349 envios com resposta 2xx voltaram sem texto (1.007 casos), acima do critério de 5%. Mais afetadas: multidocumento_digitalizado (96%), rotacionado (96%), digitalizado_bom (93%), carimbo_marca_dagua (93%). No relatório anterior (20/11, sem carga) eram 29% (A17).

**Recomendação:** Ajustar o tempo-limite do CIN Digital para o resultado da extração assíncrona e não responder sucesso quando o resultado não chegar (A17).

**Relacionados (relatório anterior):** A17.

#### Achado CARGA-03: Respostas sem texto concentradas em faixa estreita de tempo

**Gravidade:** Alta. **Onde:** Estresse (degraus) (09/12/2026), Hora de pico + rajada (09/12/2026).

**Problema:** As 122 respostas sem texto chegaram entre 3,8 s e 3,8 s (p90; mediana 3,8 s), padrão compatível com um tempo-limite fixo do lado do CIN Digital, como no A17 (18,2 a 19,2 s em 20/11).

**Outras ocorrências:** Estresse (degraus): As 1.007 respostas sem texto chegaram entre 3,8 s e 3,8 s (p90; mediana 3,8 s), padrão compatível com um tempo-limite fixo do lado do CIN Digital, como no A17 (18,2 a 19,2 s em 20/11).

**Recomendação:** Confirmar o tempo-limite configurado no back-end e nos componentes intermediários e ampliá-lo acima do tempo real da extração (até ~37 s medidos).

**Relacionados (relatório anterior):** A17.

#### Achado CARGA-04: A proporção de leituras sem texto aumenta com a carga

**Gravidade:** Alta. **Onde:** Estresse (degraus) (09/12/2026).

**Problema:** Sem texto passou de 30,5% (fase d01_60rpm, 60/min) para 82,7% (fase d04_480rpm, 480/min): sob carga a extração demora mais e mais envios estouram o tempo-limite.

**Recomendação:** Dimensionar a extração (réplicas/fila) para a rajada de pico e corrigir o tempo-limite (A17).

**Relacionados (relatório anterior):** A17.

#### Achado CARGA-05: Capacidade com leitura abaixo da demanda de pico

**Gravidade:** Alta. **Onde:** Estresse (degraus) (09/12/2026).

**Problema:** Com leitura (resposta dentro dos critérios e sem aumento de "sem texto"): 60 uploads/min (fase d01_60rpm); ruptura na fase d02_120rpm (120/min): sem texto 52,7% (limite 40,5%). Só de resposta (falhas, p95 e vazão, mesmo que sem texto): 480 uploads/min; sem ruptura nos degraus testados. Referência: hora de pico 40/min, rajada 80/min.

**Recomendação:** O serviço continua respondendo acima desse ponto, mas sem ler as certidões: dimensionar a extração (réplicas/fila) e corrigir o tempo-limite (A17) até sustentar a rajada de pico com leitura.

**Relacionados (relatório anterior):** A17.

### Controles que funcionaram bem

- **Smoke:** Nenhuma resposta 5xx em 13 envios.
- **Smoke:** Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- **Smoke:** Tempo de resposta dentro do critério: p95 de 3,8 s (limite 6,0 s).
- **Smoke:** Nenhuma resposta em HTML do WAF/proxy durante a carga.
- **Estresse (degraus):** Nenhuma resposta 5xx em 1.349 envios.
- **Estresse (degraus):** Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- **Estresse (degraus):** Tempo de resposta dentro do critério: p95 de 3,8 s (limite 6,0 s).
- **Estresse (degraus):** Vazão planejada sustentada: 100% dos ~1.350 envios planejados concluídos com sucesso.
- **Estresse (degraus):** Nenhuma resposta em HTML do WAF/proxy durante a carga.
- **Smoke (IA):** Leitura com texto em 100,0% dos 13 envios com resposta 2xx (critério: até 5% sem texto).
- **Smoke (IA):** Nenhuma resposta 5xx em 13 envios.
- **Smoke (IA):** Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- **Smoke (IA):** Nenhuma resposta em HTML do WAF/proxy durante a carga.
- **Hora de pico + rajada (IA):** Leitura com texto em 100,0% dos 359 envios com resposta 2xx (critério: até 5% sem texto).
- **Hora de pico + rajada (IA):** Nenhuma resposta 5xx em 359 envios.
- **Hora de pico + rajada (IA):** Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- **Hora de pico + rajada (IA):** Vazão planejada sustentada: 100% dos ~360 envios planejados concluídos com sucesso.
- **Hora de pico + rajada (IA):** Nenhuma resposta em HTML do WAF/proxy durante a carga.
- **Hora de pico + rajada:** Nenhuma resposta 5xx em 359 envios.
- **Hora de pico + rajada:** Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- **Hora de pico + rajada:** Tempo de resposta dentro do critério: p95 de 3,8 s (limite 6,0 s).
- **Hora de pico + rajada:** Vazão planejada sustentada: 100% dos ~360 envios planejados concluídos com sucesso.
- **Hora de pico + rajada:** Nenhuma resposta em HTML do WAF/proxy durante a carga.

## 8. Comparação com a rodada anterior (relatório de 27/11/2026)

| Indicador | Rodada anterior (20 a 27/11) | Esta rodada |
| --- | --- | --- |
| Uploads aceitos sem texto (A17) | 29% (10 de 35, sem carga) | 34,0% no cenário Hora de pico + rajada |
| Faixa de tempo das respostas sem texto | 18,2 a 19,2 s | 3,8 s a 3,8 s (p90) |
| Maior vazão medida | 265/min (4,42/s), 25 simultâneos, PDF nativo pequeno | com leitura: 60/min; só de resposta: 480/min (estresse, massa mista) |
| p95 do upload | 6,8 s (25 simultâneos, PDF nativo) | 3,8 s (Hora de pico + rajada) |
| Respostas 5xx sob carga | 0 em 196 uploads | 0 em 1.721 envios |
| Limite de taxa (429) | não observado (A26) | 0 respostas 429 |

_Na rodada anterior a rampa usou um único PDF nativo pequeno; aqui a massa mistura fotos, digitalizações e PDFs de imagem, que levam mais tempo na extração. Os números não são diretamente comparáveis._

## 9. Recomendações

1. Escalar o serviço e a extração (réplicas, fila, limites de CPU) até sustentar ao menos a rajada de pico com margem. (CARGA-01)
2. Ajustar o tempo-limite do CIN Digital para o resultado da extração assíncrona e não responder sucesso quando o resultado não chegar (A17). (CARGA-02)
3. Confirmar o tempo-limite configurado no back-end e nos componentes intermediários e ampliá-lo acima do tempo real da extração (até ~37 s medidos). (CARGA-03)
4. Dimensionar a extração (réplicas/fila) para a rajada de pico e corrigir o tempo-limite (A17). (CARGA-04)
5. O serviço continua respondendo acima desse ponto, mas sem ler as certidões: dimensionar a extração (réplicas/fila) e corrigir o tempo-limite (A17) até sustentar a rajada de pico com leitura. (CARGA-05)
6. Avaliar fila e paralelismo da extração; o front-end corta o envio em 25 s (relatório anterior), então respostas acima disso não chegam ao cidadão. (CARGA-06)
7. Repetir os cenários de pico e da janela 08h–12h após as correções, com a mesma massa e configuração, e comparar com esta rodada.
8. Anexar as métricas do OpenShift (CPU, memória, réplicas e reinícios do cin-digital-solicitacao-service e do processador de extração) do mesmo intervalo das execuções.
9. Confirmar com a equipe do CIN Digital se os comportamentos observados em HML se repetem em produção (seção de ressalvas).

## 10. Ressalvas

Todos os testes foram executados em homologação. Parte dos resultados pode refletir características do ambiente (réplicas, limites de CPU e memória, integrações e regras de WAF diferentes das de produção). A classificação de cada achado como característica do ambiente ou defeito da aplicação depende de validação pela equipe responsável pelo CIN Digital; enquanto isso, as gravidades refletem o impacto observado em HML.

A carga foi gerada de uma única máquina, pela internet e sem VPN: os tempos incluem a rede e o envio dos arquivos, e a banda de envio da máquina de teste pode limitar a vazão em cenários com arquivos grandes. As certidões reais foram tratadas sob sigilo: nenhum conteúdo de resposta foi registrado, só tamanhos e indicadores.

## Apêndice A. Evidências e configuração

- 09/12/2026 13:05 — CIN Digital / Smoke: `relatorios/_exemplo-simulado/execucoes/20261209-130545_cin_smoke/` (resumo.json, resumo.md)
- 09/12/2026 13:40 — CIN Digital / Estresse (degraus): `relatorios/_exemplo-simulado/execucoes/20261209-134003_cin_estresse/` (resumo.json, resumo.md, dashboard.html)
- 09/12/2026 13:47 — Plataforma de IA / Smoke: `relatorios/_exemplo-simulado/execucoes/20261209-134706_ia_smoke/` (resumo.json, resumo.md, dashboard.html)
- 09/12/2026 13:47 — Plataforma de IA / Hora de pico + rajada: `relatorios/_exemplo-simulado/execucoes/20261209-134753_ia_pico/` (resumo.json, resumo.md, dashboard.html)
- 09/12/2026 13:57 — CIN Digital / Hora de pico + rajada: `relatorios/_exemplo-simulado/execucoes/20261209-135702_cin_pico/` (resumo.json, resumo.md, dashboard.html)

### Critérios não atendidos (thresholds do k6)

| Execução | Critério |
| --- | --- |
| Smoke (09/12/2026) | `checks` rate>=0.95 |
| Smoke (09/12/2026) | `ocr_sem_texto` rate<=0.05 |
| Estresse (degraus) (09/12/2026) | `ocr_sem_texto` rate<=0.05 |
| Estresse (degraus) (09/12/2026) | `checks` rate>=0.95 |
| Smoke (09/12/2026) | `ocr_tempo_total` p(95)<=6000 |
| Hora de pico + rajada (09/12/2026) | `ocr_tempo_total` p(95)<=6000 |
| Hora de pico + rajada (09/12/2026) | `ocr_sem_texto` rate<=0.05 |
| Hora de pico + rajada (09/12/2026) | `checks` rate>=0.95 |

Configuração da execução principal: campo do arquivo `arquivo`, campo do tipo `tipo_certidao`, tempo-limite do cliente 180s, autenticação `broker`, massa todas, até 200 usuários virtuais.

## Apêndice B. Glossário

| Termo | Significado |
| --- | --- |
| Vazão | Uploads concluídos com sucesso por minuto |
| p50 / p95 / p99 | Tempo abaixo do qual ficam 50%, 95% e 99% dos envios |
| Rajada | Pico de curta duração dentro da hora mais carregada (aqui, a hora de pico multiplicada pelo fator de rajada) |
| Capacidade com leitura | Maior taxa de chegada atendida dentro dos critérios de erro, tempo e vazão e sem aumento das respostas sem texto, antes da primeira fase que os viola |
| Capacidade só de resposta | O mesmo, sem olhar se a certidão foi lida: inclui respostas 201 sem texto (A17) |
| Ruptura | Primeira fase do estresse que viola os critérios |
| Sem texto | Upload aceito (2xx) sem texto extraído na resposta (A17) |
| Usuário virtual (VU) | Simulação de um cidadão enviando certidões no k6 |
| Iteração descartada | Envio planejado que não começou porque todos os VUs estavam ocupados |
| Token-broker | Processo local que mantém os tokens do SSO renovados a partir do login gov.br |
| HML | Ambiente de homologação |
