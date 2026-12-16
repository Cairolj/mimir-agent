# Mimir Architecture - Current vs Future

## Current Architecture (v0.2.1)

```
┌─────────────────────────────────────────┐
│          Editor (VS Code, etc)          │
│            (MCP Client)                 │
└──────────────┬──────────────────────────┘
               │ MCP Protocol (stdio)
               ▼
┌─────────────────────────────────────────┐
│        Mimir MCP Server (Node.js)       │
│                                         │
│  ┌─────────────────────────────────┐   │
│  │   6 MCP Tools                   │   │
│  │  - mimir_run_task               │   │
│  │  - mimir_spawn_agents           │   │
│  │  - mimir_get_advice             │   │
│  │  - mimir_list_agents            │   │
│  │  - mimir_get_stats              │   │
│  │  - mimir_health                 │   │
│  └─────────────────────────────────┘   │
│                   │                     │
│  ┌────────────────▼─────────────────┐   │
│  │      Message Bus (Pub/Sub)       │   │
│  │  - 8 Event Channels              │   │
│  │  - In-memory + SQLite persistent │   │
│  └────────────────┬─────────────────┘   │
│                   │                     │
│  ┌────────────────┴─────────────────┐   │
│  │   5 Autonomous Agents (Parallel) │   │
│  │  - PlannerAgent (LLM)            │   │
│  │  - ExecutorAgent (Shell)         │   │
│  │  - InvestigatorAgent (Web)       │   │
│  │  - ValidatorAgent (Tests)        │   │
│  │  - CriticAgent (Review)          │   │
│  └────────────────┬─────────────────┘   │
│                   │                     │
│  ┌────────────────▼─────────────────┐   │
│  │   Learning Engine                │   │
│  │  - SQLite Experience Store       │   │
│  │  - Text-based similarity search  │   │
│  │  - Task outcome tracking         │   │
│  └─────────────────────────────────┘   │
│                                         │
│  ┌─────────────────────────────────┐   │
│  │   Dashboard (Express + HTML)    │   │
│  │  - /api/tasks                   │   │
│  │  - /api/agents                  │   │
│  │  - /api/stats                   │   │
│  └─────────────────────────────────┘   │
└─────────────────────────────────────────┘
```

## Proposed Architecture (v0.3+)

```
┌─────────────────────────────────────────────────────┐
│          Multi-Client Layer                         │
│  ┌──────────┐  ┌──────────┐  ┌──────────┐          │
│  │   MCP    │  │WebSocket │  │   REST   │          │
│  │ (Editor) │  │ (Teams)  │  │  (Apps)  │          │
│  └────┬─────┘  └────┬─────┘  └────┬─────┘          │
└───────┼─────────────┼─────────────┼────────────────┘
        │             │             │
        ▼             ▼             ▼
┌─────────────────────────────────────────────────────┐
│        Mimir Core Server                            │
│                                                     │
│  ┌──────────────────────────────────────────────┐   │
│  │  API Layer (Tools + Endpoints)               │   │
│  │  - 12+ New Tools (caching, webhooks, etc)   │   │
│  │  - Rate limiting & quota enforcement        │   │
│  │  - Authentication & RBAC                    │   │
│  └──────────────────────────────────────────────┘   │
│                   │                                 │
│  ┌────────────────▼──────────────────────────────┐  │
│  │      Message Bus v2 (Redis-ready)            │  │
│  │  - 15+ Event Channels                        │  │
│  │  - Distributed tracing (OpenTelemetry)      │  │
│  │  - Dead letter queue for failed tasks       │  │
│  └────────────────┬──────────────────────────────┘  │
│                   │                                 │
│  ┌────────────────▼──────────────────────────────┐  │
│  │  Agent Orchestration Layer                   │  │
│  │  ┌────────────────────────────────────────┐  │  │
│  │  │  Dynamic Agent Pool                    │  │  │
│  │  │  - Auto-scaling based on queue depth  │  │  │
│  │  │  - Custom agent registration          │  │  │
│  │  │  - LLM provider pooling & failover    │  │  │
│  │  └────────────────────────────────────────┘  │  │
│  │                   │                           │  │
│  │  ┌────────────────▼─────────────────────┐    │  │
│  │  │  5 Core Agents + Custom Agents      │    │  │
│  │  │  (All the same, but with new tools) │    │  │
│  │  └────────────────┬─────────────────────┘    │  │
│  └────────────────┬──────────────────────────────┘  │
│                   │                                 │
│  ┌────────────────▼──────────────────────────────┐  │
│  │  Learning & Memory Layer                      │  │
│  │  ┌──────────────────────────────────────────┐ │  │
│  │  │  Result Cache (Redis or SQLite)          │ │  │
│  │  │  - TTL-based, 10-100x speedup           │ │  │
│  │  └──────────────────────────────────────────┘ │  │
│  │  ┌──────────────────────────────────────────┐ │  │
│  │  │  Vector Database (Milvus or Qdrant)     │ │  │
│  │  │  - Semantic search for similar tasks    │ │  │
│  │  │  - Embedding-based recommendations     │ │  │
│  │  └──────────────────────────────────────────┘ │  │
│  │  ┌──────────────────────────────────────────┐ │  │
│  │  │  Audit Log (Immutable)                   │ │  │
│  │  │  - Compliance & debugging               │ │  │
│  │  └──────────────────────────────────────────┘ │  │
│  │  ┌──────────────────────────────────────────┐ │  │
│  │  │  Cost & Analytics Database               │ │  │
│  │  │  - LLM tokens, API calls, duration      │ │  │
│  │  │  - ROI & performance metrics            │ │  │
│  │  └──────────────────────────────────────────┘ │  │
│  └──────────────────────────────────────────────────┘ │
│                   │                                   │
│  ┌────────────────▼──────────────────────────────┐  │
│  │  Enhanced Dashboard                           │  │
│  │  - Real-time streaming updates               │  │
│  │  - DAG visualization                         │  │
│  │  - Cost breakdown & analytics                │  │
│  │  - Custom agent management                   │  │
│  │  - Team collaboration view                   │  │
│  └──────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────┘
        │             │             │
        ▼             ▼             ▼
┌──────────────┬──────────────┬──────────────┐
│ External APIs│ Integrations │  Webhooks    │
│              │              │              │
│ OpenAI       │ Slack        │ Custom       │
│ Anthropic    │ Discord      │ Apps         │
│ Ollama       │ Zapier       │              │
└──────────────┴──────────────┴──────────────┘
```

## Key Improvements

### Performance
- **Caching**: 100x más rápido para tareas repetidas
- **Vector DB**: 10x mejor matching de tareas similares
- **Connection pooling**: 5x más throughput

### Scalability
- **Multi-client**: Soportar múltiples usuarios simultáneamente
- **Distributed**: Ready para Redis, Kubernetes
- **Auto-scaling**: Agentes dinámicos según demanda

### Reliability
- **Dead letter queue**: Recuperación de fallos automática
- **Circuit breaker**: Protección contra cascadas
- **Health checks**: Monitoreo proactivo

### Observability
- **Distributed tracing**: Rastrear tareas de punta a punta
- **Metrics & analytics**: Visibilidad de costos y ROI
- **Audit log**: Compliance y debugging

### Extensibility
- **Custom agents**: Plug-and-play en tiempo de ejecución
- **Tool ecosystem**: Comunidad puede contribuir herramientas
- **Webhook integrations**: Conectar cualquier sistema externo

