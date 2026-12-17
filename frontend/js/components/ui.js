/**
 * Safe DOM element builder and reusable UI components.
 * All dynamic text uses textContent to prevent DOM XSS from OS strings.
 */

export function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);

  for (const [key, value] of Object.entries(attrs)) {
    if (value === null || value === undefined || value === false) continue;
    if (key === 'className') {
      node.className = value;
    } else if (key === 'dataset' && typeof value === 'object') {
      for (const [dKey, dVal] of Object.entries(value)) {
        if (dVal !== undefined && dVal !== null) {
          node.dataset[dKey] = String(dVal);
        }
      }
    } else if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value);
    } else if (key === 'text') {
      node.textContent = String(value);
    } else {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }

  const list = Array.isArray(children) ? children : [children];
  for (const child of list) {
    if (child === null || child === undefined || child === false) continue;
    if (typeof child === 'string' || typeof child === 'number') {
      node.appendChild(document.createTextNode(String(child)));
    } else {
      node.appendChild(child);
    }
  }

  return node;
}

export function clearNode(node) {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

export function icon(name) {
  return el('i', { 'data-lucide': name });
}

export function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  }
}

export function statusPill(label, tone = 'muted') {
  return el('span', { className: `status-pill ${tone}` }, [
    el('span', { className: 'status-dot' }),
    el('span', { text: label }),
  ]);
}

export function updateStatusPill(pillEl, label, tone = 'muted') {
  pillEl.className = `status-pill ${tone}`;
  const textSpan = pillEl.querySelectorAll('span')[1];
  if (textSpan) textSpan.textContent = label;
}

export function progressBar(percent, tone = 'blue') {
  const clamped = typeof percent === 'number' && Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : 0;
  const fill = el('div', { className: `progress-fill ${tone}` });
  fill.style.width = `${clamped}%`;
  return el('div', { className: 'progress-track' }, [fill]);
}

export function updateProgressBar(trackEl, percent, tone = 'blue') {
  const fill = trackEl.firstElementChild;
  if (!fill) return;
  const clamped = typeof percent === 'number' && Number.isFinite(percent)
    ? Math.max(0, Math.min(100, percent))
    : 0;
  fill.className = `progress-fill ${tone}`;
  fill.style.width = `${clamped}%`;
}

export function emptyState({ iconName = 'database-zap', title, description }) {
  return el('div', { className: 'empty-state' }, [
    icon(iconName),
    el('div', { className: 'empty-state-title', text: title }),
    el('div', { className: 'empty-state-desc', text: description }),
  ]);
}

export function skeletonKpiCard({ title, iconName }) {
  return el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('div', { className: 'card-title-group' }, [
        el('div', { className: 'card-icon' }, [icon(iconName)]),
        el('h2', { className: 'card-title', text: title }),
      ]),
      statusPill('Loading', 'muted'),
    ]),
    el('div', { className: 'skeleton skeleton-kpi' }),
    el('div', { className: 'skeleton skeleton-line' }),
    el('div', { className: 'progress-track' }),
  ]);
}

export function kpiCard({
  title,
  iconName,
  valueText,
  isUnavailable = false,
  badgeText,
  badgeTone = 'muted',
  leftMeta,
  rightMeta,
  percent = null,
  barTone = 'blue',
}) {
  return el('section', { className: 'card' }, [
    el('div', { className: 'card-header' }, [
      el('div', { className: 'card-title-group' }, [
        el('div', { className: 'card-icon' }, [icon(iconName)]),
        el('h2', { className: 'card-title', text: title }),
      ]),
      statusPill(badgeText, badgeTone),
    ]),
    el('div', {
      className: `kpi-value${isUnavailable ? ' muted' : ''}`,
      text: valueText,
    }),
    el('div', { className: 'kpi-meta' }, [
      el('span', { text: leftMeta }),
      el('span', { className: 'mono', text: rightMeta }),
    ]),
    progressBar(percent, barTone),
  ]);
}

export function buildCard({ title, subtitle = null, iconName = null, badge = null, content, className = '' }) {
  const headerChildren = [
    el('div', { className: 'card-title-group' }, [
      iconName ? el('div', { className: 'card-icon' }, [icon(iconName)]) : null,
      el('div', {}, [
        el('h2', { className: 'card-title', text: title }),
        subtitle ? el('p', { className: 'card-subtitle', text: subtitle }) : null,
      ]),
    ]),
    badge,
  ];

  return el('section', { className: `card ${className}`.trim() }, [
    el('div', { className: 'card-header' }, headerChildren),
    content,
  ]);
}

export function kvList(rows) {
  return el(
    'div',
    { className: 'kv-list' },
    rows.map(({ key, value, mono = false }) =>
      el('div', { className: 'kv-row' }, [
        el('span', { className: 'kv-key', text: key }),
        el('span', { className: `kv-val${mono ? ' mono' : ''}`, text: value }),
      ])
    )
  );
}
