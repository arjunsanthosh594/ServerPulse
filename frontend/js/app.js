import { api } from './api.js';
import { refreshIcons } from './components/ui.js';
import { formatTimeOnly, isNum } from './formatters.js';
import { createOverviewView } from './views/overview.js';
import { createPerformanceView } from './views/performance.js';
import { createProcessesView } from './views/processes.js';
import { createServicesView } from './views/services.js';
import { createAlertsView } from './views/alerts.js';
import { createSystemView } from './views/system.js';

const MAX_HISTORY_POINTS = 24;
const DEFAULT_REFRESH_MS = 5000;
const STALE_AGE_FALLBACK_SEC = 15;

const ROUTE_META = {
  overview: {
    title: 'Overview',
    subtitle: 'Real-time host health and resource utilization',
  },
  performance: {
    title: 'Performance',
    subtitle: 'CPU cores, memory allocation, disk volumes, and network interfaces',
  },
  processes: {
    title: 'Processes',
    subtitle: 'Read-only live OS process inspection',
  },
  services: {
    title: 'Services',
    subtitle: 'Linux systemd service status monitoring',
  },
  alerts: {
    title: 'Alerts',
    subtitle: 'Sustained resource threshold violations and alert policies',
  },
  system: {
    title: 'System Information',
    subtitle: 'Host operating system, hardware specs, and application metadata',
  },
};

const dom = {
  sidebarCollapseBtn: document.getElementById('sidebar-collapse-btn'),
  mobileMenuBtn: document.getElementById('mobile-menu-btn'),
  sidebarBackdrop: document.getElementById('sidebar-backdrop'),
  navItems: Array.from(document.querySelectorAll('.nav-item[data-route]')),
  navAlertBadge: document.getElementById('nav-alert-badge'),
  sidebarAppVersion: document.getElementById('sidebar-app-version'),
  pageTitle: document.getElementById('page-title'),
  pageSubtitle: document.getElementById('page-subtitle'),
  serverStatusPill: document.getElementById('server-status-pill'),
  serverStatusText: document.getElementById('server-status-text'),
  apiStatusPill: document.getElementById('api-status-pill'),
  apiStatusText: document.getElementById('api-status-text'),
  lastUpdatedText: document.getElementById('last-updated-text'),
  pollingToggleBtn: document.getElementById('polling-toggle-btn'),
  pollingToggleText: document.getElementById('polling-toggle-text'),
  manualRefreshBtn: document.getElementById('manual-refresh-btn'),
  connectionBanner: document.getElementById('connection-banner'),
  bannerTitle: document.getElementById('banner-title'),
  bannerDesc: document.getElementById('banner-desc'),
  bannerRetryBtn: document.getElementById('banner-retry-btn'),
  viewRoot: document.getElementById('view-root'),
};

const state = {
  currentRoute: 'overview',
  loading: true,
  pollingEnabled: true,
  refreshIntervalMs: DEFAULT_REFRESH_MS,
  inFlight: false,
  activeAbortController: null,
  statusPayload: null,
  statusOk: false,
  viewResult: null,
  lastHealthStatus: null,
  lastAlertsCount: 0,
  lastSuccessfulCollectionIso: null,
  history: {
    labels: [],
    cpu: [],
    ram: [],
    netRxKbps: [],
    netTxKbps: [],
  },
};

let activeView = null;
let pollTimer = null;

function resolveRouteFromHash() {
  const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
  return Object.hasOwn(ROUTE_META, raw) ? raw : 'overview';
}

function setPill(pillEl, textEl, label, tone) {
  pillEl.className = `status-pill ${tone}`;
  textEl.textContent = label;
}

function pushHistoryPoint(summaryData, timestampIso) {
  if (!summaryData) return;
  const cpuVal = summaryData?.cpu?.totalPercent;
  const ramVal = summaryData?.memory?.virtual?.percent;
  const rxBps = summaryData?.network?.rates?.downloadBytesPerSec;
  const txBps = summaryData?.network?.rates?.uploadBytesPerSec;

  if (!isNum(cpuVal) && !isNum(ramVal) && !isNum(rxBps) && !isNum(txBps)) {
    return;
  }

  state.history.labels.push(formatTimeOnly(timestampIso || new Date().toISOString()));
  state.history.cpu.push(isNum(cpuVal) ? +cpuVal.toFixed(1) : null);
  state.history.ram.push(isNum(ramVal) ? +ramVal.toFixed(1) : null);
  state.history.netRxKbps.push(isNum(rxBps) ? +(rxBps / 1024).toFixed(1) : null);
  state.history.netTxKbps.push(isNum(txBps) ? +(txBps / 1024).toFixed(1) : null);

  if (state.history.labels.length > MAX_HISTORY_POINTS) {
    state.history.labels.shift();
    state.history.cpu.shift();
    state.history.ram.shift();
    state.history.netRxKbps.shift();
    state.history.netTxKbps.shift();
  }
}

