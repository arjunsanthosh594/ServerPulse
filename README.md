# ServerPulse — Real-Time Cloud Server Monitoring and Health Analysis System

**Version:** `1.0.0`

ServerPulse is a real-time, read-only, non-root Linux server monitoring and health analysis web application. It collects live operating system telemetry through a private Python/Flask/`psutil` agent, evaluates server health and sustained resource alerts in a Node.js/Express backend, and visualizes metrics across a six-page responsive dark dashboard.

> [!IMPORTANT]
> **Security Notice (Version 1.0):** ServerPulse v1.0 does not include user authentication. **Do not expose port `3000` or the dashboard publicly to the internet.** Keep port `5000` bound privately to `127.0.0.1` and restrict port `3000` access to `127.0.0.1`, a private VPC/VPN, or an SSH tunnel until authentication/reverse-proxy access controls are added.

---

## Architecture Overview

```text
┌─────────────────────────┐      HTTP REST / JSON       ┌──────────────────────────────┐
│  Web Browser            │ ◄─────────────────────────► │  Node.js + Express.js        │
│  (frontend/)            │   Port 3000 (5s Auto-Poll)  │  (server/)                   │
│  HTML5 / CSS3 / JS      │                             │  • Serves Static UI          │
│  Chart.js + Lucide      │                             │  • Health Score & Alerts     │
└─────────────────────────┘                             │  • Sanitized Error Handling  │
                                                        └──────────────┬───────────────┘
                                                                       │ Private HTTP REST
                                                                       │ MONITOR_API_URL
                                                                       │ (Timeout: 3500ms)
                                                                       ▼
┌─────────────────────────┐    Read-Only Non-Root       ┌──────────────────────────────┐
│  Ubuntu Linux Host      │ ◄─────────────────────────► │  Python + Flask + psutil     │
│  /proc, /sys, NICs,     │   2.0s Background Sampler   │  (agent/)                    │
│  Disks, systemd         │                             │  Bound to 127.0.0.1:5000     │
└─────────────────────────┘                             └──────────────────────────────┘
```

1. **Python Monitoring Agent (`agent/`):** Runs a thread-safe background sampler every `2.0` seconds (`SAMPLE_INTERVAL_SEC`) using `psutil`, `time.monotonic()`, and unprivileged read-only `systemctl show` commands. Binds privately to `127.0.0.1:5000`.
2. **Node.js Backend (`server/`):** Connects privately to `MONITOR_API_URL` (`http://127.0.0.1:5000`), computes weighted server health scores, detects sustained resource breaches and stale telemetry, serves static frontend assets from `frontend/`, and exposes `/health` + `/api/*` endpoints on port `3000`.
3. **Frontend Dashboard (`frontend/`):** Vanilla HTML5, CSS3, and ES6+ JavaScript with locally served Chart.js and Lucide Icons. Polls every `5.0` seconds with non-overlapping request cancellation, smooth in-place updates, safe `textContent` DOM rendering, and explicit loading/unavailable/error states (never displaying fabricated metrics).

---

## Core Features

- **Real-time Telemetry:** CPU utilization (total & per-core), CPU frequency, load averages (`1m`/`5m`/`15m`), RAM & swap allocation, disk partitions & read/write I/O counters, and monotonic network upload/download speeds.
- **Process & Service Inspection:** Read-only OS process table (interval CPU%, memory%, RSS, state, user, search/sort) and read-only `systemctl` service status monitoring (`docker`, `nginx`, `ssh` by default).
- **Server Health & Sustained Alerts:** Weighted 0–100 health score, severity-precedence status (`Healthy` / `Degraded` / `Critical`), sustained breach filtering (`SUSTAINED_BREACH_COUNT=3`), alert deduplication, and bounded in-memory session alert history.
- **Six Monitoring Pages:** `Overview`, `Performance`, `Processes`, `Services`, `Alerts`, and `System Information`.
- **Resilience & Security:** Zero-fake-data policy, explicit unavailable/stale telemetry states, sanitized upstream error responses (no internal URLs, env vars, or stack traces leaked), Helmet CSP headers, and non-root read-only operation.

---

## Thresholds & Health Score Policy

