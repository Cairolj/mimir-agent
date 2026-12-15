# Mimir Pending Work Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Resuelve toda la deuda pendiente de `mimir-agent`: (A) sincronizar la versión local con npm (0.2.0 publicado sin commit local), (B) implementar la arquitectura message-bus de autonomous agents que vive solo en el spec de diseño, y (C) empaquetar el proyecto como skill para Agensi.io.

**Architecture:** Tres tracks independientes que se pueden ejecutar en paralelo. Track A es release engineering (git tags, versión, publicar). Track B es implementación principal: MessageBus, AutonomousAgent base, SupervisorAgent, y refactor de los 5 handlers actuales a agentes autónomos que se comunican por pub/sub, supervisados por un Supervisor con reintentos y timeouts. Track C es documentación de empaquetado como skill (manifest, README de skill, ejemplo de instalación).

**Tech Stack:** TypeScript, Node 20+, better-sqlite3, @modelcontextprotocol/sdk, nanoid, zod, vitest, Express (ya en package.json).

**Spec:** `docs/superpowers/specs/2026-06-01-autonomous-agents-design.md` (message-bus) + `docs/superpowers/specs/` (cualquier spec futuro de Agensi packaging).

## Global Constraints

- Node.js 20+ (package.json engines / README).
- Todas las pruebas existentes (66 en 21 archivos) deben seguir pasando tras cada track.
- No romper la API MCP existente (`mimir_run_task`, `mimir_get_advice`, `mimir_list_agents`, `mimir_get_stats`, `mimir_submit_task`, `mimir_spawn_agents`).
- Zero-config LLM por defecto: editor's LLM vía MCP sampling, sin `.env` ni API keys.
- SQLite local-first, `MIMIR_DB_PATH` configurable, default `~/.mimir/experience.db`.
- Nombre del paquete npm: `mimir-mcp-agent`. Binario: `mimir` → `dist/cli.js`.
- Licencia MIT. Autor: cairolj. Repositorio: github.com/Cairolj/mimir-agent.

## Review Focus

Estas son las 5 clases de entrada / modos de fallo más probables que el spec implica y que ninguna prueba actual ejerce:

1. **Agente cae (crash) mid-ciclo** — Supervisor detecta falta de progreso por heartbeat/timeout → `task:failed`. Test: matar un agente y verificar que el supervisor falla la tarea.
2. **Step fallido con reintentos** — Validator publica `step:failed` → Supervisor reintenta hasta 3 veces antes de `task:failed`. Test: paso que siempre falla → 3 reintentos → falla tarea.
3. **Tarea idle sin progreso 60s** — Supervisor timeout → `task:failed`. Test: paso que nunca publica → 60s → falla.
4. **LLM no disponible** — Fallback a keyword decomposition. El agente sigue procesando mensajes con lógica simple. Test: sin MCP server / sin provider → descomposición por palabras clave funciona.
5. **Mensajes publicados fuera de orden / canal desconocido** — MessageBus no explota; unsubscribe de canal inexistente es no-op. Test: publish/subscribe/unsubscribe básicos, múltiples canales.

## Track A — Release & version sync (npm ↔ local)

**Estado actual:** `package.json` = 0.1.3. npm tiene publicada 0.2.0 (`gitHead ba00c43...`) que NO existe en el historial local (`git log` termina en `714ac7a` del 1 jun 2026). Etiquetas git locales: solo `v0.1.3`, `v0.1.1`.

### Task A1: Auditar diferencia local vs npm 0.2.0

**Files:**
- Read: `package.json` (local)
- Read: npm registry `mimir-mcp-agent@0.2.0` (ya consultado vía webfetch)

**Interfaces:**
- Consume: package.json local, metadata npm 0.2.0
- Produce: lista de diferencias de versión, dependencias, scripts, bin

- [ ] **Step 1: Documentar diferencias**

```bash
# Comparar package.json local vs npm 0.2.0 (ya tenemos ambos a la vista)
# Anotar: versión, dependencias (zod ^3.25.76 en 0.2.0 vs ^3.23.0 local), scripts build, etc.
```

