# Execução: CIN / pico

- Início: 2026-12-09T16:57:03.820Z | Fim: 2026-12-09T17:05:03.882Z | Duração: 8 min
- Endpoint: `POST /portal/solicitacoes/{id}/documentos-certidao`
- Perfil: Hora de pico: 40 uploads/min por 2 min, rajada de 80/min por 2 min
- Critérios atendidos: NÃO

## Resultado geral
| Indicador | Valor |
| --- | ---: |
| Envios (tentativas) | 359 |
| Sucesso (2xx com JSON) | 359 (100,0%) |
| Vazão com sucesso | 44,9 uploads/min |
| Sem texto (entre 2xx) | 34,0% (122) |
| Tempo p50 / p95 / p99 | 2,9 s / 3,8 s / 3,8 s |
| 5xx / sem resposta | 0 / 0 |
| Iterações descartadas | 0 |

## Por fase
| Fase | Alvo (/min) | Planejado | Sucesso | Média planejada (/min) | Vazão obtida (/min) | Falhas | Sem texto | p95 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| subida | rampa | 20 | 19 | 20 | 19 | 0,0% | 31,6% | 3,8 s |
| hora_pico | 40 | 80 | 80 | 40 | 40 | 0,0% | 37,5% | 3,8 s |
| rajada | 80 | 140 | 140 | 70 | 70 | 0,0% | 31,4% | 3,8 s |
| pos_rajada | 40 | 100 | 100 | 50 | 50 | 0,0% | 38,0% | 3,8 s |
| descida | rampa | 20 | 20 | 20 | 20 | 0,0% | 20,0% | 3,8 s |

Alvo = taxa do patamar; a média planejada inclui a rampa vinda da fase anterior e é a que se compara com a vazão obtida.

## Por categoria da massa
| Categoria | Envios | Falhas | Sem texto | Não aprovado | p95 |
| --- | ---: | ---: | ---: | ---: | ---: |
| dobras | 29 | 0,0% | 62,1% | 0,0% | 3,8 s |
| foto_ruim | 31 | 0,0% | 61,3% | 0,0% | 3,8 s |
| digitalizado_medio | 34 | 0,0% | 58,8% | 0,0% | 3,8 s |
| foto_boa | 21 | 0,0% | 47,6% | 0,0% | 3,8 s |
| carimbo_marca_dagua | 33 | 0,0% | 45,5% | 0,0% | 3,8 s |
| digitalizado_ruim | 29 | 0,0% | 44,8% | 0,0% | 3,8 s |
| digitalizado_bom | 29 | 0,0% | 41,4% | 0,0% | 3,8 s |
| multidocumento_digitalizado | 26 | 0,0% | 34,6% | 0,0% | 3,8 s |
| rotacionado | 19 | 0,0% | 31,6% | 0,0% | 3,8 s |
| fax | 27 | 0,0% | 0,0% | 29,6% | 1,6 s |
| foto_pessima | 26 | 0,0% | 0,0% | 50,0% | 1,6 s |
| multidocumento_nativo | 22 | 0,0% | 0,0% | 0,0% | 0,9 s |
| pdf_nativo | 33 | 0,0% | 0,0% | 0,0% | 0,9 s |

## Achados
- **[Alta] Uploads com sucesso (201) sem texto extraído.** 34,0% dos 359 envios com resposta 2xx voltaram sem texto (122 casos), acima do critério de 5%. Mais afetadas: dobras (62%), foto_ruim (61%), digitalizado_medio (59%), foto_boa (48%). No relatório anterior (20/11, sem carga) eram 29% (A17).
- **[Alta] Respostas sem texto concentradas em faixa estreita de tempo.** As 122 respostas sem texto chegaram entre 3,8 s e 3,8 s (p90; mediana 3,8 s), padrão compatível com um tempo-limite fixo do lado do CIN Digital, como no A17 (18,2 a 19,2 s em 20/11).
- **[Informativa] Leituras não aprovadas.** 8,9% das leituras com texto vieram com aprovado=false (21 casos), esperado em fotos ruins/péssimas.

## Funcionou bem
- Nenhuma resposta 5xx em 359 envios.
- Nenhum envio terminou sem resposta (sem timeout nem conexão encerrada).
- Tempo de resposta dentro do critério: p95 de 3,8 s (limite 6,0 s).
- Vazão planejada sustentada: 100% dos ~360 envios planejados concluídos com sucesso.
- Nenhuma resposta em HTML do WAF/proxy durante a carga.

## Critérios (thresholds)
- ❌ `ocr_sem_texto` rate<=0.05
- ✅ `ocr_tempo_total` p(95)<=6000
- ✅ `ocr_tempo_total` p(99)<=12000
- ❌ `checks` rate>=0.95
- ✅ `ocr_upload_ok` rate>=0.99
- ✅ `dropped_iterations` count<=3