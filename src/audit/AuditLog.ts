/**
 * AuditLog - Immutable audit log for compliance, debugging, and task tracing.
 *
 * Logs all system actions to SQLite `audit_log` table.
 * Log entries are immutable - never updated or deleted, only appended.
 *
 * Supported actions:
 *   - task_created, task_completed, task_failed
 *   - agent_spawned, agent_failed
 *   - webhook_registered, webhook_delivered
 *   - cache_hit, cache_miss
 *   - rate_limit_exceeded
 */

import type { MemoryStore } from '../memory/store.js';
import { nanoid } from 'nanoid';

export interface AuditEntry {
  id: string;
  timestamp: string;
  action: string;
  resourceId: string;
  actor: string;
  details: Record<string, unknown>;
  result: 'success' | 'failure';
}

export interface AuditFilter {
  action?: string;
  resourceId?: string;
  actor?: string;
  result?: 'success' | 'failure';
  dateFrom?: string;
  dateTo?: string;
  limit?: number;
  offset?: number;
}

export class AuditLog {
  private readonly store: MemoryStore;

  constructor(store: MemoryStore) {
    this.store = store;
    this.ensureTables();
  }

  private ensureTables(): void {
    const db = (this.store as any).db;
    if (!db) return;

    // audit_log table already created in store.ts schema
  }

  /**
   * Log an action. Immutable - entries are never modified.
   */
  log(entry: {
    action: string;
    resourceId: string;
    actor?: string;
    details?: Record<string, unknown>;
    result?: 'success' | 'failure';
  }): AuditEntry {
    const db = (this.store as any).db;
    if (!db) throw new Error('Database not available');

    const id = nanoid();
    const now = new Date().toISOString();

    const auditEntry: AuditEntry = {
      id,
      timestamp: now,
      action: entry.action,
      resourceId: entry.resourceId,
      actor: entry.actor ?? 'system',
      details: entry.details ?? {},
      result: entry.result ?? 'success',
    };

    try {
      db.prepare(`
        INSERT INTO audit_log (id, timestamp, action, resource_id, actor, details, result)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        now,
        entry.action,
        entry.resourceId,
        entry.actor ?? 'system',
        JSON.stringify(entry.details ?? {}),
        entry.result ?? 'success'
      );
    } catch (err) {
      console.error(`Audit log error: ${(err as Error).message}`);
    }

    return auditEntry;
  }

  /**
   * Query audit log with filters.
   */
  query(filter: AuditFilter): AuditEntry[] {
    const db = (this.store as any).db;
    if (!db) return [];

    let sql = 'SELECT * FROM audit_log WHERE 1=1';
    const params: unknown[] = [];

    if (filter.action) {
      sql += ' AND action = ?';
      params.push(filter.action);
    }
    if (filter.resourceId) {
      sql += ' AND resource_id = ?';
      params.push(filter.resourceId);
    }
    if (filter.actor) {
      sql += ' AND actor = ?';
      params.push(filter.actor);
    }
    if (filter.result) {
      sql += ' AND result = ?';
      params.push(filter.result);
    }
    if (filter.dateFrom) {
      sql += ' AND timestamp >= ?';
      params.push(filter.dateFrom);
    }
    if (filter.dateTo) {
      sql += ' AND timestamp <= ?';
      params.push(filter.dateTo);
    }

    sql += ' ORDER BY timestamp DESC';

    if (filter.limit) {
      sql += ' LIMIT ?';
      params.push(filter.limit);
    }
    if (filter.offset) {
      sql += ' OFFSET ?';
      params.push(filter.offset);
    }

    try {
      const rows = db.prepare(sql).all(params) as Array<{
        id: string;
        timestamp: string;
        action: string;
        resource_id: string;
        actor: string;
        details: string;
        result: string;
      }>;

      return rows.map((row) => ({
        id: row.id,
        timestamp: row.timestamp,
        action: row.action,
        resourceId: row.resource_id,
        actor: row.actor,
        details: JSON.parse(row.details),
        result: row.result as 'success' | 'failure',
      }));
    } catch (err) {
      console.error(`Audit query error: ${(err as Error).message}`);
      return [];
    }
  }

  /**
   * Get audit log statistics.
   */
  getStats(): {
    total: number;
    byAction: Record<string, number>;
    byResult: Record<'success' | 'failure', number>;
    byActor: Record<string, number>;
    recentErrors: AuditEntry[];
  } {
    const db = (this.store as any).db;
    if (!db) {
      return { total: 0, byAction: {}, byResult: { success: 0, failure: 0 }, byActor: {}, recentErrors: [] };
    }

    try {
      const totalRow = db.prepare('SELECT COUNT(*) as total FROM audit_log').get() as { total: number };
      const byActionRows = db.prepare(`
        SELECT action, COUNT(*) as count FROM audit_log GROUP BY action
      `).all() as Array<{ action: string; count: number }>;
      const byResultRow = db.prepare(`
        SELECT result, COUNT(*) as count FROM audit_log GROUP BY result
      `).all() as Array<{ result: string; count: number }>;
      const byActorRows = db.prepare(`
        SELECT actor, COUNT(*) as count FROM audit_log GROUP BY actor
      `).all() as Array<{ actor: string; count: number }>;
      const recentErrors = this.query({ result: 'failure', limit: 10 });

      const byAction: Record<string, number> = {};
      for (const row of byActionRows) {
        byAction[row.action] = row.count;
      }

      const byResult: Record<'success' | 'failure', number> = { success: 0, failure: 0 };
      for (const row of byResultRow) {
        if (row.result === 'success') byResult.success = row.count;
        if (row.result === 'failure') byResult.failure = row.count;
      }

      const byActor: Record<string, number> = {};
      for (const row of byActorRows) {
        byActor[row.actor] = row.count;
      }

      return {
        total: totalRow.total,
        byAction,
        byResult,
        byActor,
        recentErrors,
      };
    } catch (err) {
      console.error(`Audit stats error: ${(err as Error).message}`);
      return { total: 0, byAction: {}, byResult: { success: 0, failure: 0 }, byActor: {}, recentErrors: [] };
    }
  }

  /**
   * Export audit log as CSV.
   */
  exportCSV(filter?: AuditFilter): string {
    const entries = this.query(filter ?? {});
    const lines = [
      'id,timestamp,action,resource_id,actor,result,details',
    ];

    for (const entry of entries) {
      const details = JSON.stringify(entry.details).replace(/"/g, '""');
      lines.push(
        `"${entry.id}","${entry.timestamp}","${entry.action}","${entry.resourceId}","${entry.actor}","${entry.result}","${details}"`
      );
    }

    return lines.join('\n');
  }

  /**
   * Export audit log as JSON.
   */
  exportJSON(filter?: AuditFilter): string {
    const entries = this.query(filter ?? {});
    return JSON.stringify(entries, null, 2);
  }
}