- [ ] **Step 2: Decidir versión objetivo**

Decidir si el próximo release local es `0.2.0` (alineado con npm) o `0.1.4`. Registrar decisión en el plan.

### Task A2: Sincronizar etiquetas git y versión local

**Files:**
- Modify: `package.json` (version)
- Create: git tag `v0.2.0` (o la versión elegida)

**Interfaces:**
- Consume: decisión de Task A1
- Produce: package.json con versión consistente; tag git creado

- [ ] **Step 1: Actualizar package.json** a la versión elegida
- [ ] **Step 2: Crear tag git** y pushear a origin
- [ ] **Step 3: Verificar** `git describe --tags` y `git tag` coinciden con npm

### Task A3: Publicar versión alineada en npm (opcional, por confirmar)

**Files:**
- Ninguno (operación de consola)

**Interfaces:**
- Consume: tag git, package.json versión
- Produce: paquete publicado en npm

- [ ] **Step 1: `npm run build`** (genera dist/)
- [ ] **Step 2: `npm publish`** (solo si el usuario confirma)

---

## Track B — Message-bus autonomous agents (implementar spec de diseño)

Este es el track principal. Implementa lo especificado en `docs/superpowers/specs/2026-06-01-autonomous-agents-design.md`.

### Task B1: MessageBus (pub/sub)

**Files:**
- Create: `src/agents/bus.ts` — clase `MessageBus` con `publish`, `subscribe`, `unsubscribe`
- Test: `tests/agents/message-bus.test.ts`

**Interfaces:**
- `interface Message { channel: string; sender: string; payload: Record<string, unknown>; timestamp: number }`
- `class MessageBus { publish(channel, sender, payload): void; subscribe(channel, handler): () => void; unsubscribe(channel, handler): void }`

- [ ] **Step 1: Write the failing test** — pub/sub entrega mensaje, múltiples suscriptores, unsubscribe deja de entregar, publicar en canal sin suscriptores no explota.
- [ ] **Step 2: Run test → FAIL** (`MessageBus` no existe)
- [ ] **Step 3: Implement `MessageBus`** en `src/agents/bus.ts` con `EventEmitter`-like interno o Map de handlers
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit**

### Task B2: AutonomousAgent base class

**Files:**
- Create: `src/agents/agent.ts` — clase abstracta `AutonomousAgent` con bucle `start/stop`, `poll`, `cycle`
- Test: `tests/agents/autonomous-agent.test.ts`

**Interfaces:**
- `abstract class AutonomousAgent { abstract readonly agentType: string; constructor(bus, llm); async start(): Promise<void>; stop(): void; protected abstract poll(): Message[]; protected abstract cycle(messages: Message[]): Promise<void> }`

- [ ] **Step 1: Write the failing test** — `start` corre ciclo, `stop` detiene, `cycle` se llama con mensajes, sleep entre ciclos vacíos
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: Implement `AutonomousAgent`**
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit**

### Task B3: SharedLLMProvider

**Files:**
- Create: `src/agents/llm.ts` — clase `SharedLLMProvider` que delega al provider configurado o fallback por keywords
- Test: reutilizar `tests/llm/` existentes + nuevo si es necesario

**Interfaces:**
- `class SharedLLMProvider implements LLMProvider { async decide(context: AgentContext): Promise<AgentDecision> }`
- Resolución: `MIMIR_LLM_PROVIDER` → Ollama/OpenAI/Anthropic adapter; sino `FallbackProvider`

- [ ] **Step 1: Write the failing test** — provider externo se usa cuando está configurado; fallback por keywords cuando no
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: Implement `SharedLLMProvider`**
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit**

### Task B4: PlannerAgent (refactor de PlannerHandler)

**Files:**
- Create: `src/agents/handlers/planner-agent.ts` (o refactor `planner.ts`) — `PlannerAgent extends AutonomousAgent`
- Modificar: `src/agents/orchestrator.ts` o crear `src/agents/orchestrator-bus.ts`
- Test: `tests/agents/planner-agent.test.ts`

