# Spec de implementação — Wayland Runtime

Status: Draft de implementação  
Data: 2026-09-20  
Escopo: Linux/Wayland, com Hyprland como ambiente suportado no primeiro marco

## Objetivo

Concluir a migração do Screen Recorder para um runtime Wayland nativo, preservando o core de produto do Recordly quando ele não estiver acoplado ao Electron.

O primeiro marco é:

```text
HUD Wayland → captura → stop → MP4 válido → editor opaco abre o arquivo
```

Esse fluxo deve ser confiável, diagnosticável e testável sem depender de `tauriElectronCompat.ts` como núcleo da aplicação.

## Contexto e evidências

O trabalho atual já demonstrou que:

- PipeWire + GStreamer/x264 conseguem produzir MP4 H.264 válido;
- os plugins GStreamer do host precisam ser configurados antes da criação do WebKitGTK;
- a negociação de captura usa `xdg-desktop-portal` e `xdg-desktop-portal-hyprland`;
- o editor ainda pode abrir em estado preto/quebrado quando a janela transparente do HUD é reutilizada;
- uma segunda janela Tauri opaca foi experimentada, mas o fluxo completo ainda não foi validado;
- o worktree contém muitas alterações do usuário e não pode ser resetado destrutivamente.

Referências do estado atual:

- [`src-tauri/src/capture.rs`](../src-tauri/src/capture.rs)
- [`src-tauri/src/media.rs`](../src-tauri/src/media.rs)
- [`src-tauri/src/state.rs`](../src-tauri/src/state.rs)
- [`src-tauri/src/commands.rs`](../src-tauri/src/commands.rs)
- [`src/lib/tauriApi.ts`](../src/lib/tauriApi.ts)
- [`src/lib/tauriElectronCompat.ts`](../src/lib/tauriElectronCompat.ts)
- [`src/App.tsx`](../src/App.tsx)
- [`src/hooks/screenRecorder/useRecordingSessionFinalizer.ts`](../src/hooks/screenRecorder/useRecordingSessionFinalizer.ts)

## Decisões arquiteturais

### 1. Preservar o core de produto

Continuam reutilizáveis, desde que não dependam diretamente de Electron:

- editor React;
- modelo de projeto e persistência;
- timeline;
- exportação;
- i18n;
- componentes visuais portáveis;
- formatos e metadados de sessão compatíveis.

### 2. Reconstruir o runtime Wayland

O runtime nativo será responsável por:

- lifecycle das janelas Tauri;
- HUD e janela do editor;
- negociação do portal;
- PipeWire e GStreamer;
- áudio;
- telemetria do cursor;
- armazenamento e handoff da sessão;
- recuperação após falhas;
- erros estruturados e diagnóstico.

### 3. Contratos, não simulação de Electron

`tauriElectronCompat.ts` não deve receber novas responsabilidades arquiteturais. Ele permanecerá somente como adaptador temporário para capacidades legadas e será reduzido progressivamente.

O editor e o fluxo de gravação devem depender de interfaces de domínio, não de `window.electronAPI` nem de detalhes de `invoke` espalhados pelos componentes.

### 4. Editor sempre em janela própria

HUD e editor têm propriedades incompatíveis:

- HUD: transparente, sempre no topo, possivelmente click-through;
- editor: opaco, focável, redimensionável e com ciclo de vida próprio.

O editor deve ser criado como uma janela Tauri dedicada desde o início. Nunca se deve converter a janela transparente do HUD em editor por navegação ou mutação de estilo.

## Escopo

### Incluído

- captura de monitor, janela e região via portal;
- pausa, retomada, stop e cancelamento;
- MP4 H.264 finalizado e validado;
- abertura automática do editor em janela opaca;
- persistência do manifesto da sessão;
- áudio de microfone e sistema quando disponíveis;
- telemetria do cursor quando disponível;
- diagnóstico de capacidades e falhas;
- testes unitários, de integração e smoke test empacotado.

### Não incluído no primeiro marco

- suporte genérico a todos os compositores Wayland;
- remoção imediata de toda a compatibilidade Electron;
- redesign visual do HUD ou do editor;
- webcam e composição avançada;
- sincronização em nuvem;
- mudança do formato do projeto existente sem necessidade comprovada.

Hyprland será o ambiente de validação do primeiro marco. As interfaces devem permitir outros compositores no futuro, mas não devem introduzir falsos fallbacks silenciosos.

## Requisitos funcionais

