<p align="center">
  <img src="assets/wordmark.svg" width="600" alt="Pulse">
</p>
<p align="center">
  <strong>Self-hosted uptime monitoring, incident alerts, and public status pages</strong>
</p>
<p align="center">
  <a href="https://github.com/MMitsuha/Pulse/actions/workflows/ci.yml"><img src="https://github.com/MMitsuha/Pulse/actions/workflows/ci.yml/badge.svg?branch=main" alt="Pulse CI"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5145dc" alt="MIT License"></a>
  <a href="docs/deployment.md"><img src="https://img.shields.io/badge/Docker-Compose-2563eb?logo=docker&amp;logoColor=white" alt="Docker Compose"></a>
</p>
<p align="center">
  <a href="#quick-start">Quick start</a>　·　<a href="#alert-policies">Alert policies</a>　·　<a href="#documentation">Documentation</a>　·　<a href="README.md">简体中文</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/overview-en-dark.png">
  <img src="docs/images/overview-en-light.png" width="100%" alt="Pulse dashboard showing 12 services, 24 hours of response times, and recent incidents">
</picture>

Pulse checks websites, APIs, and scheduled jobs. When a service fails, inspect the last request, acknowledge the incident, leave a note for the next shift, and see which notifications reached their destination. Give customers a separate status page with public service names, groups, and announcements.

Run Pulse in one container with SQLite, or connect PostgreSQL. No Redis required.

## Quick start

With Git, Docker, and Docker Compose v2 installed, run the following commands.

```bash
git clone https://github.com/MMitsuha/Pulse.git
cd Pulse
docker compose up -d
```

Open **[http://127.0.0.1:3001](http://127.0.0.1:3001)** and create the first administrator account. The first launch builds the image from source. Use `docker compose ps` to check readiness.

**Try a local check.** Go to **Monitors → Add monitor**, choose HTTP / HTTPS, and enter `http://127.0.0.1:3001/healthz`. As an administrator, enable **Allow all reserved addresses** for this monitor and save. Pulse will check its own health endpoint from inside the container.

> [!IMPORTANT]
> Only monitor services you own or have permission to check. The default port binds to loopback. [Configure HTTPS and a setup code](docs/deployment.md) before exposing the console. Back up the database and instance master key before upgrades.

## Alert policies

A single timeout on the payments API might resolve on its own. A sustained outage needs an owner. Here is one policy you can build in the console for services tagged `production`.

| Trigger                                    | Action                                                           |
| ------------------------------------------ | ---------------------------------------------------------------- |
| First failed check                         | Open an incident without paging anyone                           |
| Three consecutive failures                 | Notify the on-call team via Telegram                             |
| Five minutes into an unacknowledged outage | Escalate by email                                                |
| Service recovers                           | Send the outage duration to the channels that received the alert |

Set the monitor failure threshold to 1 and the alert rule threshold to 3. This starts the incident clock on the first failure while delaying the first notification. [Configuration guide](docs/alerts.md) · [Rule editor](docs/images/rule-editor.png)

Choose from **Telegram, Discord, SMTP email, webhooks, Bark, ntfy, Gotify, Feishu, WeCom, and DingTalk**. Pulse saves messages to a persistent outbox before delivery and resumes queued work after restarts. Retries reuse the delivery ID. End-to-end deduplication depends on the receiving service.

## Operations

|                              [Check history](docs/monitors.md)                              |                                 [Incident timeline](docs/alerts.md)                                 |                                       [Maintenance](docs/monitors.md#安排维护)                                       |                          [Public status](docs/status-pages.md)                          |
| :-----------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------------------: | :------------------------------------------------------------------------------------------------------------------: | :-------------------------------------------------------------------------------------: |
| <img src="docs/images/checks-mobile.png" width="210" alt="Filter and export failed checks"> | <img src="docs/images/timeline-mobile.png" width="210" alt="Incident timeline with internal notes"> | <img src="docs/images/maintenance-mobile.png" width="210" alt="Schedule a maintenance window for multiple services"> | <img src="docs/images/public-mobile.png" width="210" alt="Customer-facing status page"> |

- **Monitor services.** Check HTTP status codes, keywords, and JSON fields. Test TCP, DNS, TLS certificate expiry, and WebSocket connections. Receive heartbeats from scheduled jobs.
- **Find affected services.** Select a status on the overview or choose **Needs attention** in Monitors to see down and degraded services alongside checks failing below the incident threshold. Narrow the list by monitor type, group, or tag.
- **Investigate failures.** Filter by time, outcome, or retries, then export up to 2,000 matching checks to CSV. Keep handoff notes and follow-ups in the incident timeline.
- **Plan maintenance.** Start now, schedule a window across several services, or end it early. Pulse suspends checks and automatic alerts during maintenance. Manually paused services stay paused.
- **Publish updates.** Create separate pages for different audiences with 30 days of uptime history, incidents, and maintenance notices. Internal targets, credentials, and incident notes stay private.

<sub>Screenshots come from an isolated test instance. The 24-hour overview uses local HTTP probes on an accelerated clock.</sub>

### On-call tools and reporting

- Review [TLS certificates](docs/certificates.md) by 7, 14, and 30-day expiry bands. Compare results from [regional probes](docs/probes.md) without changing the primary monitor’s alerts.
- Open [SLA reports](docs/reports.md) to review monthly uptime, incident duration, and remaining time budgets, or export CSV. View P95 and P99 latency in Overview and monitor details.
- Duplicate a monitor or save common settings as a [monitor template](docs/monitors.md). Schedule weekly or monthly maintenance. Add a group or all available monitors to a status page.
- Configure [upstream dependencies](docs/dependencies.md) to defer downstream alerts. Choose Chinese or English per policy and preview six notification scenarios. Review internal notes before sharing a downloaded [incident report](docs/incident-reports.md).

> [!IMPORTANT]
> This release migrates the database to schema version 8. Back up your database and instance master key before upgrading. Configuration exports exclude historical data, probe registrations, and probe tokens.

## Documentation

The console supports English and Simplified Chinese. The detailed guides below are in Chinese.

| Topic        | Guides                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------- |
| Self-hosting | [Deployment and upgrades](docs/deployment.md) · [Encrypted backups](docs/backup.md)                                         |
| Monitoring   | [Monitor types and target permissions](docs/monitors.md) · [Public status pages](docs/status-pages.md)                      |
| On-call      | [Rules, quiet hours, and escalation](docs/alerts.md) · [Notification channels](docs/channels.md)                            |
| Development  | [REST API and WebSocket](docs/api.md) · [Architecture and data model](docs/architecture.md) · [Plugin SDK](docs/plugins.md) |
| Verification | [Tests, container checks, and benchmarks](docs/verification.md)                                                             |

## Local development

Pulse uses TypeScript throughout. Cordis manages plugins, service dependencies, and lifecycles. The web console uses React, Vite, Tailwind CSS, TanStack Query, TanStack Router, and ECharts.

Install Node.js 24.x (24.14 or later), Corepack, and OpenSSL.

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm build
corepack pnpm start
```

For hot reload, run `corepack pnpm dev` and `corepack pnpm dev:web` in separate terminals. Run `corepack pnpm verify` to check types, run Vitest, and build production assets.

The [availability report extension](extensions/availability-report/index.ts) demonstrates service dependencies, configuration fields, and a navigation entry. Plugins share the application process. Only load reviewed code. Run a single scheduler per database.

## License

[MIT](LICENSE) © 2026 Pulse contributors · [Third-party notices](packages/web/THIRD_PARTY_LICENSES.md)
