import Database from 'better-sqlite3';
import type { Database as SqliteDatabase } from 'better-sqlite3';
import { nanoid } from 'nanoid';
import type { Experience, TaskResult, LearningSignal } from '../types.js';

interface ExperienceRow {
  id: string;
  task_description: string;
  context: string;
  strategy: string;
  result: string;
  error: string | null;
  attempts: number;
  lesson: string | null;
  weight: number;
  created_at: string;
}

export interface PersistentTask {
  id: string;
  description: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  createdAt: string;
  completedAt?: string;
  result?: string;
  error?: string;
}

export interface MemoryStore {
  saveExperience(data: Omit<Experience, 'id' | 'createdAt'>): Experience;
  getExperience(id: string): Experience | undefined;
  findSimilar(description: string, limit?: number): Experience[];
  saveSignal(signal: LearningSignal): void;
  getStats(): { totalTasks: number; totalSignals: number };
  reinforceExperience(id: string, newWeight: number): void;
  close(): void;

  // Persistent task tracking for bus recovery
  savePersistentTask(task: Omit<PersistentTask, 'id'>): PersistentTask;
  getPersistentTask(id: string): PersistentTask | undefined;
  listPersistentTasks(): PersistentTask[];
  updatePersistentTask(id: string, updates: Partial<PersistentTask>): void;
  deletePersistentTask(id: string): void;

  // Expose raw db for advanced use (caching, metrics, etc.)
  readonly db: SqliteDatabase;

  // Task progress tracking for streaming dashboard
  saveTaskProgress(data: {
    taskId: string;
    description: string;
    status: 'pending' | 'running' | 'completed' | 'failed';
    percent: number;
    currentAgent?: string;
    message: string;
    outputSnippet?: string;
    updatedAt: string;
  }): void;
  getTaskProgress(taskId: string): {
    taskId: string;
    description: string;
    status: string;
    percent: number;
    currentAgent?: string;
    message: string;
    outputSnippet?: string;
    updatedAt: string;
  } | undefined;
  listTaskProgress(): Array<{
    taskId: string;
    description: string;
    status: string;
    percent: number;
    currentAgent?: string;
    message: string;
    outputSnippet?: string;
    updatedAt: string;
  }>;
}

