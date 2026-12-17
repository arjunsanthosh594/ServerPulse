import {
  buildCard,
  clearNode,
  el,
  emptyState,
  icon,
  refreshIcons,
  skeletonKpiCard,
  statusPill,
} from '../components/ui.js';
import { isNum } from '../formatters.js';

function serviceTone(activeState) {
  switch (activeState) {
    case 'active':
      return 'green';
    case 'failed':
      return 'red';
    case 'activating':
    case 'deactivating':
    case 'reloading':
      return 'amber';
    default:
      return 'muted';
  }
}

export function createServicesView({ onFilterChange }) {
  const localFilter = {
    status: 'all',
    search: '',
  };

  let mounted = false;
  let refs = null;
  let searchDebounce = null;

  function mountShell(container) {
    clearNode(container);

    const totalVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const activeVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const inactiveVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const failedVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });

    const summaryStrip = el('section', { className: 'summary-strip' }, [
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Total Units' }),
        totalVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Active' }),
        activeVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Inactive' }),
        inactiveVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Failed' }),
        failedVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Control Mode' }),
        el('span', { className: 'summary-tile-value', text: 'Read-Only (systemctl)' }),
      ]),
    ]);

    const tabButtons = [
      { key: 'all', label: 'All' },
      { key: 'active', label: 'Active' },
      { key: 'failed', label: 'Failed' },
      { key: 'inactive', label: 'Inactive' },
    ].map((tab) => {
      const btn = el('button', {
        type: 'button',
        className: `filter-tab${localFilter.status === tab.key ? ' active' : ''}`,
        text: tab.label,
        dataset: { statusKey: tab.key },
        onClick: () => {
          localFilter.status = tab.key;
          for (const b of tabButtons) {
            b.classList.toggle('active', b.dataset.statusKey === tab.key);
          }
          onFilterChange({ ...localFilter });
        },
      });
      return btn;
    });

    const filterTabs = el(
      'div',
      { className: 'filter-tabs', role: 'tablist', 'aria-label': 'Filter services by status' },
      tabButtons
    );

    const searchInput = el('input', {
      type: 'search',
      className: 'input-control',
      placeholder: 'Search service unit or description...',
      value: localFilter.search,
      'aria-label': 'Search Linux services',
      onInput: (e) => {
        localFilter.search = e.target.value;
        if (searchDebounce) clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => onFilterChange({ ...localFilter }), 220);
      },
    });

    const toolbar = el('div', { className: 'toolbar' }, [
      el('div', { className: 'input-search-wrap' }, [icon('search'), searchInput]),
      filterTabs,
    ]);

    const tableHost = el('div');

    container.appendChild(summaryStrip);
    container.appendChild(
      buildCard({
        title: 'Linux Systemd Services',
        subtitle: 'Unprivileged read-only unit status inspection',
        iconName: 'server-cog',
        content: el('div', { style: 'display:flex;flex-direction:column;gap:14px;' }, [
          toolbar,
          tableHost,
        ]),
      })
    );

    refreshIcons(container);
    refs = { totalVal, activeVal, inactiveVal, failedVal, tableHost };
    mounted = true;
  }

  function updateInPlace(state) {
    if (!refs) return;
    const d = state.viewResult?.ok ? state.viewResult.data : null;
    const counts = d?.counts ?? null;
    const services = Array.isArray(d?.services) ? d.services : null;
    const systemdAvailable = d?.available ?? null;
    const unavailableReason = d?.unavailableReason ?? null;

    refs.totalVal.textContent = isNum(counts?.total) ? String(counts.total) : 'Unavailable';
    refs.activeVal.textContent = isNum(counts?.active) ? String(counts.active) : 'Unavailable';
    refs.inactiveVal.textContent = isNum(counts?.inactive) ? String(counts.inactive) : 'Unavailable';
    refs.failedVal.textContent = isNum(counts?.failed) ? String(counts.failed) : 'Unavailable';

    clearNode(refs.tableHost);

    if (!d) {
      refs.tableHost.appendChild(
        emptyState({
          iconName: 'server-off',
          title: 'Service Telemetry Unavailable',
          description: 'Systemd service statuses will appear once the monitoring API is connected.',
        })
      );
    } else if (systemdAvailable === false) {
      refs.tableHost.appendChild(
        emptyState({
          iconName: 'server-off',
          title: 'Systemd Not Available on Host',
          description: unavailableReason ?? 'The monitored host does not expose systemd service units.',
        })
      );
    } else if (!services || services.length === 0) {
      refs.tableHost.appendChild(
        emptyState({
          iconName: 'search-x',
          title: 'No Services Match Filter',
          description: 'No systemd units matched the active status filter or search query.',
        })
      );
    } else {
      const needle = localFilter.search.trim().toLowerCase();
      const filtered = services.filter((svc) => {
        const matchesStatus = localFilter.status === 'all' || svc.active === localFilter.status;
        const matchesSearch =
          !needle ||
          (svc.unit ?? '').toLowerCase().includes(needle) ||
          (svc.description ?? '').toLowerCase().includes(needle);
        return matchesStatus && matchesSearch;
      });

      if (filtered.length === 0) {
        refs.tableHost.appendChild(
          emptyState({
            iconName: 'search-x',
            title: 'No Services Match Filter',
            description: 'Try selecting All or clearing your service search input.',
          })
        );
      } else {
        refs.tableHost.appendChild(
          el('div', { className: 'table-wrap' }, [
            el('table', { className: 'data-table' }, [
              el('thead', {}, [
                el('tr', {}, [
                  el('th', { text: 'Unit Name' }),
                  el('th', { text: 'Tier' }),
                  el('th', { text: 'Load' }),
                  el('th', { text: 'Status' }),
                  el('th', { text: 'Sub-State' }),
                  el('th', { text: 'Description' }),
                ]),
              ]),
              el(
                'tbody',
                {},
                filtered.map((svc) =>
                  el('tr', {}, [
                    el('td', { className: 'mono', text: svc.unit ?? '—' }),
                    el('td', {}, [
                      statusPill(
                        svc.required ? 'Required' : 'Optional',
                        svc.required ? 'blue' : 'muted'
                      ),
                    ]),
                    el('td', { className: 'mono', text: svc.load ?? '—' }),
                    el('td', {}, [statusPill(svc.active ?? 'unknown', serviceTone(svc.active))]),
                    el('td', { className: 'mono', text: svc.sub ?? '—' }),
                    el('td', { text: svc.description ?? '—' }),
                  ])
                )
              ),
            ]),
          ])
        );
      }
    }

    refreshIcons(refs.tableHost);
  }

  function render(container, state) {
    if (state.loading && !state.viewResult) {
      mounted = false;
      clearNode(container);
      container.appendChild(
        el('div', { className: 'grid-2col' }, [
          skeletonKpiCard({ title: 'Linux System Services', iconName: 'server-cog' }),
          skeletonKpiCard({ title: 'Service Health Summary', iconName: 'shield-check' }),
        ])
      );
      refreshIcons(container);
      return;
    }

    if (!mounted) {
      mountShell(container);
    }
    updateInPlace(state);
  }

  return {
    render,
    destroy: () => {
      mounted = false;
      refs = null;
      if (searchDebounce) clearTimeout(searchDebounce);
    },
    getQueryParams: () => ({ ...localFilter }),
  };
}
