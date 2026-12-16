/**
 * WebhookManager - Manages webhook registrations and delivery.
 *
 * Supports:
 *   - Register webhooks for task lifecycle events (complete, error, progress)
 *   - HMAC-SHA256 signed payloads for security
 *   - Retry logic with exponential backoff (1s, 2s, 4s)
 *   - Delivery history tracking
 */

import type { MemoryStore } from '../memory/store.js';
import crypto from 'crypto';

export interface WebhookRegistration {
  id: string;
  url: string;
  events: string[];
  secret: string | null;
  active: boolean;
  createdAt: string;
}

export interface WebhookDelivery {
  id: string;
  webhookId: string;
  event: string;
  taskId: string;
  status: 'pending' | 'delivered' | 'failed';
  attempt: number;
  responseCode?: number;
  responseBody?: string;
  error?: string;
  createdAt: string;
}

export interface WebhookEvent {
  event: 'task:complete' | 'task:failed' | 'task:progress';
  taskId: string;
  payload: Record<string, unknown>;
}

export class WebhookManager {
  private readonly store: MemoryStore;
  private readonly maxRetries = 3;
  private readonly retryDelays = [1000, 2000, 4000]; // 1s, 2s, 4s

  constructor(store: MemoryStore) {
    this.store = store;
    this.ensureTables();
  }

  private ensureTables(): void {
    const db = (this.store as any).db;
    if (!db) return;

    // webhooks table already created in store.ts schema
    db.exec(`
      CREATE TABLE IF NOT EXISTS webhook_deliveries (
        id TEXT PRIMARY KEY,
        webhook_id TEXT NOT NULL,
        event TEXT NOT NULL,
        task_id TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        attempt INTEGER NOT NULL DEFAULT 0,
        response_code INTEGER,
        response_body TEXT,
        error TEXT,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_webhook_id
        ON webhook_deliveries(webhook_id);
      CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_task_id
        ON webhook_deliveries(task_id);
      CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_status
        ON webhook_deliveries(status);
    `);
  }

  /**
   * Register a new webhook.
   */
  register(url: string, events: string[], secret?: string): WebhookRegistration {
    const db = (this.store as any).db;
    if (!db) throw new Error('Database not available');

    const id = require('nanoid').nanoid();
    const now = new Date().toISOString();

    const row = db.prepare(`
      INSERT INTO webhooks (id, url, events, secret, active, created_at)
      VALUES (?, ?, ?, ?, 1, ?)
    `).run(id, url, JSON.stringify(events), secret ?? null, now);

    return {
      id,
      url,
      events,
      secret: secret ?? null,
      active: true,
      createdAt: now,
    };
  }

