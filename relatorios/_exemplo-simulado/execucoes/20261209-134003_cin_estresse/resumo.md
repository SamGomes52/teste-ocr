# Execução: CIN / estresse

- Início: 2026-12-09T16:40:05.554Z | Fim: 2026-12-09T16:47:05.581Z | Duração: 7 min
- Endpoint: `POST /portal/solicitacoes/{id}/documentos-certidao`
- Perfil: Degraus de 1,5 min: 60, 120, 240, 480 uploads/min
- Critérios atendidos: NÃO

## Resultado geral
| Indicador | Valor |
| --- | ---: |
| Envios (tentativas) | 1.349 |
| Sucesso (2xx com JSON) | 1.349 (100,0%) |
| Vazão com sucesso | 192,7 uploads/min |
| Sem texto (entre 2xx) | 74,6% (1.007) |
| Tempo p50 / p95 / p99 | 3,8 s / 3,8 s / 3,8 s |
| 5xx / sem resposta | 0 / 0 |
| Iterações descartadas | 0 |

## Por fase
| Fase | Alvo (/min) | Planejado | Sucesso | Média planejada (/min) | Vazão obtida (/min) | Falhas | Sem texto | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| d01_60rpm | 60 | 60 | 59 | 40 | 39,3 | 0,0% | 30,5% | 3,8 s |
| d02_120rpm | 120 | 150 | 150 | 100 | 100 | 0,0% | 52,7% | 3,8 s |
| d03_240rpm | 240 | 300 | 300 | 200 | 200 | 0,0% | 77,0% | 3,8 s |
| d04_480rpm | 480 | 600 | 600 | 400 | 400 | 0,0% | 82,7% | 3,8 s |
| descida | rampa | 240 | 240 | 240 | 240 | 0,0% | 76,3% | 3,8 s |

Alvo = taxa do patamar; a média planejada inclui a rampa vinda da fase anterior e é a que se compara com a vazão obtida.

## Por categoria da massa
| Categoria | Envios | Falhas | Sem texto | Não aprovado | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| multidocumento_digitalizado | 79 | 0,0% | 96,2% | 0,0% | 3,8 s |
| rotacionado | 105 | 0,0% | 96,2% | 0,0% | 3,8 s |
| digitalizado_bom | 119 | 0,0% | 93,3% | 0,0% | 3,8 s |
| carimbo_marca_dagua | 101 | 0,0% | 93,1% | 0,0% | 3,8 s |
| digitalizado_medio | 115 | 0,0% | 93,0% | 0,0% | 3,8 s |
| foto_boa | 106 | 0,0% | 92,5% | 0,0% | 3,8 s |
| dobras | 105 | 0,0% | 92,4% | 0,0% | 3,8 s |
| digitalizado_ruim | 102 | 0,0% | 92,2% | 0,0% | 3,8 s |
| foto_ruim | 92 | 0,0% | 90,2% | 0,0% | 3,8 s |
| fax | 111 | 0,0% | 58,6% | 28,3% | 3,8 s |
| foto_pessima | 107 | 0,0% | 56,1% | 59,6% | 3,8 s |
| pdf_nativo | 94 | 0,0% | 10,6% | 0,0% | 3,8 s |
| multidocumento_nativo | 113 | 0,0% | 9,7% | 0,0% | 3,8 s |

## Achados
- **[Alta] Uploads com sucesso (201) sem texto extraído.** 74,6% dos 1.349 envios com resposta 2xx voltaram sem texto (1.007 casos), acima do critério de 5%. Mais afetadas: multidocumento_digitalizado (96%), rotacionado (96%), digitalizado_bom (93%), carimbo_marca_dagua (93%). No relatório anterior (20/11, sem carga) eram 29% (A17).
- **[Alta] Respostas sem texto concentradas em faixa estreita de tempo.** As 1.007 respostas sem texto chegaram entre 3,8 s e 3,8 s (p90; mediana 3,8 s), padrão compatível com um tempo-limite fixo do lado do CIN Digital, como no A17 (18,2 a 19,2 s em 20/11).
- **[Alta] A proporção de leituras sem texto aumenta com a carga.** Sem texto passou de 30,5% (fase d01_60rpm, 60/min) para 82,7% (fase d04_480rpm, 480/min): sob carga a extração demora mais e mais envios estouram o tempo-limite.
- **[Alta] Capacidade com leitura abaixo da demanda de pico.** Com leitura (resposta dentro dos critérios e sem aumento de "sem texto"): 60 uploads/min (fase d01_60rpm); ruptura na fase d02_120rpm (120/min): sem texto 52,7% (limite 40,5%). Só de resposta (falhas, p95 e vazão, mesmo que sem texto): 480 uploads/min; sem ruptura nos degraus testados. Referência: hora de pico 40/min, rajada 80/min.
- **[Informativa] Leituras não aprovadas.** 12,0% das leituras com texto vieram com aprovado=false (41 casos), esperado em fotos ruins/péssimas.

## Funcionou bem
- Nenhuma resposta 5xx em 1.349 envios.
- Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- Tempo de resposta dentro do critério: p95 de 3,8 s (limite 6,0 s).
- Vazão planejada sustentada: 100% dos ~1.350 envios planejados concluídos com sucesso.
- Nenhuma resposta em HTML do WAF/proxy durante a carga.

## Critérios (thresholds)
- ✅ `ocr_tempo_total` p(99)<=12000
- ✅ `ocr_tempo_total` p(95)<=6000
- ❌ `ocr_sem_texto` rate<=0.05
- ✅ `ocr_upload_ok` rate>=0.99
- ✅ `ocr_upload_ok` rate>=0.5
- ❌ `checks` rate>=0.95
- ✅ `dropped_iterations` count<=13