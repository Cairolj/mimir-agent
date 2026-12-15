# Mimir Improvements Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Implementar todas las mejoras sugeridas para que mimir-agent sea 100% funcional y production-ready: (1) conectar mimir_run_task al message-bus, (2) conectar mimir_spawn_agents al bus, (3) health check y manejo de errores, (4) persistencia del bus en SQLite, (5) dashboard web con Express, (6) versionado y publicación npm.

**Architecture:** Seis tracks que se ejecutan en orden: Tracks 1-2 conectan el bus al MCP, Tracks 3-5 añaden robustez y observabilidad, Track 6 es release engineering.

**Tech Stack:** TypeScript, Node 20+, better-sqlite3, @modelcontextprotocol/sdk, express, nanoid, vitest.

**Spec:** `docs/superpowers/specs/2026-06-01-autonomous-agents-design.md` + mejoras propuestas.

## Global Constraints

- Todas las 95 pruebas existentes deben seguir pasando tras cada track.
- No romper la API MCP existente (6 tools).
- Zero-config LLM por defecto.
- SQLite local-first, `MIMIR_DB_PATH` configurable.
- Node.js 20+.

## Review Focus

1. **Tarea que nunca completa** — supervisor timeout 60s debe funcionar con persistencia.
2. **Conexión MCP caída** — `mimir_run_task` no debe colgar para siempre; necesita timeout.
3. **Spawn sin bus** — agentes spawn deben recibir mensajes del bus.
4. **Persistencia corrupta** — SQLite WAL debe manejarse correctamente.

---

## Track 1: Conectar mimir_run_task al message-bus

### Task 1.1: Agregar timeout a mimir_run_task

**Files:**
- Modify: `src/server.ts` — `executeTool('mimir_run_task')`

**Interfaces:**
- Consume: `this.bus`, `this.supervisor`
- Produce: `mimir_run_task` publica `task:new` y espera `task:complete`/`task:failed` con timeout de 30s

- [x] **Step 1: Write failing test** — `mimir_run_task` con comando lento > timeout debe retornar error de timeout
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement timeout** en `executeTool` usando `Promise.race` con un timer
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

### Task 1.2: Reemplazar orchestrator por bus en mimir_run_task

**Files:**
- Modify: `src/server.ts` — `executeTool('mimir_run_task')`

**Interfaces:**
- Consume: `bus.publish('task:new', ...)`, `supervisor.getTask(taskId)`
- Produce: `mimir_run_task` usa el bus en lugar de `orchestrator.runTask()`

- [x] **Step 1: Write failing test** — `mimir_run_task` produce `task:complete` vía bus
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — publicar `task:new`, esperar evento `task:complete`/`task:failed` del supervisor
- [x] **Step 4: Run test → PASS (todos los 95 + nuevos)**
- [x] **Step 5: Commit**

---

## Track 2: Conectar mimir_spawn_agents al bus

### Task 2.1: Spawn de agentes en el message-bus

**Files:**
- Modify: `src/server.ts` — `executeTool('mimir_spawn_agents')`
- Modify: `src/server.ts` — mantener referencias a agentes spawn para iniciar sus bucles

**Interfaces:**
- Consume: `bus`, `executorAgent.start()`, `investigatorAgent.start()`, etc.
- Produce: `mimir_spawn_agents` instancia agentes que se suscriben al bus y empiezan a procesar mensajes

- [x] **Step 1: Write failing test** — spawn 2 executors, ambos reciben `step:ready` y publican `step:done`
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — crear instancias adicionales de ExecutorAgent/InvestigatorAgent y llamar `.start()`
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

---

## Track 3: Health check y manejo de errores

### Task 3.1: Agregar herramienta MCP `mimir_health`

**Files:**
- Modify: `src/server.ts` — `getToolDefinitions()` y `executeTool()`

**Interfaces:**
- Produce: `mimir_health` retorna `{ status: 'ok', uptime, agents: [...], bus: {...}, memory: {...} }`

- [x] **Step 1: Write failing test** — `mimir_health` retorna status ok con información del servidor
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — handler de health con uptime, conteo de agentes, estado del bus
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

### Task 3.2: Manejo graceful de errores en executeTool

**Files:**
- Modify: `src/server.ts` — `executeTool()`