function isTelemetryStale() {
  if (state.viewResult?.data?.health?.stale === true) return true;
  const age = state.viewResult?.meta?.sampleAgeSec ?? state.statusPayload?.agent?.sampleAgeSec;
  return isNum(age) && age > STALE_AGE_FALLBACK_SEC;
}

function updateChrome() {
  const agent = state.statusPayload?.agent ?? null;
  const appVersion = state.statusPayload?.appVersion ?? '1.0.0';
  dom.sidebarAppVersion.textContent = `v${appVersion}`;

  const stale = isTelemetryStale();

  // Topbar Server & API Status Pills
  if (!state.statusOk) {
    setPill(dom.serverStatusPill, dom.serverStatusText, 'Server Offline', 'red');
    setPill(dom.apiStatusPill, dom.apiStatusText, 'API: Disconnected', 'red');
  } else if (!agent?.connected) {
    setPill(dom.serverStatusPill, dom.serverStatusText, 'Agent Offline', 'red');
    setPill(dom.apiStatusPill, dom.apiStatusText, 'API: Agent Disconnected', 'amber');
  } else {
    const healthStatus = state.viewResult?.data?.health?.status ?? state.lastHealthStatus;
    if (healthStatus === 'Critical') {
      setPill(dom.serverStatusPill, dom.serverStatusText, 'Server Critical', 'red');
    } else if (healthStatus === 'Degraded' || stale) {
      setPill(dom.serverStatusPill, dom.serverStatusText, 'Server Degraded', 'amber');
    } else {
      setPill(dom.serverStatusPill, dom.serverStatusText, 'Server Online', 'green');
    }

    const latencyLabel = isNum(agent.latencyMs) ? ` (${agent.latencyMs}ms)` : '';
    setPill(
      dom.apiStatusPill,
      dom.apiStatusText,
      stale ? `API: Stale${latencyLabel}` : `API: Connected${latencyLabel}`,
      stale ? 'amber' : 'green'
    );
  }

  // Alert count badge in sidebar
  const alerts = state.viewResult?.data?.alerts;
  const alertCount = Array.isArray(alerts) ? alerts.length : state.lastAlertsCount;
  if (alertCount > 0) {
    dom.navAlertBadge.textContent = String(alertCount);
    dom.navAlertBadge.classList.remove('hidden');
  } else {
    dom.navAlertBadge.classList.add('hidden');
  }

  // Display latest successful data collection timestamp
  dom.lastUpdatedText.textContent = state.lastSuccessfulCollectionIso
    ? `Collected: ${formatTimeOnly(state.lastSuccessfulCollectionIso)}`
    : 'Collected: --:--:--';

  // Connection / Stale Warning Banner
  const telemetryFailed = !state.statusOk || !agent?.connected || (state.viewResult && !state.viewResult.ok);
  if ((telemetryFailed || stale) && !state.loading) {
    dom.connectionBanner.classList.remove('hidden');
    if (!state.statusOk) {
      dom.connectionBanner.classList.add('error');
      dom.bannerTitle.textContent = 'ServerPulse Backend Unreachable';
      dom.bannerDesc.textContent =
        'Unable to reach the Express backend API. Live metrics are cleared and no simulated data is shown.';
    } else if (!agent?.connected) {
      dom.connectionBanner.classList.add('error');
      dom.bannerTitle.textContent = 'Python Monitoring Service Unavailable';
      dom.bannerDesc.textContent = state.lastSuccessfulCollectionIso
        ? `Private monitoring agent is unreachable (last successful collection at ${formatTimeOnly(state.lastSuccessfulCollectionIso)}). Retrying every 5 seconds.`
        : 'Private monitoring agent is not responding. Waiting for live OS telemetry.';
    } else if (stale) {
      dom.connectionBanner.classList.remove('error');
      const ageSec = state.viewResult?.meta?.sampleAgeSec ?? state.statusPayload?.agent?.sampleAgeSec;
      dom.bannerTitle.textContent = 'Stale Telemetry Warning';
      dom.bannerDesc.textContent = isNum(ageSec)
        ? `Latest OS metric snapshot is ${ageSec.toFixed(1)}s old (exceeding freshness limit). Check the Python sampler.`
        : 'Latest OS metric snapshot is stale. Check the Python background sampler.';
    } else {
      dom.connectionBanner.classList.remove('error');
      dom.bannerTitle.textContent = 'Live Telemetry Endpoint Unavailable';
      dom.bannerDesc.textContent =
        state.viewResult?.message ?? 'Awaiting real-time telemetry endpoint connection. Placeholder metrics are disabled.';
    }
  } else {
    dom.connectionBanner.classList.add('hidden');
  }
}

