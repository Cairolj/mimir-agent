import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import type { Tool } from '@modelcontextprotocol/sdk/types.js';
import { createStore, type MemoryStore } from './memory/store.js';
import { LearningEngine } from './memory/learning.js';
import { AgentRegistry } from './agents/registry.js';
import { AgentOrchestrator, type Planner } from './agents/orchestrator.js';
import { PersistentBus } from './memory/persistent-bus.js';
import type { Message } from './agents/bus.js';
import { PlannerHandler } from './agents/handlers/planner.js';
import { ExecutorHandler } from './agents/handlers/executor.js';
import { InvestigatorHandler } from './agents/handlers/investigator.js';
import { ValidatorHandler } from './agents/handlers/validator.js';
import { CriticHandler } from './agents/handlers/critic.js';
import { WebSearchService } from './agents/handlers/web-search-service.js';
import { ResultCache } from './cache/ResultCache.js';
import { MetricsCollector } from './metrics/MetricsCollector.js';
import { WebhookManager } from './webhooks/WebhookManager.js';
import { RateLimiter, getRateLimitConfig, getAllRateLimitStatus } from './ratelimit/RateLimiter.js';
import { AuditLog } from './audit/AuditLog.js';
import { EmbeddingService } from './embedding/EmbeddingService.js';
import { PlannerAgent } from './agents/handlers/planner-agent.js';
import { ExecutorAgent } from './agents/handlers/executor-agent.js';
import { InvestigatorAgent } from './agents/handlers/investigator-agent.js';
import { ValidatorAgent } from './agents/handlers/validator-agent.js';
import { CriticAgent } from './agents/handlers/critic-agent.js';
import { SupervisorAgent } from './agents/supervisor.js';
import { nanoid } from 'nanoid';

interface PendingRun {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

interface TaskRecord {
  id: string;
  description: string;
  status: string;
  createdAt: string;
}

export class MimirServer {
  private store: MemoryStore;
  private learning: LearningEngine;
  private registry: AgentRegistry;
  private orchestrator: AgentOrchestrator;
  private tasks: Map<string, TaskRecord> = new Map();
  private mcpServer: Server;

  // Message-bus autonomous agents (started on server start)
  private bus: PersistentBus | null = null;
  private plannerAgent: PlannerAgent | null = null;
  private executorAgent: ExecutorAgent | null = null;
  private investigatorAgent: InvestigatorAgent | null = null;
  private validatorAgent: ValidatorAgent | null = null;
  private criticAgent: CriticAgent | null = null;
  private supervisor: SupervisorAgent | null = null;
  private busStarted = false;

  // Result cache for 100x speedup on repeated tasks
  private resultCache: ResultCache;

  // Cost & metrics tracking
  private metrics: MetricsCollector;

  // Webhook management
  private webhooks: WebhookManager;

  // Rate limiting
  private rateLimiter: RateLimiter;

  // Audit logging
  private audit: AuditLog;

  // Embedding service for semantic search
  private embedding: EmbeddingService;

  // Pending mimir_run_task calls waiting for task:complete / task:failed from the bus
  private pendingRuns = new Map<string, PendingRun>();
  private readonly RUN_TIMEOUT_MS = 300_000; // 5 minutes
  private startTime = Date.now();

  // Task progress tracking for streaming updates
  private taskProgress = new Map<string, {
    taskId: string;
    description: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    percent: number;
    currentAgent?: string;
    message: string;
    outputSnippet?: string;
    updatedAt: number;
  }>();

  // Map of taskId -> description (for notifications where description not in update)
  private taskDescriptions = new Map<string, string>();

  // Subscribers for progress updates (dashboard polling)
  private progressSubscribers = new Set<(progress: any) => void>();

