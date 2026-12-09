# Execução: IA / smoke

- Início: 2026-12-09T16:47:07.268Z | Fim: 2026-12-09T16:47:51.490Z | Duração: 0,7 min
- Endpoint: `POST /v1/ai-platform/extraction/async + GET /v1/ai-platform/extraction/results/{id}`
- Perfil: 1 usuário virtual, envios sequenciais
- Critérios atendidos: NÃO

## Resultado geral
| Indicador | Valor |
| --- | ---: |
| Envios (tentativas) | 13 |
| Sucesso (2xx com JSON) | 13 (100,0%) |
| Vazão com sucesso | 17,7 uploads/min |
| Sem texto (entre 2xx) | 0,0% (0) |
| Tempo p50 / p95 / p99 | 4,0 s / 6,0 s / 6,0 s |
| 5xx / sem resposta | 0 / 0 |
| Iterações descartadas | 0 |

## Por categoria da massa
| Categoria | Envios | Falhas | Sem texto | Não aprovado | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| foto_boa | 1 | 0,0% | 0,0% | 0,0% | 4,0 s |
| dobras | 1 | 0,0% | 0,0% | 0,0% | 4,0 s |
| digitalizado_medio | 1 | 0,0% | 0,0% | 0,0% | 4,0 s |
| rotacionado | 1 | 0,0% | 0,0% | 0,0% | 3,0 s |
| digitalizado_ruim | 1 | 0,0% | 0,0% | 0,0% | 5,0 s |
| pdf_nativo | 1 | 0,0% | 0,0% | 0,0% | 1,0 s |
| multidocumento_nativo | 1 | 0,0% | 0,0% | 0,0% | 1,0 s |
| multidocumento_digitalizado | 1 | 0,0% | 0,0% | 0,0% | 6,0 s |
| carimbo_marca_dagua | 1 | 0,0% | 0,0% | 0,0% | 4,0 s |
| digitalizado_bom | 1 | 0,0% | 0,0% | 0,0% | 3,0 s |
| fax | 1 | 0,0% | 0,0% | 0,0% | 1,0 s |
| foto_pessima | 1 | 0,0% | 0,0% | 0,0% | 2,0 s |
| foto_ruim | 1 | 0,0% | 0,0% | 0,0% | 6,0 s |

## Achados
- **[Média] Tempo de resposta do upload acima do critério.** p95 de 6,0 s (mediana 4,0 s, p99 6,0 s, máximo 6,0 s); critério: p95 até 6,0 s. Categorias acima do critério: multidocumento_digitalizado (6,0 s), foto_ruim (6,0 s).

## Funcionou bem
- Leitura com texto em 100,0% dos 13 envios com resposta 2xx (critério: até 5% sem texto).
- Nenhuma resposta 5xx em 13 envios.
- Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- Nenhuma resposta em HTML do WAF/proxy durante a carga.

## Critérios (thresholds)
- ❌ `ocr_tempo_total` p(95)<=6000
- ✅ `ocr_tempo_total` p(99)<=12000
- ✅ `ocr_upload_ok` rate>=0.99
- ✅ `ocr_sem_texto` rate<=0.05
- ✅ `checks` rate>=0.95