async function fetchActiveViewData(route, opts) {
  switch (route) {
    case 'overview':
      return api.getOverview(opts);
    case 'performance':
      return api.getPerformance(opts);
    case 'processes':
      return api.getProcesses(activeView?.getQueryParams?.() ?? {}, opts);
    case 'services':
      return api.getServices(activeView?.getQueryParams?.() ?? {}, opts);
    case 'alerts':
      return api.getAlerts(opts);
    case 'system':
      return api.getSystem(opts);
    default:
      return api.getOverview(opts);
  }
}

async function refreshData({ showLoading = false, forceCancelPrevious = false } = {}) {
  if (state.inFlight) {
    if (!forceCancelPrevious) return;
    if (state.activeAbortController) {
      state.activeAbortController.abort(new Error('SupersededByNavigation'));
    }
  }

  const controller = new AbortController();
  state.activeAbortController = controller;
  state.inFlight = true;
  dom.manualRefreshBtn.classList.add('spinning');

  if (showLoading) {
    state.loading = true;
    renderActiveView();
  }

  const requestRoute = state.currentRoute;
  const reqOpts = { signal: controller.signal };

  try {
    const [statusRes, viewRes] = await Promise.all([
      api.getStatus(reqOpts),
      fetchActiveViewData(requestRoute, reqOpts),
    ]);

    if (statusRes.aborted || viewRes.aborted || state.currentRoute !== requestRoute) {
      return;
    }

    state.statusOk = statusRes.ok;
    state.statusPayload = statusRes.data;
    state.viewResult = viewRes;

    if (isNum(statusRes.data?.refreshIntervalMs)) {
      state.refreshIntervalMs = statusRes.data.refreshIntervalMs;
    }

    if (viewRes.ok && viewRes.data) {
      state.lastSuccessfulCollectionIso =
        viewRes.meta?.collectedAt ?? viewRes.meta?.timestamp ?? new Date().toISOString();

      if (viewRes.data.health?.status) {
        state.lastHealthStatus = viewRes.data.health.status;
      }
      if (Array.isArray(viewRes.data.alerts)) {
        state.lastAlertsCount = viewRes.data.alerts.length;
      }
      if (requestRoute === 'overview' || requestRoute === 'performance') {
        pushHistoryPoint(viewRes.data, state.lastSuccessfulCollectionIso);
      }
    } else if (!statusRes.ok || !statusRes.data?.agent?.connected) {
      state.lastHealthStatus = null;
      state.lastAlertsCount = 0;
    }
  } finally {
    if (state.activeAbortController === controller) {
      state.activeAbortController = null;
      state.inFlight = false;
      state.loading = false;
      dom.manualRefreshBtn.classList.remove('spinning');
      updateChrome();
      renderActiveView();
    }
  }
}

function renderActiveView() {
  if (activeView) {
    activeView.render(dom.viewRoot, state);
  }
}

function createViewInstance(route) {
  const triggerFilterRefresh = () => {
    refreshData({ showLoading: false, forceCancelPrevious: true });
  };

  switch (route) {
    case 'overview':
      return createOverviewView();
    case 'performance':
      return createPerformanceView();
    case 'processes':
      return createProcessesView({ onFilterChange: triggerFilterRefresh });
    case 'services':
      return createServicesView({ onFilterChange: triggerFilterRefresh });
    case 'alerts':
      return createAlertsView();
    case 'system':
      return createSystemView();
    default:
      return createOverviewView();
  }
}

