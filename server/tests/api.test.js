import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig } from '../src/config/env.js';
import { createAgentClient } from '../src/services/agentClient.js';
import { createApp } from '../src/app.js';

async function startTestServer(app) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  return {
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function createMockedAgentFetch() {
  const meta = {
    agentVersion: '1.0.0',
    sampleIntervalSec: 2.0,
    collectedAt: '2026-12-17T05:00:00+00:00',
    sampleAgeSec: 1.2,
  };

  const fixtures = {
    '/health': {
      status: 'ok',
      service: 'serverpulse-agent',
      agentVersion: '1.0.0',
      psutilVersion: '7.2.2',
      sampleIntervalSec: 2.0,
      sampleReady: true,
      sampleAgeSec: 1.2,
    },
    '/cpu': {
      success: true,
      data: {
        available: true,
        totalPercent: 22.5,
        perCorePercent: [20, 25],
        cores: { physical: 2, logical: 2 },
        freqMhz: { available: true, current: 2600 },
        loadAvg: { available: true, oneMin: 0.4, fiveMin: 0.35, fifteenMin: 0.3 },
      },
      meta,
    },
    '/memory': {
      success: true,
      data: {
        available: true,
        virtual: { available: true, totalBytes: 8e9, usedBytes: 3e9, availableBytes: 5e9, percent: 37.5 },
        swap: { available: true, totalBytes: 2e9, usedBytes: 1e8, freeBytes: 1.9e9, percent: 5.0 },
      },
      meta,
    },
    '/disk': {
      success: true,
      data: {
        available: true,
        primary: { mountpoint: '/', totalBytes: 100e9, usedBytes: 40e9, availableBytes: 60e9, percent: 40.0 },
        totals: { peakPercent: 40.0 },
        partitions: [{ mountpoint: '/', device: '/dev/nvme0n1p1', fstype: 'ext4', totalBytes: 100e9, usedBytes: 40e9, availableBytes: 60e9, percent: 40.0 }],
        io: { available: true, readCount: 100, writeCount: 50, readBytes: 4096, writeBytes: 2048, readBytesPerSec: 100, writeBytesPerSec: 50 },
      },
      meta,
    },
    '/network': {
      success: true,
      data: {
        available: true,
        primaryInterface: 'eth0',
        totals: { available: true, bytesSent: 50000, bytesRecv: 120000 },
        rates: { available: true, uploadBytesPerSec: 1200, downloadBytesPerSec: 3400 },
        interfaces: [{ name: 'eth0', isUp: true, speedMbps: 1000, rxBytesPerSec: 3400, txBytesPerSec: 1200, rxTotalBytes: 120000, txTotalBytes: 50000 }],
      },
      meta,
    },
    '/processes': {
      success: true,
      data: {
        available: true,
        counts: { total: 42, running: 2, sleeping: 40, other: 0 },
        processes: [{ pid: 101, name: 'python3', user: 'ubuntu', status: 'running', cpuPercent: 12.1, memoryPercent: 1.4 }],
      },
      meta,
    },
    '/services': {
      success: true,
      data: {
        available: true,
        unavailableReason: null,
        counts: { total: 3, active: 2, inactive: 0, failed: 0, notFound: 1 },
        services: [
          { unit: 'docker.service', name: 'docker', installed: true, load: 'loaded', active: 'active', sub: 'running', description: 'Docker' },
          { unit: 'nginx.service', name: 'nginx', installed: true, load: 'loaded', active: 'active', sub: 'running', description: 'Nginx' },
          { unit: 'ssh.service', name: 'ssh', installed: false, load: 'not-found', active: 'not-found', sub: 'missing', description: 'ssh.service' },
        ],
      },
      meta,
    },
    '/system': {
      success: true,
      data: {
        hostname: 'ip-10-0-1-10',
        fqdn: 'ip-10-0-1-10.ec2.internal',
        os: { name: 'Ubuntu', version: '24.04', prettyName: 'Ubuntu 24.04 LTS', kernel: '6.8.0', arch: 'x86_64' },
        hardware: { cpuModel: 'Intel Xeon', physicalCores: 2, logicalCores: 2, totalMemoryBytes: 8e9 },
        bootTimeIso: '2026-12-16T00:00:00+00:00',
        uptimeSeconds: 86400,
        runtime: { pythonVersion: '3.12.3', psutilVersion: '7.2.2' },
        networkAddresses: [{ interface: 'eth0', family: 'IPv4', address: '10.0.1.10' }],
        collectedAt: meta.collectedAt,
      },
      meta,
    },
  };

  fixtures['/metrics'] = {
    success: true,
    data: {
      cpu: fixtures['/cpu'].data,
      memory: fixtures['/memory'].data,
      disk: fixtures['/disk'].data,
      network: fixtures['/network'].data,
      uptime: { seconds: 86400, bootTimeIso: '2026-12-16T00:00:00+00:00' },
      processes: { available: true, counts: fixtures['/processes'].data.counts, top: fixtures['/processes'].data.processes },
      services: fixtures['/services'].data,
      system: { hostname: 'ip-10-0-1-10', os: fixtures['/system'].data.os },
    },
    meta,
  };

  return async (url) => {
    const parsed = new URL(url);
    const payload = fixtures[parsed.pathname];
    if (!payload) {
      return { ok: false, status: 404, async json() { return { error: { code: 'NOT_FOUND' } }; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return payload;
      },
    };
  };
}

describe('Stage 4 Node.js REST API Endpoints', () => {
  it('serves all required monitoring endpoints and frontend static files', async () => {
    const cfg = loadConfig(
      { MONITOR_API_URL: 'http://127.0.0.1:5000', REQUIRED_SERVICES: 'docker' },
      { loadEnvFile: false }
    );
    const agentClient = createAgentClient({
      monitorApiUrl: cfg.monitorApiUrl,
      agentTimeoutMs: cfg.agentTimeoutMs,
      fetchImpl: createMockedAgentFetch(),
    });

    const app = createApp({ config: cfg, agentClient });
    const srv = await startTestServer(app);

    try {
      const base = `http://127.0.0.1:${srv.port}`;

      const endpoints = [
        '/health',
        '/api/status',
        '/api/version',
        '/api/metrics',
        '/api/dashboard/overview',
        '/api/performance',
        '/api/cpu',
        '/api/memory',
        '/api/disk',
        '/api/network',
        '/api/processes?sort=cpu&limit=10',
        '/api/services',
        '/api/system',
        '/api/alerts',
      ];

      for (const ep of endpoints) {
        const res = await fetch(`${base}${ep}`);
        assert.equal(res.status, 200, `Expected 200 for ${ep}`);
        const json = await res.json();
        assert.equal(json.success, true);
        assert.ok(json.data);
      }

      // Verify health enrichment & required service tagging
      const metricsBody = await (await fetch(`${base}/api/metrics`)).json();
      assert.equal(metricsBody.data.health.status, 'Healthy');
      assert.equal(metricsBody.data.health.score, 100);
      assert.ok(metricsBody.data.disks);

      const svcBody = await (await fetch(`${base}/api/services`)).json();
      const dockerSvc = svcBody.data.services.find((s) => s.name === 'docker');
      const nginxSvc = svcBody.data.services.find((s) => s.name === 'nginx');
      assert.equal(dockerSvc.required, true);
      assert.equal(nginxSvc.required, false);

      const verBody = await (await fetch(`${base}/api/version`)).json();
      assert.equal(verBody.data.appVersion, '1.0.0');
      assert.equal(verBody.data.agentVersion, '1.0.0');

      const sysBody = await (await fetch(`${base}/api/system`)).json();
      assert.equal(sysBody.data.application.version, '1.0.0');
      assert.ok(sysBody.data.application.nodeVersion);

      const alertsBody = await (await fetch(`${base}/api/alerts`)).json();
      assert.ok(Array.isArray(alertsBody.data.alerts));
      assert.ok(Array.isArray(alertsBody.data.alertHistory));
      assert.ok(alertsBody.data.counts);
      assert.ok(alertsBody.data.persistenceNotice.includes('in memory'));

      // Verify frontend HTML & vendor assets are served from frontend/
      const htmlRes = await fetch(`${base}/`);
      assert.equal(htmlRes.status, 200);
      const htmlText = await htmlRes.text();
      assert.ok(htmlText.includes('ServerPulse'));

      const chartJsRes = await fetch(`${base}/vendor/chart.umd.min.js`);
      assert.equal(chartJsRes.status, 200);
    } finally {
      await srv.close();
    }
  });

  it('returns sanitized 503/504 errors without leaking internal URLs or stack traces', async () => {
    const cfg = loadConfig(
      { MONITOR_API_URL: 'http://127.0.0.1:5000', AGENT_TIMEOUT_MS: '120' },
      { loadEnvFile: false }
    );
    const unreachableClient = createAgentClient({
      monitorApiUrl: cfg.monitorApiUrl,
      agentTimeoutMs: cfg.agentTimeoutMs,
      fetchImpl: async () => {
        const err = new Error('connect ECONNREFUSED 127.0.0.1:5000 SECRET_TOKEN_123');
        throw err;
      },
    });

    const app = createApp({ config: cfg, agentClient: unreachableClient });
    const srv = await startTestServer(app);

    try {
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/metrics`);
      assert.equal(res.status, 503);
      const raw = await res.text();
      assert.equal(raw.includes('127.0.0.1:5000'), false);
      assert.equal(raw.includes('ECONNREFUSED'), false);
      assert.equal(raw.includes('SECRET_TOKEN_123'), false);
      assert.equal(raw.includes('at '), false);

      const json = JSON.parse(raw);
      assert.equal(json.success, false);
      assert.equal(json.error.code, 'AGENT_UNREACHABLE');
      assert.equal(json.meta.agentConnected, false);
    } finally {
      await srv.close();
    }
  });

  it('flags stale upstream metrics as Degraded with telemetry-stale alert', async () => {
    const cfg = loadConfig(
      { MONITOR_API_URL: 'http://127.0.0.1:5000', STALE_METRIC_SEC: '15' },
      { loadEnvFile: false }
    );
    const baseFetch = createMockedAgentFetch();
    const staleFetch = async (url) => {
      const resp = await baseFetch(url);
      const data = await resp.json();
      if (data.meta) data.meta.sampleAgeSec = 28.4;
      return {
        ok: resp.ok,
        status: resp.status,
        async json() {
          return data;
        },
      };
    };

    const agentClient = createAgentClient({
      monitorApiUrl: cfg.monitorApiUrl,
      agentTimeoutMs: cfg.agentTimeoutMs,
      fetchImpl: staleFetch,
    });

    const app = createApp({ config: cfg, agentClient });
    const srv = await startTestServer(app);

    try {
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/alerts`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.data.health.stale, true);
      assert.equal(body.data.health.status, 'Degraded');
      assert.ok(body.data.alerts.some((a) => a.key === 'telemetry-stale'));
    } finally {
      await srv.close();
    }
  });
});
