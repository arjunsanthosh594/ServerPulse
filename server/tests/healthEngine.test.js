import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { loadConfig } from '../src/config/env.js';
import { createHealthEngine } from '../src/services/healthEngine.js';

function makeSnapshot({
  cpu = 25,
  ram = 40,
  disk = 50,
  swap = 10,
  load1 = 0.8,
  cores = 4,
  services = {
    available: true,
    services: [
      { unit: 'docker.service', name: 'docker', installed: true, active: 'active', sub: 'running' },
      { unit: 'nginx.service', name: 'nginx', installed: true, active: 'active', sub: 'running' },
      { unit: 'ssh.service', name: 'ssh', installed: true, active: 'not-found', sub: 'missing' },
    ],
  },
} = {}) {
  return {
    cpu: {
      available: cpu !== null,
      totalPercent: cpu,
      cores: { physical: 2, logical: cores },
      loadAvg:
        load1 !== null
          ? { available: true, oneMin: load1, fiveMin: load1, fifteenMin: load1 }
          : { available: false, oneMin: null },
    },
    memory: {
      available: ram !== null,
      virtual: { available: ram !== null, percent: ram },
      swap: swap !== null ? { available: true, totalBytes: 1024 * 1024, percent: swap } : { available: false, percent: null },
    },
    disk: {
      available: disk !== null,
      totals: { peakPercent: disk },
      partitions: disk !== null ? [{ mountpoint: '/', percent: disk }] : [],
    },
    services,
  };
}

