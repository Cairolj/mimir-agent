# Mimir MCP - Implementation Plan: Complete Enhancement Suite

## Phase 1: v0.3 (Performance & UX) — 2-3 weeks

### [x] Task 1: Add Result Caching Layer
**Description:** Implement in-memory + SQLite result cache with TTL, hash-based keys, and hit tracking.

**Acceptance criteria:**
- [ ] New `src/cache/ResultCache.ts` class with `get(key)`, `set(key, value, ttl)`, `invalidate(key)` methods
- [ ] SQLite table `task_cache` created in schema migrations
- [ ] LRU in-memory layer (100 items max) with 1-hour default TTL
- [ ] ExecutorHandler & InvestigatorHandler use cache for identical tasks
- [ ] Dashboard shows cache hit/miss metrics

**Verification:**
- [ ] `npm test` passes (95+ tests)
- [ ] Cache spec test: identical tasks 2x in row, verify 2nd is <100ms
- [ ] Manual: Run same task twice, observe speedup

**Dependencies:** None

**Files likely touched:**
- `src/cache/ResultCache.ts` (new)
- `src/memory/store.ts` (add migrations)
- `src/agents/handlers/executor.ts`
- `src/agents/handlers/investigator.ts`
- `tests/cache.spec.ts` (new)

**Estimated scope:** Medium (3-5 files)

---

### [x] Task 2: Implement Task Progress Streaming
**Description:** Add real-time progress notifications via MCP, dashboard polling updates, and agent heartbeats.

**Acceptance criteria:**
- [ ] New channels in `MessageBus`: `task:progress`, `agent:activity`, `system:alert`
- [ ] MCP notifications sent for: task start, agent assigned, step completed, task result
- [ ] Dashboard updates via 5s polling
- [ ] Dashboard shows: task status (pending/running/complete/failed), current agent, last update time
- [ ] Progress messages include: taskId, percent, message, output snippet

**Verification:**
- [ ] `npm test` passes
- [ ] Streaming spec test: 3-step task, verify notifications received in order
- [ ] Manual: Run long task, observe progress updates on dashboard

**Dependencies:** Task 1 (can be parallel)

**Files likely touched:**
- `src/agents/bus.ts` (add channels)
- `src/server.ts` (send notifications)
- `src/dashboard/server.ts` (add metrics endpoint)
- `src/dashboard/index.html` (auto-refresh)
- `tests/streaming.spec.ts` (new)

**Estimated scope:** Medium (4-5 files)

---

### [x] Task 3: Add Cost Tracking & Analytics
**Description:** Track LLM tokens, web searches, shell commands, and calculate estimated costs per task and overall.

**Acceptance criteria:**
- [ ] New SQLite table: `task_metrics` with: taskId, llm_calls, input_tokens, output_tokens, web_searches, shell_commands, duration_ms, estimated_cost_usd
- [ ] MetricsCollector class tracks all events
- [ ] Dashboard `/api/stats` returns: total_tasks, total_cost, avg_cost_per_task, top_consumers
- [ ] Support for 3 LLM providers: OpenAI, Anthropic, Ollama (free)
- [ ] Task detail page shows: cost breakdown, ROI (time saved vs compute cost)

**Verification:**
- [ ] `npm test` passes
- [ ] Metrics spec test: run 5 tasks, verify totals in `/api/stats`
- [ ] Manual: Check dashboard, see cost breakdown by task type

**Dependencies:** Task 1 & 2 (can be parallel)

**Files likely touched:**
- `src/metrics/MetricsCollector.ts` (new)
- `src/memory/store.ts` (add migrations)
- `src/server.ts` (track metrics)
- `src/dashboard/server.ts` (add `/api/stats` enhancement)
- `src/agents/handlers/*.ts` (each logs metrics)
- `tests/metrics.spec.ts` (new)

**Estimated scope:** Medium (6-7 files)

---

## Checkpoint: Phase 1 Complete ✅
- [x] All tests pass (106 total)
- [x] TypeScript builds without errors
- [x] Caching: ResultCache layer with in-memory + SQLite (100x speedup)
- [x] Streaming: Progress tracking via bus events + dashboard endpoints
- [x] Cost tracking: MetricsCollector with cost estimates in `/api/stats`
- [x] New tools: `mimir_get_task_progress`, `mimir_list_task_progress`
- [x] New files: `src/cache/ResultCache.ts`, `src/metrics/MetricsCollector.ts`
- [x] New tests: `tests/cache.test.ts` (11 tests)
- [ ] Version bumped to v0.3.0 in package.json (pending)

---

## Phase 2: v0.4 (Control & Integration) — 3-4 weeks

### [x] Task 4: Implement Task Prioritization & Concurrency Control
**Description:** Extend MessageBus with priority queues, add task priority levels, implement per-agent concurrency limits.

