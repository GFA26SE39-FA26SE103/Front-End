# Supermarket Ops — Web

Role-based Web console for configuring supermarket monitoring, coordinating operational work and reviewing performance.

Part of **Supermarket Ops**, the AI-Powered Smart Supermarket Operations Monitoring System (FA26SE103 / GFA26SE39).

[Backend](https://github.com/GFA26SE39-FA26SE103/Back-End) · [Web](https://github.com/GFA26SE39-FA26SE103/Front-End) · [Mobile](https://github.com/GFA26SE39-FA26SE103/Mobile) · [AI Service](https://github.com/GFA26SE39-FA26SE103/AI-Service) · [Database](https://github.com/GFA26SE39-FA26SE103/Database)

## Workspaces

- **Administrator:** store layout, cameras and ROIs, monitoring rules, catalogs, SLA policies, accounts and system health.
- **Operator:** floor-map monitoring, operational events, incidents, Tasks and notifications.
- **Manager:** schedules, swap/cover decisions, dashboards, analytics and recommendations.

The Web app calls the Backend API. It does not connect directly to SQL Server or the private AI service.

## Stack

React 19, TypeScript, Vite, React Router and CSS Modules. Shared design tokens support light/dark themes; typography uses Inter. SignalR supplies change hints alongside existing REST loaders and polling fallback.

## Prerequisites

- **Node.js 24.x**, as required by [package.json](package.json), and npm.
- A reachable Backend and an account with the appropriate workspace role.

## Quick start

From the repository root:

```sh
npm ci
npm run dev
```

The API client defaults to `http://localhost:5080`. To use a different Backend, create an ignored `.env.local` and set `VITE_API_URL` to its origin, then restart Vite. Do not append `/api` or the hub path: request paths already include them.

For example, the default local configuration is:

```dotenv
VITE_API_URL=http://localhost:5080
```

The development server prints the Web URL when it starts. Add that exact Web origin to the Backend CORS allowlist if it is not already allowed. Do not point local experiments at Main without coordinating with the team.

## Configuration

| Variable | Purpose |
| --- | --- |
| `VITE_API_URL` | Backend origin; defaults to `http://localhost:5080` |
| `VITE_REALTIME_ENABLED` | Set to `false` to disable SignalR; otherwise enabled outside tests |

Vite variables are embedded in the client bundle. **Never put API secrets, camera passwords or signing keys in `VITE_*` variables.** Production changes require a new build/deployment.

## Realtime and camera views

One shared SignalR connection receives scoped change hints and refreshes REST data. Reconnect performs resynchronization; polling remains available when the connection is unavailable. Notifications share a single feed between the Inbox and layout badge/toasts.

Camera preview and video use their own transport. SignalR does not carry video frames. Before enabling monitoring, use the camera/zone configuration flow and save the appropriate ROIs; checkout counters have dedicated coverage configuration.

## Development and testing

```sh
npm run lint
npm test -- --run
npm run build
```

`build` runs TypeScript checking and produces the production bundle. Automated tests do not replace real-camera or cross-role acceptance testing.

## Repository layout

```text
src/
  api/         Backend client and API contracts
  auth/        Session and route protection
  components/  Layouts, shared controls and notification feed
  pages/       Administrator, Operator and Manager screens
  realtime/    Shared SignalR connection and subscriptions
  styles/      Shared style tokens
public/        Static assets
docs/          Deployment and feature-specific integration notes
```

## Documentation

| Topic | Guide |
| --- | --- |
| Vercel hosting, environment and CORS | [Deployment](docs/DEPLOY_VERCEL.md) |
| Manager analytics and Tasks | [Analytics](docs/MANAGER_ANALYTICS.md), [Tasks](docs/MANAGER_TASKS.md) |
| Recommendations | [Integration notes](docs/RECOMMENDATIONS.md) |
| Historical setup and rollout notes | [Previous README](docs/archive/README-before-2026-12-17.md) |

Use the matching Backend release for configuration and workflow changes. Route redirects and historical screen descriptions are not separate supported features.

## Working on this repository

Keep components accessible, responsive and aligned with the shared theme tokens. Confirm API contracts before changing payloads. Do not add mock fallbacks that conceal a failing production API or infer deployed readiness from passing UI tests.