| Metric | Healthy | Warning | Critical | Max Weight |
| :--- | :--- | :--- | :--- | :---: |
| CPU Utilization | `< 70%` | `70%` to `< 90%` (`-12`) | `>= 90%` (`-25`) | `25` |
| Memory (RAM) Utilization | `< 75%` | `75%` to `< 90%` (`-12`) | `>= 90%` (`-25`) | `25` |
| Disk Peak Utilization | `< 80%` | `80%` to `< 95%` (`-10`) | `>= 95%` (`-20`) | `20` |
| Load Ratio (`1m / cores`) | `< 1.5` | `1.5` to `< 2.5` (`-5`) | `>= 2.5` (`-10`) | `10` |
| Swap Utilization | `< 60%` | `60%` to `< 85%` (`-5`) | `>= 85%` (`-10`) | `10` |
| Required Services (`REQUIRED_SERVICES`) | All active (`0`) | Transitioning / systemd unavailable (`-5`) | Failed / Inactive / Missing (`-10`) | `10` |

- **Severity Precedence:** Any active critical condition sets overall status to `Critical` regardless of numerical score; any active warning or unavailable/stale metric sets status to `Degraded`.
- **Startup Validation:** All warning thresholds are validated to be strictly lower than their corresponding critical thresholds.

---

## Migrating & Running on Ubuntu Linux

### 1. Transfer the Project to Ubuntu

Transfer the source repository without local `.env`, `node_modules`, or `.venv` directories (all excluded by `.gitignore`).

Using `rsync` from your workstation:
```bash
rsync -avz --exclude='.git' --exclude='node_modules' --exclude='.venv' --exclude='.env' \
  ./ServerPulse/ ubuntu@<ubuntu-host-ip>:~/ServerPulse/
```

Or via `git clone` once pushed to your repository:
```bash
git clone <your-repo-url> ~/ServerPulse
cd ~/ServerPulse
```

### 2. Install Prerequisites on Ubuntu (22.04 / 24.04 LTS)

```bash
sudo apt-get update
sudo apt-get install -y python3 python3-venv python3-pip curl

# Install Node.js 20.x LTS (if not already installed)
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt-get install -y nodejs

python3 --version
node --version
npm --version
```

### 3. Set Up the Python Monitoring Agent (`agent/`)

```bash
cd ~/ServerPulse/agent
python3 -m venv .venv
source .venv/bin/activate
python3 -m pip install --upgrade pip
pip install -r requirements.txt
cp .env.example .env
```

### 4. Set Up the Node.js Backend (`server/`)

```bash
cd ~/ServerPulse/server
npm ci
cp .env.example .env
```

### 5. Configure Environment Files

Review `agent/.env` and `server/.env` (both contain safe localhost defaults):
- `agent/.env`: `AGENT_HOST=127.0.0.1`, `AGENT_PORT=5000`, `SAMPLE_INTERVAL_SEC=2.0`, `MONITORED_SERVICES=docker,nginx,ssh`
- `server/.env`: `HOST=127.0.0.1`, `PORT=3000`, `MONITOR_API_URL=http://127.0.0.1:5000`, `AGENT_TIMEOUT_MS=3500`, `REFRESH_INTERVAL_MS=5000`

### 6. Start Both Services (as Non-Root User)

**Terminal 1 — Python Monitoring Agent (`127.0.0.1:5000`):**
```bash
cd ~/ServerPulse/agent
./.venv/bin/python app.py
```

**Terminal 2 — Node.js Backend & Web Dashboard (`127.0.0.1:3000`):**
```bash
cd ~/ServerPulse/server
npm start
```

To access the dashboard securely from your local browser over SSH without exposing port `3000` publicly:
```bash
ssh -L 3000:127.0.0.1:3000 ubuntu@<ubuntu-host-ip>
```
Then open `http://127.0.0.1:3000` locally.

---

## Automated Testing on Ubuntu

```bash
# Python agent unit & API tests
cd ~/ServerPulse
./agent/.venv/bin/pytest -v -c agent/pytest.ini --rootdir=agent agent/tests

# Node.js backend, health engine & API tests
npm --prefix ~/ServerPulse/server test
```

---

## Verifying Actual Ubuntu System Metrics

Compare ServerPulse API responses directly against standard Ubuntu commands:

```bash
# 1. Agent & Backend Health
curl -s http://127.0.0.1:5000/health | python3 -m json.tool
curl -s http://127.0.0.1:3000/health | python3 -m json.tool

# 2. Memory Parity (free -m vs /api/memory)
free -m
curl -s http://127.0.0.1:3000/api/memory | python3 -m json.tool

# 3. Disk Parity (df -h vs /api/disk)
df -h
curl -s http://127.0.0.1:3000/api/disk | python3 -m json.tool

# 4. Uptime & Load Average Parity (uptime vs /api/cpu & /api/system)
uptime
curl -s http://127.0.0.1:3000/api/cpu | python3 -m json.tool
curl -s http://127.0.0.1:3000/api/system | python3 -m json.tool

# 5. Read-only Systemd Service Status (systemctl vs /api/services)
systemctl show docker.service nginx.service ssh.service --no-page --property=Id,LoadState,ActiveState,SubState
curl -s http://127.0.0.1:3000/api/services | python3 -m json.tool
```

---

## API Documentation

### Python Monitoring Agent (`127.0.0.1:5000`)
- `GET /health` (alias `/api/v1/health`) — Agent status, `psutilVersion`, `sampleReady`, `sampleAgeSec`
- `GET /metrics` — Cached snapshot summary (`cpu`, `memory`, `disk`, `network`, `uptime`, `processes.top`, `services`, `system`)
- `GET /cpu` — Total/per-core CPU %, cores, frequency, load averages
- `GET /memory` — Virtual RAM and swap breakdown
- `GET /disk` — Eligible partitions, totals, read/write counters & rates
- `GET /network` — Cumulative counters, monotonic upload/download speeds, NIC interfaces
- `GET /processes?search=&sort=cpu|memory|pid|name&order=asc|desc&limit=100`
- `GET /services?status=all|active|inactive|failed|not-found&search=`
- `GET /system` — Hostname, FQDN, OS release, kernel, architecture, hardware, boot time, uptime, IP addresses

### Node.js Backend (`127.0.0.1:3000`)
All endpoints return `{ success, data, meta }` (or `{ success: false, error: { code, message }, meta }`):
- `GET /health` (alias `GET /api/status`) — Backend status + agent connectivity & latency
- `GET /api/version` — Application, Node.js, Python agent, and `psutil` versions
- `GET /api/metrics` (aliases `GET /api/dashboard/overview`, `GET /api/performance`) — Enriched metrics + health score & active alerts
- `GET /api/cpu`, `GET /api/memory`, `GET /api/disk`, `GET /api/network`
- `GET /api/processes`, `GET /api/services`, `GET /api/system`, `GET /api/alerts`

Error codes: `AGENT_UNREACHABLE` (`503`), `TELEMETRY_NOT_READY` (`503`), `AGENT_TIMEOUT` (`504`), `AGENT_UPSTREAM_ERROR` (`502`), `INVALID_PARAMETER` (`400`), `NOT_FOUND` (`404`).

---

## Troubleshooting

- **Dashboard shows "Python Monitoring Service Unavailable" (`503`):** Verify the Python agent is running (`curl http://127.0.0.1:5000/health`) and `MONITOR_API_URL=http://127.0.0.1:5000` in `server/.env`.
- **`npm ci` fails due to permissions or stale cache:** Ensure Node.js `20+` is installed and run `npm cache clean --force && npm ci` inside `server/`.
- **Services page shows `not-found` for `docker` / `nginx` / `ssh`:** Normal if those packages are not installed on the host. Update `MONITORED_SERVICES` in `agent/.env` to match your host's units (on Ubuntu, OpenSSH is typically `ssh` or `sshd`).
- **Services page shows "Systemd Not Available on Host":** Expected inside containers without systemd PID 1 or on non-Linux OSes. Run the Python agent directly on the Ubuntu host.
- **Process list omits root-owned details:** ServerPulse runs without root privileges by design; restricted kernel/root fields return `restricted`/`Unavailable` safely.

---

## Known Limitations (Version 1.0)

- **No Authentication:** Must not be exposed publicly on `0.0.0.0` without network restrictions or an authenticating reverse proxy.
- **No Persistent Storage:** Alert history and rolling chart windows are kept in memory only and reset when the backend restarts or the browser reloads.
- **Single-Host Scope:** Monitors one host per instance; multi-server aggregation, process termination, and service control are excluded by design.
- **DevOps Deferred:** Docker, Terraform, Ansible, `systemd` service units, and Jenkins pipelines are reserved for the next deployment phase.
