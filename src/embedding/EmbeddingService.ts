/**
 * EmbeddingService - TF-IDF based vector search for semantic task matching.
 *
 * Provides lightweight semantic search without external dependencies.
 * Uses TF-IDF vectorization + cosine similarity for matching.
 *
 * Future: Can be extended to use Ollama embeddings (384-dim vectors).
 */

import type { MemoryStore } from '../memory/store.js';

interface TFIDFVector {
  [term: string]: number;
}

interface Document {
  id: string;
  text: string;
  vector: TFIDFVector;
  norm: number;
}

export interface EmbeddingResult {
  taskId: string;
  description: string;
  similarity: number;
  metadata: Record<string, unknown>;
}

export class EmbeddingService {
  private readonly store: MemoryStore;
  private documents = new Map<string, Document>();
  private idf = new Map<string, number>();
  private totalDocs = 0;
  private initialized = false;

  constructor(store: MemoryStore) {
    this.store = store;
  }

  /**
   * Initialize by loading existing embeddings from SQLite.
   */
  init(): void {
    const db = (this.store as any).db;
    if (!db) return;

    try {
      // Load existing embeddings if table exists
      const rows = db.prepare(
        'SELECT * FROM task_embeddings'
      ).all() as Array<{
        task_id: string;
        description: string;
        embedding: string;
        metadata: string;
      }>;

      for (const row of rows) {
        try {
          const vector: TFIDFVector = JSON.parse(row.embedding);
          const metadata = JSON.parse(row.metadata);
          const norm = this.computeNorm(vector);
          this.documents.set(row.task_id, {
            id: row.task_id,
            text: row.description,
            vector,
            norm,
          });
        } catch {
          // Skip corrupted entries
        }
      }
      this.totalDocs = this.documents.size;
      this.initialized = true;
    } catch {
      // Table may not exist yet - will be created on first use
    }
  }

  /**
   * Add/update a document embedding.
   */
  async add(taskId: string, description: string, metadata: Record<string, unknown> = {}): Promise<void> {
    const db = (this.store as any).db;
    if (!db) return;

    const vector = this.computeTFIDF(description);
    const norm = this.computeNorm(vector);

    // Recompute IDF for all terms (simplified - recompute when doc count changes significantly)
    this.updateIDF(description);

    this.documents.set(taskId, {
      id: taskId,
      text: description,
      vector,
      norm,
    });
    this.totalDocs = this.documents.size;

    // Persist to SQLite
    try {
      const exists = db.prepare(
        'SELECT 1 FROM task_embeddings WHERE task_id = ?'
      ).get(taskId);

      if (exists) {
        db.prepare(`
          UPDATE task_embeddings SET description = ?, embedding = ?, metadata = ?
          WHERE task_id = ?
        `).run(description, JSON.stringify(vector), JSON.stringify(metadata), taskId);
      } else {
        db.prepare(`
          INSERT INTO task_embeddings (task_id, description, embedding, metadata)
          VALUES (?, ?, ?, ?)
        `).run(taskId, description, JSON.stringify(vector), JSON.stringify(metadata));
      }
    } catch (err) {
      console.error(`Embedding persist error: ${(err as Error).message}`);
    }
  }

  /**
   * Search for semantically similar tasks.
   */
  async search(query: string, topK: number = 5): Promise<EmbeddingResult[]> {
    if (!this.initialized) this.init();

    const queryVector = this.computeTFIDF(query);
    const queryNorm = this.computeNorm(queryVector);

    if (queryNorm === 0 || this.documents.size === 0) return [];

    const results: Array<{ taskId: string; description: string; similarity: number; metadata: Record<string, unknown> }> = [];

    for (const [taskId, doc] of this.documents) {
      const similarity = this.cosineSimilarity(queryVector, queryNorm, doc.vector, doc.norm);
      if (similarity > 0) {
        results.push({
          taskId,
          description: doc.text,
          similarity,
          metadata: {},
        });
      }
    }

    // Sort by similarity descending
    results.sort((a, b) => b.similarity - a.similarity);

    return results.slice(0, topK).map((r) => ({
      taskId: r.taskId,
      description: r.description,
      similarity: r.similarity,
      metadata: r.metadata,
    }));
  }

