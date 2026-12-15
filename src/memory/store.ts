import Database from 'better-sqlite3';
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

    close() {
      db.close();
    },
  };
}
