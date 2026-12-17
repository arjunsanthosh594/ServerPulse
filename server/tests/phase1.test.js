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

describe('Phase 1 Configuration & Threshold Validation', () => {
  it('loads the revised default thresholds accurately', () => {
    const cfg = loadConfig({}, { loadEnvFile: false });
    assert.deepEqual(cfg.thresholds.cpu, { warn: 70, crit: 90 });
    assert.deepEqual(cfg.thresholds.ram, { warn: 75, crit: 90 });
    assert.deepEqual(cfg.thresholds.disk, { warn: 80, crit: 95 });
    assert.deepEqual(cfg.thresholds.swap, { warn: 60, crit: 85 });
    assert.deepEqual(cfg.thresholds.loadRatio, { warn: 1.5, crit: 2.5 });
    assert.equal(cfg.monitorApiUrl, 'http://127.0.0.1:5000');
    assert.equal(cfg.refreshIntervalMs, 5000);
  });

  it('rejects configurations where warning threshold >= critical threshold', () => {
    assert.throws(
      () => loadConfig({ CPU_WARN_THRESHOLD: '90', CPU_CRIT_THRESHOLD: '90' }, { loadEnvFile: false }),
      /CPU warning threshold/
    );
    assert.throws(
      () => loadConfig({ RAM_WARN_THRESHOLD: '92', RAM_CRIT_THRESHOLD: '90' }, { loadEnvFile: false }),
      /RAM warning threshold/
    );
    assert.throws(
      () => loadConfig({ LOAD_WARN_RATIO: '3.0', LOAD_CRIT_RATIO: '2.5' }, { loadEnvFile: false }),
      /Load ratio warning threshold/
    );
  });
});

describe('Phase 1 Agent Client & /api/status Endpoint', () => {
  it('returns connected status when mocked agent responds healthy', async () => {
    const cfg = loadConfig({}, { loadEnvFile: false });
    const mockFetch = async () => ({
      ok: true,
      status: 200,
      async json() {
        return { status: 'ok', agentVersion: '1.0.0', psutilVersion: '7.0.0' };
      },
    });
    const agentClient = createAgentClient({
      monitorApiUrl: cfg.monitorApiUrl,
      agentTimeoutMs: cfg.agentTimeoutMs,
      fetchImpl: mockFetch,
    });

    const app = createApp({ config: cfg, agentClient });
    const srv = await startTestServer(app);

    try {
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/status`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.success, true);
      assert.equal(body.data.agent.connected, true);
      assert.equal(body.data.agent.version, '1.0.0');
      assert.equal(body.meta.agentConnected, true);
    } finally {
      await srv.close();
    }
  });

  it('sanitizes agent errors and never exposes internal URLs when disconnected', async () => {
    const cfg = loadConfig(
      { MONITOR_API_URL: 'http://127.0.0.1:5000' },
      { loadEnvFile: false }
    );
    const failingFetch = async () => {
      throw new Error('connect ECONNREFUSED 127.0.0.1:5000');
    };
    const agentClient = createAgentClient({
      monitorApiUrl: cfg.monitorApiUrl,
      agentTimeoutMs: cfg.agentTimeoutMs,
      fetchImpl: failingFetch,
    });

    const app = createApp({ config: cfg, agentClient });
    const srv = await startTestServer(app);

    try {
      const res = await fetch(`http://127.0.0.1:${srv.port}/api/status`);
      assert.equal(res.status, 200);
      const rawText = await res.text();
      assert.equal(rawText.includes('127.0.0.1:5000'), false);
      assert.equal(rawText.includes('http://'), false);
      assert.equal(rawText.includes('ECONNREFUSED'), false);

      const body = JSON.parse(rawText);
      assert.equal(body.data.agent.connected, false);
      assert.equal(body.data.agent.errorCode, 'AGENT_UNREACHABLE');
      assert.equal(body.meta.agentConnected, false);
    } finally {
      await srv.close();
    }
  });

  it('reports AGENT_TIMEOUT when agent request aborts', async () => {
    const cfg = loadConfig({ AGENT_TIMEOUT_MS: '150' }, { loadEnvFile: false });
    const timeoutFetch = async (_url, { signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const err = new Error('The operation was aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });

    const agentClient = createAgentClient({
      monitorApiUrl: cfg.monitorApiUrl,
      agentTimeoutMs: cfg.agentTimeoutMs,
      fetchImpl: timeoutFetch,
    });

    const health = await agentClient.checkHealth();
    assert.equal(health.connected, false);
    assert.equal(health.errorCode, 'AGENT_TIMEOUT');
  });
});