**Interfaces:**
- Suscribe a `task:new` / `task:planning`, publica `step:ready`
- Usa `PlannerHandler.decompose` internamente (reutilizar lógica existente)

- [ ] **Step 1: Write the failing test** — recibe `task:new`, descompone, publica `step:ready` por cada paso
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: Implement `PlannerAgent`** (reutilizar `PlannerHandler.decompose`)
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit**

### Task B5: ExecutorAgent, InvestigatorAgent, ValidatorAgent, CriticAgent

**Files:**
- Create/Modify: `src/agents/handlers/executor-agent.ts`, `investigator-agent.ts`, `validator-agent.ts`, `critic-agent.ts`
- Test: `tests/agents/executor-agent.test.ts`, etc.

**Interfaces:**
- `ExecutorAgent`: suscribe `step:ready` (agentType executor), publica `step:done`
- `InvestigatorAgent`: suscribe `step:ready` (investigator o http/search:), publica `step:done`
- `ValidatorAgent`: suscribe `step:done`, publica `step:verified` o `step:failed`
- `CriticAgent`: suscribe `step:verified`, publica `step:reviewed`
- Cada uno reutiliza el `*Handler` actual para la lógica de ejecución

- [ ] **Step 1: Write failing test por agente** — cada uno recibe mensaje correcto, ejecuta lógica, publica canal correcto
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: Implement cada agente**
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit** (por agente o agrupado)

### Task B6: SupervisorAgent

**Files:**
- Create: `src/agents/supervisor.ts` — `SupervisorAgent extends AutonomousAgent`
- Test: `tests/agents/supervisor.test.ts`

**Interfaces:**
- Suscribe a todos los canales, mantiene `Map<taskId, TaskState>`
- Publica `task:complete` / `task:failed`
- Reintentos hasta 3, timeout 60s idle, heartbeat

- [ ] **Step 1: Write failing test** — ciclo de vida completa: `task:new` → pasos → `task:complete`; fallo → reintento → `task:failed`; idle 60s → `task:failed`
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: Implement `SupervisorAgent`**
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit**

### Task B7: Wire agents en server.ts y orquestador basado en bus

**Files:**
- Modify: `src/server.ts` — crear bus, iniciar agentes, registrar handlers MCP que publican al bus
- Modify: `src/agents/orchestrator.ts` (o nuevo) — startup basado en bus en lugar de pipeline determinista
- Modify: `src/index.ts` / `src/cli.ts` si es necesario

**Interfaces:**
- `MimirServer` construye `MessageBus`, `SharedLLMProvider`, todos los agentes, los inicia
- MCP `mimir_run_task` publica `task:new` y espera `task:complete`/`task:failed`

- [ ] **Step 1: Write failing test** — servidor inicia bus + agentes, `mimir_run_task` produce `task:complete` vía bus
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: Implement wiring** en `server.ts`
- [ ] **Step 4: Run test → PASS (todos los 66 + nuevos)**
- [ ] **Step 5: Commit**

### Task B8: Collaboration end-to-end test

**Files:**
- Test: `tests/agents/collaboration.test.ts`

**Interfaces:**
- Task multi-paso con dependencias, ejecución paralela, verificación de convergencia

- [ ] **Step 1: Write failing test** — 2+ tareas concurrentes, pasos con dependsOn, verificación de que todas completan
- [ ] **Step 2: Run test → FAIL**
- [ ] **Step 3: (ya implementado en B7) ajustar si hace falta**
- [ ] **Step 4: Run test → PASS**
- [ ] **Step 5: Commit**

---

## Track C — Agensi.io skill packaging

**Goal:** Empaquetar mimir-agent como skill instalable en Agensi.io (Claude Code, Cursor, Copilot, 20+ agentes).

### Task C1: Skill manifest y metadata

