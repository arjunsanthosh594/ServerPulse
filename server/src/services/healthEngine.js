/**
 * ServerPulse Health Score & Sustained Alert Evaluation Engine.
 *
 * Resource Threshold Defaults:
 * - CPU:    Healthy < 70%, Warning 70% to < 90%, Critical >= 90%
 * - Memory: Healthy < 75%, Warning 75% to < 90%, Critical >= 90%
 * - Disk:   Healthy < 80%, Warning 80% to < 95%, Critical >= 95%
 * - Swap:   Healthy < 60%, Warning 60% to < 85%, Critical >= 85%
 * - Load:   Healthy < 1.5x, Warning 1.5x to < 2.5x, Critical >= 2.5x cores
 *
 * Penalty Weights (starting from 100, clamped [0, 100]):
 * - CPU Utilization (max 25): warn -12, crit -25, unavailable/stale -20
 * - RAM Utilization (max 25): warn -12, crit -25, unavailable/stale -20
 * - Disk Peak Utilization (max 20): warn -10, crit -20, unavailable/stale -15
 * - Load Ratio (1m / logical cores, max 10): warn -5, crit -10, unavailable/stale -5
 * - Swap Utilization (max 10): warn -5, crit -10, unavailable/stale -5
 * - Required Services (max 10): degraded/systemd-unavailable -5, failed/missing -10
 *
 * Severity Precedence:
 * 1. Any active critical condition => 'Critical' (overrides numerical score)
 * 2. Any active warning condition OR any unavailable/stale monitored metric => 'Degraded'
 * 3. Otherwise => 'Healthy'
 *
 * Version 1.0 Persistence Note:
 * Active alert deduplication state and alert history are stored strictly in memory
 * and are cleared when the Node.js backend restarts.
 */

const DEFAULT_HISTORY_LIMIT = 100;

const RESOURCE_META = [
  {
    key: 'cpu',
    title: 'High CPU Utilization',
    unit: '%',
    maxPenalty: 25,
    warnPenalty: 12,
    critPenalty: 25,
    unavailablePenalty: 20,
    hint: 'Inspect top CPU-consuming processes on the Processes page.',
  },
  {
    key: 'ram',
    title: 'High Memory (RAM) Utilization',
    unit: '%',
    maxPenalty: 25,
    warnPenalty: 12,
    critPenalty: 25,
    unavailablePenalty: 20,
    hint: 'Review memory-heavy processes and available page cache.',
  },
  {
    key: 'disk',
    title: 'High Disk Space Utilization',
    unit: '%',
    maxPenalty: 20,
    warnPenalty: 10,
    critPenalty: 20,
    unavailablePenalty: 15,
    hint: 'Check mounted volumes under Performance and reclaim disk space.',
  },
  {
    key: 'loadRatio',
    title: 'Elevated System Load Average',
    unit: 'x cores',
    maxPenalty: 10,
    warnPenalty: 5,
    critPenalty: 10,
    unavailablePenalty: 5,
    hint: '1-minute load average exceeds logical CPU core capacity.',
  },
  {
    key: 'swap',
    title: 'High Swap Memory Utilization',
    unit: '%',
    maxPenalty: 10,
    warnPenalty: 5,
    critPenalty: 10,
    unavailablePenalty: 5,
    hint: 'System is paging to swap; check RAM pressure and memory leaks.',
  },
];

function isFiniteNum(val) {
  return typeof val === 'number' && Number.isFinite(val);
}

function normalizeServiceName(name) {
  const trimmed = String(name || '').trim().toLowerCase();
  if (!trimmed) return '';
  return trimmed.endsWith('.service') ? trimmed : `${trimmed}.service`;
}

function extractPeakDiskPercent(diskData) {
  if (!diskData || diskData.available === false) return null;
  if (isFiniteNum(diskData.totals?.peakPercent)) return diskData.totals.peakPercent;
  if (Array.isArray(diskData.partitions) && diskData.partitions.length > 0) {
    const percents = diskData.partitions
      .map((p) => p?.percent)
      .filter((v) => isFiniteNum(v));
    if (percents.length > 0) return Math.max(...percents);
  }
  if (isFiniteNum(diskData.primary?.percent)) return diskData.primary.percent;
  return null;
}

