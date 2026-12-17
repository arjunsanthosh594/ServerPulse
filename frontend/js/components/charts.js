/**
 * Chart.js v4 telemetry chart wrappers for ServerPulse.
 * Guards against duplicate instances and supports smooth in-place updates.
 */

const BASE_GRID_COLOR = 'rgba(148, 163, 184, 0.1)';
const BASE_TICK_COLOR = '#94a3b8';

function destroyExistingChart(canvas) {
  if (!window.Chart || !canvas) return;
  const existing = window.Chart.getChart(canvas);
  if (existing) {
    existing.destroy();
  }
}

function commonScales({ yMax = null, unitSuffix = '' } = {}) {
  return {
    x: {
      grid: { color: BASE_GRID_COLOR, drawBorder: false },
      ticks: {
        color: BASE_TICK_COLOR,
        maxRotation: 0,
        autoSkip: true,
        maxTicksLimit: 6,
        font: { family: "'JetBrains Mono', monospace", size: 11 },
      },
    },
    y: {
      min: 0,
      ...(yMax !== null ? { max: yMax } : {}),
      grid: { color: BASE_GRID_COLOR, drawBorder: false },
      ticks: {
        color: BASE_TICK_COLOR,
        font: { family: "'JetBrains Mono', monospace", size: 11 },
        callback: (value) => `${value}${unitSuffix}`,
      },
    },
  };
}

function commonLegend() {
  return {
    display: true,
    position: 'top',
    align: 'end',
    labels: {
      color: '#cbd5e1',
      boxWidth: 10,
      boxHeight: 10,
      usePointStyle: true,
      pointStyle: 'circle',
      font: { size: 12 },
    },
  };
}

export function createCpuMemoryChart(canvas, history) {
  if (!window.Chart || !canvas) return null;
  destroyExistingChart(canvas);

  return new window.Chart(canvas, {
    type: 'line',
    data: {
      labels: [...history.labels],
      datasets: [
        {
          label: 'CPU %',
          data: [...history.cpu],
          borderColor: '#3b82f6',
          backgroundColor: 'rgba(59, 130, 246, 0.14)',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.32,
          fill: true,
        },
        {
          label: 'Memory %',
          data: [...history.ram],
          borderColor: '#22c55e',
          backgroundColor: 'rgba(34, 197, 94, 0.12)',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.32,
          fill: true,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 240 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: commonLegend(),
        tooltip: {
          backgroundColor: '#0f172a',
          borderColor: 'rgba(148, 163, 184, 0.24)',
          borderWidth: 1,
          titleColor: '#f1f5f9',
          bodyColor: '#cbd5e1',
        },
      },
      scales: commonScales({ yMax: 100, unitSuffix: '%' }),
    },
  });
}

export function createNetworkTrafficChart(canvas, history) {
  if (!window.Chart || !canvas) return null;
  destroyExistingChart(canvas);

  return new window.Chart(canvas, {
    type: 'line',
    data: {
      labels: [...history.labels],
      datasets: [
        {
          label: 'Download (KB/s)',
          data: [...history.netRxKbps],
          borderColor: '#38bdf8',
          backgroundColor: 'rgba(56, 189, 248, 0.14)',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.32,
          fill: true,
        },
        {
          label: 'Upload (KB/s)',
          data: [...history.netTxKbps],
          borderColor: '#818cf8',
          backgroundColor: 'rgba(129, 140, 248, 0.1)',
          borderWidth: 2,
          pointRadius: 2,
          pointHoverRadius: 4,
          tension: 0.32,
          fill: true,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 240 },
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: commonLegend(),
        tooltip: {
          backgroundColor: '#0f172a',
          borderColor: 'rgba(148, 163, 184, 0.24)',
          borderWidth: 1,
        },
      },
      scales: commonScales({ yMax: null, unitSuffix: ' KB/s' }),
    },
  });
}

export function createDiskDoughnutChart(canvas, diskSummary) {
  if (!window.Chart || !canvas) return null;
  destroyExistingChart(canvas);

  const hasData =
    diskSummary &&
    typeof diskSummary.usedBytes === 'number' &&
    typeof diskSummary.availableBytes === 'number' &&
    diskSummary.usedBytes + diskSummary.availableBytes > 0;

  const usedGb = hasData ? +(diskSummary.usedBytes / 1024 ** 3).toFixed(2) : 0;
  const freeGb = hasData ? +(diskSummary.availableBytes / 1024 ** 3).toFixed(2) : 0;

  return new window.Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: hasData ? ['Used (GB)', 'Available (GB)'] : ['Unavailable'],
      datasets: [
        {
          data: hasData ? [usedGb, freeGb] : [1],
          backgroundColor: hasData
            ? ['#3b82f6', 'rgba(148, 163, 184, 0.18)']
            : ['rgba(148, 163, 184, 0.1)'],
          borderColor: '#1e293b',
          borderWidth: 3,
          hoverOffset: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '70%',
      plugins: {
        legend: {
          display: hasData,
          position: 'bottom',
          labels: {
            color: '#cbd5e1',
            padding: 16,
            usePointStyle: true,
            pointStyle: 'circle',
          },
        },
        tooltip: {
          enabled: hasData,
          backgroundColor: '#0f172a',
          borderColor: 'rgba(148, 163, 184, 0.24)',
          borderWidth: 1,
        },
      },
    },
  });
}

