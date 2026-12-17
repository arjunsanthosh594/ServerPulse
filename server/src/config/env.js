import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SERVER_ROOT = path.resolve(__dirname, '..', '..');

function readAppVersion() {
  try {
    const pkgPath = path.join(SERVER_ROOT, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    return pkg.version || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function parsePositiveNumber(raw, name, { min = 0, max = Infinity, integer = false } = {}) {
  const num = Number(raw);
  if (!Number.isFinite(num) || (integer && !Number.isInteger(num))) {
    throw new Error(`${name} must be a valid ${integer ? 'integer' : 'number'}.`);
  }
  if (num <= min || num > max) {
    throw new Error(`${name} must be > ${min}${Number.isFinite(max) ? ` and <= ${max}` : ''}.`);
  }
  return num;
}

function validateThresholdPair(warn, crit, label, { max = Infinity } = {}) {
  if (warn >= crit) {
    throw new Error(
      `${label} warning threshold (${warn}) must be strictly lower than critical threshold (${crit}).`
    );
  }
  if (crit > max) {
    throw new Error(`${label} critical threshold (${crit}) cannot exceed ${max}.`);
  }
}

function parseMonitoringUrl(raw) {
  let parsed;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error('MONITOR_API_URL must be a valid HTTP or HTTPS URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('MONITOR_API_URL must use http or https protocol.');
  }
  return parsed.toString().replace(/\/+$/, '');
}

/**
 * Load and validate server configuration from environment variables.
 * Exported as a function to facilitate deterministic unit testing.
 */
export function loadConfig(envSource = process.env, { loadEnvFile = true } = {}) {
  if (loadEnvFile) {
    const envPath = path.join(SERVER_ROOT, '.env');
    if (fs.existsSync(envPath)) {
      dotenv.config({ path: envPath });
    }
  }

  const port = parsePositiveNumber(envSource.PORT ?? '3000', 'PORT', {
    min: 0,
    max: 65535,
    integer: true,
  });
  const host = (envSource.HOST ?? '127.0.0.1').trim() || '127.0.0.1';
  const nodeEnv = (envSource.NODE_ENV ?? 'development').trim() || 'development';
  const rawMonitorUrl = envSource.MONITOR_API_URL ?? 'http://127.0.0.1:5000';
  const monitorApiUrl = parseMonitoringUrl(rawMonitorUrl.trim());

  const agentTimeoutMs = parsePositiveNumber(
    envSource.AGENT_TIMEOUT_MS ?? '3500',
    'AGENT_TIMEOUT_MS',
    { min: 100, integer: true }
  );
  const refreshIntervalMs = parsePositiveNumber(
    envSource.REFRESH_INTERVAL_MS ?? '5000',
    'REFRESH_INTERVAL_MS',
    { min: 500, integer: true }
  );
  const staleMetricSec = parsePositiveNumber(
    envSource.STALE_METRIC_SEC ?? '15',
    'STALE_METRIC_SEC',
    { min: 1 }
  );
  const sustainedBreachCount = parsePositiveNumber(
    envSource.SUSTAINED_BREACH_COUNT ?? '3',
    'SUSTAINED_BREACH_COUNT',
    { min: 0, integer: true }
  );

  const requiredServices = (envSource.REQUIRED_SERVICES ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const thresholds = {
    cpu: {
      warn: parsePositiveNumber(envSource.CPU_WARN_THRESHOLD ?? '70', 'CPU_WARN_THRESHOLD', { max: 100 }),
      crit: parsePositiveNumber(envSource.CPU_CRIT_THRESHOLD ?? '90', 'CPU_CRIT_THRESHOLD', { max: 100 }),
    },
    ram: {
      warn: parsePositiveNumber(envSource.RAM_WARN_THRESHOLD ?? '75', 'RAM_WARN_THRESHOLD', { max: 100 }),
      crit: parsePositiveNumber(envSource.RAM_CRIT_THRESHOLD ?? '90', 'RAM_CRIT_THRESHOLD', { max: 100 }),
    },
    disk: {
      warn: parsePositiveNumber(envSource.DISK_WARN_THRESHOLD ?? '80', 'DISK_WARN_THRESHOLD', { max: 100 }),
      crit: parsePositiveNumber(envSource.DISK_CRIT_THRESHOLD ?? '95', 'DISK_CRIT_THRESHOLD', { max: 100 }),
    },
    swap: {
      warn: parsePositiveNumber(envSource.SWAP_WARN_THRESHOLD ?? '60', 'SWAP_WARN_THRESHOLD', { max: 100 }),
      crit: parsePositiveNumber(envSource.SWAP_CRIT_THRESHOLD ?? '85', 'SWAP_CRIT_THRESHOLD', { max: 100 }),
    },
    loadRatio: {
      warn: parsePositiveNumber(envSource.LOAD_WARN_RATIO ?? '1.5', 'LOAD_WARN_RATIO'),
      crit: parsePositiveNumber(envSource.LOAD_CRIT_RATIO ?? '2.5', 'LOAD_CRIT_RATIO'),
    },
  };

  validateThresholdPair(thresholds.cpu.warn, thresholds.cpu.crit, 'CPU', { max: 100 });
  validateThresholdPair(thresholds.ram.warn, thresholds.ram.crit, 'RAM', { max: 100 });
  validateThresholdPair(thresholds.disk.warn, thresholds.disk.crit, 'Disk', { max: 100 });
  validateThresholdPair(thresholds.swap.warn, thresholds.swap.crit, 'Swap', { max: 100 });
  validateThresholdPair(thresholds.loadRatio.warn, thresholds.loadRatio.crit, 'Load ratio');

  return Object.freeze({
    appName: 'ServerPulse',
    appVersion: readAppVersion(),
    port,
    host,
    nodeEnv,
    monitorApiUrl,
    agentTimeoutMs,
    refreshIntervalMs,
    staleMetricSec,
    sustainedBreachCount,
    requiredServices: Object.freeze(requiredServices),
    thresholds: Object.freeze(thresholds),
  });
}
