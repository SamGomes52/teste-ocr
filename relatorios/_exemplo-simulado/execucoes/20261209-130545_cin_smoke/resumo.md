# Execução: CIN / smoke

- Início: 2026-12-09T16:05:45.744Z | Fim: 2026-12-09T16:06:11.775Z | Duração: 0,4 min
- Endpoint: `POST /portal/solicitacoes/{id}/documentos-certidao`
- Perfil: 1 usuário virtual, envios sequenciais
- Critérios atendidos: NÃO

## Resultado geral
| Indicador | Valor |
| --- | ---: |
| Envios (tentativas) | 13 |
| Sucesso (2xx com JSON) | 13 (100,0%) |
| Vazão com sucesso | 30 uploads/min |
| Sem texto (entre 2xx) | 15,4% (2) |
| Tempo p50 / p95 / p99 | 1,9 s / 3,8 s / 3,8 s |
| 5xx / sem resposta | 0 / 0 |
| Iterações descartadas | 0 |

## Por categoria da massa
| Categoria | Envios | Falhas | Sem texto | Não aprovado | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| carimbo_marca_dagua | 1 | 0,0% | 100,0% | — | 3,8 s |
| rotacionado | 1 | 0,0% | 100,0% | — | 3,8 s |
| digitalizado_bom | 1 | 0,0% | 0,0% | 0,0% | 1,7 s |
| foto_boa | 1 | 0,0% | 0,0% | 0,0% | 2,2 s |
| fax | 1 | 0,0% | 0,0% | 0,0% | 0,3 s |
| pdf_nativo | 1 | 0,0% | 0,0% | 0,0% | 0,6 s |
| foto_pessima | 1 | 0,0% | 0,0% | 100,0% | 1,0 s |
| foto_ruim | 1 | 0,0% | 0,0% | 0,0% | 2,2 s |
| multidocumento_digitalizado | 1 | 0,0% | 0,0% | 0,0% | 1,7 s |
| digitalizado_medio | 1 | 0,0% | 0,0% | 0,0% | 2,5 s |
| multidocumento_nativo | 1 | 0,0% | 0,0% | 0,0% | 0,6 s |
| dobras | 1 | 0,0% | 0,0% | 0,0% | 3,6 s |
| digitalizado_ruim | 1 | 0,0% | 0,0% | 0,0% | 1,9 s |

## Achados
- **[Alta] Uploads com sucesso (201) sem texto extraído.** 15,4% dos 13 envios com resposta 2xx voltaram sem texto (2 casos), acima do critério de 5%. Mais afetadas: carimbo_marca_dagua (100%), rotacionado (100%). No relatório anterior (20/11, sem carga) eram 29% (A17).
- **[Informativa] Leituras não aprovadas.** 9,1% das leituras com texto vieram com aprovado=false (1 casos), esperado em fotos ruins/péssimas.

## Funcionou bem
- Nenhuma resposta 5xx em 13 envios.
- Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- Tempo de resposta dentro do critério: p95 de 3,8 s (limite 6,0 s).
- Nenhuma resposta em HTML do WAF/proxy durante a carga.

## Critérios (thresholds)
- ❌ `checks` rate>=0.95
- ✅ `ocr_upload_ok` rate>=0.99
- ✅ `ocr_tempo_total` p(95)<=6000
- ✅ `ocr_tempo_total` p(99)<=12000
- ❌ `ocr_sem_texto` rate<=0.05