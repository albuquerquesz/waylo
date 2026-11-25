# Memoria do editor em gravacoes longas

Branch `perf/memoria-longos` (parte de `perf/editor-travado`). Objetivo: gravacoes de 10 a 60 minutos precisam ser editadas e exportadas sem estourar a RAM e sem perder qualidade. Nenhuma configuracao de qualidade foi alterada (bitrate, resolucao, codec, ganhos e limiter de audio seguem iguais).

## 1. Orcamento de memoria por funcao

Constantes usadas nas formulas (D = duracao em minutos):

| Dado | Tamanho |
| --- | --- |
| PCM float32 estereo 48 kHz (AudioBuffer) | 23,04 MB por minuto (1,38 GB por hora) |
| WAV 16 bit estereo 48 kHz (sidecar `.mic.wav`, `.system.wav`) | 11,52 MB por minuto |
| Frame RGBA (VideoFrame de canvas) | largura x altura x 4 bytes: 1080p 7,9 MB, 1440p 14,1 MB, 4K 31,6 MB |

Ranking por bytes no pico (antes dos fixes). "Cop." e o numero de copias simultaneas no pico. Confianca: LIDO = lido no codigo; INFERIDO = deduzido (depende de GC ou do WebKit).

| # | Onde | Quando | Formula do pico | 10 min | 30 min | 60 min | Cop. | Confianca |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `audioEncoder.ts` `streamDecodeFromUrl` + `prepareOfflineRender`: um AudioBuffer inteiro por fonte (principal embutida, mic, system) | exportacao | 23,04 MB x D x N fontes (N = 2 a 3) | 0,46 a 0,69 GB | 1,4 a 2,1 GB | 2,8 a 4,1 GB | 1 por fonte, mais ate 2x transitorio durante a copia dos chunks para o AudioBuffer | LIDO (formula), INFERIDO (transitorio) |
| 2 | `WaveformGenerator.ts` (fetch inteiro + `decodeAudioData` + `.slice()` por canal para o worker) | edicao | arquivo + 23,04 x D + 23,04 x D (WAV: 11,5 + 46 = cerca de 57 MB x D) | 0,55 GB | 1,6 GB | 3,3 GB | 3 | LIDO. Medido no harness: 54,9 MB por minuto |
| 3 | `modernVideoExporter.ts` fila do encoder (`encodeQueue` de VideoFrames de canvas) | exportacao | frames na fila x largura x altura x 4 | 4K60: 0,76 GB, 4K30: 0,51 GB, 1080p60: 0,19 GB | igual (nao cresce com a duracao) | igual | ate 24 frames | LIDO (limite), INFERIDO (WebKit copiar os pixels) |
| 4 | `useAutoCaptionController` e whisper | edicao | extracao de audio e feita no Rust (sem JS) | nao se aplica | | | | LIDO (nao ha decodeAudioData no caminho) |
| 5 | Historico de desfazer (`editorHistory.ts`, ate 100 snapshots, `structuredClone`) | edicao | 100 x tamanho dos data URLs de anotacoes de imagem | 100 MB por 1 MB de imagem | igual | igual | 1 por snapshot | LIDO. Medido: 99,2 MB |
| 6 | `GifExporter` (`gif.js addFrame(..., copy: true)`) | exportacao GIF | frames x largura x altura x 4 (720p a 15 fps: 55 MB por segundo de GIF) | 33 GB para 10 min (inviavel, GIFs devem ser curtos) | | | 1 por frame | LIDO (copy true), INFERIDO (gif.js guarda ImageData) |
| 7 | `assetPath.ts` `localFileDataUrlCache` (Map sem limite) | edicao | soma dos wallpapers locais em base64 (1,33 x arquivo) | sem relacao com a duracao | | | 1 | LIDO |
| 8 | Decoder de video do exportador (`streamingDecoder.ts`, 6 na fila + 10 pendentes; perfis de backpressure ate 12 pendentes) | exportacao | pendentes x frame YUV 4:2:0 (4K cerca de 12,4 MB) | cerca de 0,2 GB em 4K | igual | igual | ate 16 | LIDO (limites), INFERIDO (tamanho) |
| 9 | Canvas de composicao e canvas de staging do renderer (`modernFrameRenderer.ts` `getEncodingCanvas`) | exportacao | 3 a 5 x largura x altura x 4 (constante) | 4K: 0,1 a 0,17 GB | igual | igual | 3 a 5 | LIDO (canvas), INFERIDO (texturas Pixi) |
| 10 | Telemetria de cursor (JSON), thumbnails, `JSON.stringify` de estado | edicao | O(eventos), centenas de KB por hora | desprezivel | | | | LIDO |

