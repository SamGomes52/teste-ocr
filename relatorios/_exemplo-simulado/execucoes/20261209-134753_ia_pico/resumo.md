# Execução: IA / pico

- Início: 2026-12-09T16:47:55.276Z | Fim: 2026-12-09T16:55:55.314Z | Duração: 8 min
- Endpoint: `POST /v1/ai-platform/extraction/async + GET /v1/ai-platform/extraction/results/{id}`
- Perfil: Hora de pico: 40 uploads/min por 2 min, rajada de 80/min por 2 min
- Critérios atendidos: NÃO

## Resultado geral
| Indicador | Valor |
| --- | ---: |
| Envios (tentativas) | 359 |
| Sucesso (2xx com JSON) | 359 (100,0%) |
| Vazão com sucesso | 44,9 uploads/min |
| Sem texto (entre 2xx) | 0,0% (0) |
| Tempo p50 / p95 / p99 | 4,0 s / 6,1 s / 8,0 s |
| 5xx / sem resposta | 0 / 0 |
| Iterações descartadas | 0 |

## Por fase
| Fase | Alvo (/min) | Planejado | Sucesso | Média planejada (/min) | Vazão obtida (/min) | Falhas | Sem texto | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| subida | rampa | 20 | 19 | 20 | 19 | 0,0% | 0,0% | 6,0 s |
| hora_pico | 40 | 80 | 80 | 40 | 40 | 0,0% | 0,0% | 6,0 s |
| rajada | 80 | 140 | 140 | 70 | 70 | 0,0% | 0,0% | 7,0 s |
| pos_rajada | 40 | 100 | 100 | 50 | 50 | 0,0% | 0,0% | 6,1 s |
| descida | rampa | 20 | 20 | 20 | 20 | 0,0% | 0,0% | 6,0 s |

Alvo = taxa do patamar; a média planejada inclui a rampa vinda da fase anterior e é a que se compara com a vazão obtida.

## Por categoria da massa
| Categoria | Envios | Falhas | Sem texto | Não aprovado | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| fax | 29 | 0,0% | 0,0% | 0,0% | 3,0 s |
| foto_ruim | 34 | 0,0% | 0,0% | 0,0% | 7,0 s |
| foto_boa | 32 | 0,0% | 0,0% | 0,0% | 6,0 s |
| foto_pessima | 18 | 0,0% | 0,0% | 0,0% | 2,2 s |
| digitalizado_ruim | 35 | 0,0% | 0,0% | 0,0% | 6,0 s |
| digitalizado_medio | 20 | 0,0% | 0,0% | 0,0% | 7,1 s |
| multidocumento_digitalizado | 28 | 0,0% | 0,0% | 0,0% | 6,1 s |
| rotacionado | 31 | 0,0% | 0,0% | 0,0% | 6,0 s |
| multidocumento_nativo | 22 | 0,0% | 0,0% | 0,0% | 3,0 s |
| digitalizado_bom | 31 | 0,0% | 0,0% | 0,0% | 7,5 s |
| carimbo_marca_dagua | 24 | 0,0% | 0,0% | 0,0% | 6,0 s |
| dobras | 24 | 0,0% | 0,0% | 0,0% | 6,9 s |
| pdf_nativo | 31 | 0,0% | 0,0% | 0,0% | 3,0 s |

## Achados
- **[Crítica] Capacidade com leitura abaixo da demanda de pico.** Com leitura (resposta dentro dos critérios e sem aumento de "sem texto"): 0 uploads/min; ruptura na fase hora_pico (40/min): p95 6,0 s. Só de resposta (falhas, p95 e vazão, mesmo que sem texto): 0 uploads/min; ruptura na fase hora_pico (40/min): p95 6,0 s. Referência: hora de pico 40/min, rajada 80/min.
- **[Média] Tempo de resposta do upload acima do critério.** p95 de 6,1 s (mediana 4,0 s, p99 8,0 s, máximo 9,0 s); critério: p95 até 6,0 s. Categorias acima do critério: foto_ruim (7,0 s), foto_boa (6,0 s), digitalizado_ruim (6,0 s), digitalizado_medio (7,1 s).

## Funcionou bem
- Leitura com texto em 100,0% dos 359 envios com resposta 2xx (critério: até 5% sem texto).
- Nenhuma resposta 5xx em 359 envios.
- Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- Vazão planejada sustentada: 100% dos ~360 envios planejados concluídos com sucesso.
- Nenhuma resposta em HTML do WAF/proxy durante a carga.

## Critérios (thresholds)
- ✅ `checks` rate>=0.95
- ❌ `ocr_tempo_total` p(95)<=6000
- ✅ `ocr_tempo_total` p(99)<=12000
- ✅ `ocr_sem_texto` rate<=0.05
- ✅ `dropped_iterations` count<=3
- ✅ `ocr_upload_ok` rate>=0.99