### RF-01 — Diagnóstico de ambiente

Antes de habilitar a gravação, o runtime deve informar capacidades individuais:

- sessão Wayland e compositor suportado;
- portal e backend do portal;
- PipeWire;
- plugins GStreamer necessários;
- encoder H.264;
- captura de monitor, janela e região;
- microfone e áudio do sistema;
- telemetria do cursor.

Uma capacidade ausente deve desabilitar somente o recurso afetado e expor uma mensagem acionável. Não usar `false` genérico ou erro cru de subprocesso para esconder a causa.

### RF-02 — Seleção e negociação de captura

O backend deve:

1. validar a configuração;
2. criar e negociar a sessão do portal;
3. solicitar as fontes permitidas;
4. obter os streams PipeWire;
5. preparar o pipeline de mídia;
6. somente então publicar o estado `recording`.

Negação ou cancelamento no portal não pode deixar a aplicação em estado de gravação.

### RF-03 — Controle da sessão

O runtime deve suportar as transições válidas:

```text
idle → starting → recording ↔ paused → stopping → completed
                                      └────────────→ failed
starting/recording/paused → cancelling → cancelled
```

Chamadas repetidas ou fora de ordem devem retornar erro estruturado e não corromper a sessão. `stop` deve ser idempotente enquanto a sessão estiver em `stopping`.

### RF-04 — Artefato de gravação

Cada sessão deve possuir:

- um identificador único;
- diretório ou namespace próprio;
- arquivo temporário enquanto a gravação está ativa;
- MP4 final somente após finalização bem-sucedida;
- manifesto JSON com configuração, estado, timestamps, caminhos e diagnósticos;
- arquivos auxiliares opcionais de áudio e cursor.

O arquivo final deve ser promovido atomicamente. Um `.mp4` incompleto não pode ser anunciado ao editor como pronto.

### RF-05 — Validação do MP4

Após o stop, o runtime deve validar pelo menos:

- existência e tamanho mínimo;
- container MP4 legível;
- trilha de vídeo presente;
- codec e dimensões esperados;
- duração maior que zero;
- finalização sem erro do pipeline.

Falha de validação deve produzir `artifact_invalid`, preservar os dados para diagnóstico quando possível e impedir o handoff automático para o editor.

### RF-06 — Handoff para o editor

O handoff deve transportar uma referência de sessão, não somente uma string solta de caminho:

```ts
type RecordingArtifact = {
	 sessionId: string;
	 videoPath: string;
	 microphonePath?: string;
	 systemAudioPath?: string;
	 cursorTelemetryPath?: string;
	 manifestPath: string;
};
```

O editor deve abrir uma janela opaca dedicada, carregar o artefato e só então marcar o handoff como concluído. Se a criação da janela ou o carregamento falhar, a sessão continua recuperável e o usuário recebe uma ação para tentar novamente.

### RF-07 — Cancelamento e recuperação

Cancelamento deve:

- interromper o pipeline;
- encerrar a telemetria;
- remover somente temporários que não sejam úteis para recuperação;
- registrar o motivo no manifesto;
- não abrir o editor.

Na inicialização, o runtime deve localizar manifestos em estados não finais e classificá-los como recuperáveis, inválidos ou descartáveis. A recuperação não deve executar silenciosamente operações destrutivas.

## Contratos de domínio

Os contratos abaixo devem ser pequenos, versionáveis e independentes de Electron. A implementação pode começar em Rust, com uma fachada TypeScript equivalente para o core React.

### `CaptureBackend`

Responsável exclusivamente por portal, streams e controle de captura.

```rust
trait CaptureBackend {
    fn capabilities(&self) -> CaptureCapabilities;
    async fn start(&self, config: CaptureConfig) -> Result<CaptureHandle, RuntimeError>;
    fn pause(&self, handle: &CaptureHandle) -> Result<(), RuntimeError>;
    fn resume(&self, handle: &CaptureHandle) -> Result<(), RuntimeError>;
    async fn stop(&self, handle: CaptureHandle) -> Result<CaptureInput, RuntimeError>;
    async fn cancel(&self, handle: CaptureHandle) -> Result<(), RuntimeError>;
}
```

O contrato não deve conhecer componentes React, janelas ou formato de projeto.

### `MediaStore`

Responsável por criar diretórios, nomes, manifestos, promoção atômica, validação e limpeza. Caminhos devem ser produzidos pelo store; comandos não devem montar caminhos ad hoc.