function navigateTo(route) {
  const targetRoute = Object.hasOwn(ROUTE_META, route) ? route : 'overview';
  if (activeView && typeof activeView.destroy === 'function') {
    activeView.destroy();
  }

  state.currentRoute = targetRoute;
  state.viewResult = null;
  activeView = createViewInstance(targetRoute);

  const meta = ROUTE_META[targetRoute];
  dom.pageTitle.textContent = meta.title;
  dom.pageSubtitle.textContent = meta.subtitle;
  document.title = `${meta.title} — ServerPulse`;

  for (const item of dom.navItems) {
    const isActive = item.dataset.route === targetRoute;
    item.classList.toggle('active', isActive);
    if (isActive) {
      item.setAttribute('aria-current', 'page');
    } else {
      item.removeAttribute('aria-current');
    }
  }

  closeMobileMenu();
  refreshData({ showLoading: true, forceCancelPrevious: true });
}

function scheduleNextPoll() {
  if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
  if (!state.pollingEnabled) return;

  pollTimer = setTimeout(async () => {
    await refreshData({ showLoading: false });
    scheduleNextPoll();
  }, state.refreshIntervalMs);
}

function setButtonLucideIcon(container, iconName) {
  const existing = container.querySelector('svg, i');
  const nextIcon = document.createElement('i');
  nextIcon.setAttribute('data-lucide', iconName);
  if (existing) {
    existing.replaceWith(nextIcon);
  } else {
    container.prepend(nextIcon);
  }
  refreshIcons(container);
}

function togglePolling() {
  state.pollingEnabled = !state.pollingEnabled;
  setButtonLucideIcon(dom.pollingToggleBtn, state.pollingEnabled ? 'pause' : 'play');
  dom.pollingToggleText.textContent = state.pollingEnabled ? '5s Live' : 'Paused';

  if (state.pollingEnabled) {
    refreshData({ showLoading: false }).then(scheduleNextPoll);
  } else if (pollTimer) {
    clearTimeout(pollTimer);
    pollTimer = null;
  }
}

function toggleDesktopSidebar() {
  const collapsed = document.body.classList.toggle('sidebar-collapsed');
  dom.sidebarCollapseBtn.setAttribute('aria-expanded', String(!collapsed));
  setButtonLucideIcon(
    dom.sidebarCollapseBtn,
    collapsed ? 'panel-left-open' : 'panel-left-close'
  );
  try {
    localStorage.setItem('serverpulse.sidebarCollapsed', collapsed ? '1' : '0');
  } catch {
    // Ignore storage errors in restricted browser modes
  }
}

function openMobileMenu() {
  document.body.classList.add('mobile-nav-open');
  dom.mobileMenuBtn.setAttribute('aria-expanded', 'true');
}

function closeMobileMenu() {
  document.body.classList.remove('mobile-nav-open');
  dom.mobileMenuBtn.setAttribute('aria-expanded', 'false');
}

function retryNow() {
  refreshData({ showLoading: false, forceCancelPrevious: true }).then(() => {
    if (state.pollingEnabled) scheduleNextPoll();
  });
}

function init() {
  try {
    if (localStorage.getItem('serverpulse.sidebarCollapsed') === '1') {
      document.body.classList.add('sidebar-collapsed');
      dom.sidebarCollapseBtn.setAttribute('aria-expanded', 'false');
      const iconEl = dom.sidebarCollapseBtn.querySelector('svg, i');
      if (iconEl) iconEl.setAttribute('data-lucide', 'panel-left-open');
    }
  } catch {
    // Ignore storage errors
  }

  dom.sidebarCollapseBtn.addEventListener('click', toggleDesktopSidebar);
  dom.mobileMenuBtn.addEventListener('click', () => {
    if (document.body.classList.contains('mobile-nav-open')) {
      closeMobileMenu();
    } else {
      openMobileMenu();
    }
  });
  dom.sidebarBackdrop.addEventListener('click', closeMobileMenu);
  dom.pollingToggleBtn.addEventListener('click', togglePolling);
  dom.manualRefreshBtn.addEventListener('click', retryNow);
  dom.bannerRetryBtn.addEventListener('click', retryNow);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMobileMenu();
  });

  window.addEventListener('hashchange', () => {
    navigateTo(resolveRouteFromHash());
  });

  refreshIcons(document);

  if (!window.location.hash) {
    window.location.hash = '#/overview';
  }
  navigateTo(resolveRouteFromHash());
  scheduleNextPoll();
}

init();