Nao e problema (verificado no codigo):

- Servidor de midia Rust: serve ranges de bytes, sem carregar o arquivo (`src-tauri/src/media_server.rs`).
- Gravacao do arquivo exportado: o muxer usa `StreamTarget` com blocos de 4 MiB; o Rust grava cada bloco com `seek` e `write_all` (`write_export_stream_chunk` em `src-tauri/src/commands.rs`). Nem o JS nem o Rust acumulam o arquivo final. O caminho `BufferTarget` (arquivo inteiro em memoria) so existe quando as APIs de stream nao estao disponiveis, o que nao ocorre no Tauri.
- O caminho de mux nativo (`renderEditedAudioForNativeMux`, `muxExportedVideoAudio`, WAV 16 bit inteiro em `Blob`, 11,5 MB por minuto) depende de funcoes `window.electronAPI.*` que o `tauriApi.ts` nao implementa, entao nao roda no Waylo (INFERIDO por busca no codigo).

## 2. O que cada fix mudou

| Commit | Mudanca | Memoria depois |
| --- | --- | --- |
| `perf(waveform)` | Sidecars WAV sao lidos pelo corpo do `fetch` em pedacos e reduzidos a picos de forma incremental (`wavPcm.ts` `WavStreamReader`, `waveformPeaks.ts` `StreamingPeakAccumulator`). O mesmo layout de blocos do worker e a mesma normalizacao (percentil 99,5) sao usados. Os limites de tamanho e duracao nao se aplicam mais a WAV, entao a onda de uma gravacao de 60 minutos aparece. | O(chunk): cerca de 32 MB acima da base, plano de 1 a 10 min |
| `perf(editor)` cache e historico | `localFileDataUrlCache` virou LRU por bytes (64 MB, `byteLruCache.ts`). Snapshots de historico e `cloneStructured` usam `clonePlain`, que compartilha strings por referencia em vez de copia-las. | Historico com 100 entradas e 1 MB de imagem: 99,2 MB para 0,2 MB (medido) |
| `perf(exporter)` audio | O mixer le cada fonte por janelas (`pcmSource.ts`). Sidecars WAV 48 kHz com mais de 2 minutos sao lidos com HTTP Range, uma janela de 30 s por vez. A saida do time stretch (WSOLA) e identica bit a bit a anterior (teste contra o codigo antigo e contra o buffer inteiro). Fontes comprimidas (AAC embutido, `.m4a`) seguem decodificadas por inteiro. | Por sidecar WAV: O(30 s x velocidade). 51 a 54 MB acima da base em 1 a 10 min (medido) em vez de 23 MB por minuto |
| `perf(exporter)` fila 4K | A fila do encoder tem um teto de 384 MiB (minimo de 8 frames). 1080p e 1440p nao mudam. 4K cai de 16 a 24 frames para 12. | 4K60: 759 MB para 380 MB; 4K30: 506 MB para 380 MB (calculo, nao medido) |
| `test(perf)` | Harness `npm run bench:memory`. | |

## 3. Resultados do harness (`npm run bench:memory`)

Medido em Node 22, processo isolado por cenario, pico via `VmHWM` menos a linha de base (cerca de 125 MB do vite-node). Os caminhos antigos alocam a gravacao inteira, entao so foram medidos em 1, 3 e 5 minutos (limite de RAM do servidor). Os digests dos picos e do mix sao iguais entre o antigo e o novo nos mesmos tamanhos (mesmo resultado).

| Cenario | 1 min | 3 min | 5 min | 10 min | 30 min | 60 min |
| --- | --- | --- | --- | --- | --- | --- |
| Waveform antigo (MB) | 56,7 medido | 166,6 medido | 276,3 medido | 0,54 GB extrapolado | 1,61 GB extrapolado | 3,22 GB extrapolado |
| Waveform novo (MB) | 35,1 medido | | 32,5 medido | 32,4 medido | 32 extrapolado (plano) | 32 extrapolado (plano) |
| Audio de exportacao antigo, 1 fonte (MB) | 78,1 medido | 115,7 medido | 171,7 medido | 0,23 GB extrapolado | 0,69 GB extrapolado | 1,37 GB extrapolado |
| Audio de exportacao novo, 1 fonte (MB) | 48,0 medido | | 50,9 medido | 54,0 medido | 54 extrapolado (plano) | 54 extrapolado (plano) |
| Historico 100 entradas x 1 MB (MB) | structuredClone 99,2 | clonePlain 0,2 | | | | |