  /**
   * Compute TF-IDF vector for text.
   */
  private computeTFIDF(text: string): TFIDFVector {
    const words = this.tokenize(text);
    const tf: TFIDFVector = {};

    // Term frequency
    for (const word of words) {
      tf[word] = (tf[word] ?? 0) + 1;
    }

    // Normalize TF by document length
    const docLength = words.length;
    for (const word of Object.keys(tf)) {
      tf[word] = tf[word] / docLength;
    }

    // Apply IDF
    const vector: TFIDFVector = {};
    for (const [word, tfVal] of Object.entries(tf)) {
      const idf = this.idf.get(word) ?? 1;
      vector[word] = tfVal * idf;
    }

    return vector;
  }

  /**
   * Tokenize text into words.
   */
  private tokenize(text: string): string[] {
    return text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 0)
      .filter((w) => !this.isStopWord(w));
  }

  /**
   * Check if word is a stop word.
   */
  private isStopWord(word: string): boolean {
    const stopWords = new Set([
      'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for',
      'of', 'with', 'by', 'from', 'as', 'is', 'are', 'was', 'were', 'be',
      'been', 'being', 'have', 'has', 'had', 'do', 'does', 'did', 'will',
      'would', 'could', 'should', 'may', 'might', 'must', 'shall', 'can',
      'this', 'that', 'these', 'those', 'i', 'you', 'he', 'she', 'it', 'we',
      'they', 'me', 'him', 'her', 'us', 'them', 'my', 'your', 'his', 'its',
      'our', 'their', 'what', 'which', 'who', 'whom', 'where', 'when', 'why',
      'how', 'all', 'each', 'every', 'both', 'either', 'neither', 'some',
      'any', 'none', 'no', 'not', 'only', 'own', 'same', 'so', 'than', 'too',
      'very', 'just', 'now', 'then', 'here', 'there', 'install', 'run',
      'execute', 'task', 'step', 'command', 'please', 'help'
    ]);
    return stopWords.has(word);
  }

  /**
   * Update IDF values based on document collection.
   */
  private updateIDF(text: string): void {
    const words = new Set(this.tokenize(text));
    const totalDocs = this.totalDocs + 1; // Include this new doc

    for (const word of words) {
      // Count docs containing this word
      let docCount = 0;
      for (const doc of this.documents.values()) {
        if (this.tokenize(doc.text).includes(word)) {
          docCount++;
        }
      }
      // IDF = log(totalDocs / docCount)
      const idfVal = Math.log(totalDocs / Math.max(docCount, 1));
      this.idf.set(word, idfVal);
    }
  }

  /**
   * Compute vector norm.
   */
  private computeNorm(vector: TFIDFVector): number {
    let sum = 0;
    for (const val of Object.values(vector)) {
      sum += val * val;
    }
    return Math.sqrt(sum);
  }

  /**
   * Cosine similarity between two vectors.
   */
  private cosineSimilarity(
    v1: TFIDFVector, n1: number,
    v2: TFIDFVector, n2: number
  ): number {
    if (n1 === 0 || n2 === 0) return 0;

    let dotProduct = 0;
    for (const [term, val1] of Object.entries(v1)) {
      const val2 = v2[term];
      if (val2 !== undefined) {
        dotProduct += val1 * val2;
      }
    }

    return dotProduct / (n1 * n2);
  }

  /**
   * Get statistics.
   */
  getStats(): {
    totalDocuments: number;
    totalTerms: number;
    avgVectorSize: number;
  } {
    let totalTerms = 0;
    for (const doc of this.documents.values()) {
      totalTerms += Object.keys(doc.vector).length;
    }

    return {
      totalDocuments: this.documents.size,
      totalTerms: this.idf.size,
      avgVectorSize: this.documents.size > 0 ? totalTerms / this.documents.size : 0,
    };
  }
}