describe('Health Score & Severity Engine', () => {
  const cfg = loadConfig({}, { loadEnvFile: false });

  it('returns Healthy (score 100) when all metrics are within thresholds and optional services are missing', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: ['docker'],
      sustainedBreachCount: 3,
      staleMetricSec: 15,
    });

    const result = engine.evaluate(makeSnapshot(), { sampleAgeSec: 1.0 });
    assert.equal(result.health.status, 'Healthy');
    assert.equal(result.health.score, 100);
    assert.equal(result.alerts.length, 0);
  });

  it('enforces exact CPU, Memory, and Disk threshold boundaries', () => {
    const cases = [
      // CPU: <70 Healthy, 70..<90 Warning, >=90 Critical
      { patch: { cpu: 69.9 }, expectedStatus: 'Healthy', expectedSeverity: null },
      { patch: { cpu: 70.0 }, expectedStatus: 'Degraded', expectedSeverity: 'warning' },
      { patch: { cpu: 89.9 }, expectedStatus: 'Degraded', expectedSeverity: 'warning' },
      { patch: { cpu: 90.0 }, expectedStatus: 'Critical', expectedSeverity: 'critical' },
      // Memory: <75 Healthy, 75..<90 Warning, >=90 Critical
      { patch: { ram: 74.9 }, expectedStatus: 'Healthy', expectedSeverity: null },
      { patch: { ram: 75.0 }, expectedStatus: 'Degraded', expectedSeverity: 'warning' },
      { patch: { ram: 89.9 }, expectedStatus: 'Degraded', expectedSeverity: 'warning' },
      { patch: { ram: 90.0 }, expectedStatus: 'Critical', expectedSeverity: 'critical' },
      // Disk: <80 Healthy, 80..<95 Warning, >=95 Critical
      { patch: { disk: 79.9 }, expectedStatus: 'Healthy', expectedSeverity: null },
      { patch: { disk: 80.0 }, expectedStatus: 'Degraded', expectedSeverity: 'warning' },
      { patch: { disk: 94.9 }, expectedStatus: 'Degraded', expectedSeverity: 'warning' },
      { patch: { disk: 95.0 }, expectedStatus: 'Critical', expectedSeverity: 'critical' },
    ];

    for (const tc of cases) {
      const engine = createHealthEngine({
        thresholds: cfg.thresholds,
        requiredServices: [],
        sustainedBreachCount: 1,
        staleMetricSec: 15,
      });
      const res = engine.evaluate(makeSnapshot(tc.patch), { sampleAgeSec: 1.0 });
      assert.equal(res.health.status, tc.expectedStatus, `Failed status for ${JSON.stringify(tc.patch)}`);
      if (tc.expectedSeverity === null) {
        assert.equal(res.alerts.length, 0);
      } else {
        assert.equal(res.alerts.length, 1);
        assert.equal(res.alerts[0].severity, tc.expectedSeverity);
      }
    }
  });

  it('enforces sustained threshold detection before firing resource alerts', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: [],
      sustainedBreachCount: 3,
      staleMetricSec: 15,
    });

    const r1 = engine.evaluate(makeSnapshot({ cpu: 78 }), { sampleAgeSec: 1.0 });
    assert.equal(r1.alerts.length, 0);
    assert.equal(r1.health.pendingBreaches.cpu.count, 1);

    const r2 = engine.evaluate(makeSnapshot({ cpu: 82 }), { sampleAgeSec: 1.0 });
    assert.equal(r2.alerts.length, 0);
    assert.equal(r2.health.pendingBreaches.cpu.count, 2);

    const r3 = engine.evaluate(makeSnapshot({ cpu: 85 }), { sampleAgeSec: 1.0 });
    assert.equal(r3.health.status, 'Degraded');
    assert.equal(r3.health.score, 88);
    assert.equal(r3.alerts.length, 1);
    assert.equal(r3.alerts[0].metric, 'cpu');
    assert.equal(r3.alerts[0].severity, 'warning');

    const r4 = engine.evaluate(makeSnapshot({ cpu: 30 }), { sampleAgeSec: 1.0 });
    assert.equal(r4.health.status, 'Healthy');
    assert.equal(r4.alerts.length, 0);
    assert.deepEqual(r4.health.pendingBreaches, {});
  });

  it('deduplicates active alerts across refreshes and maintains bounded in-memory history', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: [],
      sustainedBreachCount: 1,
      staleMetricSec: 15,
      historyLimit: 10,
    });

    const t0 = Date.parse('2026-12-17T05:00:00.000Z');
    const first = engine.evaluate(makeSnapshot({ ram: 92 }), { sampleAgeSec: 1.0 }, { nowMs: t0 });
    assert.equal(first.alerts.length, 1);
    assert.equal(first.alertHistory.length, 1);
    const originalId = first.alerts[0].id;
    const originalTriggeredAt = first.alerts[0].triggeredAt;

    // 4 more refreshes while RAM stays critical: must NOT duplicate alert or history entry
    let latest = first;
    for (let i = 1; i <= 4; i++) {
      latest = engine.evaluate(
        makeSnapshot({ ram: 92 + i * 0.5 }),
        { sampleAgeSec: 1.0 },
        { nowMs: t0 + i * 5000 }
      );
    }

    assert.equal(latest.alerts.length, 1);
    assert.equal(latest.alertHistory.length, 1);
    assert.equal(latest.alerts[0].id, originalId);
    assert.equal(latest.alerts[0].triggeredAt, originalTriggeredAt);
    assert.equal(latest.alerts[0].refreshHits, 5);
    assert.equal(latest.alerts[0].lastSeenAt, '2026-12-17T05:00:20.000Z');

    // Recovery resolves active alert and marks history entry resolved
    const recovered = engine.evaluate(
      makeSnapshot({ ram: 45 }),
      { sampleAgeSec: 1.0 },
      { nowMs: t0 + 25000 }
    );
    assert.equal(recovered.alerts.length, 0);
    assert.equal(recovered.alertHistory.length, 1);
    assert.equal(recovered.alertHistory[0].status, 'resolved');
    assert.equal(recovered.alertHistory[0].resolvedAt, '2026-12-17T05:00:25.000Z');
  });

  it('tracks warning-to-critical escalation cleanly in history', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: [],
      sustainedBreachCount: 1,
      staleMetricSec: 15,
    });

    const t0 = Date.parse('2026-12-17T05:10:00.000Z');
    const warnRes = engine.evaluate(makeSnapshot({ cpu: 76 }), { sampleAgeSec: 1.0 }, { nowMs: t0 });
    assert.equal(warnRes.alerts[0].severity, 'warning');

    const critRes = engine.evaluate(makeSnapshot({ cpu: 94 }), { sampleAgeSec: 1.0 }, { nowMs: t0 + 5000 });
    assert.equal(critRes.alerts.length, 1);
    assert.equal(critRes.alerts[0].severity, 'critical');
    assert.equal(critRes.alertHistory.length, 2);
    assert.equal(critRes.alertHistory[0].severity, 'critical');
    assert.equal(critRes.alertHistory[0].status, 'active');
    assert.equal(critRes.alertHistory[1].severity, 'warning');
    assert.equal(critRes.alertHistory[1].status, 'resolved');
  });

  it('gives overall Critical severity priority over numerical health score', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: [],
      sustainedBreachCount: 1,
      staleMetricSec: 15,
    });

    const result = engine.evaluate(makeSnapshot({ cpu: 95 }), { sampleAgeSec: 1.0 });
    assert.equal(result.health.score, 75);
    assert.equal(result.health.status, 'Critical');
    assert.equal(result.alerts[0].severity, 'critical');
  });

  it('applies exact penalty weights across all resource categories', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: ['nginx'],
      sustainedBreachCount: 1,
      staleMetricSec: 15,
    });

    const snap = makeSnapshot({
      cpu: 75,
      ram: 92,
      disk: 85,
      load1: 10,
      swap: 70,
      services: {
        available: true,
        services: [{ unit: 'nginx.service', name: 'nginx', installed: true, active: 'failed', sub: 'failed' }],
      },
    });

    const result = engine.evaluate(snap, { sampleAgeSec: 1.0 });
    assert.deepEqual(result.health.penalties, {
      cpu: 12,
      ram: 25,
      disk: 10,
      loadRatio: 10,
      swap: 5,
      services: 10,
    });
    assert.equal(result.health.score, 28);
    assert.equal(result.health.status, 'Critical');
  });

  it('does not treat unavailable or stale metrics as Healthy', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: [],
      sustainedBreachCount: 3,
      staleMetricSec: 15,
    });

    const unavailResult = engine.evaluate(
      makeSnapshot({ load1: null, swap: null }),
      { sampleAgeSec: 1.0 }
    );
    assert.equal(unavailResult.health.status, 'Degraded');
    assert.deepEqual(unavailResult.health.unavailableMetrics, ['loadRatio', 'swap']);
    assert.equal(unavailResult.health.score, 90);

    const staleResult = engine.evaluate(makeSnapshot(), { sampleAgeSec: 30.0 });
    assert.equal(staleResult.health.stale, true);
    assert.equal(staleResult.health.status, 'Degraded');
    assert.ok(staleResult.alerts.some((a) => a.key === 'telemetry-stale'));
  });

  it('triggers Critical alert only when configured required services fail or are missing', () => {
    const engine = createHealthEngine({
      thresholds: cfg.thresholds,
      requiredServices: ['docker', 'nginx'],
      sustainedBreachCount: 3,
      staleMetricSec: 15,
    });

    const result = engine.evaluate(
      makeSnapshot({
        services: {
          available: true,
          services: [
            { unit: 'docker.service', name: 'docker', installed: true, active: 'active', sub: 'running' },
            { unit: 'nginx.service', name: 'nginx', installed: true, active: 'failed', sub: 'failed' },
          ],
        },
      }),
      { sampleAgeSec: 1.0 }
    );

    assert.equal(result.health.status, 'Critical');
    assert.ok(result.alerts.some((a) => a.key === 'service:nginx.service'));
  });
});