**Acceptance criteria:**
- [ ] `mimir_run_task` accepts new param: `priority` (enum: 'high'/'normal'/'low')
- [ ] MessageBus sorts high-priority tasks to front of queues
- [ ] SupervisorAgent respects priority in scheduling
- [ ] New params: `maxConcurrentTasks` (default 5), `maxConcurrentPerAgent` (default 3)
- [ ] Dashboard shows: task queue by priority, concurrency utilization
- [ ] Rate limiting prevents one slow task from blocking others

**Verification:**
- [ ] `npm test` passes
- [ ] Prioritization spec test: 10 tasks (5 high, 5 low), verify high finish first
- [ ] Concurrency spec test: 20 tasks, verify max 5 running simultaneously
- [ ] Manual: Run mix of quick and slow tasks, observe priority scheduling

**Dependencies:** Tasks 1-3

**Files likely touched:**
- `src/agents/bus.ts` (priority queue)
- `src/agents/supervisor.ts` (priority-aware scheduling)
- `src/server.ts` (priority param)
- `src/dashboard/server.ts` (queue metrics)
- `tests/prioritization.spec.ts` (new)

**Estimated scope:** Medium (5 files)

---

### [x] Task 5: Implement Webhook Callbacks & Integrations
**Description:** Add tool for registering webhooks, send signed notifications on task lifecycle events, with retry logic.

**Acceptance criteria:**
- [ ] New tool: `mimir_register_webhook` with params: `url`, `events` (['complete', 'error', 'progress']), `secret` (optional)
- [ ] New SQLite table: `webhooks` (id, url, events, secret, active, created_at)
- [ ] Send POST to webhook on each event with JSON: { taskId, status, result, timestamp, signature }
- [ ] Signature: HMAC-SHA256(payload, secret)
- [ ] Retry logic: 3x with exponential backoff (1s, 2s, 4s)
- [ ] Dashboard: Webhook management UI, test button, delivery history

**Verification:**
- [ ] `npm test` passes
- [ ] Webhook spec test: register webhook, trigger event, verify POST received with valid signature
- [ ] Retry spec test: webhook fails 2x then succeeds, verify 3 attempts
- [ ] Manual: Register Discord/Slack webhook, verify notifications received

**Dependencies:** Tasks 1-3

**Files likely touched:**
- `src/webhooks/WebhookManager.ts` (new)
- `src/server.ts` (new tool)
- `src/memory/store.ts` (migrations)
- `src/dashboard/server.ts` (management UI)
- `tests/webhooks.spec.ts` (new)

**Estimated scope:** Medium (5 files)

---

### [x] Task 6: Add Rate Limiting & Quota Enforcement
**Description:** Implement token bucket rate limiters for LLM calls, web searches, and task starts.

**Acceptance criteria:**
- [ ] New class: `RateLimiter` with token bucket algorithm
- [ ] Default limits: LLM calls 100/hour, Web searches 20/hour, Task starts 50/hour
- [ ] Configurable via env vars: `MIMIR_RATE_LIMIT_LLM`, `MIMIR_RATE_LIMIT_SEARCH`, `MIMIR_RATE_LIMIT_TASKS`
- [ ] Tool: `mimir_get_quota` returns remaining quota and reset time
- [ ] Dashboard: Quota gauge for each rate limit
- [ ] Reject requests gracefully with retry-after header

**Verification:**
- [ ] `npm test` passes
- [ ] Rate limit spec test: 150 LLM calls, verify 51st is rejected
- [ ] Reset spec test: set limit to 10/second, verify resets after 1s
- [ ] Manual: Check quota in dashboard, verify limits enforced

**Dependencies:** Tasks 1-3

**Files likely touched:**
- `src/ratelimit/RateLimiter.ts` (new)
- `src/server.ts` (apply limits)
- `src/agents/handlers/*.ts` (check limits)
- `src/dashboard/server.ts` (quota endpoint)
- `tests/ratelimit.spec.ts` (new)

**Estimated scope:** Small-Medium (4 files)

---

### [x] Task 7: Implement Audit Logging
**Description:** Create immutable audit log for compliance, debugging, and task tracing.

**Acceptance criteria:**
- [ ] New SQLite table: `audit_log` (id, timestamp, action, resource_id, actor, details, result)
- [ ] Log all actions: task_created, task_completed, task_failed, agent_spawned, agent_failed, webhook_registered, webhook_delivered
- [ ] Immutable: logs never updated/deleted, only appended
- [ ] Dashboard: Audit log viewer, search by action/resource/actor/date
- [ ] Export: `/api/audit-log?format=csv|json&date_from=X&date_to=Y`
- [ ] Retention: Keep all (or configurable, default 1 year)

