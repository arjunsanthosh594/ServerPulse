import { Router } from 'express';
import { asyncHandler } from '../middleware/errorHandler.js';

function normalizeUnitName(name) {
  const trimmed = String(name || '').trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.endsWith('.service') ? trimmed : `${trimmed}.service`;
}

function buildMeta(config, { agentConnected = true, upstreamMeta = null, latencyMs = null } = {}) {
  return {
    appVersion: config.appVersion,
    agentConnected,
    agentLatencyMs: latencyMs,
    collectedAt: upstreamMeta?.collectedAt ?? null,
    sampleAgeSec: upstreamMeta?.sampleAgeSec ?? null,
    refreshIntervalMs: config.refreshIntervalMs,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Build Node.js status/health payload (shared by GET /health and GET /api/status).
 */
export function createHealthRouteHandler({ config, agentClient }) {
  return asyncHandler(async (_req, res) => {
    const agent = await agentClient.checkHealth();

    res.status(200).json({
      success: true,
      data: {
        status: 'ok',
        appName: config.appName,
        appVersion: config.appVersion,
        uptimeSeconds: Math.round(process.uptime() * 100) / 100,
        refreshIntervalMs: config.refreshIntervalMs,
        agent,
      },
      meta: {
        appVersion: config.appVersion,
        agentConnected: agent.connected,
        agentLatencyMs: agent.latencyMs,
        timestamp: new Date().toISOString(),
      },
    });
  });
}

/**
 * Create Express router for all ServerPulse /api/* REST endpoints.
 */
export function createApiRouter({ config, agentClient, healthEngine }) {
  const router = Router();
  const requiredServiceSet = new Set(config.requiredServices.map(normalizeUnitName).filter(Boolean));

  router.get('/status', createHealthRouteHandler({ config, agentClient }));

  router.get(
    '/version',
    asyncHandler(async (_req, res) => {
      const agent = await agentClient.checkHealth();
      res.status(200).json({
        success: true,
        data: {
          appName: config.appName,
          appVersion: config.appVersion,
          nodeVersion: process.version,
          agentConnected: agent.connected,
          agentVersion: agent.version,
          psutilVersion: agent.psutilVersion,
        },
        meta: buildMeta(config, {
          agentConnected: agent.connected,
          latencyMs: agent.latencyMs,
        }),
      });
    })
  );

  const metricsOverviewHandler = asyncHandler(async (_req, res) => {
    const upstream = await agentClient.getMetrics();
    const evaluated = healthEngine.evaluate(upstream.data, upstream.meta);

    res.status(200).json({
      success: true,
      data: {
        ...upstream.data,
        disks: upstream.data.disk,
        health: evaluated.health,
        alerts: evaluated.alerts,
        thresholds: config.thresholds,
      },
      meta: buildMeta(config, {
        agentConnected: true,
        upstreamMeta: upstream.meta,
        latencyMs: upstream.latencyMs,
      }),
    });
  });

  router.get('/metrics', metricsOverviewHandler);
  router.get('/dashboard/overview', metricsOverviewHandler);

  router.get(
    '/performance',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getMetrics();
      const cachedHealth = healthEngine.getLastEvaluation();
      res.status(200).json({
        success: true,
        data: {
          cpu: upstream.data.cpu,
          memory: upstream.data.memory,
          disk: upstream.data.disk,
          disks: upstream.data.disk,
          network: upstream.data.network,
          health: cachedHealth?.health ?? null,
          alerts: cachedHealth?.alerts ?? null,
          thresholds: config.thresholds,
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/cpu',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getCpu();
      res.status(200).json({
        success: true,
        data: {
          ...upstream.data,
          thresholds: {
            cpu: config.thresholds.cpu,
            loadRatio: config.thresholds.loadRatio,
          },
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/memory',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getMemory();
      res.status(200).json({
        success: true,
        data: {
          ...upstream.data,
          thresholds: {
            ram: config.thresholds.ram,
            swap: config.thresholds.swap,
          },
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/disk',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getDisk();
      res.status(200).json({
        success: true,
        data: {
          ...upstream.data,
          thresholds: {
            disk: config.thresholds.disk,
          },
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/network',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getNetwork();
      res.status(200).json({
        success: true,
        data: upstream.data,
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/processes',
    asyncHandler(async (req, res) => {
      const upstream = await agentClient.getProcesses({
        search: req.query.search,
        sort: req.query.sort,
        order: req.query.order,
        limit: req.query.limit,
      });

      res.status(200).json({
        success: true,
        data: upstream.data,
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/services',
    asyncHandler(async (req, res) => {
      const upstream = await agentClient.getServices({
        status: req.query.status,
        search: req.query.search,
      });

      const enrichedServices = Array.isArray(upstream.data.services)
        ? upstream.data.services.map((svc) => ({
            ...svc,
            required: requiredServiceSet.has(normalizeUnitName(svc.unit || svc.name)),
          }))
        : [];

      res.status(200).json({
        success: true,
        data: {
          ...upstream.data,
          services: enrichedServices,
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/system',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getSystem();
      res.status(200).json({
        success: true,
        data: {
          ...upstream.data,
          application: {
            name: config.appName,
            version: config.appVersion,
            nodeVersion: process.version,
            refreshIntervalMs: config.refreshIntervalMs,
          },
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  router.get(
    '/alerts',
    asyncHandler(async (_req, res) => {
      const upstream = await agentClient.getMetrics();
      const evaluated = healthEngine.evaluate(upstream.data, upstream.meta);

      res.status(200).json({
        success: true,
        data: {
          health: evaluated.health,
          alerts: evaluated.alerts,
          alertHistory: evaluated.alertHistory,
          counts: evaluated.counts,
          thresholds: config.thresholds,
          sustainedBreachCount: config.sustainedBreachCount,
          staleMetricSec: config.staleMetricSec,
          requiredServices: config.requiredServices,
          persistenceNotice:
            'Version 1.0 stores alert history in memory only; history is reset when the backend restarts.',
        },
        meta: buildMeta(config, {
          agentConnected: true,
          upstreamMeta: upstream.meta,
          latencyMs: upstream.latencyMs,
        }),
      });
    })
  );

  return router;
}