export function createStore(dbPath: string): MemoryStore {
  const db = new Database(dbPath);
  db.pragma('journal_mode = WAL');

  db.exec(`
    CREATE TABLE IF NOT EXISTS experiences (
      id TEXT PRIMARY KEY,
      task_description TEXT NOT NULL,
      context TEXT NOT NULL DEFAULT '{}',
      strategy TEXT NOT NULL DEFAULT '[]',
      result TEXT NOT NULL,
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 1,
      lesson TEXT,
      weight REAL NOT NULL DEFAULT 1.0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS learning_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id TEXT NOT NULL,
      success INTEGER NOT NULL,
      attempts INTEGER NOT NULL,
      error TEXT,
      duration INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_experiences_task
      ON experiences(task_description);
    CREATE INDEX IF NOT EXISTS idx_experiences_weight
      ON experiences(weight DESC);

    CREATE TABLE IF NOT EXISTS persistent_tasks (
      id TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      completed_at TEXT,
      result TEXT,
      error TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_persistent_tasks_status
      ON persistent_tasks(status);

    CREATE TABLE IF NOT EXISTS task_cache (
      hash TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      result TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      hit_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE INDEX IF NOT EXISTS idx_task_cache_expires_at
      ON task_cache(expires_at);

    CREATE TABLE IF NOT EXISTS task_metrics (
      id TEXT PRIMARY KEY,
      task_id TEXT NOT NULL,
      llm_calls INTEGER NOT NULL DEFAULT 0,
      input_tokens INTEGER NOT NULL DEFAULT 0,
      output_tokens INTEGER NOT NULL DEFAULT 0,
      web_searches INTEGER NOT NULL DEFAULT 0,
      shell_commands INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      estimated_cost_usd REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_task_metrics_task_id
      ON task_metrics(task_id);
    CREATE INDEX IF NOT EXISTS idx_task_metrics_created_at
      ON task_metrics(created_at);

    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      events TEXT NOT NULL DEFAULT '[]',
      secret TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_webhooks_active
      ON webhooks(active);

    CREATE TABLE IF NOT EXISTS audit_log (
      id TEXT PRIMARY KEY,
      timestamp TEXT NOT NULL,
      action TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      actor TEXT NOT NULL DEFAULT 'system',
      details TEXT NOT NULL DEFAULT '{}',
      result TEXT NOT NULL DEFAULT 'success'
    );

    CREATE INDEX IF NOT EXISTS idx_audit_log_timestamp
      ON audit_log(timestamp);
    CREATE INDEX IF NOT EXISTS idx_audit_log_action
      ON audit_log(action);
    CREATE INDEX IF NOT EXISTS idx_audit_log_resource_id
      ON audit_log(resource_id);

    CREATE TABLE IF NOT EXISTS custom_agents (
      name TEXT PRIMARY KEY,
      tools TEXT NOT NULL DEFAULT '[]',
      handler_type TEXT NOT NULL DEFAULT 'builtin',
      handler_config TEXT NOT NULL DEFAULT '{}',
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_custom_agents_active
      ON custom_agents(active);

    CREATE TABLE IF NOT EXISTS task_dag (
      workflow_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      depends_on TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending',
      result TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (workflow_id, task_id)
    );

    CREATE INDEX IF NOT EXISTS idx_task_dag_workflow_id
      ON task_dag(workflow_id);

    CREATE TABLE IF NOT EXISTS task_progress (
      task_id TEXT PRIMARY KEY,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      percent INTEGER NOT NULL DEFAULT 0,
      current_agent TEXT,
      message TEXT NOT NULL,
      output_snippet TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_task_progress_status
      ON task_progress(status);
    CREATE INDEX IF NOT EXISTS idx_task_progress_updated_at
      ON task_progress(updated_at);
  `);

  const insertExp = db.prepare(`
    INSERT INTO experiences (id, task_description, context, strategy, result, error, attempts, lesson, weight, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const getExp = db.prepare('SELECT * FROM experiences WHERE id = ?');

  const searchExp = db.prepare(`
    SELECT *, 0 as rank FROM experiences
    WHERE task_description LIKE ?
    ORDER BY weight DESC, attempts ASC
    LIMIT ?
  `);

  const insertSignal = db.prepare(`
    INSERT INTO learning_signals (task_id, success, attempts, error, duration, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const getStatsStmt = db.prepare(`
    SELECT
      (SELECT COUNT(*) FROM experiences) as totalTasks,
      (SELECT COUNT(*) FROM learning_signals) as totalSignals
  `);

  const updateWeight = db.prepare('UPDATE experiences SET weight = ? WHERE id = ?');

  const insertPersistentTask = db.prepare(`
    INSERT INTO persistent_tasks (id, description, status, created_at, completed_at, result, error)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  const getPersistentTask = db.prepare('SELECT * FROM persistent_tasks WHERE id = ?');
  const listPersistentTasks = db.prepare('SELECT * FROM persistent_tasks ORDER BY created_at DESC');
  const updatePersistentTask = db.prepare(`
    UPDATE persistent_tasks SET status = ?, completed_at = ?, result = ?, error = ? WHERE id = ?
  `);
  const deletePersistentTask = db.prepare('DELETE FROM persistent_tasks WHERE id = ?');

  const upsertTaskProgress = db.prepare(`
    INSERT OR REPLACE INTO task_progress (task_id, description, status, percent, current_agent, message, output_snippet, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const getTaskProgress = db.prepare('SELECT * FROM task_progress WHERE task_id = ?');
  const listTaskProgress = db.prepare('SELECT * FROM task_progress ORDER BY updated_at DESC');
  const deleteTaskProgress = db.prepare('DELETE FROM task_progress WHERE task_id = ?');

  interface PersistentTaskRow {
    id: string;
    description: string;
    status: string;
    created_at: string;
    completed_at: string | null;
    result: string | null;
    error: string | null;
  }

  function rowToPersistentTask(row: PersistentTaskRow): PersistentTask {
    return {
      id: row.id,
      description: row.description,
      status: row.status as PersistentTask['status'],
      createdAt: row.created_at,
      completedAt: row.completed_at || undefined,
      result: row.result || undefined,
      error: row.error || undefined,
    };
  }

  function rowToExperience(row: ExperienceRow): Experience {
    return {
      id: row.id,
      taskDescription: row.task_description,
      context: JSON.parse(row.context),
      strategy: JSON.parse(row.strategy),
      result: row.result as TaskResult,
      error: row.error || undefined,
      attempts: row.attempts,
      lesson: row.lesson || undefined,
      weight: row.weight,
      createdAt: row.created_at,
    };
  }

  return {
    db,

    saveExperience(data) {
      const id = nanoid();
      const now = new Date().toISOString();
      insertExp.run(
        id, data.taskDescription, JSON.stringify(data.context),
        JSON.stringify(data.strategy), data.result, data.error || null,
        data.attempts, data.lesson || null, data.weight, now
      );
      return { ...data, id, createdAt: now };
    },

    getExperience(id) {
      const row = getExp.get(id) as ExperienceRow | undefined;
      return row ? rowToExperience(row) : undefined;
    },

    findSimilar(description, limit = 10) {
      const words = description.split(/\s+/).filter(Boolean);
      if (words.length === 0) {
        const rows = searchExp.all('%%', limit) as ExperienceRow[];
        return rows.map(rowToExperience);
      }
      const seen = new Set<string>();
      const results: Experience[] = [];
      for (const word of words) {
        const pattern = `%${word}%`;
        const rows = searchExp.all(pattern, limit) as ExperienceRow[];
        for (const exp of rows.map(rowToExperience)) {
          if (!seen.has(exp.id) && results.length < limit) {
            seen.add(exp.id);
            results.push(exp);
          }
        }
        if (results.length >= limit) break;
      }
      return results;
    },

    saveSignal(signal) {
      insertSignal.run(
        signal.taskId, signal.success ? 1 : 0,
        signal.attempts, signal.error || null,
        signal.duration, new Date().toISOString()
      );
    },

    getStats() {
      return getStatsStmt.get() as { totalTasks: number; totalSignals: number; };
    },

    reinforceExperience(id, newWeight) {
      const exp = getExp.get(id) as ExperienceRow | undefined;
      if (exp) {
        const avg = (exp.weight + newWeight) / 2;
        updateWeight.run(Math.min(avg, 1.0), id);
      }
    },

    savePersistentTask(data) {
      const id = nanoid();
      const now = new Date().toISOString();
      insertPersistentTask.run(
        id, data.description, data.status, now,
        data.completedAt || null, data.result || null, data.error || null
      );
      return { ...data, id, createdAt: now };
    },

    getPersistentTask(id) {
      const row = getPersistentTask.get(id) as PersistentTaskRow | undefined;
      return row ? rowToPersistentTask(row) : undefined;
    },

    listPersistentTasks() {
      const rows = listPersistentTasks.all() as PersistentTaskRow[];
      return rows.map(rowToPersistentTask);
    },

    updatePersistentTask(id, updates) {
      updatePersistentTask.run(
        updates.status || 'pending',
        updates.completedAt || null,
        updates.result || null,
        updates.error || null,
        id
      );
    },

    deletePersistentTask(id) {
      deletePersistentTask.run(id);
    },

    saveTaskProgress(data) {
      upsertTaskProgress.run(
        data.taskId,
        data.description,
        data.status,
        data.percent,
        data.currentAgent || null,
        data.message,
        data.outputSnippet || null,
        data.updatedAt
      );
    },

    getTaskProgress(taskId) {
      const row = getTaskProgress.get(taskId) as {
        task_id: string;
        description: string;
        status: string;
        percent: number;
        current_agent: string | null;
        message: string;
        output_snippet: string | null;
        updated_at: string;
      } | undefined;
      if (!row) return undefined;
      return {
        taskId: row.task_id,
        description: row.description,
        status: row.status,
        percent: row.percent,
        currentAgent: row.current_agent || undefined,
        message: row.message,
        outputSnippet: row.output_snippet || undefined,
        updatedAt: row.updated_at,
      };
    },

    listTaskProgress() {
      const rows = listTaskProgress.all() as Array<{
        task_id: string;
        description: string;
        status: string;
        percent: number;
        current_agent: string | null;
        message: string;
        output_snippet: string | null;
        updated_at: string;
      }>;
      return rows.map((row) => ({
        taskId: row.task_id,
        description: row.description,
        status: row.status,
        percent: row.percent,
        currentAgent: row.current_agent || undefined,
        message: row.message,
        outputSnippet: row.output_snippet || undefined,
        updatedAt: row.updated_at,
      }));
    },

    close() {
      db.close();
    },
  };
}
