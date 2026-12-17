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
import {
  formatBytes,
  formatPercent,
  formatTimestamp,
  isNum,
} from '../formatters.js';

function processStateTone(status) {
  switch (status) {
    case 'running':
      return 'green';
    case 'sleeping':
    case 'idle':
      return 'blue';
    case 'zombie':
    case 'stopped':
      return 'amber';
    default:
      return 'muted';
  }
}

export function createProcessesView({ onFilterChange }) {
  const localFilter = {
    search: '',
    sort: 'cpu',
    order: 'desc',
  };

  let mounted = false;
  let refs = null;
  let searchDebounce = null;

  function mountShell(container) {
    clearNode(container);

    const totalVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const runningVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const sleepingVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });
    const otherVal = el('span', { className: 'summary-tile-value mono', text: 'Unavailable' });

    const summaryStrip = el('section', { className: 'summary-strip' }, [
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Total Processes' }),
        totalVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Running' }),
        runningVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Sleeping / Idle' }),
        sleepingVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Stopped / Zombie' }),
        otherVal,
      ]),
      el('div', { className: 'summary-tile' }, [
        el('span', { className: 'summary-tile-label', text: 'Operation Mode' }),
        el('span', { className: 'summary-tile-value', text: 'Read-Only Inspection' }),
      ]),
    ]);

    const searchInput = el('input', {
      type: 'search',
      className: 'input-control',
      placeholder: 'Filter by process name, PID, or user...',
      value: localFilter.search,
      'aria-label': 'Filter processes',
      onInput: (e) => {
        localFilter.search = e.target.value;
        if (searchDebounce) clearTimeout(searchDebounce);
        searchDebounce = setTimeout(() => onFilterChange({ ...localFilter }), 220);
      },
    });

    const sortSelect = el(
      'select',
      {
        className: 'select-control',
        'aria-label': 'Sort processes by',
        onChange: (e) => {
          localFilter.sort = e.target.value;
          onFilterChange({ ...localFilter });
        },
      },
      [
        el('option', { value: 'cpu', text: 'Sort by CPU %', selected: localFilter.sort === 'cpu' }),
        el('option', { value: 'memory', text: 'Sort by Memory %', selected: localFilter.sort === 'memory' }),
        el('option', { value: 'pid', text: 'Sort by PID', selected: localFilter.sort === 'pid' }),
        el('option', { value: 'name', text: 'Sort by Name', selected: localFilter.sort === 'name' }),
      ]
    );

    const orderText = el('span', { text: localFilter.order === 'desc' ? 'Descending' : 'Ascending' });
    const orderBtn = el(
      'button',
      {
        type: 'button',
        className: 'btn',
        onClick: () => {
          localFilter.order = localFilter.order === 'desc' ? 'asc' : 'desc';
          orderText.textContent = localFilter.order === 'desc' ? 'Descending' : 'Ascending';
          const nextIcon = el('i', {
            'data-lucide': localFilter.order === 'desc' ? 'arrow-down-wide-narrow' : 'arrow-up-narrow-wide',
          });
          const curIcon = orderBtn.querySelector('svg, i');
          if (curIcon) curIcon.replaceWith(nextIcon);
          refreshIcons(orderBtn);
          onFilterChange({ ...localFilter });
        },
      },
      [icon(localFilter.order === 'desc' ? 'arrow-down-wide-narrow' : 'arrow-up-narrow-wide'), orderText]
    );

    const toolbar = el('div', { className: 'toolbar' }, [
      el('div', { className: 'input-search-wrap' }, [icon('search'), searchInput]),
      el('div', { className: 'toolbar-group' }, [sortSelect, orderBtn]),
    ]);

    const tableHost = el('div');

    container.appendChild(summaryStrip);
    container.appendChild(
      buildCard({
        title: 'Running OS Processes',
        subtitle: 'Live read-only process table sampled across active CPU intervals',
        iconName: 'list-tree',
        content: el('div', { style: 'display:flex;flex-direction:column;gap:14px;' }, [
          toolbar,
          tableHost,
        ]),
      })
    );

    refreshIcons(container);
    refs = { totalVal, runningVal, sleepingVal, otherVal, tableHost };
    mounted = true;
  }

  function updateInPlace(state) {
    if (!refs) return;
    const d = state.viewResult?.ok ? state.viewResult.data : null;
    const counts = d?.counts ?? null;
    const processes = Array.isArray(d?.processes) ? d.processes : null;

    refs.totalVal.textContent = isNum(counts?.total) ? String(counts.total) : 'Unavailable';
    refs.runningVal.textContent = isNum(counts?.running) ? String(counts.running) : 'Unavailable';
    refs.sleepingVal.textContent = isNum(counts?.sleeping) ? String(counts.sleeping) : 'Unavailable';
    refs.otherVal.textContent = isNum(counts?.other) ? String(counts.other) : 'Unavailable';

    clearNode(refs.tableHost);

    if (!processes) {
      refs.tableHost.appendChild(
        emptyState({
          iconName: 'list-tree',
          title: 'Process Telemetry Unavailable',
          description: 'Live OS process lists will appear automatically once the monitoring API is connected.',
        })
      );
    } else {
      const needle = localFilter.search.trim().toLowerCase();
      const filtered = needle
        ? processes.filter(
            (p) =>
              String(p.pid).includes(needle) ||
              (p.name ?? '').toLowerCase().includes(needle) ||
              (p.user ?? '').toLowerCase().includes(needle)
          )
        : processes;

      if (filtered.length === 0) {
        refs.tableHost.appendChild(
          emptyState({
            iconName: 'search-x',
            title: 'No Matching Processes',
            description: 'Adjust or clear your process search query to view active processes.',
          })
        );
      } else {
        refs.tableHost.appendChild(
          el('div', { className: 'table-wrap' }, [
            el('table', { className: 'data-table' }, [
              el('thead', {}, [
                el('tr', {}, [
                  el('th', { text: 'PID' }),
                  el('th', { text: 'Process Name' }),
                  el('th', { text: 'User' }),
                  el('th', { text: 'State' }),
                  el('th', { text: 'CPU %' }),
                  el('th', { text: 'Memory %' }),
                  el('th', { text: 'RSS Memory' }),
                  el('th', { text: 'Started' }),
                ]),
              ]),
              el(
                'tbody',
                {},
                filtered.map((proc) =>
                  el('tr', {}, [
                    el('td', { className: 'mono', text: String(proc.pid ?? '—') }),
                    el('td', { text: proc.name ?? 'unknown' }),
                    el('td', { text: proc.user ?? 'restricted' }),
                    el('td', {}, [statusPill(proc.status ?? 'unknown', processStateTone(proc.status))]),
                    el('td', { className: 'mono', text: formatPercent(proc.cpuPercent) }),
                    el('td', { className: 'mono', text: formatPercent(proc.memoryPercent) }),
                    el('td', { className: 'mono', text: formatBytes(proc.memoryRssBytes) }),
                    el('td', { className: 'mono', text: formatTimestamp(proc.createTimeIso) }),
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
          skeletonKpiCard({ title: 'Running Processes', iconName: 'list-tree' }),
          skeletonKpiCard({ title: 'Process Distribution', iconName: 'activity' }),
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
