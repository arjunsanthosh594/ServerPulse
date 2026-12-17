/**
 * Formatting helpers for ServerPulse live telemetry.
 * Never fabricates fallback metrics; returns explicit placeholder text when null/unavailable.
 */

export function isNum(val) {
  return typeof val === 'number' && Number.isFinite(val);
}

export function formatPercent(val, decimals = 1) {
  if (!isNum(val)) return 'Unavailable';
  return `${val.toFixed(decimals)}%`;
}

export function formatBytes(bytes, decimals = 1) {
  if (!isNum(bytes) || bytes < 0) return 'Unavailable';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
  const idx = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / 1024 ** idx;
  return `${value.toFixed(idx === 0 ? 0 : decimals)} ${units[idx]}`;
}

export function formatRate(bytesPerSec) {
  if (!isNum(bytesPerSec) || bytesPerSec < 0) return 'Unavailable';
  return `${formatBytes(bytesPerSec, 1)}/s`;
}

export function formatUptime(totalSeconds) {
  if (!isNum(totalSeconds) || totalSeconds < 0) return 'Unavailable';
  const secs = Math.floor(totalSeconds);
  const days = Math.floor(secs / 86400);
  const hours = Math.floor((secs % 86400) / 3600);
  const mins = Math.floor((secs % 3600) / 60);
  const remSecs = secs % 60;

  if (days > 0) return `${days}d ${hours}h ${mins}m`;
  if (hours > 0) return `${hours}h ${mins}m ${remSecs}s`;
  if (mins > 0) return `${mins}m ${remSecs}s`;
  return `${remSecs}s`;
}

export function formatTimestamp(isoString) {
  if (!isoString) return 'Unavailable';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return 'Unavailable';
  return date.toLocaleString();
}

export function formatTimeOnly(isoString) {
  if (!isoString) return '--:--:--';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '--:--:--';
  return date.toLocaleTimeString();
}

export function severityTone(percent, warnThreshold = 70, critThreshold = 90) {
  if (!isNum(percent)) return 'muted';
  if (percent >= critThreshold) return 'red';
  if (percent >= warnThreshold) return 'amber';
  return 'green';
}