### `WindowManager`

Responsável por criar, mostrar, focar, fechar e recuperar janelas nomeadas:

- `hud`: overlay transparente;
- `editor`: janela opaca;
- outras janelas auxiliares somente quando houver necessidade explícita.

O contrato deve permitir testar o handoff com um fake, sem iniciar WebKitGTK.

### `CursorTelemetry`

Responsável por iniciar/parar amostragem, normalizar coordenadas e persistir amostras com timestamps monotônicos. Falha na telemetria não deve invalidar uma gravação de vídeo válida.

### `AudioDevices`

Responsável por enumerar, validar e descrever dispositivos. Ausência de áudio opcional deve ser representada como capacidade degradada, não como falha da captura de vídeo.

### Fachada do frontend

Criar uma API de domínio próxima de `src/lib/tauriApi.ts`, por exemplo `src/lib/waylandRuntime.ts`, com operações como:

```ts
getCapabilities(): Promise<RuntimeCapabilities>;
startRecording(config: RecordingConfig): Promise<RecordingSession>;
pauseRecording(sessionId: string): Promise<RecordingSession>;
resumeRecording(sessionId: string): Promise<RecordingSession>;
stopRecording(sessionId: string): Promise<RecordingArtifact>;
cancelRecording(sessionId: string): Promise<void>;
openEditor(artifact: RecordingArtifact): Promise<void>;
```

Componentes de UI devem consumir essa fachada por hooks/use cases. Nenhum componente novo deve chamar `invoke` diretamente.

## Modelo de erro

Erros atravessam a fronteira Rust/TypeScript como dados serializáveis e estáveis:

```ts
type RuntimeError = {
	 code:
	 | "unsupported_environment"
	 | "portal_unavailable"
	 | "portal_denied"
	 | "pipewire_unavailable"
	 | "encoder_unavailable"
	 | "invalid_config"
	 | "invalid_transition"
	 | "capture_failed"
	 | "finalization_failed"
	 | "artifact_invalid"
	 | "storage_failed"
	 | "window_failed"
	 | "recovery_required";
	 message: string;
	 userAction?: string;
	 retryable: boolean;
	 details?: Record<string, string>;
};
```

Boas práticas obrigatórias:

- não exibir stack trace ou saída bruta de processo como mensagem principal;
- registrar detalhes técnicos com `tracing`, sem incluir conteúdo sensível;
- preservar causa original no log;
- evitar `unwrap`, `expect` e `panic!` em caminhos de runtime;
- distinguir falha recuperável, cancelamento e indisponibilidade de capacidade;
- manter mensagens de usuário no i18n do frontend.

## Organização sugerida do código

Não é necessário aplicar esta árvore em um único commit, mas as responsabilidades devem convergir para ela:

```text
src-tauri/src/runtime/
  mod.rs
  capabilities.rs
  capture_backend.rs
  portal_pipewire.rs
  media_store.rs
  window_manager.rs
  cursor_telemetry.rs
  audio_devices.rs
  session.rs
  recovery.rs
  errors.rs

src/lib/runtime/
  types.ts
  waylandRuntime.ts
  runtimeErrors.ts
  useRecordingRuntime.ts
```

Regras de manutenção:

- cada módulo deve ter uma responsabilidade principal;
- tipos de domínio não devem importar tipos de UI;
- funções de I/O devem ficar nas bordas;
- não manter lock global durante portal, GStreamer, filesystem ou criação de janela;
- comandos Tauri devem validar entrada, delegar e serializar resultado;
- evitar um `commands.rs` monolítico à medida que novos contratos forem adicionados;
- manter compatibilidade legada atrás de adaptadores explícitos;
- documentar invariantes perto da implementação, especialmente lifecycle e finalização.

## Estratégia de estado e concorrência

O estado da sessão deve ter um único dono lógico. Para o primeiro marco, pode continuar protegido por estado Tauri, desde que:

1. a transição seja validada antes da operação;
2. o lock seja liberado durante operações demoradas;
3. o resultado da operação seja reconciliado com o estado;
4. falhas de stop não descartem a referência à sessão;
5. não seja possível iniciar duas sessões simultâneas;
6. o fechamento da aplicação tente finalizar ou marcar a sessão como recuperável.

Se a complexidade crescer, substituir chamadas mutáveis diretas por um actor/event loop de sessão. Não introduzir `Arc<Mutex<...>>` adicional como correção local para cada novo recurso.

