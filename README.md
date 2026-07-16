# CRS Ink Dashboard

[![Node.js >= 20](https://img.shields.io/badge/Node.js-%3E%3D20-233056.svg)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-black.svg)](LICENSE)
[![Display: 400x300](https://img.shields.io/badge/e--ink-400x300-black.svg)](#device-page-behavior)

`crs-ink-dashboard` is a small Node.js CLI that turns account quota snapshots from
[claude-relay-service](https://github.com/Wei-Shaw/claude-relay-service) (CRS) into
one strictly black-and-white `400x300` PNG and pushes it to a Zectrix e-ink device.

> This is an independent community project. It is not affiliated with or endorsed by
> Wei-Shaw, OpenAI, Anthropic, or Zectrix.

![Four-account monochrome dashboard preview](docs/dashboard-preview.png)

The project is platform-oriented rather than Codex-specific:

```text
CRS admin API
  -> Codex / Claude platform adapters
  -> normalized account snapshots
  -> 400x300 monochrome renderer
  -> one persistent Zectrix device page
```

Codex is enabled by default. A Claude adapter is included and can be enabled in the
setup wizard without changing the renderer, scheduler, or device integration.

## 中文快速开始

```bash
git clone https://github.com/boybook/crs-ink-dashboard.git
cd crs-ink-dashboard
npm install
npm run setup
```

配置向导会引导完成 CRS 管理员登录、平台与账户选择、Zectrix 密钥验证、设备
发现、目标页面和定时周期设置。墨水屏界面默认使用简体中文；分辨率固定为
`400x300`，无论账号数量多少都只生成一张图片，不会自动占用后续页面。

```bash
npm run preview   # 只查询和渲染，不修改设备
npm run once      # 查询、渲染并在图片变化时推送一次
npm start         # 启动不会重叠执行的前台定时任务
npm test          # 运行测试
```

默认配置保存在 `~/.config/crs-ink-dashboard/`。普通配置与密码、会话令牌、
Zectrix API Key 分文件保存，权限均设置为 `0600`。

## Features

- Interactive setup for CRS login, platform selection, account selection, Zectrix
  API key, device discovery, one persistent page ID, polling interval, and time zone.
- Reads Codex primary and secondary quota windows from the passive snapshots already
  collected by CRS.
- Shows account enabled state, scheduling state, active rate limiting, authentication
  failures, temporary upstream failures, and the latest available error detail. Rate
  limits include both remaining minutes and the absolute recovery timestamp.
- Always renders exactly one image. Its grid changes from a detailed single-account
  card through 2x2, 2x3, 3x3, and denser layouts as account count grows.
- Uses Simplified Chinese screen labels by default, supports an English screen mode,
  and bundles the native Fusion Pixel 8px, 10px, and 12px builds for crisp
  low-resolution Chinese text without fractional scaling.
- Uses hand-redrawn 10px, 12px, and 16px provider marks: Codex accounts display the
  OpenAI knot and Claude accounts display the Claude starburst, both redrawn for the
  pixel grid instead of shrinking a complex vector at runtime.
- Produces a true 1-bit visual result: only black and white pixels, with cloud-side
  dithering disabled by default.
- Pushes the image to one explicit persistent `pageId` and skips the refresh when its
  SHA-256 hash has not changed.
- Uses one shared cycle lock for preview, one-shot, scheduled, setup, and page-delete
  writes, plus a scheduler PID lock, retry backoff, and graceful signal handling.
- Keeps normal configuration and secrets separate. Both files are mode `0600`.

## Architecture

```text
src/services/       CRS and Zectrix HTTP clients
       |            provider-specific response shapes
       v
src/platforms/      Codex and Claude adapters
       |            normalized identity, availability, freshness, and quota windows
       v
src/render/         one-page 400x300 binary renderer
       |
       v
display-publisher   hash-aware upload to one persistent Zectrix page
```

The renderer does not depend on Codex- or Claude-specific response fields. Adding a
provider means implementing a platform adapter, registering it in
`src/platforms/index.js`, exposing its setup/config choices, adding a pixel provider
mark and translations, and covering the normalized behavior with tests.

## Requirements

- Node.js 20 or newer (Node.js 22 is recommended)
- A running CRS instance and an account allowed to use its administrator Web API
- A Zectrix API key and at least one registered device

The CRS endpoints used here are administrator endpoints owned by CRS, not official
OpenAI or Anthropic APIs and not a versioned public protocol. Their response shape can
change when CRS is upgraded, so run `npm test` and `npm run preview` after an upgrade
before enabling unattended pushes again.

## Platform support

| Platform | Default behavior | Snapshot source |
| --- | --- | --- |
| Codex / OpenAI | Passive only | Quota headers already captured by CRS and returned from `/admin/openai-accounts` |
| Claude | Cache only | Saved `claudeUsage` returned from `/admin/claude-accounts` |
| Claude (optional) | Refresh if stale | CRS-managed `/admin/claude-accounts/usage` cache/refresh policy |

## Install

```bash
git clone https://github.com/boybook/crs-ink-dashboard.git
cd crs-ink-dashboard
npm install
npm link
```

After `npm link`, both command names are available:

```bash
crs-ink --help
crs-ink-dashboard --help
```

You can also run every command through `node src/cli.js` without linking the package.

## First-time setup

```bash
npm run setup
```

The wizard will:

1. Log in through `POST /web/auth/login`.
2. Select Codex, Claude, or both platform adapters.
3. Choose the page, polling interval, screen language, and time zone.
4. Discover accounts and let you select the ones to show.
5. Validate the Zectrix API key through `GET /open/v1/devices` and select a device.
6. Render a local preview image.
7. Ask for confirmation before performing the first device push.

The display is fixed at `400x300` and the renderer never allocates another page. It
supports up to 16 accounts by progressively reducing card detail while retaining both
quota percentages and account status. Setup refuses a larger selection rather than
silently dropping accounts.

Chinese and English text is converted to SVG paths with the bundled open-source Fusion
Pixel proportional Simplified Chinese fonts at their native 8px, 10px, and 12px design
sizes. Rendering does not depend on operating-system font fallback. Glyph origins,
baselines, and path points are integer aligned; unsupported characters use a visible
`?` fallback. Any font size other than 8px, 10px, or 12px is rejected instead of being
resampled, and the renderer uses no image resize step. Provider marks follow the same
native-pixel rule and are emitted directly as merged integer-pixel SVG paths.
The fonts are licensed under SIL Open Font License 1.1; see `assets/fonts/OFL.txt` and
`THIRD_PARTY_NOTICES.md`.

## Account selection modes

The persisted `accounts` object has explicit selection semantics:

```json
{
  "accounts": {
    "mode": "selected",
    "include": ["codex:account-id"]
  }
}
```

- `selected` displays only keys listed in `accounts.include`.
- `all` displays every account returned by the enabled platform adapters and ignores
  `accounts.include`.

Both modes retain the single-page limit of 16 accounts. Legacy configurations with a
non-empty `include` list migrate to `selected`; an old empty list migrates to `all` so
an upgrade does not unexpectedly hide every account. New setup runs always save an
explicit `selected` list.

## Commands

```bash
# Query normalized state without rendering or touching the device
crs-ink status
crs-ink status --details
crs-ink status --json

# Render the PNG locally without a device write
crs-ink preview
crs-ink preview --output ./output

# One query/render/push cycle; an unchanged image is skipped
crs-ink once
crs-ink once --dry-run
crs-ink once --force

# Run the foreground polling scheduler
crs-ink run

# Inspect Zectrix devices visible to the saved API key
crs-ink devices

# Delete a persistent page or every page (interactive confirmation by default)
crs-ink delete-page 3
crs-ink delete-page --all

# Inspect paths or non-secret configuration
crs-ink config-path
crs-ink config-show
```

All commands accept `--config-dir <path>`, which is useful for testing or running
multiple independent dashboards.

## Scheduling behavior

`crs-ink run` performs a push immediately, then waits for the configured interval. A
new cycle starts only after the previous cycle has completed, so slow network calls do
not overlap. Failed cycles use exponential retry delays capped by the normal interval.
Every cycle reloads the saved configuration, so a completed setup change takes effect
without keeping stale page or device settings in a long-running scheduler.

Cycle failures are logged as one concise `ERROR` line by default. Set
`CRS_INK_VERBOSE=1` when troubleshooting to include the full stack trace. A successful
Zectrix response that omits optional confirmation fields is reported as `WARN` and does
not trigger retry backoff.

For production, keep `crs-ink run` under a process supervisor, or schedule
`crs-ink once` with `launchd`, cron, or systemd. The CLI itself does not install a
background service without explicit user action. `run`, `once`, `preview`, setup
rendering, and page deletion share one lock, so cron and interactive commands cannot
modify the PNG or push manifest concurrently.

## CRS administrator API usage

| Purpose | Endpoint | Upstream effect |
| --- | --- | --- |
| Login | `POST /web/auth/login` | Creates a CRS administrator session |
| Codex accounts and quotas | `GET /admin/openai-accounts` | Reads passive CRS snapshots only |
| Claude accounts and cached quotas | `GET /admin/claude-accounts` | Reads saved CRS snapshots only |
| Optional Claude refresh | `GET /admin/claude-accounts/usage` | Lets CRS apply its cache/refresh policy |
| Temporary account state | `GET /admin/temp-unavailable` | Reads CRS state only |
| Latest Codex error detail | `GET /admin/accounts/openai/:accountId/error-history?limit=1` | Reads CRS history only |

All calls use the configured CRS base URL. Use HTTPS whenever CRS is not on the local
machine; setup warns before sending administrator credentials over remote plain HTTP.

## What the Codex adapter reads

The adapter calls:

```http
GET /admin/openai-accounts
Authorization: Bearer <admin-session-token>
```

CRS exposes quota data captured from previous Codex response headers under
`codexUsage.primary` and `codexUsage.secondary`. Querying the account list does not
force a fresh OpenAI request. The dashboard therefore keeps account health separate
from quota freshness:

- `OK`, `LIMIT`, `AUTH`, `ERROR`, `PAUSE`, and `OFF` describe account availability.
- `STALE` and `NO DATA` describe only the cached quota snapshot.
- A missing snapshot is never presented as `0%` usage.

Cards use a dashed border only when the account is currently unavailable, including
rate limiting, expired authentication, upstream errors, overload, paused scheduling,
and disabled accounts. A stale quota snapshot keeps a solid border when the account
itself remains usable. Rate-limited cards keep a lightweight 1px dashed border, while
hard authentication or upstream errors may use a heavier dashed border. For rate
limits, CRS `rateLimitResetAt` is preferred; when it is
missing, the dashboard fixes an estimated recovery timestamp when the snapshot is
normalized from the remaining minutes or temporary-unavailable seconds.

For better diagnostics, the adapter also reads:

```http
GET /admin/temp-unavailable
GET /admin/accounts/openai/:accountId/error-history?limit=1
```

Error history is supplementary and CRS does not record every possible upstream
failure, so the dashboard cannot be treated as a complete audit log.

## Claude adapter

When enabled, the Claude adapter reads account state and the cached `claudeUsage`
snapshot from `/admin/claude-accounts` by default, so it does not trigger an upstream
usage query. Setup can optionally select `refresh-if-stale`, which also calls
`/admin/claude-accounts/usage` and lets CRS apply its own refresh/cache policy. It maps the five-hour,
seven-day, and additional seven-day model window into the same generic window model.
The compact `400x300` card displays the first two windows and marks another available
window with a separate 3x3 pixel `+` beside the Claude provider mark.

The CRS Claude usage endpoint can return an older Redis snapshot when an upstream
refresh fails. The dashboard uses `updatedAt` to mark that data stale.

## Device page behavior

The Zectrix client uses `X-API-Key` with these cloud endpoints:

| Purpose | Method and path |
| --- | --- |
| Discover registered devices | `GET /open/v1/devices` |
| Push the rendered image | `POST /open/v1/devices/:deviceId/display/image` |
| Delete an owned page | `DELETE /open/v1/devices/:deviceId/display/pages/:pageId` |

The project always submits one image to one configured persistent page:

```http
POST /open/v1/devices/:deviceId/display/image
images=@page.png
dither=false
pageId=<explicit page>
```

This makes page ownership predictable. A local manifest records the hash pushed to
that page. If setup later moves the dashboard to another page ID, the page previously
owned by this dashboard is deleted; unrelated device pages are not touched.

The upload treats numeric `code: 0` as API success, requires `pushedPages: 1` when that
field is present, and verifies `pageId` when the service echoes it. `totalPages` is
informational and may reflect the persistent page number or the device's stored pages;
it is not required to equal one for a single-image upload.

## Local files and secrets

The default configuration directory is:

```text
~/.config/crs-ink-dashboard/
  config.json          # non-secret settings, mode 0600
  secrets.json         # admin session/password and device API key, mode 0600
  push-manifest.json   # image hash and dashboard-owned device page
  cycle.lock           # short-lived render/push mutual exclusion
  scheduler.lock       # foreground scheduler singleton
  output/              # most recently rendered PNG
```

During setup you can decline to save the CRS password. In that mode the current admin
session is saved, but an expired session cannot be refreshed unattended; rerun setup
to log in again.

Environment variables override saved secrets:

```bash
export CRS_ADMIN_TOKEN='...'
export CRS_ADMIN_PASSWORD='...'
export ZECTRIX_API_KEY='...'
export CRS_INK_CONFIG_DIR='/custom/config/path'
export CRS_INK_VERBOSE='1' # optional full error stacks
```

Do not commit `secrets.json`, `.env`, rendered output, or logs. The repository
`.gitignore` covers common local variants, while the default runtime configuration is
stored outside this repository.

## Privacy and security

- CRS administrator credentials and the Zectrix API key are written only to the local
  secrets file or read from environment variables. They are never embedded in the PNG.
- The rendered image does contain account display names, quota percentages, status,
  reset times, and concise error details. Treat the PNG as operational metadata before
  sharing it or placing the output directory on synchronized storage.
- `status --json`, verbose logs, and configuration files can reveal account IDs,
  service URLs, device IDs, and upstream errors. Redact them before opening a public
  issue even when no password or token is visible.
- The Zectrix request sends the API key and rendered PNG to the configured Zectrix API
  base URL. CRS credentials are sent only to the configured CRS base URL.
- If a credential is ever committed or pasted publicly, rotate it immediately; deleting
  the visible file does not remove it from Git history or third-party logs.

## Testing

```bash
npm ci
npm test
```

Tests cover CRS session renewal, Zectrix device discovery and multipart upload,
platform status normalization, 1/4/9/16-account native pixel-font layouts, cycle
locking, push manifest behavior, image dimensions, one-pixel geometry, the 2 MB limit,
and strict black/white pixel values.

## Contributing

Issues and focused pull requests are welcome. Keep generated output and real account or
device data out of fixtures. New platform integrations should normalize provider data
inside an adapter instead of adding provider-specific branches to the renderer.

Before submitting a change, run `npm test` and verify a local `npm run preview` with
non-sensitive data. Never attach your real config, secrets file, JSON status output, or
verbose logs to a public issue.

## License

The application source is available under the [MIT License](LICENSE). Bundled Fusion
Pixel fonts and provider identification marks have separate attribution and licensing
notes in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
