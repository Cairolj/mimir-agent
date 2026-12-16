import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import { createStore } from '../src/memory/store.js';
import { EmbeddingService } from '../src/embedding/EmbeddingService.js';

describe('EmbeddingService', () => {
  let db: Database.Database;
  let store: ReturnType<typeof createStore>;
  let embedding: EmbeddingService;

  beforeEach(() => {
    db = new Database(':memory:');
    db.pragma('journal_mode = WAL');
    db.exec(`
      CREATE TABLE IF NOT EXISTS task_embeddings (
        task_id TEXT PRIMARY KEY,
        description TEXT NOT NULL,
        embedding TEXT NOT NULL,
        metadata TEXT NOT NULL DEFAULT '{}'
      );
    `);
    store = createStore(':memory:') as ReturnType<typeof createStore>;
    (store as any).db = db;
    embedding = new EmbeddingService(store);
    embedding.init();
  });

  afterEach(() => {
    db.close();
  });

  it('should add and retrieve embeddings', async () => {
    await embedding.add('task1', 'install express package', { status: 'success' });
    await embedding.add('task2', 'npm install react', { status: 'success' });
    await embedding.add('task3', 'deploy application to production', { status: 'success' });

    const stats = embedding.getStats();
    expect(stats.totalDocuments).toBe(3);
  });

  it('should find semantically similar tasks', async () => {
    await embedding.add('task1', 'install express package with npm', { status: 'success' });
    await embedding.add('task2', 'npm install react library', { status: 'success' });
    await embedding.add('task3', 'deploy docker container to kubernetes', { status: 'success' });

    const results = await embedding.search('npm install package', 3);
    expect(results.length).toBeGreaterThan(0);
    expect(results[0].similarity).toBeGreaterThan(0);
  });

  it('should return empty results for empty store', async () => {
    const results = await embedding.search('anything', 5);
    expect(results).toEqual([]);
  });

  it('should respect topK limit', async () => {
    await embedding.add('task1', 'install express', { status: 'success' });
    await embedding.add('task2', 'npm install react', { status: 'success' });
    await embedding.add('task3', 'deploy app', { status: 'success' });
    await embedding.add('task4', 'build project', { status: 'success' });

    const results = await embedding.search('install', 2);
    expect(results.length).toBeLessThanOrEqual(2);
  });

  it('should handle duplicate task IDs', async () => {
    await embedding.add('task1', 'first version', { status: 'success' });
    await embedding.add('task1', 'updated version', { status: 'failure' });

    const stats = embedding.getStats();
    expect(stats.totalDocuments).toBe(1);
  });

  it('should return similarity scores between 0 and 1', async () => {
    await embedding.add('task1', 'install express package', { status: 'success' });
    await embedding.add('task2', 'completely unrelated topic about cooking recipes', { status: 'success' });

    const results = await embedding.search('install express', 2);
    for (const result of results) {
      expect(result.similarity).toBeGreaterThanOrEqual(0);
      expect(result.similarity).toBeLessThanOrEqual(1);
    }
  });
});
