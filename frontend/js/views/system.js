import {
  buildCard,
  clearNode,
  el,
  kvList,
  refreshIcons,
  skeletonKpiCard,
  statusPill,
} from '../components/ui.js';
import {
  formatBytes,
  formatTimestamp,
  formatUptime,
  isNum,
} from '../formatters.js';

export function createSystemView() {
  function render(container, state) {
    clearNode(container);
    const { statusPayload, viewResult, loading } = state;

    if (loading && !viewResult && !statusPayload) {
      container.appendChild(
        el('div', { className: 'grid-3col' }, [
          skeletonKpiCard({ title: 'Host & OS', iconName: 'server' }),
          skeletonKpiCard({ title: 'Hardware & Runtime', iconName: 'cpu' }),
          skeletonKpiCard({ title: 'Application Metadata', iconName: 'info' }),
        ])
      );
      refreshIcons(container);
      return;
    }

    const d = viewResult?.ok ? viewResult.data : null;
    const os = d?.os ?? null;
    const hw = d?.hardware ?? null;
    const runtime = d?.runtime ?? null;
    const appMeta = d?.application ?? null;
    const agent = statusPayload?.agent ?? null;

    const hostCard = buildCard({
      title: 'Host & Operating System',
      subtitle: 'Linux host identity and uptime metadata',
      iconName: 'server',
      badge: statusPill(d?.hostname ? 'Detected' : 'Unavailable', d?.hostname ? 'green' : 'muted'),
      content: kvList([
        { key: 'Hostname', value: d?.hostname ?? 'Unavailable', mono: true },
        { key: 'FQDN', value: d?.fqdn ?? 'Unavailable', mono: true },
        { key: 'Operating System', value: os?.prettyName ?? os?.name ?? 'Unavailable' },
        { key: 'Kernel Release', value: os?.kernel ?? 'Unavailable', mono: true },
        { key: 'Architecture', value: os?.arch ?? 'Unavailable', mono: true },
        { key: 'Boot Time', value: formatTimestamp(d?.bootTimeIso), mono: true },
        { key: 'Server Uptime', value: formatUptime(d?.uptimeSeconds), mono: true },
      ]),
    });

    const hardwareCard = buildCard({
      title: 'Hardware & Runtime',
      subtitle: 'Processor, memory capacity, and telemetry runtimes',
      iconName: 'cpu',
      content: kvList([
        { key: 'CPU Model', value: hw?.cpuModel ?? 'Unavailable' },
        {
          key: 'Physical / Logical Cores',
          value: isNum(hw?.physicalCores) && isNum(hw?.logicalCores)
            ? `${hw.physicalCores} physical / ${hw.logicalCores} logical`
            : 'Unavailable',
          mono: true,
        },
        { key: 'Total Memory', value: formatBytes(hw?.totalMemoryBytes), mono: true },
        { key: 'Python Version', value: runtime?.pythonVersion ?? 'Unavailable', mono: true },
        { key: 'psutil Version', value: runtime?.psutilVersion ?? agent?.psutilVersion ?? 'Unavailable', mono: true },
        { key: 'Node.js Runtime', value: appMeta?.nodeVersion ?? 'Active (v1.0.0 API)', mono: true },
      ]),
    });

    const appVersion = statusPayload?.appVersion ?? appMeta?.version ?? '1.0.0';
    const refreshSec = isNum(statusPayload?.refreshIntervalMs)
      ? `${(statusPayload.refreshIntervalMs / 1000).toFixed(0)}s`
      : '5s';

    const appCard = buildCard({
      title: 'ServerPulse Application',
      subtitle: 'Dashboard release and API connectivity status',
      iconName: 'info',
      badge: statusPill(
        agent?.connected ? 'Agent Connected' : 'Agent Offline',
        agent?.connected ? 'green' : 'amber'
      ),
      content: kvList([
        { key: 'Application Name', value: statusPayload?.appName ?? 'ServerPulse' },
        { key: 'Application Version', value: `v${appVersion}`, mono: true },
        { key: 'Backend Uptime', value: formatUptime(statusPayload?.uptimeSeconds), mono: true },
        {
          key: 'Agent Connection',
          value: agent?.connected ? 'Connected' : (agent?.errorCode ?? 'Disconnected'),
          mono: true,
        },
        {
          key: 'Agent Latency',
          value: isNum(agent?.latencyMs) ? `${agent.latencyMs} ms` : 'Unavailable',
          mono: true,
        },
        { key: 'Auto-Refresh Interval', value: refreshSec, mono: true },
        { key: 'Security Mode', value: 'Read-Only / Non-Root' },
      ]),
    });

    container.appendChild(el('section', { className: 'grid-3col' }, [hostCard, hardwareCard, appCard]));

    // Network Addresses Table (when available)
    const addrs = Array.isArray(d?.networkAddresses) ? d.networkAddresses : null;
    if (addrs && addrs.length > 0) {
      container.appendChild(
        buildCard({
          title: 'Host Network Addresses',
          subtitle: 'Configured interface IP addresses',
          iconName: 'globe',
          content: el('div', { className: 'table-wrap' }, [
            el('table', { className: 'data-table' }, [
              el('thead', {}, [
                el('tr', {}, [
                  el('th', { text: 'Interface' }),
                  el('th', { text: 'Family' }),
                  el('th', { text: 'Address' }),
                ]),
              ]),
              el(
                'tbody',
                {},
                addrs.map((a) =>
                  el('tr', {}, [
                    el('td', { className: 'mono', text: a.interface ?? '—' }),
                    el('td', { className: 'mono', text: a.family ?? '—' }),
                    el('td', { className: 'mono', text: a.address ?? '—' }),
                  ])
                )
              ),
            ]),
          ]),
        })
      );
    }

    refreshIcons(container);
  }

  return {
    render,
    destroy: () => {},
  };
}