  /**
   * List all webhooks.
   */
  list(): WebhookRegistration[] {
    const db = (this.store as any).db;
    if (!db) return [];

    const rows = db.prepare('SELECT * FROM webhooks ORDER BY created_at DESC').all() as Array<{
      id: string;
      url: string;
      events: string;
      secret: string | null;
      active: number;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      url: row.url,
      events: JSON.parse(row.events),
      secret: row.secret,
      active: row.active === 1,
      createdAt: row.created_at,
    }));
  }

  /**
   * Get a webhook by ID.
   */
  get(id: string): WebhookRegistration | undefined {
    const db = (this.store as any).db;
    if (!db) return undefined;

    const row = db.prepare('SELECT * FROM webhooks WHERE id = ?').get(id) as {
      id: string;
      url: string;
      events: string;
      secret: string | null;
      active: number;
      created_at: string;
    } | undefined;

    if (!row) return undefined;

    return {
      id: row.id,
      url: row.url,
      events: JSON.parse(row.events),
      secret: row.secret,
      active: row.active === 1,
      createdAt: row.created_at,
    };
  }

  /**
   * Update a webhook (activate/deactivate, change events/secret).
   */
  update(id: string, updates: { active?: boolean; events?: string[]; secret?: string }): boolean {
    const db = (this.store as any).db;
    if (!db) return false;

    const webhook = this.get(id);
    if (!webhook) return false;

    const active = updates.active ?? webhook.active;
    const events = updates.events ?? webhook.events;
    const secret = updates.secret ?? webhook.secret;

    try {
      const info = db.prepare(`
        UPDATE webhooks SET active = ?, events = ?, secret = ? WHERE id = ?
      `).run(active ? 1 : 0, JSON.stringify(events), secret ?? null, id);
      return info.changes > 0;
    } catch (err) {
      console.error(`Webhook update error: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Delete a webhook.
   */
  delete(id: string): boolean {
    const db = (this.store as any).db;
    if (!db) return false;

    try {
      const info = db.prepare('DELETE FROM webhooks WHERE id = ?').run(id);
      return info.changes > 0;
    } catch (err) {
      console.error(`Webhook delete error: ${(err as Error).message}`);
      return false;
    }
  }

  /**
   * Send an event to all matching webhooks.
   */
  async deliver(event: WebhookEvent): Promise<void> {
    const db = (this.store as any).db;
    if (!db) return;

    const webhooks = this.list();
    const matching = webhooks.filter(
      (wh) => wh.active && wh.events.includes(event.event)
    );

    for (const webhook of matching) {
      await this.deliverToWebhook(webhook, event);
    }
  }

  private async deliverToWebhook(webhook: WebhookRegistration, event: WebhookEvent): Promise<void> {
    const db = (this.store as any).db!;
    const deliveryId = require('nanoid').nanoid();
    const now = new Date().toISOString();

    const payload = {
      event: event.event,
      taskId: event.taskId,
      timestamp: now,
      ...event.payload,
    };

    const body = JSON.stringify(payload);
    const signature = webhook.secret
      ? crypto.createHmac('sha256', webhook.secret).update(body).digest('hex')
      : '';

    // Insert initial delivery record
    db.prepare(`
      INSERT INTO webhook_deliveries (id, webhook_id, event, task_id, status, attempt, created_at)
      VALUES (?, ?, ?, ?, 'pending', 0, ?)
    `).run(deliveryId, webhook.id, event.event, event.taskId, now);

    // Attempt delivery with retries
    let delivered = false;
    let lastError = '';
    let responseCode: number | undefined;
    let responseBody: string | undefined;

    for (let attempt = 1; attempt <= this.maxRetries; attempt++) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000); // 10s timeout

        const response = await fetch(webhook.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Hub-Signature-256': signature ? `sha256=${signature}` : '',
            'X-Mimir-Event': event.event,
            'X-Mimir-Task-Id': event.taskId,
          },
          body,
          signal: controller.signal,
        });

        clearTimeout(timeout);
        responseCode = response.status;
        responseBody = await response.text();

        if (response.ok) {
          delivered = true;
          break;
        } else {
          lastError = `HTTP ${response.status}`;
        }
      } catch (err) {
        lastError = (err as Error).message;
      }

      // Record attempt
      db.prepare(`
        UPDATE webhook_deliveries
        SET status = 'pending', attempt = ?, error = ?, response_code = ?, response_body = ?
        WHERE id = ?
      `).run(attempt, lastError, responseCode, responseBody, deliveryId);

      if (attempt < this.maxRetries && !delivered) {
        // Wait before retry
        await new Promise((resolve) => setTimeout(resolve, this.retryDelays[attempt - 1] ?? 4000));
      }
    }

    // Update final status
    db.prepare(`
      UPDATE webhook_deliveries
      SET status = ?, response_code = ?, response_body = ?, error = ?
      WHERE id = ?
    `).run(delivered ? 'delivered' : 'failed', responseCode, responseBody, delivered ? null : lastError, deliveryId);
  }

  /**
   * Get delivery history for a webhook.
   */
  getDeliveries(webhookId?: string, limit = 50): WebhookDelivery[] {
    const db = (this.store as any).db;
    if (!db) return [];

    let rows;
    if (webhookId) {
      rows = db.prepare(`
        SELECT * FROM webhook_deliveries
        WHERE webhook_id = ?
        ORDER BY created_at DESC
        LIMIT ?
      `).all(webhookId, limit) as Array<{
        id: string;
        webhook_id: string;
        event: string;
        task_id: string;
        status: string;
        attempt: number;
        response_code: number | null;
        response_body: string | null;
        error: string | null;
        created_at: string;
      }>;
    } else {
      rows = db.prepare(`
        SELECT * FROM webhook_deliveries
        ORDER BY created_at DESC
        LIMIT ?
      `).all(limit) as Array<{
        id: string;
        webhook_id: string;
        event: string;
        task_id: string;
        status: string;
        attempt: number;
        response_code: number | null;
        response_body: string | null;
        error: string | null;
        created_at: string;
      }>;
    }

    return rows.map((row) => ({
      id: row.id,
      webhookId: row.webhook_id,
      event: row.event,
      taskId: row.task_id,
      status: row.status as 'pending' | 'delivered' | 'failed',
      attempt: row.attempt,
      responseCode: row.response_code ?? undefined,
      responseBody: row.response_body ?? undefined,
      error: row.error ?? undefined,
      createdAt: row.created_at,
    }));
  }

  /**
   * Get delivery stats.
   */
  getDeliveryStats(): {
    total: number;
    delivered: number;
    failed: number;
    pending: number;
    successRate: number;
  } {
    const db = (this.store as any).db;
    if (!db) {
      return { total: 0, delivered: 0, failed: 0, pending: 0, successRate: 0 };
    }

    try {
      const row = db.prepare(`
        SELECT
          COUNT(*) as total,
          SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END) as delivered,
          SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed,
          SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending
        FROM webhook_deliveries
      `).get() as {
        total: number;
        delivered: number;
        failed: number;
        pending: number;
      };

      return {
        total: row.total,
        delivered: row.delivered,
        failed: row.failed,
        pending: row.pending,
        successRate: row.total > 0 ? (row.delivered / row.total) * 100 : 0,
      };
    } catch {
      return { total: 0, delivered: 0, failed: 0, pending: 0, successRate: 0 };
    }
  }
}