**Files:**
- Create: `docs/superpowers/agensi-skill.json` o `skill.json` (manifest de skill)
- Create: `docs/superpowers/AGENSI_README.md` (descripción de la skill para Agensi)

**Interfaces:**
- Consume: README.md actual, herramientas MCP existentes
- Produce: manifest de skill con nombre, descripción, herramientas expuestas, instrucciones de instalación

- [ ] **Step 1: Definir campos del manifest** (name, version, description, tools, install instructions, author, license)
- [ ] **Step 2: Escribir `skill.json` / `agensi-skill.json`**
- [ ] **Step 3: Escribir `AGENSI_README.md`** con pasos de instalación en cada editor
- [ ] **Step 4: Commit**

### Task C2: Revisar requisitos de listado en Agensi.io

**Files:**
- Read: https://www.agensi.io/sell (ya conocido del contexto)

**Interfaces:**
- Consume: requisitos de Agensi
- Produce: checklist de requisitos cumplidos / pendientes

- [ ] **Step 1: Verificar requisitos** (repo público, npm package, README, license, herramientas MCP)
- [ ] **Step 2: Marcar cumplidos y pendientes**
- [ ] **Step 3: Commit checklist**

---

## Self-Review (contra el spec)

1. **Spec coverage:** 
   - Track B1-B6 cubren todos los componentes del spec (MessageBus, AutonomousAgent, Planner/Executor/Investigator/Validator/Critic agents, SupervisorAgent, SharedLLMProvider). ✓
   - Track B7 cubre `src/server.ts` wiring y reemplazo del orquestador. ✓
   - Track B8 cubre el test de colaboración (`tests/agents/collaboration.test.ts`). ✓
   - Track A cubre sync de versión (no está en el spec de diseño pero es deuda real detectada). ✓
   - Track C cubre Agensi.io packaging (solicitud externa, no en spec). ✓
   - Gap: el spec menciona `tests/agents/message-bus.test.ts`, `autonomous-agent.test.ts`, `supervisor.test.ts`, `planner-agent.test.ts`, `collaboration.test.ts` — todos cubiertos en Track B. ✓

2. **Step scan:** Cada paso tiene un entregable concreto y un test. Ningún paso dice "handle edge cases" sin definir. ✓

3. **Type consistency:** Se reutilizan `TaskStep`, `StepResult`, `RunResult`, `AgentType`, `MemoryStore`, `LLMProvider` existentes. Los nombres de canales (`task:new`, `step:ready`, etc.) coinciden exactamente con el spec. ✓

4. **Review Focus:** Las 5 clases de fallo tienen test asignado:
   - Agente crash → supervisor.test.ts (Task B6)
   - Step fallido reintento → supervisor.test.ts (Task B6)
   - Idle 60s → supervisor.test.ts (Task B6)
   - LLM no disponible → planner-agent.test.ts / SharedLLMProvider test (Task B4/B3)
   - MessageBus canales → message-bus.test.ts (Task B1)
   ✓

5. **Proportion:** El plan es proporcional al spec (230 líneas de diseño → ~16 tareas con pasos concretos). No transcribe código. ✓

---

**Plan completo y guardado en `docs/superpowers/plans/2026-12-14-mimir-pending-work.md`.**

¿El plan captura lo que quieres? ¿Qué enfoque de ejecución prefieres?

- **Subagent-driven** — Un subagente implementa cada tarea y un revisor fresco lo chequea antes de la siguiente; al final, revisión completa de la rama. Más minucioso; cuesta un contexto fresco por tarea y por revisión.
- **Native** — Yo implemento cada tarea en esta sesión, como ejecuta este harness, y un revisor fresco en el modelo más capaz chequea toda la rama al final. Más barato y rápido; revisión independiente solo al final.

Para este plan recomiendo **Native**, porque las tareas de Track A y C son operativas (sin dependencias complejas entre sí) y Track B tiene interfaces bien definidas en el spec, lo que permite ir implementando y verificando con los tests que va generando cada tarea. ¿Estás de acuerdo y quieres que empiece?