## Persistência e recuperação

O manifesto deve ter versão de schema e estados finais explícitos:

```json
{
  "schemaVersion": 1,
  "sessionId": "recording-...",
  "state": "completed",
  "createdAt": "...",
  "startedAt": "...",
  "finishedAt": "...",
  "config": {},
  "artifacts": {
    "video": "...mp4",
    "microphone": null,
    "systemAudio": null,
    "cursorTelemetry": "...cursor.json"
  },
  "diagnostics": []
}
```

Escritas devem seguir o padrão:

1. serializar para arquivo temporário no mesmo diretório;
2. fazer flush/sync quando apropriado;
3. renomear atomicamente;
4. nunca sobrescrever um manifesto válido com conteúdo parcial.

O scanner de recuperação deve ser determinístico e testável com fixtures. Não deve remover arquivos automaticamente sem regra de retenção e sem registrar a decisão.

## Janelas Tauri

### HUD

- janela transparente dedicada;
- lifecycle independente do editor;
- estado visual aplicado somente ao HUD;
- foco e click-through controlados por uma interface de janela;
- fechamento do HUD não deve apagar a sessão ativa.

### Editor

- janela opaca criada com configuração própria;
- webview iniciado no modo `editor` desde a criação;
- recebe um `sessionId`/artifact handoff versionado;
- inicializa o projeto somente depois de confirmar que o arquivo existe e é legível;
- pode ser reaberto para uma sessão concluída sem reiniciar a captura.

O mecanismo de navegação usado atualmente para transformar uma janela em outra deve ser removido do caminho Wayland quando o editor dedicado estiver validado.

## Fases de implementação

As tarefas abaixo devem ser mantidas pequenas, idealmente entre meio dia e dois dias, com teste ou critério verificável por tarefa.

### Fase 0 — Baseline e proteção do worktree

Objetivo: estabelecer uma base comparável sem apagar alterações existentes.

- [ ] registrar `git status`, comandos de validação e ambiente Hyprland usado;
- [ ] separar claramente mudanças do runtime das mudanças legadas do produto;
- [ ] adicionar fixtures de um MP4 válido, MP4 truncado e manifesto incompleto;
- [ ] documentar como iniciar `ydotoold`, portal, PipeWire e GStreamer no ambiente de teste.

Entrega: baseline reproduzível e fixtures versionadas ou geradas no teste.

### Fase 1 — Contratos e diagnóstico

Objetivo: criar fronteiras estáveis antes de expandir funcionalidades.

- [ ] definir tipos Rust/TypeScript para capacidades, sessão, artefato e erro;
- [ ] extrair detecção de capacidades para um serviço testável;
- [ ] criar a fachada TypeScript do runtime;
- [ ] mapear comandos antigos para a fachada sem alterar comportamento do Electron;
- [ ] adicionar testes de serialização e de transições inválidas.

Entrega: o frontend conhece uma API de domínio e consegue exibir diagnóstico real do ambiente.

### Fase 2 — Captura mínima confiável

Objetivo: `start → stop → MP4 válido` sem editor automático.

- [ ] encapsular negociação portal/PipeWire em `CaptureBackend`;
- [ ] encapsular GStreamer em um recorder com lifecycle explícito;
- [ ] configurar plugins antes de criar WebKitGTK e validar encoder no diagnóstico;
- [ ] criar `MediaStore` com temporários, manifestos e promoção atômica;
- [ ] implementar validação do artefato final;
- [ ] implementar cancelamento e limpeza segura;
- [ ] cobrir monitor, região e janela conforme as capacidades disponíveis.

Entrega: cada sessão concluída produz artefato válido ou erro diagnosticável, sem falso sucesso.

### Fase 3 — Máquina de estados e recuperação

Objetivo: tornar falhas e interrupções recuperáveis.

- [ ] centralizar transições de sessão;
- [ ] impedir operações concorrentes e transições inválidas;
- [ ] preservar manifesto em falhas de stop/finalização;
- [ ] implementar scanner de sessões incompletas;
- [ ] adicionar comando/UI para reabrir ou descartar uma sessão recuperável;
- [ ] testar encerramento abrupto usando fixtures e pipeline controlado.

Entrega: uma falha não deixa o aplicativo em estado visualmente enganoso nem perde silenciosamente o artefato.

### Fase 4 — Janelas independentes e handoff

Objetivo: abrir o editor opaco sem reutilizar o HUD.