function extractLoadRatio(cpuData) {
  const load1 = cpuData?.loadAvg?.available ? cpuData.loadAvg.oneMin : null;
  const cores = cpuData?.cores?.logical;
  if (!isFiniteNum(load1) || !isFiniteNum(cores) || cores <= 0) {
    return null;
  }
  return Math.round((load1 / cores) * 100) / 100;
}

function extractSwapPercent(memoryData) {
  const swap = memoryData?.swap;
  if (!swap || swap.available === false) return null;
  if (swap.totalBytes === 0) return 0;
  return isFiniteNum(swap.percent) ? swap.percent : null;
}

function computeIsStale(meta, staleMetricSec, nowMs) {
  if (isFiniteNum(meta?.sampleAgeSec)) {
    return meta.sampleAgeSec > staleMetricSec;
  }
  if (meta?.collectedAt) {
    const parsed = Date.parse(meta.collectedAt);
    if (Number.isFinite(parsed)) {
      return (nowMs - parsed) / 1000 > staleMetricSec;
    }
  }
  return false;
}

export function createHealthEngine({
  thresholds,
  requiredServices = [],
  sustainedBreachCount = 3,
  staleMetricSec = 15,
  historyLimit = DEFAULT_HISTORY_LIMIT,
}) {
  const requiredThreshold = Math.max(1, Number(sustainedBreachCount) || 1);
  const maxHistory = Math.max(10, Number(historyLimit) || DEFAULT_HISTORY_LIMIT);
  const normalizedRequired = requiredServices
    .map(normalizeServiceName)
    .filter(Boolean);

  // Consecutive breach tracker keyed by resource name (cpu, ram, disk, loadRatio, swap)
  const breachCounts = new Map();
  // Active deduplicated alerts keyed by stable alertKey (e.g. 'cpu', 'service:nginx.service')
  const activeAlertMap = new Map();
  // Bounded in-memory alert history (newest first)
  const alertHistory = [];
  let sequence = 0;
  let lastEvaluation = null;

  function reset() {
    breachCounts.clear();
    activeAlertMap.clear();
    alertHistory.length = 0;
    sequence = 0;
    lastEvaluation = null;
  }

  function getLastEvaluation() {
    return lastEvaluation;
  }

  function getHistory() {
    return alertHistory.map((item) => ({ ...item }));
  }

  function pushHistoryRecord(record) {
    alertHistory.unshift(record);
    if (alertHistory.length > maxHistory) {
      alertHistory.length = maxHistory;
    }
  }

  function syncAlertLifecycle(desiredAlertsMap, timestamp) {
    // 1. Resolve any previously active alerts that cleared or changed severity
    for (const [key, existing] of activeAlertMap.entries()) {
      const next = desiredAlertsMap.get(key);
      if (!next || next.severity !== existing.severity) {
        existing.status = 'resolved';
        existing.resolvedAt = timestamp;
        activeAlertMap.delete(key);
      }
    }

    // 2. Insert newly activated alerts or update existing active alerts in-place (deduplicated)
    for (const [key, candidate] of desiredAlertsMap.entries()) {
      const existing = activeAlertMap.get(key);
      if (existing) {
        existing.message = candidate.message;
        existing.value = candidate.value;
        existing.threshold = candidate.threshold;
        existing.consecutiveCount = candidate.consecutiveCount ?? existing.consecutiveCount;
        existing.lastSeenAt = timestamp;
        existing.timestamp = existing.triggeredAt;
        existing.refreshHits += 1;
      } else {
        sequence += 1;
        const alertObj = {
          id: `${candidate.id}-${sequence}`,
          key,
          metric: candidate.metric,
          severity: candidate.severity,
          status: 'active',
          title: candidate.title,
          message: candidate.message,
          value: candidate.value,
          threshold: candidate.threshold,
          consecutiveCount: candidate.consecutiveCount ?? 1,
          hint: candidate.hint,
          triggeredAt: timestamp,
          lastSeenAt: timestamp,
          resolvedAt: null,
          timestamp,
          refreshHits: 1,
        };
        activeAlertMap.set(key, alertObj);
        pushHistoryRecord(alertObj);
      }
    }
  }

  function evaluate(snapshot, meta = {}, { nowMs = Date.now() } = {}) {
    const timestamp = new Date(nowMs).toISOString();
    const isStale = computeIsStale(meta, staleMetricSec, nowMs);

    const rawValues = {
      cpu: isStale ? null : (snapshot?.cpu?.available ? snapshot.cpu.totalPercent : null),
      ram: isStale ? null : (snapshot?.memory?.virtual?.available ? snapshot.memory.virtual.percent : null),
      disk: isStale ? null : extractPeakDiskPercent(snapshot?.disk),
      loadRatio: isStale ? null : extractLoadRatio(snapshot?.cpu),
      swap: isStale ? null : extractSwapPercent(snapshot?.memory),
    };

    let score = 100;
    const penalties = {};
    const unavailableMetrics = [];
    const pendingBreaches = {};
    const desiredAlertsMap = new Map();
    let hasCritical = false;
    let hasWarning = false;

    if (isStale) {
      hasWarning = true;
      desiredAlertsMap.set('telemetry-stale', {
        id: 'telemetry-stale',
        metric: 'telemetry',
        severity: 'warning',
        title: 'Stale Monitoring Telemetry',
        message: `Latest metric snapshot is older than ${staleMetricSec}s.`,
        value: meta?.sampleAgeSec ?? null,
        threshold: staleMetricSec,
        hint: 'Verify the Python monitoring agent background sampler is running.',
      });
    }

    for (const def of RESOURCE_META) {
      const value = rawValues[def.key];
      const rule = thresholds[def.key];

      if (!isFiniteNum(value)) {
        breachCounts.set(def.key, 0);
        score -= def.unavailablePenalty;
        penalties[def.key] = def.unavailablePenalty;
        unavailableMetrics.push(def.key);
        hasWarning = true;
        continue;
      }

      if (value >= rule.crit) {
        const nextCount = (breachCounts.get(def.key) ?? 0) + 1;
        breachCounts.set(def.key, nextCount);
        score -= def.critPenalty;
        penalties[def.key] = def.critPenalty;

        if (nextCount >= requiredThreshold) {
          hasCritical = true;
          desiredAlertsMap.set(def.key, {
            id: `${def.key}-critical`,
            metric: def.key,
            severity: 'critical',
            title: def.title,
            message: `${def.key.toUpperCase()} is ${value}${def.unit} (critical threshold >= ${rule.crit}${def.unit}, sustained for ${nextCount} checks).`,
            value,
            threshold: rule.crit,
            consecutiveCount: nextCount,
            hint: def.hint,
          });
        } else {
          pendingBreaches[def.key] = {
            severity: 'critical',
            count: nextCount,
            required: requiredThreshold,
          };
        }
      } else if (value >= rule.warn) {
        const nextCount = (breachCounts.get(def.key) ?? 0) + 1;
        breachCounts.set(def.key, nextCount);
        score -= def.warnPenalty;
        penalties[def.key] = def.warnPenalty;

        if (nextCount >= requiredThreshold) {
          hasWarning = true;
          desiredAlertsMap.set(def.key, {
            id: `${def.key}-warning`,
            metric: def.key,
            severity: 'warning',
            title: def.title,
            message: `${def.key.toUpperCase()} is ${value}${def.unit} (warning threshold >= ${rule.warn}${def.unit}, sustained for ${nextCount} checks).`,
            value,
            threshold: rule.warn,
            consecutiveCount: nextCount,
            hint: def.hint,
          });
        } else {
          pendingBreaches[def.key] = {
            severity: 'warning',
            count: nextCount,
            required: requiredThreshold,
          };
        }
      } else {
        breachCounts.set(def.key, 0);
        penalties[def.key] = 0;
      }
    }

    // Evaluate configured required services only (optional services never degrade server health)
    let servicePenalty = 0;
    if (normalizedRequired.length > 0) {
      const svcPayload = snapshot?.services;
      if (!svcPayload || svcPayload.available === false) {
        servicePenalty = 5;
        hasWarning = true;
        unavailableMetrics.push('services');
        desiredAlertsMap.set('services-unavailable', {
          id: 'services-unavailable',
          metric: 'services',
          severity: 'warning',
          title: 'Required Service Telemetry Unavailable',
          message:
            svcPayload?.unavailableReason ??
            'Unable to verify configured required Linux services.',
          value: null,
          threshold: null,
          hint: 'Confirm systemd is running on the monitored Ubuntu host.',
        });
      } else {
        const byUnit = new Map();
        for (const svc of svcPayload.services || []) {
          const norm = normalizeServiceName(svc.unit || svc.name);
          if (norm) byUnit.set(norm, svc);
        }

        for (const reqUnit of normalizedRequired) {
          const found = byUnit.get(reqUnit);
          if (!found || !found.installed || found.active === 'failed' || found.active === 'inactive' || found.active === 'not-found') {
            servicePenalty = 10;
            hasCritical = true;
            desiredAlertsMap.set(`service:${reqUnit}`, {
              id: `service-${reqUnit}-critical`,
              metric: 'services',
              severity: 'critical',
              title: `Required Service Down: ${reqUnit}`,
              message: found
                ? `Service ${reqUnit} state is ${found.active} (${found.sub ?? 'unknown'}).`
                : `Required service ${reqUnit} was not reported by the monitoring agent.`,
              value: found?.active ?? 'missing',
              threshold: 'active',
              hint: 'Inspect systemd unit logs on the Ubuntu server.',
            });
          } else if (found.active !== 'active') {
            servicePenalty = Math.max(servicePenalty, 5);
            hasWarning = true;
            desiredAlertsMap.set(`service:${reqUnit}`, {
              id: `service-${reqUnit}-warning`,
              metric: 'services',
              severity: 'warning',
              title: `Required Service Transitioning: ${reqUnit}`,
              message: `Service ${reqUnit} is currently ${found.active} (${found.sub ?? 'unknown'}).`,
              value: found.active,
              threshold: 'active',
              hint: 'Monitor unit until it reaches active state.',
            });
          }
        }
      }
    }

    score -= servicePenalty;
    penalties.services = servicePenalty;

    syncAlertLifecycle(desiredAlertsMap, timestamp);

    const activeAlerts = Array.from(activeAlertMap.values()).map((a) => ({ ...a }));
    activeAlerts.sort((a, b) => {
      if (a.severity === b.severity) return 0;
      return a.severity === 'critical' ? -1 : 1;
    });

    const clampedScore = Math.max(0, Math.min(100, Math.round(score)));

    // Severity precedence strictly overrides numerical health score
    let status = 'Healthy';
    if (hasCritical) {
      status = 'Critical';
    } else if (hasWarning || unavailableMetrics.length > 0) {
      status = 'Degraded';
    }

    const criticalCount = activeAlerts.filter((a) => a.severity === 'critical').length;
    const warningCount = activeAlerts.filter((a) => a.severity === 'warning').length;

    const result = {
      health: {
        status,
        score: clampedScore,
        stale: isStale,
        penalties,
        unavailableMetrics,
        pendingBreaches,
      },
      alerts: activeAlerts,
      alertHistory: getHistory(),
      counts: {
        active: activeAlerts.length,
        critical: criticalCount,
        warning: warningCount,
        historyTotal: alertHistory.length,
      },
    };
    lastEvaluation = result;
    return result;
  }

  return {
    evaluate,
    getLastEvaluation,
    getHistory,
    reset,
    requiredServices: normalizedRequired,
  };
}
