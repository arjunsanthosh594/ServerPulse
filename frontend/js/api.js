/**
 * Frontend REST API client for ServerPulse.
 * Supports external AbortSignal cancellation to prevent overlapping route/poll requests.
 */

const REQUEST_TIMEOUT_MS = 4500;

async function fetchJson(url, { signal: externalSignal } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('RequestTimeout')), REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort(externalSignal.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    });

    let body = null;
    try {
      body = await response.json();
    } catch {
      body = null;
    }

    if (!response.ok) {
      return {
        ok: false,
        aborted: false,
        status: response.status,
        data: null,
        meta: body?.meta ?? null,
        errorCode: body?.error?.code ?? (response.status === 404 ? 'ENDPOINT_NOT_READY' : 'API_ERROR'),
        message:
          body?.error?.message ??
          (response.status === 404
            ? 'Live telemetry endpoint is awaiting backend integration.'
            : 'Monitoring data is currently unavailable.'),
      };
    }

    return {
      ok: Boolean(body?.success),
      aborted: false,
      status: response.status,
      data: body?.data ?? null,
      meta: body?.meta ?? null,
      errorCode: null,
      message: null,
    };
  } catch (err) {
    const abortedExternally = Boolean(externalSignal?.aborted);
    const isTimeout = !abortedExternally && err && err.name === 'AbortError';
    return {
      ok: false,
      aborted: abortedExternally,
      status: 0,
      data: null,
      meta: null,
      errorCode: abortedExternally
        ? 'REQUEST_CANCELLED'
        : isTimeout
          ? 'REQUEST_TIMEOUT'
          : 'BACKEND_UNREACHABLE',
      message: isTimeout
        ? 'Monitoring API request timed out.'
        : 'Unable to connect to the ServerPulse backend.',
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export const api = {
  getStatus: (opts) => fetchJson('/api/status', opts),
  getOverview: (opts) => fetchJson('/api/metrics', opts),
  getPerformance: (opts) => fetchJson('/api/performance', opts),
  getProcesses: (params = {}, opts) => {
    const clean = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        clean[k] = v;
      }
    }
    const qs = new URLSearchParams(clean).toString();
    return fetchJson(`/api/processes${qs ? `?${qs}` : ''}`, opts);
  },
  getServices: (params = {}, opts) => {
    const clean = {};
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && String(v).trim() !== '') {
        clean[k] = v;
      }
    }
    const qs = new URLSearchParams(clean).toString();
    return fetchJson(`/api/services${qs ? `?${qs}` : ''}`, opts);
  },
  getAlerts: (opts) => fetchJson('/api/alerts', opts),
  getSystem: (opts) => fetchJson('/api/system', opts),
  getVersion: (opts) => fetchJson('/api/version', opts),
};