Notas: a extrapolacao usa a inclinacao entre a menor e a maior medicao. O audio de exportacao multiplica por N fontes (2 ou 3 fontes: 0,46 a 0,69 GB em 10 min, 2,8 a 4,1 GB em 60 min). Os cenarios novos chamam `gc()` a cada pedaco para mostrar o conjunto vivo; sem isso o RSS sobe por preguica do coletor (157 MB em 10 min no teste sem `gc`), mas nao cresce de forma ilimitada no motor real. Isso e um modelo sintetico: o WebKitGTK tem outros custos.

## 4. Pendencias e decisoes do dono

1. Fontes comprimidas no export (AAC embutido do mp4 quando nao ha sidecar de sistema, `.m4a`): ainda decodificam o audio inteiro (23 MB por minuto, 1,4 GB em 60 min). Opcoes: (a) decodificacao sequencial com janela deslizante, sem seek, que preserva as amostras mas exige uma passada extra para saber a duracao exata e nao foi testada com WebCodecs real; (b) manter assim e documentar que gravacoes acima de cerca de 45 minutos devem usar sidecars WAV (que o Waylo ja grava). Economia de (a): 1,4 GB por fonte em 60 min. Nao apliquei por risco de dessincronia de audio.
2. Waveform do mp4 principal sem sidecar continua com o freio (512 MB ou 30 min). Opcao: calcular os picos com `AudioDecoder` em fluxo (mesma ideia do WAV). Economia: ate 1,4 GB.
3. GIF: `gif.js` guarda todos os frames. Opcao: limitar a duracao do GIF (por exemplo 60 s) ou aviso na interface. Decisao de produto.
4. O teto de 384 MiB da fila de frames 4K pode ser ajustado em `exportTuning.ts` (`ENCODE_QUEUE_BYTE_BUDGET`). Se Victor notar exportacao 4K mais lenta, subir para 512 MiB.
5. Limite de leitura por janela com velocidade alta: uma janela WSOLA le 30 s x velocidade da fonte (a 8x, 4 minutos, cerca de 90 MB). E transitorio e independente da duracao total.

## 5. Como o Victor mede na maquina dele

1. Memoria dos processos (rodar durante a edicao e durante a exportacao):
   - `ps -o pid,rss,cmd -C waylo` e `ps -o pid,rss,cmd -C WebKitWebProcess` (RSS em KB).
   - `smem -P "waylo|WebKitWebProcess" -k` (PSS, mais justo que RSS), ou `htop` filtrando por `WebKit`.
   - Em loop: `watch -n 2 'ps -o rss,cmd -C WebKitWebProcess -C waylo | sort -n'`.
2. Overlay de desempenho do editor (contadores de tempo de frame e taxa de render) e o log `~/.local/state/waylo/waylo.log` (tempos de stall, de seek e de IPC, e linhas `[VideoExporter] Final metrics` com o `peakEncodeQueueSize`).
3. Procedimento para reproduzir com a gravacao longa e devolver numeros:
   1. Feche o Waylo. Anote `free -m`.
   2. Abra o Waylo e a gravacao longa. Espere a onda de audio aparecer. Anote o RSS do `waylo` e do `WebKitWebProcess`.
   3. Edite por 2 minutos (corte, zoom, desfazer 20 vezes). Anote o RSS maximo.
   4. Exporte em 1080p (e depois em 4K, se for usar). Durante a exportacao, anote o RSS maximo dos dois processos a cada 10 segundos.
   5. Envie: duracao e resolucao da gravacao, se existem `.mic.wav` e `.system.wav` ao lado do video, os RSS anotados, o trecho final de `~/.local/state/waylo/waylo.log`, e se o editor ou o export travou ou foi morto pelo sistema (`dmesg | grep -i oom`).
4. Para comparar com o comportamento antigo, rode o mesmo procedimento no AppImage atual (sem estes commits) e anote os mesmos pontos.