  constructor(dbPath: string, planner?: Planner) {
    this.store = createStore(dbPath);
    this.learning = new LearningEngine(this.store);
    this.registry = new AgentRegistry();
    this.mcpServer = new Server({ name: 'mimir', version: '0.1.0' }, { capabilities: { tools: {} } });
    this.orchestrator = new AgentOrchestrator(planner, this.mcpServer);
    this.setupDefaultAgents();
    this.setupMcpHandlers();

    // Initialize result cache
    this.resultCache = new ResultCache(this.store);

    // Initialize metrics collector
    this.metrics = new MetricsCollector(this.store);

    // Initialize webhook manager
    this.webhooks = new WebhookManager(this.store);

    // Initialize rate limiter
    this.rateLimiter = new RateLimiter();

    // Initialize audit log
    this.audit = new AuditLog(this.store);

    // Initialize embedding service
    this.embedding = new EmbeddingService(this.store);
    this.embedding.init();

    // Wire message-bus autonomous agents (constructed here, started in start())
    this.bus = new PersistentBus(this.store);
    const plannerHandler = new PlannerHandler(this.mcpServer);
    const webSearchService = new WebSearchService();
    this.plannerAgent = new PlannerAgent(this.bus, plannerHandler);
    this.executorAgent = new ExecutorAgent(this.bus, new ExecutorHandler(30_000, this.resultCache));
    this.investigatorAgent = new InvestigatorAgent(this.bus, new InvestigatorHandler(10_000, webSearchService, this.resultCache));
    this.validatorAgent = new ValidatorAgent(this.bus, new ValidatorHandler());
    this.criticAgent = new CriticAgent(this.bus, new CriticHandler());
    this.supervisor = new SupervisorAgent(this.bus);

    // Wire bus completion events to pending mimir_run_task calls
    this.bus.subscribe('task:complete', async (msg: Message) => {
      const { taskId } = msg.payload as { taskId: string };
      const pending = this.pendingRuns.get(taskId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRuns.delete(taskId);
        pending.resolve({ status: 'success', result: msg.payload });
      }
      // Deliver webhook
      try {
        await this.webhooks.deliver({
          event: 'task:complete',
          taskId,
          payload: msg.payload,
        });
      } catch {
        // Webhook delivery failure shouldn't break task completion
      }
    });

    this.bus.subscribe('task:failed', async (msg: Message) => {
      const { taskId, error } = msg.payload as { taskId: string; error?: string };
      const pending = this.pendingRuns.get(taskId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingRuns.delete(taskId);
        pending.reject(new Error(error ?? 'Task failed'));
      }
      this.notifyProgress(taskId, {
        description: '',
        status: 'failed',
        percent: 100,
        message: `Task failed: ${error ?? 'unknown error'}`,
      });
      // Deliver webhook
      try {
        await this.webhooks.deliver({
          event: 'task:failed',
          taskId,
          payload: msg.payload,
        });
      } catch {
        // Webhook delivery failure shouldn't break task failure
      }
    });

    // Subscribe to task:new to track task start
    this.bus.subscribe('task:new', (msg: Message) => {
      const { taskId, description } = msg.payload as { taskId: string; description: string };
      this.notifyProgress(taskId, {
        description,
        status: 'pending',
        percent: 0,
        message: 'Task queued',
      });
    });

    // Subscribe to step:ready to track agent assignment
    this.bus.subscribe('step:ready', (msg: Message) => {
      const { taskId, agentType, description } = msg.payload as {
        taskId: string;
        agentType: string;
        description?: string;
      };
      this.notifyProgress(taskId, {
        description: description || '',
        status: 'running',
        currentAgent: agentType,
        message: `Agent ${agentType} assigned`,
      });
    });

    // Subscribe to step:done to track step completion
    this.bus.subscribe('step:done', (msg: Message) => {
      const { taskId, stepId, status, output, description } = msg.payload as {
        taskId: string;
        stepId: string;
        status: string;
        output?: string;
        description?: string;
      };
      const existing = this.taskProgress.get(taskId);
      const percent = existing ? Math.min(existing.percent + 20, 90) : 20;
      this.notifyProgress(taskId, {
        description: description || '',
        status: 'running',
        percent,
        message: `Step ${stepId} ${status}`,
        outputSnippet: output?.substring(0, 200),
      });
    });
  }