- [ ] criar `WindowManager` com labels e configurações separadas;
- [ ] criar o editor dedicado como `windowType=editor` desde o bootstrap;
- [ ] remover mutações de transparência/overflow do caminho de handoff;
- [ ] abrir um MP4 existente manualmente no editor;
- [ ] abrir automaticamente o artifact concluído;
- [ ] cobrir falhas de criação, foco e carregamento da janela;
- [ ] validar reabertura do editor após o HUD ser fechado.

Entrega: HUD → stop → editor opaco com vídeo carregado, sem janela preta.

### Fase 5 — Áudio, cursor e integração incremental

Objetivo: adicionar recursos opcionais sem fragilizar o vídeo.

- [ ] integrar enumeração e seleção de áudio;
- [ ] validar trilhas auxiliares e atrasos no manifesto;
- [ ] integrar telemetria do cursor com timestamps monotônicos;
- [ ] tratar escala de monitor e conversão de coordenadas explicitamente;
- [ ] adicionar webcam somente após vídeo, áudio e cursor estarem estáveis;
- [ ] remover gradualmente caminhos Electron substituídos pelo runtime.

Entrega: recursos opcionais degradam de forma explícita e o vídeo principal continua utilizável.

### Fase 6 — Hardening e distribuição

Objetivo: preparar o caminho para uso real.

- [ ] testar em sessão limpa com dependências ausentes;
- [ ] validar AppImage e `.deb` em ambiente compatível;
- [ ] testar permissões de diretórios e nomes de arquivo;
- [ ] revisar logs para dados sensíveis e ruído excessivo;
- [ ] adicionar smoke test de binário empacotado;
- [ ] atualizar documentação de instalação e troubleshooting.

Entrega: build distribuível, diagnóstico acionável e procedimento de suporte reproduzível.

## Testes e critérios de qualidade

### Testes unitários

Cobrir sem desktop real:

- máquina de estados;
- validação de configuração;
- normalização de capacidades;
- serialização/deserialização de contratos;
- nomes e caminhos do `MediaStore`;
- promoção atômica e recuperação de manifesto;
- validação de artefatos usando fixtures;
- conversão de coordenadas e escala;
- mapeamento de erro técnico para erro de domínio.

### Testes de integração

Com dependências controladas:

- portal negado/cancelado;
- portal sem streams;
- PipeWire indisponível;
- encoder ausente;
- start, pause, resume, stop e cancel;
- erro no stop e retry seguro;
- sessão interrompida e descoberta no startup;
- abertura de editor com arquivo válido e inválido.

### Smoke test manual automatizável

Em Hyprland com `ydotoold` e dependências instaladas:

1. iniciar o aplicativo;
2. confirmar capacidades;
3. selecionar monitor ou região;
4. iniciar gravação;
5. pausar e retomar;
6. parar;
7. validar o MP4 com ferramenta de inspeção;
8. confirmar manifesto `completed`;
9. confirmar abertura do editor em janela opaca;
10. confirmar que o vídeo aparece na timeline;
11. repetir com cancelamento e com falha simulada.

### Quality gates por pull request

Antes de integrar uma fase:

- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`;
- `cargo test --manifest-path src-tauri/Cargo.toml`;
- `npx tsc --noEmit`;
- testes Vitest relevantes;
- `npm run build:tauri:frontend`;
- smoke test do fluxo alterado;
- nenhum novo `unwrap`/`expect` em caminho de runtime sem justificativa;
- nenhuma nova dependência direta de `window.electronAPI` no core Wayland;
- logs e erros revisados para diagnóstico e privacidade.

Os comandos existentes que já passam devem continuar passando; avisos de bundle não são critério de falha neste marco, mas devem permanecer documentados.

## Riscos e mitigação

| Risco | Probabilidade | Impacto | Mitigação |
|---|---:|---:|---|
| Portal varia entre ambientes | Alta | Alto | capability probe, mensagens estruturadas e testes com backend falso |
| Pipeline termina sem fechar o MP4 | Média | Alto | arquivo temporário, validação pós-stop e manifesto de falha |
| WebKitGTK carrega plugins tarde demais | Alta | Alto | configurar GStreamer no bootstrap, antes de criar janelas |
| HUD e editor compartilham estado visual | Alta | Alto | `WindowManager` com janelas independentes e testes de configuração |
| Lock global trava durante stop | Média | Alto | lock curto ou actor de sessão; nunca segurar lock em I/O |
| Coordenadas erradas em escala 2 | Média | Médio | unidade explícita no contrato e teste de conversão |
| Áudio opcional invalida vídeo | Média | Alto | áudio como artefato degradável, não pré-condição do vídeo |
| Compatibilidade Electron cresce novamente | Alta | Médio | lint/review de fronteiras e fachada Wayland obrigatória |
| Alterações existentes são sobrescritas | Alta | Alto | commits pequenos, inspeção de diff e nenhuma operação destrutiva |

## Critérios de aceite do primeiro marco

- [ ] O runtime detecta e exibe as capacidades reais do ambiente.
- [ ] Negação do portal retorna `portal_denied` e não inicia sessão.
- [ ] Uma sessão de monitor ou região pode iniciar, pausar, retomar, parar e cancelar.
- [ ] `stop` produz MP4 H.264 legível, com vídeo e duração maior que zero.
- [ ] O MP4 só é anunciado depois da finalização e validação.
- [ ] O manifesto da sessão é escrito atomicamente e possui versão de schema.
- [ ] Uma falha de finalização produz diagnóstico acionável e preserva dados recuperáveis.
- [ ] O editor é uma janela Tauri opaca separada do HUD.
- [ ] O editor abre um MP4 existente antes do handoff automático.
- [ ] O handoff automático abre o artefato concluído sem reutilizar a janela transparente.
- [ ] Fechar o HUD não fecha nem corrompe o editor ou a sessão concluída.
- [ ] O fluxo Wayland não exige que o core invoque APIs Electron.
- [ ] Os quality gates de Rust, TypeScript, build e smoke test passam.

## Critérios de conclusão da migração

A migração poderá ser considerada concluída quando:

1. o primeiro marco estiver validado em build empacotado;
2. captura, editor, persistência e exportação usarem contratos do runtime;
3. áudio, cursor e webcam estiverem integrados como capacidades independentes;
4. sessões interrompidas puderem ser diagnosticadas e recuperadas;
5. os caminhos Electron restantes estiverem documentados como compatibilidade legada ou removidos;
6. não houver dependência estrutural do HUD transparente para o editor;
7. a documentação de troubleshooting cobrir dependências, permissões, portal, PipeWire e encoder.

## Acompanhamento

Atualizar este documento ao concluir cada fase com:

- status da fase;
- commits ou arquivos relevantes;
- testes executados;
- decisões novas;
- riscos encontrados;
- pendências explícitas.

Não marcar uma fase como concluída apenas porque o build passa: o critério principal é o comportamento observável e a capacidade de recuperação do runtime.

## Implementação atual — 2026-09-20

Status: núcleo do primeiro marco implementado; validação manual em uma sessão Hyprland empacotada ainda é pendência explícita.

Entregas deste marco:

- contratos Rust/TypeScript para capacidades, sessão, artefato, manifesto e erro estruturado;
- negociação portal, pipeline PipeWire/GStreamer H.264, monitor/janela/região, pausa, retomada, stop e cancelamento;
- `MediaStore` com diretório por sessão, `.mp4.partial`, manifesto atômico, promoção final e validação pós-stop;
- scanner e comandos de recuperação sem remoção automática, com recuperação e descarte explícitos;
- telemetria opcional do cursor e trilhas opcionais de microfone/áudio do sistema;
- fachada `src/lib/waylandRuntime.ts` e janela Tauri de editor opaca e independente do HUD;
- diagnóstico de capacidades no HUD e mapeamento de falhas para os códigos definidos nesta spec.

Arquivos centrais:

- `src-tauri/src/runtime/`;
- `src-tauri/src/capture.rs`, `src-tauri/src/media.rs`, `src-tauri/src/state.rs` e `src-tauri/src/commands.rs`;
- `src/lib/runtime/`, `src/lib/waylandRuntime.ts` e `src/lib/tauriElectronCompat.ts`.

Validação executada:

- `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`;
- `cargo test --manifest-path src-tauri/Cargo.toml` — 12 testes Rust;
- `npm test` — 123 arquivos e 1089 testes;
- `npx tsc --noEmit`, `npm run lint`, `npm run format:check` e `npm run build:tauri:frontend`.

Pendências antes de marcar o primeiro marco como concluído: smoke test real em Hyprland com portal/PipeWire/`ydotoold`, validação do binário empacotado e integração visual da lista de sessões recuperáveis. Webcam, outros compositores e remoção total do adaptador Electron continuam fora deste marco.
