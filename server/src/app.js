import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import helmet from 'helmet';

import {
  createApiNotFoundHandler,
  createErrorHandler,
} from './middleware/errorHandler.js';
import { createApiRouter, createHealthRouteHandler } from './routes/api.js';
import { createAgentClient } from './services/agentClient.js';
import { createHealthEngine } from './services/healthEngine.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..', '..', 'frontend');
const NODE_MODULES_DIR = path.resolve(__dirname, '..', 'node_modules');
const CHART_JS_BUNDLE = path.join(NODE_MODULES_DIR, 'chart.js', 'dist', 'chart.umd.min.js');
const LUCIDE_BUNDLE = path.join(NODE_MODULES_DIR, 'lucide', 'dist', 'umd', 'lucide.min.js');

/**
 * Create and configure the Express application.
 */
export function createApp({
  config,
  agentClient: injectedAgentClient,
  healthEngine: injectedHealthEngine,
} = {}) {
  const app = express();
  const agentClient =
    injectedAgentClient ??
    createAgentClient({
      monitorApiUrl: config.monitorApiUrl,
      agentTimeoutMs: config.agentTimeoutMs,
    });

  const healthEngine =
    injectedHealthEngine ??
    createHealthEngine({
      thresholds: config.thresholds,
      requiredServices: config.requiredServices,
      sustainedBreachCount: config.sustainedBreachCount,
      staleMetricSec: config.staleMetricSec,
    });

  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
        },
      },
    })
  );
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', createHealthRouteHandler({ config, agentClient }));

  app.use('/api', createApiRouter({ config, agentClient, healthEngine }));
  app.use('/api', createApiNotFoundHandler(config.appVersion));

  app.get('/vendor/chart.umd.min.js', (_req, res) => {
    res.sendFile(CHART_JS_BUNDLE);
  });

  app.get('/vendor/lucide.min.js', (_req, res) => {
    res.sendFile(LUCIDE_BUNDLE);
  });

  app.use(express.static(FRONTEND_DIR));

  app.get('*', (_req, res) => {
    res.sendFile(path.join(FRONTEND_DIR, 'index.html'));
  });

  app.use(createErrorHandler(config.appVersion));

  return app;
}
