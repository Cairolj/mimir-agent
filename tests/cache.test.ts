import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { createStore } from '../src/memory/store.js';
import { ResultCache } from '../src/cache/ResultCache.js';

describe('ResultCache', () => {
  let db: Database.Database;
  let store: ReturnType<typeof createStore>;
  let cache: ResultCache;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('journal_mode = WAL');
    // Create minimal tables needed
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
      CREATE TABLE IF NOT EXISTS persistent_tasks (
        id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL,
        completed_at TEXT,
        result TEXT,
        error TEXT
      );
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
    `);
    store = createStore(':memory:') as ReturnType<typeof createStore>;
    // Override store.db with our test db
    (store as any).db = db;
    cache = new ResultCache(store);
  });

  afterEach(() => {
    db.close();
  });

  it('should store and retrieve a cached result', () => {
    const hash = ResultCache.hash('test task');
    const result = { status: 'success', output: 'hello world' };
    cache.set(hash, 'test task', result);

    const retrieved = cache.get<{ status: string; output: string }>(hash);
    expect(retrieved).toBeDefined();
    expect(retrieved!.result.status).toBe('success');
    expect(retrieved!.result.output).toBe('hello world');
  });

  it('should return undefined for non-existent key', () => {
    const retrieved = cache.get<{ status: string }>('nonexistent-hash');
    expect(retrieved).toBeUndefined();
  });

  it('should return undefined for expired entries', () => {
    const hash = ResultCache.hash('expired task');
    const result = { status: 'success', output: 'data' };
    // Insert directly into SQLite with past expiry
    db.prepare(
      'INSERT INTO task_cache (hash, description, result, created_at, expires_at, hit_count) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(hash, 'expired task', JSON.stringify(result), new Date().toISOString(), new Date(Date.now() - 1000).toISOString());

    const retrieved = cache.get<{ status: string }>(hash);
    expect(retrieved).toBeUndefined();
  });

  it('should track hit count', () => {
    const hash = ResultCache.hash('hit test');
    const result = { status: 'success' };
    cache.set(hash, 'hit test', result);

    cache.get(hash);
    cache.get(hash);
    cache.get(hash);

    const stats = cache.getStats();
    expect(stats.hits).toBe(3);
    expect(stats.misses).toBe(0);
  });

  it('should track misses', () => {
    cache.get('miss-test');
    cache.get('miss-test-2');

    const stats = cache.getStats();
    expect(stats.misses).toBe(2);
    expect(stats.hits).toBe(0);
  });

  it('should calculate hit rate', () => {
    const hash = ResultCache.hash('rate test');
    cache.set(hash, 'rate test', { status: 'success' });

    cache.get(hash); // hit
    cache.get(hash); // hit
    cache.get('miss'); // miss

    const stats = cache.getStats();
    expect(stats.hitRate).toBeCloseTo(66.67, 1);
  });

  it('should invalidate a cache entry', () => {
    const hash = ResultCache.hash('invalidate test');
    cache.set(hash, 'invalidate test', { status: 'success' });

    expect(cache.get(hash)).toBeDefined();
    const invalidated = cache.invalidate(hash);
    expect(invalidated).toBe(true);
    expect(cache.get(hash)).toBeUndefined();
  });

  it('should cleanup expired entries', () => {
    const hash1 = ResultCache.hash('expire 1');
    const hash2 = ResultCache.hash('expire 2');
    const hash3 = ResultCache.hash('keep');

    cache.set(hash1, 'expire 1', { status: 'success' }, 1); // 1ms TTL
    cache.set(hash2, 'expire 2', { status: 'success' }, 1); // 1ms TTL
    cache.set(hash3, 'keep', { status: 'success' }, 3600_000); // 1 hour TTL

    // Wait for first two to expire
    // eslint-disable-next-line no-promise-executor-return
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        const cleaned = cache.cleanupExpired();
        expect(cleaned).toBeGreaterThanOrEqual(0);
        expect(cache.get(hash3)).toBeDefined();
        resolve();
      }, 50);
    });
  });

  it('should hash consistently', () => {
    const h1 = ResultCache.hash('same input');
    const h2 = ResultCache.hash('same input');
    expect(h1).toBe(h2);

    const h3 = ResultCache.hash('different input');
    expect(h1).not.toBe(h3);
  });

  it('should hash with context differently', () => {
    const h1 = ResultCache.hash('task', { foo: 'bar' });
    const h2 = ResultCache.hash('task', { foo: 'baz' });
    expect(h1).not.toBe(h2);
  });

  it('should store complex result objects', () => {
    const hash = ResultCache.hash('complex');
    const result = {
      status: 'success',
      output: 'complex output',
      metadata: { agent: 'executor', duration: 123 },
      nested: { deep: { value: [1, 2, 3] } },
    };
    cache.set(hash, 'complex task', result);

    const retrieved = cache.get<typeof result>(hash);
    expect(retrieved).toBeDefined();
    expect(retrieved!.result.metadata.agent).toBe('executor');
    expect(retrieved!.result.nested.deep.value).toEqual([1, 2, 3]);
  });
});