  private setupDefaultAgents(): void {
    const types = ['investigator', 'executor', 'validator', 'planner', 'critic'] as const;
    const toolSets: Record<string, string[]> = {
      investigator: ['web_search', 'fetch_url', 'scrape'],
      executor: ['git_clone', 'write_file', 'exec_cmd', 'read_file'],
      validator: ['run_tests', 'lint_code', 'check_types'],
      planner: ['decompose_task', 'resolve_deps', 'estimate_effort'],
      critic: ['review_output', 'check_consistency', 'suggest_improvements'],
    };
    for (const type of types) {
      this.registry.register(type, toolSets[type]);
    }
  }

  getToolDefinitions(): Tool[] {
    return [
      {
        name: 'mimir_submit_task',
        description: 'Submit a task to the Mimir multi-agent system',
        inputSchema: { type: 'object', properties: { description: { type: 'string', description: 'Task description' }, context: { type: 'string', description: 'JSON context object' } }, required: ['description'] },
      },
      {
        name: 'mimir_get_advice',
        description: 'Get advice from past similar experiences',
        inputSchema: { type: 'object', properties: { description: { type: 'string', description: 'Task description to match' } }, required: ['description'] },
      },
      {
        name: 'mimir_list_agents',
        description: 'List available agent types and their tools',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mimir_get_stats',
        description: 'Get learning statistics',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mimir_spawn_agents',
        description: 'Spawn additional agent instances',
        inputSchema: { type: 'object', properties: { type: { type: 'string', description: 'Agent type' }, count: { type: 'number', description: 'Number of instances' } }, required: ['type'] },
      },
      {
        name: 'mimir_run_task',
        description: 'Run a task through the agent orchestration pipeline (decompose, execute, validate, review)',
        inputSchema: {
          type: 'object',
          properties: {
            description: { type: 'string', description: 'Task description to execute' },
            priority: { type: 'string', enum: ['high', 'normal', 'low'], description: 'Task priority (default: normal)' },
          },
          required: ['description'],
        },
      },
      {
        name: 'mimir_health',
        description: 'Get server health status: uptime, agents, bus, and memory',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mimir_get_task_progress',
        description: 'Get real-time progress for a running task',
        inputSchema: {
          type: 'object',
          properties: { taskId: { type: 'string', description: 'Task ID to check progress for' } },
          required: ['taskId'],
        },
      },
      {
        name: 'mimir_list_task_progress',
        description: 'List all active task progress updates',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mimir_register_webhook',
        description: 'Register a webhook for task lifecycle events',
        inputSchema: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Webhook URL to POST to' },
            events: {
              type: 'array',
              items: { type: 'string', enum: ['task:complete', 'task:failed', 'task:progress'] },
              description: 'Events to subscribe to',
            },
            secret: { type: 'string', description: 'Optional secret for HMAC-SHA256 signing' },
          },
          required: ['url', 'events'],
        },
      },
      {
        name: 'mimir_list_webhooks',
        description: 'List all registered webhooks',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mimir_get_webhook_deliveries',
        description: 'Get webhook delivery history',
        inputSchema: {
          type: 'object',
          properties: {
            webhookId: { type: 'string', description: 'Filter by webhook ID' },
            limit: { type: 'number', description: 'Max results (default: 50)' },
          },
        },
      },
      {
        name: 'mimir_get_quota',
        description: 'Get current rate limit quota status',
        inputSchema: { type: 'object', properties: {} },
      },
      {
        name: 'mimir_semantic_search',
        description: 'Search for semantically similar past tasks',
        inputSchema: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query' },
            topK: { type: 'number', description: 'Max results (default: 5)' },
          },
          required: ['query'],
        },
      },
    ];
  }

  private auditLog(
    action: string,
    resourceId: string,
    actor: string,
    details: Record<string, unknown>,
    result: 'success' | 'failure' = 'success'
  ): void {
    try {
      this.audit.log({ action, resourceId, actor, details, result });
    } catch {
      // Audit logging failure shouldn't break tool execution
    }
  }

  async executeTool(name: string, args: Record<string, any>): Promise<{ content: Array<{ type: string; text: string }> }> {
    // Apply rate limiting
    if (name === 'mimir_run_task') {
      const result = this.rateLimiter.isAllowed('tasks', getRateLimitConfig('tasks'));
      if (!result.allowed) {
        this.auditLog('rate_limit_exceeded', 'mimir_run_task', 'system', { reason: 'quota_exceeded' }, 'failure');
        throw new Error(`Rate limit exceeded. Retry after ${result.retryAfter}ms`);
      }
    }

    switch (name) {
      case 'mimir_submit_task': {
        const id = nanoid();
        const task: TaskRecord = { id, description: args.description, status: 'pending', createdAt: new Date().toISOString() };
        this.tasks.set(id, task);
        const advice = this.learning.getAdvice(args.description);
        const lessons = this.learning.getLessons(args.description);
        const context = args.context ? JSON.parse(args.context) : {};
        this.learning.recordTask({ id, description: args.description, context, strategy: advice?.strategy ?? [], result: 'success', attempts: 1, duration: 0 });
        this.auditLog('task_created', id, 'system', { description: args.description, advice: !!advice });
        return { content: [{ type: 'text', text: JSON.stringify({ id, status: task.status, advice: advice ?? undefined, lessons: lessons.length > 0 ? lessons : undefined }) }] };
      }
      case 'mimir_get_advice': {
        const advice = this.learning.getAdvice(args.description);
        const lessons = this.learning.getLessons(args.description);
        return { content: [{ type: 'text', text: JSON.stringify({ found: !!advice, description: args.description, ...(advice ? { strategy: advice.strategy, confidence: advice.confidence, lesson: advice.lesson } : {}), ...(lessons.length > 0 ? { lessons } : {}) }) }] };
      }
      case 'mimir_list_agents': {
        return { content: [{ type: 'text', text: JSON.stringify({ agents: this.registry.list().map(def => ({ type: def.type, tools: def.tools })) }) }] };
      }
      case 'mimir_get_stats': {
        return { content: [{ type: 'text', text: JSON.stringify(this.learning.getStats()) }] };
      }
      case 'mimir_spawn_agents': {
        const type = args.type as string;
        const count = args.count ?? 1;
        const def = this.registry.getTools(type as any);
        const instances = this.registry.spawn(type as any, count);

        // Start spawned agents on the message bus so they process real messages
        if (this.bus && this.supervisor) {
          const webSearchService = new WebSearchService();
          for (const inst of instances) {
            switch (inst.type) {
              case 'executor':
                new ExecutorAgent(this.bus, new ExecutorHandler(30_000, this.resultCache)).start();
                break;
              case 'investigator':
                new InvestigatorAgent(this.bus, new InvestigatorHandler(10_000, webSearchService, this.resultCache)).start();
                break;
              case 'validator':
                new ValidatorAgent(this.bus, new ValidatorHandler()).start();
                break;
              case 'critic':
                new CriticAgent(this.bus, new CriticHandler()).start();
                break;
              case 'planner': {
                const plannerHandler = new PlannerHandler(this.mcpServer);
                new PlannerAgent(this.bus, plannerHandler).start();
                break;
              }
            }
          }
        }

        this.auditLog('agent_spawned', type, 'system', { count, type });
        return { content: [{ type: 'text', text: JSON.stringify({ spawned: instances.length, agents: instances }) }] };
      }
      case 'mimir_run_task': {
        // If the message bus is started, use the autonomous agent pipeline.
        // Otherwise fall back to the legacy orchestrator for backward compatibility.
        const priority = (args.priority as 'high' | 'normal' | 'low') ?? 'normal';
        if (this.busStarted && this.bus && this.supervisor) {
          const taskId = nanoid();
          this.auditLog('task_created', taskId, 'system', { description: args.description, priority });
          return await this.runTaskViaBus(args.description, priority);
        }

        const result = await this.orchestrator.runTask(args.description);
        const allOutput = result.results.map(r => r.output).join('\n');
        const hasError = result.results.some(r => r.status === 'failure');
        this.learning.recordTask({
          id: nanoid(),
          description: args.description,
          context: {},
          strategy: result.plan.map(s => `${s.agentType}:${s.command}`),
          result: result.success ? 'success' : 'failure',
          attempts: result.results.length,
          duration: result.totalDuration,
          error: hasError ? allOutput.substring(0, 500) : undefined,
        });
        this.auditLog('task_completed', 'legacy', 'system', { description: args.description, success: result.success });
        return { content: [{ type: 'text', text: JSON.stringify(result) }] };
      }
      case 'mimir_health': {
        const agents = this.registry.list().map(def => ({ type: def.type, tools: def.tools }));
        return {
          content: [{ type: 'text', text: JSON.stringify({
            status: 'ok',
            uptime: Date.now() - this.startTime,
            agents,
            bus: {
              channels: Array.from((this.bus as any).handlers.keys()),
              started: this.busStarted,
            },
            memory: this.learning.getStats(),
          }) }],
        };
      }
      case 'mimir_get_task_progress': {
        const progress = this.getTaskProgress(args.taskId);
        if (!progress) {
          return { content: [{ type: 'text', text: JSON.stringify({ found: false, taskId: args.taskId }) }] };
        }
        return { content: [{ type: 'text', text: JSON.stringify({ found: true, ...progress }) }] };
      }
      case 'mimir_list_task_progress': {
        const all = this.getAllTaskProgress();
        return { content: [{ type: 'text', text: JSON.stringify({ count: all.length, tasks: all }) }] };
      }
      case 'mimir_register_webhook': {
        const registration = this.webhooks.register(args.url, args.events, args.secret);
        this.auditLog('webhook_registered', registration.id, 'system', { url: args.url, events: args.events });
        return { content: [{ type: 'text', text: JSON.stringify(registration) }] };
      }
      case 'mimir_list_webhooks': {
        const hooks = this.webhooks.list();
        return { content: [{ type: 'text', text: JSON.stringify({ count: hooks.length, webhooks: hooks }) }] };
      }
      case 'mimir_get_webhook_deliveries': {
        const deliveries = this.webhooks.getDeliveries(args.webhookId, args.limit ?? 50);
        return { content: [{ type: 'text', text: JSON.stringify({ count: deliveries.length, deliveries }) }] };
      }
      case 'mimir_get_quota': {
        const status = getAllRateLimitStatus(this.rateLimiter);
        return { content: [{ type: 'text', text: JSON.stringify(status) }] };
      }
      case 'mimir_semantic_search': {
        const results = await this.embedding.search(args.query, args.topK ?? 5);
        return { content: [{ type: 'text', text: JSON.stringify({ query: args.query, results }) }] };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  private async runTaskViaBus(description: string, priority: 'high' | 'normal' | 'low' = 'normal'): Promise<{ content: Array<{ type: string; text: string }> }> {
    const taskId = nanoid();

    // Register a pending run resolved when the supervisor publishes task:complete / task:failed
    const pending = new Promise<{ status: string; result?: any; error?: string }>((resolve, reject) => {
      const timer = setTimeout(() => {
        reject(new Error(`Task timeout after ${this.RUN_TIMEOUT_MS}ms`));
      }, this.RUN_TIMEOUT_MS);
      if (timer.unref) timer.unref();
      this.pendingRuns.set(taskId, { resolve, reject, timer });
    });

    // Publish task:new to the bus so the supervisor and planner pick it up
    this.bus!.publish('task:new', 'external', { taskId, description, context: {}, priority });

    // Mark task as running
    this.notifyProgress(taskId, {
      description,
      status: 'running',
      percent: 10,
      message: 'Task submitted to agent pipeline',
    });

    try {
      const outcome = await pending;
      this.learning.recordTask({
        id: taskId,
        description,
        context: {},
        strategy: [],
        result: outcome.status === 'success' ? 'success' : 'failure',
        attempts: 1,
        duration: 0,
        error: outcome.error,
      });
      this.metrics.recordTask({
        taskId,
        llmCalls: 1, // At least 1 LLM call for decomposition
        webSearches: 0,
        shellCommands: 0,
        durationMs: 0,
        model: 'mcp_sampling',
      });
      // Add embedding for semantic search
      try {
        await this.embedding.add(taskId, description, {
          status: outcome.status,
          result: outcome.result,
        });
      } catch {
        // Embedding failure shouldn't break task completion
      }
      return {
        content: [{ type: 'text', text: JSON.stringify({ taskId, status: outcome.status, result: outcome.result, error: outcome.error }) }],
      };
    } catch (err) {
      this.pendingRuns.delete(taskId);
      throw err;
    }
  }

  /**
   * Notify subscribers and MCP clients of task progress.
   */
  private notifyProgress(taskId: string, update: {
    description?: string;
    status?: 'pending' | 'running' | 'completed' | 'failed';
    percent?: number;
    currentAgent?: string;
    message: string;
    outputSnippet?: string;
  }): void {
    const existing = this.taskProgress.get(taskId);
    const now = Date.now();

    // Track description
    if (update.description) {
      this.taskDescriptions.set(taskId, update.description);
    }
    const description = update.description ?? this.taskDescriptions.get(taskId) ?? '';

    const progress: any = {
      taskId,
      description,
      status: existing?.status ?? 'running',
      percent: existing?.percent ?? 0,
      currentAgent: existing?.currentAgent,
      message: update.message,
      outputSnippet: update.outputSnippet,
      updatedAt: now,
      ...(update.status ? { status: update.status } : {}),
      ...(update.percent !== undefined ? { percent: update.percent } : {}),
      ...(update.currentAgent ? { currentAgent: update.currentAgent } : {}),
      ...(update.outputSnippet !== undefined ? { outputSnippet: update.outputSnippet } : {}),
    };

    this.taskProgress.set(taskId, progress);

    // Persist to SQLite for dashboard access
    try {
      this.store.saveTaskProgress({
        taskId,
        description: progress.description,
        status: progress.status,
        percent: progress.percent,
        currentAgent: progress.currentAgent,
        message: progress.message,
        outputSnippet: progress.outputSnippet,
        updatedAt: new Date(progress.updatedAt).toISOString(),
      });
    } catch {
      // SQLite persistence failure shouldn't break progress tracking
    }

    // Notify local subscribers (dashboard polling via mimir_list_task_progress)
    for (const subscriber of this.progressSubscribers) {
      try {
        subscriber(progress);
      } catch {
        // Subscriber errors don't break other subscribers
      }
    }
  }

  /**
   * Subscribe to progress updates (used by dashboard polling).
   */
  subscribeToProgress(handler: (progress: any) => void): () => void {
    this.progressSubscribers.add(handler);
    return () => {
      this.progressSubscribers.delete(handler);
    };
  }

  /**
   * Get current progress for a task.
   */
  getTaskProgress(taskId: string): any | undefined {
    return this.taskProgress.get(taskId);
  }

  /**
   * Get all active task progress.
   */
  getAllTaskProgress(): any[] {
    return Array.from(this.taskProgress.values());
  }

  private setupMcpHandlers(): void {
    this.mcpServer.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: this.getToolDefinitions() }));
    this.mcpServer.setRequestHandler(CallToolRequestSchema, async (request) => {
      try {
        return await this.executeTool(request.params.name, request.params.arguments ?? {});
      } catch (error) {
        return { content: [{ type: 'text', text: JSON.stringify({ error: (error as Error).message }) }], isError: true };
      }
    });
  }

  async start(): Promise<void> {
    // Recover pending tasks from SQLite before starting agents.
    if (this.bus instanceof PersistentBus) {
      for (const task of this.bus.getPendingTasks()) {
        this.bus.publish('task:new', 'recovery', {
          taskId: task.id,
          description: task.description,
          context: {},
        });
      }
    }

    // Start autonomous agents on the message bus (fire-and-forget: start() runs an infinite loop).
    if (!this.busStarted && this.bus && this.supervisor) {
      this.plannerAgent!.start();
      this.executorAgent!.start();
      this.investigatorAgent!.start();
      this.validatorAgent!.start();
      this.criticAgent!.start();
      this.supervisor.start();
      this.busStarted = true;
    }
    const transport = new StdioServerTransport();
    await this.mcpServer.connect(transport);
  }
}

export function createMimirServer(dbPath: string, planner?: Planner): MimirServer {
  return new MimirServer(dbPath, planner);
}