export function createCoreUtilizationChart(canvas, perCorePercent = []) {
  if (!window.Chart || !canvas) return null;
  destroyExistingChart(canvas);

  const labels = perCorePercent.map((_, idx) => `Core ${idx}`);
  const colors = perCorePercent.map((val) => {
    if (val >= 90) return '#ef4444';
    if (val >= 70) return '#f59e0b';
    return '#3b82f6';
  });

  return new window.Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [
        {
          label: 'Core Utilization %',
          data: [...perCorePercent],
          backgroundColor: colors,
          borderRadius: 5,
          maxBarThickness: 28,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: { duration: 220 },
      plugins: {
        legend: { display: false },
      },
      scales: commonScales({ yMax: 100, unitSuffix: '%' }),
    },
  });
}

export function updateLineChart(chart, labels, seriesArrays) {
  if (!chart) return;
  chart.data.labels = [...labels];
  seriesArrays.forEach((arr, idx) => {
    if (chart.data.datasets[idx]) {
      chart.data.datasets[idx].data = [...arr];
    }
  });
  chart.update('active');
}

export function updateDiskDoughnutChart(chart, diskSummary) {
  if (!chart) return;
  const hasData =
    diskSummary &&
    typeof diskSummary.usedBytes === 'number' &&
    typeof diskSummary.availableBytes === 'number' &&
    diskSummary.usedBytes + diskSummary.availableBytes > 0;

  const usedGb = hasData ? +(diskSummary.usedBytes / 1024 ** 3).toFixed(2) : 0;
  const freeGb = hasData ? +(diskSummary.availableBytes / 1024 ** 3).toFixed(2) : 0;

  chart.data.labels = hasData ? ['Used (GB)', 'Available (GB)'] : ['Unavailable'];
  chart.data.datasets[0].data = hasData ? [usedGb, freeGb] : [1];
  chart.data.datasets[0].backgroundColor = hasData
    ? ['#3b82f6', 'rgba(148, 163, 184, 0.18)']
    : ['rgba(148, 163, 184, 0.1)'];
  chart.options.plugins.legend.display = hasData;
  chart.options.plugins.tooltip.enabled = hasData;
  chart.update('active');
}

export function updateCoreUtilizationChart(chart, perCorePercent = []) {
  if (!chart) return;
  chart.data.labels = perCorePercent.map((_, idx) => `Core ${idx}`);
  chart.data.datasets[0].data = [...perCorePercent];
  chart.data.datasets[0].backgroundColor = perCorePercent.map((val) => {
    if (val >= 90) return '#ef4444';
    if (val >= 70) return '#f59e0b';
    return '#3b82f6';
  });
  chart.update('active');
}
