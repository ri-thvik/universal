import 'reflect-metadata';
import express, { type Request, type Response } from 'express';
import { createWorker } from './worker';
import { handleError } from './routes/error';
import { analyzeRoute } from './routes/analyze';
import { downloadsRoute } from './routes/downloads';
import { healthRoute } from './routes/health';
import { config } from './config';
import { createLogger } from './services/logger';

const app = express();
app.use(express.json({ limit: '50mb' }));

// Request body size limit
app.use((req, res, next) => {
  if (req.headers['content-length'] && Number(req.headers['content-length']) > 10 * 1024 * 1024) {
    return res.status(400).json({ error: { code: 'SIZE_LIMIT', message: 'Request body too large' } });
  }
  next();
});

// Health check
app.get('/health', healthRoute);

// Worker analyze endpoint
app.post('/worker/analyze', analyzeRoute);

// Worker downloads management
app.get('/worker/downloads', downloadsRoute);
app.get('/worker/downloads/:taskId', downloadsRoute);
app.post('/worker/downloads', downloadsRoute);
app.post('/worker/downloads/:taskId/cancel', downloadsRoute);
app.post('/worker/downloads/:taskId/retry', downloadsRoute);

// SSE progress endpoint
app.get('/worker/progress', (req, res) => {
  res.setHeader('Content-Type: text/event-stream');
  res.setHeader('Cache-Control: no-cache');
  res.setHeader('Connection: keep-alive');

  const worker = req.app.locals.worker;
  if (!worker) {
    return res.status(503).json({ error: { code: 'ENGINE_UNAVAILABLE', message: 'Worker not running' } });
  }

  // Send initial state
  res.write(`data: ${JSON.stringify({ type: 'init', tasks: worker.getTaskSummary() })}\n\n`);

  // Subscribe to progress updates
  const unsub = worker.subscribeProgress((progress: any) => {
    res.write(`data: ${JSON.stringify(progress)}\n\n`);
  });

  // Clean up when client disconnects
  req.on('close', () => {
    unsub();
  });
});

// Root health
app.get('/', (_req, res) => {
  res.json({ status: 'ok', service: 'umd-worker' });
});

// Global error handler
app.use(handleError);

const PORT = process.env.PORT ?? 8080;

app.listen(PORT, () => {
  const logger = createLogger();
  logger.info(`Worker listening on port ${PORT}`);
  logger.info(`Worker environment: ${process.env.NODE_ENV ?? 'development'}`);

  // Initialize the worker
  createWorker()
    .then((w) => {
      req.app.locals.worker = w;
      logger.info(`Worker initialized: ${w.getStatus()}`);
    })
    .catch((err) => {
      logger.error(`Worker initialization failed: ${err.message}`);
      process.exit(1);
    });
});

export { app };