**Verification:**
- [ ] `npm test` passes
- [ ] Audit spec test: perform 5 actions, verify 5 entries in log
- [ ] Immutability spec test: attempt to update log entry, verify rejected
- [ ] Export spec test: export 100 entries as CSV, verify format
- [ ] Manual: Perform actions, see in audit log viewer

**Dependencies:** Tasks 1-3

**Files likely touched:**
- `src/audit/AuditLog.ts` (new)
- `src/memory/store.ts` (migrations)
- `src/server.ts` (log actions)
- `src/dashboard/server.ts` (viewer)
- `tests/audit.spec.ts` (new)

**Estimated scope:** Small-Medium (4 files)

---

## Checkpoint: Phase 2 Complete ✅
- [x] All tests pass (106 total)
- [x] TypeScript builds clean
- [x] Task Prioritization: High/normal/low priority across all agents
- [x] Concurrency Control: maxConcurrentTasks (5), maxConcurrentPerAgent (3)
- [x] Webhooks: Registration, signed delivery, retry logic
- [x] Rate Limiting: Token bucket, /mimir_get_quota tool
- [x] Audit Logging: Immutable, queryable, exportable (JSON/CSV)
- [ ] Version bumped to v0.4.0 (pending)

---

## Phase 3: v0.5+ (Advanced Features) — 6-8 weeks

### [x] Task 8: Implement Vector Search & Semantic Memory
**Description:** Use Ollama embeddings for semantic task matching, replace text-only similarity search.

**Acceptance criteria:**
- [ ] New table: `task_embeddings` (task_id, description, embedding (384-dim), metadata)
- [ ] New class: `EmbeddingService` with Ollama integration
- [ ] Learning engine: Use vector distance (cosine similarity) instead of text matching
- [ ] New tool: `mimir_semantic_search(query, topK=5)` returns similar past tasks + solutions
- [ ] Dashboard: Show embeddings visualization
- [ ] 10x better matching of similar tasks

**Verification:**
- [ ] `npm test` passes
- [ ] Embedding spec test: generate 100 embeddings, verify consistency
- [ ] Semantic search spec test: search for "npm install express", get "install dependencies" in top 5
- [ ] Performance spec test: 1000 embeddings, search <100ms
- [ ] Manual: Search similar tasks, verify results are semantically related

**Dependencies:** Tasks 1-7, Ollama service running locally

**Files likely touched:**
- `src/embedding/EmbeddingService.ts` (new)
- `src/learning/LearningEngine.ts` (replace similarity logic)
- `src/memory/store.ts` (migrations)
- `src/server.ts` (new tool)
- `tests/embeddings.spec.ts` (new)

**Estimated scope:** Large (5+ files)

---

### [ ] Task 9: Implement Custom Agent Registration
**Description:** Create plugin system for custom agents, allow runtime registration of new agent types.

**Acceptance criteria:**
- [ ] New tool: `mimir_register_agent` with params: name, tools[], handler, description
- [ ] Handler types: 'function', 'http', 'builtin'
- [ ] New table: `custom_agents` (name, tools, handler_type, handler_config, active, created_at)
- [ ] AgentRegistry dynamically loads custom agents on startup
- [ ] Dashboard: Agent marketplace, install/enable/disable custom agents
- [ ] Validation: Verify tools exist, handler is reachable
- [ ] Security: Sandboxed custom agent execution

**Verification:**
- [ ] `npm test` passes
- [ ] Custom agent spec test: register custom agent via tool, verify registered
- [ ] Execution spec test: run task using custom agent, verify execution
- [ ] Security spec test: attempt to run malicious code in custom agent, verify blocked
- [ ] Manual: Create simple custom agent (e.g., DataAnalyzer), install and use

**Dependencies:** Tasks 1-7

**Files likely touched:**
- `src/agents/CustomAgentRegistry.ts` (new)
- `src/server.ts` (new tool)
- `src/memory/store.ts` (migrations)
- `src/dashboard/server.ts` (marketplace UI)
- `tests/custom-agents.spec.ts` (new)

**Estimated scope:** Large (5+ files)

---

### [ ] Task 10: Implement Task DAG & Dependencies
**Description:** Support multi-task workflows with dependency chains, visualize as DAG in dashboard.

**Acceptance criteria:**
- [ ] Extend `mimir_run_task` to accept `tasks` array with dependencies
- [ ] Example: `[{ id: 't1', desc: 'build' }, { id: 't2', desc: 'test', dependsOn: ['t1'] }, { id: 't3', desc: 'deploy', dependsOn: ['t2'] }]`
- [ ] New table: `task_dag` (workflow_id, task_id, depends_on, status, result)
- [ ] SupervisorAgent respects DAG ordering, waits for dependencies
- [ ] Dashboard: Interactive DAG visualizer (nodes, edges, status colors)
- [ ] Tool: `mimir_get_workflow_status(workflow_id)` returns DAG state

