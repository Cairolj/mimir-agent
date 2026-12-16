import express from 'express';
import { createStore } from '../memory/store.js';
import { MetricsCollector } from '../metrics/MetricsCollector.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const port = parseInt(process.env.MIMIR_DASHBOARD_PORT ?? '3000', 10);
const dbPath = process.env.MIMIR_DB_PATH ?? `${process.env.HOME ?? process.env.USERPROFILE ?? '.'}/.mimir/experience.db`;

const store = createStore(dbPath);
const metrics = new MetricsCollector(store);

app.use(express.json());
app.use(express.static(path.join(__dirname)));

app.get('/api/tasks', (_req, res) => {
  try {
    const tasks = store.listPersistentTasks();
    res.json(tasks);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/agents', (_req, res) => {
  res.json([
    { type: 'planner', tools: ['decompose_task', 'resolve_deps', 'estimate_effort'] },
    { type: 'executor', tools: ['git_clone', 'write_file', 'exec_cmd', 'read_file'] },
    { type: 'investigator', tools: ['web_search', 'fetch_url', 'scrape'] },
    { type: 'validator', tools: ['run_tests', 'lint_code', 'check_types'] },
    { type: 'critic', tools: ['review_output', 'check_consistency', 'suggest_improvements'] },
  ]);
});

app.get('/api/stats', (_req, res) => {
  try {
    const memoryStats = store.getStats();
    const costStats = metrics.getAggregateStats();
    res.json({
      ...memoryStats,
      ...costStats,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/task-progress/:taskId', (_req, res) => {
  try {
    const progress = store.getTaskProgress(_req.params.taskId);
    if (!progress) {
      res.status(404).json({ error: 'Task progress not found' });
      return;
    }
    res.json(progress);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/task-progress', (_req, res) => {
  try {
    const progress = store.listTaskProgress();
    res.json({ count: progress.length, tasks: progress });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

export function startDashboard(): void {
  app.listen(port, () => {
    console.error(`Mimir dashboard listening on http://localhost:${port}`);
  });
}

// Auto-start if run directly
if (import.meta.url === `file://${process.argv[1]}`) {
  startDashboard();
}