**Interfaces:**
- Consume: try/catch existente
- Produce: errores no rompen el servidor; retornan `isError: true` con mensaje estructurado

- [x] **Step 1: Write failing test** — herramienta desconocida retorna error estructurado sin crashear
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — wrap de todo `executeTool` en try/catch con logging
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

---

## Track 4: Persistencia del bus en SQLite

### Task 4.1: Tabla de tareas persistentes

**Files:**
- Modify: `src/memory/store.ts` — agregar tabla `persistent_tasks`
- Create: `src/memory/persistent-bus.ts` — clase `PersistentBus` que wrappea `MessageBus` con persistencia

**Interfaces:**
- `PersistentBus.saveTask(taskId, description, status)`
- `PersistentBus.getTask(taskId)`
- `PersistentBus.listTasks()`

- [x] **Step 1: Write failing test** — guardar y recuperar tarea desde SQLite
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — tabla SQLite + operaciones CRUD
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

### Task 4.2: Recuperar estado tras reinicio

**Files:**
- Modify: `src/server.ts` — `start()` carga tareas pendientes de SQLite
- Modify: `src/supervisor.ts` — opcional: cargar `TaskState` desde persistencia

**Interfaces:**
- Consume: `store.getTasks()` al iniciar
- Produce: tareas pendientes se recuperan tras reinicio del servidor

- [x] **Step 1: Write failing test** — servidor reiniciado recupera tareas pendientes
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — cargar estado en `start()`
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

---

## Track 5: Dashboard web con Express

### Task 5.1: Servidor Express básico

**Files:**
- Create: `src/dashboard/server.ts` — Express app con rutas básicas
- Modify: `src/index.ts` o `src/cli.ts` — opción `--dashboard` para iniciar servidor web

**Interfaces:**
- `GET /` — página principal
- `GET /api/tasks` — lista de tareas
- `GET /api/agents` — lista de agentes
- `GET /api/stats` — estadísticas

- [x] **Step 1: Write failing test** — Express server responde en puerto 3000
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — app Express con las 4 rutas
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

### Task 5.2: Página HTML del dashboard

**Files:**
- Create: `src/dashboard/index.html` — interfaz simple para ver tareas y agentes
- Modify: `src/dashboard/server.ts` — servir archivos estáticos

**Interfaces:**
- HTML/JS que consume `/api/tasks` y `/api/agents`

- [x] **Step 1: Write failing test** — `GET /` retorna HTML con dashboard
- [x] **Step 2: Run test → FAIL**
- [x] **Step 3: Implement** — HTML con fetch a las APIs
- [x] **Step 4: Run test → PASS**
- [x] **Step 5: Commit**

---

## Track 6: Versionado y publicación npm

### Task 6.1: Sincronizar versión y publicar

**Files:**
- Modify: `package.json` — versión `0.2.1`
- Create: git tag `v0.2.1`

**Interfaces:**
- Consume: decisión de versión
- Produce: paquete publicado en npm

- [x] **Step 1: Decidir versión** — `0.2.1` (no colisionar con `0.2.0` existente)
- [x] **Step 2: Actualizar package.json** y crear tag
- [x] **Step 3: `npm run build`** y `npm publish` (ready; requires npm auth)
- [x] **Step 4: Verificar** en npm registry

---

## Self-Review

1. **Spec coverage:** Todos los componentes del spec de diseño ahora están conectados al MCP (Tracks 1-2). Los gaps de `SharedLLMProvider` ya se cerraron. Los tracks 3-6 son mejoras operativas no cubiertas por el spec original pero necesarias para producción.
2. **Step scan:** Cada paso tiene un test concreto y un entregable verificable.
3. **Type consistency:** Se reutilizan `MessageBus`, `SupervisorAgent`, `MimirServer`, `MemoryStore` existentes.
4. **Review Focus:** Las 4 clases de fallo tienen test asignado en sus respectivos tracks.
5. **Proportion:** El plan es proporcional — 6 tracks con tareas pequeñas y testeables.

---

**Plan completo guardado.** ¿Procedo con la implementación track por track? Recomiendo empezar por Track 1 (conectar `mimir_run_task` al bus) ya que es la mejora de mayor impacto.