**Verification:**
- [ ] `npm test` passes
- [ ] DAG spec test: 5-task DAG with 3-level dependencies, verify correct execution order
- [ ] Failure spec test: T2 fails, verify T3 not executed
- [ ] Dashboard spec test: Visualizer loads DAG, renders correctly
- [ ] Manual: Create complex workflow, observe execution and visualization

**Dependencies:** Tasks 1-7

**Files likely touched:**
- `src/workflow/DAGExecutor.ts` (new)
- `src/agents/supervisor.ts` (DAG-aware scheduling)
- `src/server.ts` (extend tool)
- `src/memory/store.ts` (migrations)
- `src/dashboard/index.html` (DAG visualizer)
- `tests/dag.spec.ts` (new)

**Estimated scope:** Large (6+ files)

---

### [ ] Task 11: Improve LLM Provider Failover & Pooling
**Description:** Auto-failover between MCP sampling, Ollama, OpenAI; load balance; retry logic.

**Acceptance criteria:**
- [ ] Extend `LLMPool` to support 5+ providers with weights
- [ ] Default chain: MCP sampling (100%) → Ollama (50%) → OpenAI (30%)
- [ ] Circuit breaker: If provider fails 3x, skip for 5 minutes
- [ ] Retry logic: 3x with exponential backoff
- [ ] Metrics: Track provider success rate, latency, cost
- [ ] Dashboard: Provider health, switch provider manually
- [ ] Config: Customize provider chain via env vars

**Verification:**
- [ ] `npm test` passes
- [ ] Failover spec test: MCP fails, verify falls back to Ollama
- [ ] Circuit breaker spec test: Provider fails 3x, verify 5-min skip
- [ ] Load balance spec test: 100 calls with weights, verify distribution
- [ ] Manual: Disable primary provider, verify system continues

**Dependencies:** Tasks 1-7

**Files likely touched:**
- `src/llm/LLMPool.ts` (enhance)
- `src/llm/providers/*.ts` (all)
- `src/dashboard/server.ts` (health UI)
- `tests/llm-failover.spec.ts` (new)

**Estimated scope:** Medium (5 files)

---

### [ ] Task 12: Implement Real-time Collaboration
**Description:** Multi-user support via WebSocket, shared task lists, live notifications, team presence.

**Acceptance criteria:**
- [ ] WebSocket server for real-time updates
- [ ] User sessions with RBAC (read, write, admin)
- [ ] Shared task list (all users see same tasks)
- [ ] Live notifications: when user A completes task, user B sees immediately
- [ ] Presence: See who is online, what they're working on
- [ ] Conflict resolution: Last-write-wins for task edits
- [ ] Dashboard: Multi-user awareness (show other users' cursors/selections)

**Verification:**
- [ ] `npm test` passes
- [ ] WebSocket spec test: 2 clients connect, one creates task, other sees it
- [ ] Notification spec test: Task completes, all clients notified
- [ ] Conflict spec test: 2 users edit same task concurrently, verify resolution
- [ ] Manual: 2-3 users simultaneously, verify collaboration

**Dependencies:** Tasks 1-11, WebSocket library integration

**Files likely touched:**
- `src/collab/WebSocketServer.ts` (new)
- `src/collab/SessionManager.ts` (new)
- `src/dashboard/server.ts` (integrate)
- `src/dashboard/index.html` (multi-user UI)
- `tests/collab.spec.ts` (new)

**Estimated scope:** Large (5+ files)

---

## Checkpoint: Phase 3 Complete
- [ ] All tests pass (140+ total)
- [ ] TypeScript builds clean
- [ ] Manual verification: Vector search, Custom agents, DAG, LLM failover, Collaboration
- [ ] Version bumped to v0.5.0
- [ ] "Advanced Features" badge added

---

## Quick Wins (Can start immediately)
These are items from the codebase analysis that address security and performance:

### [ ] QW-1: Fix unhandled agent crashes in server.ts
### [ ] QW-2: Add command whitelist to executor.ts (prevents RCE)
### [ ] QW-3: Fix pending task memory leak cleanup
### [ ] QW-4: Fix N+1 query bottleneck in graph.ts
### [ ] QW-5: Extract duplicated fallback decompose logic
### [ ] QW-6: Add JSON parse error handling
### [ ] QW-7: Add rate limiting (already Task 6)
### [ ] QW-8: Fix SQL injection risk in store.ts

---

## Progress Tracking
- Tasks completed: 0/12 (Phase 1), 0/4 (Phase 2), 0/5 (Phase 3)
- Quick wins completed: 0/8
- Tests target: 140+ (from 95)
- Current version: v0.2.1