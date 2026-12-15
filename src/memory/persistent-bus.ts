import { MessageBus, type Message } from '../agents/bus.js';
import type { MemoryStore, PersistentTask } from './store.js';

/**
 * PersistentBus wraps MessageBus and persists task lifecycle events to SQLite.
 * This allows the supervisor to recover task state after a server restart.
 *
 * It intercepts task:new, task:complete, and task:failed messages to persist
 * and restore task state.
 */
export class PersistentBus extends MessageBus {
  private store: MemoryStore;
  private pendingTasks = new Map<string, PersistentTask>();

  constructor(store: MemoryStore) {
    super();
    this.store = store;

    // Load any previously pending tasks from SQLite
    for (const task of this.store.listPersistentTasks()) {
      if (task.status === 'pending' || task.status === 'running') {
        this.pendingTasks.set(task.id, task);
      }
    }
  }

  /**
   * Publish a message, persisting task lifecycle events to SQLite.
   */
  publish(channel: string, sender: string, payload: Record<string, unknown>): void {
    // Persist task:new
    if (channel === 'task:new') {
      const { taskId, description } = payload as { taskId: string; description: string };
      this.store.savePersistentTask({
        description,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
      this.pendingTasks.set(taskId, {
        id: taskId,
        description,
        status: 'pending',
        createdAt: new Date().toISOString(),
      });
    }

    // Persist task:complete / task:failed
    if (channel === 'task:complete' || channel === 'task:failed') {
      const { taskId, error } = payload as { taskId: string; error?: string };
      const existing = this.pendingTasks.get(taskId);
      if (existing) {
        this.store.updatePersistentTask(taskId, {
          status: channel === 'task:complete' ? 'completed' : 'failed',
          completedAt: new Date().toISOString(),
          error: channel === 'task:failed' ? error : undefined,
        });
        this.pendingTasks.delete(taskId);
      }
    }

    super.publish(channel, sender, payload);
  }

  /**
   * Get all tasks that were pending when the server last stopped (for recovery).
   */
  getPendingTasks(): PersistentTask[] {
    return Array.from(this.pendingTasks.values());
  }

  /**
   * Mark a task as recovered (remove from pending set after supervisor picks it up).
   */
  markRecovered(taskId: string): void {
    this.pendingTasks.delete(taskId);
    this.store.deletePersistentTask(taskId);
  }
}
