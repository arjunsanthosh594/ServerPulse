/**
 * Private HTTP client for communicating with the Python Flask monitoring agent.
 * Sanitizes all upstream errors so internal URLs, ports, env vars, or stack traces never leak.
 */

export class UpstreamAgentError extends Error {
  constructor({ statusCode, code, message, latencyMs = null }) {
    super(message);
    this.name = 'UpstreamAgentError';
    this.statusCode = statusCode;
    this.code = code;
    this.latencyMs = latencyMs;
  }
}

export function createAgentClient({
  monitorApiUrl,
  agentTimeoutMs,
  fetchImpl = fetch,
}) {
  const baseUrl = monitorApiUrl.replace(/\/+$/, '');

  async function requestJson(endpointPath, queryParams = null) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), agentTimeoutMs);
    const startMs = performance.now();

    let url = `${baseUrl}${endpointPath}`;
    if (queryParams && typeof queryParams === 'object') {
      const qs = new URLSearchParams();
      for (const [k, v] of Object.entries(queryParams)) {
        if (v !== undefined && v !== null && String(v).trim() !== '') {
          qs.set(k, String(v));
        }
      }
      const encoded = qs.toString();
      if (encoded) url = `${url}?${encoded}`;
    }

    try {
      const response = await fetchImpl(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });

      const latencyMs = Math.max(0, Math.round(performance.now() - startMs));

      let body = null;
      try {
        body = await response.json();
      } catch {
        body = null;
      }

      if (!response.ok) {
        const upstreamCode = body?.error?.code;
        if (response.status === 400 && upstreamCode === 'INVALID_PARAMETER') {
          return {
            ok: false,
            statusCode: 400,
            latencyMs,
            errorCode: 'INVALID_PARAMETER',
            message: body?.error?.message ?? 'Invalid query parameter.',
            data: null,
            meta: null,
          };
        }
        if (response.status === 503 || upstreamCode === 'TELEMETRY_NOT_READY') {
          return {
            ok: false,
            statusCode: 503,
            latencyMs,
            errorCode: 'TELEMETRY_NOT_READY',
            message: 'Monitoring telemetry snapshot is not ready yet.',
            data: null,
            meta: null,
          };
        }
        return {
          ok: false,
          statusCode: 502,
          latencyMs,
          errorCode: 'AGENT_UPSTREAM_ERROR',
          message: 'Monitoring agent returned an unexpected error.',
          data: null,
          meta: null,
        };
      }

      if (!body || typeof body !== 'object') {
        return {
          ok: false,
          statusCode: 502,
          latencyMs,
          errorCode: 'AGENT_INVALID_RESPONSE',
          message: 'Monitoring agent returned an invalid JSON payload.',
          data: null,
          meta: null,
        };
      }

      return {
        ok: true,
        statusCode: response.status,
        latencyMs,
        errorCode: null,
        message: null,
        data: body.data ?? body,
        meta: body.meta ?? null,
      };
    } catch (err) {
      const latencyMs = Math.max(0, Math.round(performance.now() - startMs));
      const isTimeout = err && (err.name === 'AbortError' || err.code === 'ABORT_ERR');
      return {
        ok: false,
        statusCode: isTimeout ? 504 : 503,
        latencyMs,
        errorCode: isTimeout ? 'AGENT_TIMEOUT' : 'AGENT_UNREACHABLE',
        message: isTimeout
          ? 'Monitoring agent request timed out.'
          : 'Monitoring agent is currently unreachable.',
        data: null,
        meta: null,
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchOrThrow(endpointPath, queryParams = null) {
    const result = await requestJson(endpointPath, queryParams);
    if (!result.ok) {
      throw new UpstreamAgentError({
        statusCode: result.statusCode,
        code: result.errorCode,
        message: result.message,
        latencyMs: result.latencyMs,
      });
    }
    return result;
  }

  async function checkHealth() {
    const result = await requestJson('/health');
    if (!result.ok || !result.data) {
      return {
        connected: false,
        status: 'unavailable',
        latencyMs: null,
        version: null,
        psutilVersion: null,
        sampleReady: false,
        sampleAgeSec: null,
        errorCode: result.errorCode,
      };
    }

    return {
      connected: true,
      status: result.data.status === 'ok' ? 'ok' : 'degraded',
      latencyMs: result.latencyMs,
      version: typeof result.data.agentVersion === 'string' ? result.data.agentVersion : null,
      psutilVersion: typeof result.data.psutilVersion === 'string' ? result.data.psutilVersion : null,
      sampleReady: Boolean(result.data.sampleReady),
      sampleAgeSec: typeof result.data.sampleAgeSec === 'number' ? result.data.sampleAgeSec : null,
      errorCode: null,
    };
  }

  return {
    requestJson,
    fetchOrThrow,
    checkHealth,
    getMetrics: () => fetchOrThrow('/metrics'),
    getCpu: () => fetchOrThrow('/cpu'),
    getMemory: () => fetchOrThrow('/memory'),
    getDisk: () => fetchOrThrow('/disk'),
    getNetwork: () => fetchOrThrow('/network'),
    getProcesses: (params) => fetchOrThrow('/processes', params),
    getServices: (params) => fetchOrThrow('/services', params),
    getSystem: () => fetchOrThrow('/system'),
  };
}
