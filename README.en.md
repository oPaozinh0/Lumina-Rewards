<div align="center">

<img src="build/icon.png" alt="Lumina Rewards Logo" width="112" height="112" />

# Lumina Rewards

**Native desktop automation suite for Microsoft Rewards — featuring a Liquid Glass UI, dual Browser & API modes, smart Windows scheduling, analytics, encrypted backups, and delta auto-updates.**

<p>
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/releases/latest">
    <img src="https://img.shields.io/github/v/release/oPaozinh0/Lumina-Rewards?style=for-the-badge&color=38bdf8&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/releases">
    <img src="https://img.shields.io/github/downloads/oPaozinh0/Lumina-Rewards/total?style=for-the-badge&color=34d399&label=Downloads" alt="Downloads" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20CLI%20%7C%20Docker-6366f1?style=for-the-badge" alt="Platform" />
  <img src="https://img.shields.io/badge/i18n-PT--BR%20%7C%20EN%20%7C%20ES-a78bfa?style=for-the-badge" alt="Languages" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D24-22c55e?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js >= 24" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-f59e0b?style=for-the-badge" alt="License GPL-3.0" />
  </a>
</p>

<p>
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/releases/latest"><strong>⬇️ Download Windows Installer (.exe)</strong></a>
  &nbsp;·&nbsp;
  <a href="README.md"><strong>🇧🇷 README em Português</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/usage.md"><strong>📖 Usage Guide</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/control-api.md"><strong>🔌 Control API</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/issues"><strong>🐛 Report Issue</strong></a>
</p>

<br />

<img src="docs/assets/preview-dashboard.png" alt="Lumina Rewards — Main Dashboard" width="100%" />

</div>

---

## ✨ Why Lumina?

**Lumina Rewards** turns Microsoft Rewards automation into a **polished native desktop application**, eliminating manual `.env` editing and terminal juggling:

- **One-click Windows install** — NSIS installer (`.exe`) with automatic first-run Chromium provisioning and **delta auto-updates** directly from GitHub Releases.
- **Full earnings coverage** — dual **Browser** (Patchright stealth + GhostCursor) and lightweight **HTTP API** modes supporting Desktop/Mobile searches, Daily Set, Promotions, Punchcards, Bing App Check-In, Read to Earn, Visual Search, and Streak Protection.
- **Smart humanized notices** — deduplicates and classifies issues by severity (**minor notice**, **warning**, or **critical error**), understands natural **Level 1** limits (mobile quota unlocks at Level 2), and translates raw messages into clear explanations.
- **Set it and forget it** — built-in daily scheduler with human-like random jitter, missed-run catch-up, minimize-to-tray, launch minimized with Windows, and sleep prevention (`powerSaveBlocker`) while running.
- **Private & portable** — credentials, sessions, and history stay **100% local** in `%APPDATA%\lumina-rewards`, with **AES-256-GCM encrypted `.lumina` backups** for effortless migration.

---

## 📸 Visual Tour

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/preview-accounts.png" alt="3D Account Cards" />
      <p align="center"><strong>3D Account Cards &amp; Health Status</strong><br /><sub>Per-account health pills, redemption goal progress with ETA, severity-coded notices, and quick actions (Run, Redeem, Login, Edit).</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/preview-detail.png" alt="Account Detail Modal" />
      <p align="center"><strong>Account Details &amp; Humanized Diagnostics</strong><br /><sub>Points breakdown by source, real daily average, localized notices with explanations, and a collapsible technical details drawer.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="docs/assets/preview-analytics.png" alt="7/30-Day Points Analytics" />
      <p align="center"><strong>7/30-Day Analytics &amp; Run History</strong><br /><sub>Interactive SVG points chart (all accounts or per account), period KPIs, detailed execution history, and error diagnostics.</sub></p>
    </td>
  </tr>
</table>

---

## 🚀 Key Features

### 🎯 Automation & Earning Engine

- **Dual Execution Modes (`browser` & `api`)**: run stealth Chromium sessions (**Patchright** + **GhostCursor** + persistent fingerprints) or ultra-light HTTP API runs.
- **Complete Activity Suite**: Daily Set, More Promotions, Punchcards (with auto-claim), Bonus Points, Explore on Bing, Visual Search, **Bing App Daily Check-In**, and **Read to Earn**.
- **Desktop & Mobile Searches**: locale-aware queries, optional scrolling/clicking, parallel searching, and smart **Level 1** awareness (no false alerts when Mobile search quota isn't unlocked yet).
- **Streak Protection**: automatically enables and verifies streak protection over HTTP.
- **Multi-Account, 2FA & Per-Account Proxy**: manage accounts right in the UI with optional password, **auto-TOTP 2FA**, manual sign-in (Authenticator/Passkey), persistent SQLite sessions (`sessions.db`), and HTTP/SOCKS5 proxies.

### 🖥️ Native Windows Desktop Experience

- **Custom Liquid Glass titlebar** with version badge, **Auto-Update** status pill, instant language toggle (`PT / EN / ES`), data folder shortcut, and hide-to-tray button.
- **Built-in Daily Scheduler**: configure base time, weekdays, random human jitter (`± minutes`), and automatic catch-up after PC shutdowns.
- **Deep Windows Integration**: launch minimized on login, close to System Tray with live menu status, Windows Taskbar progress indicator, native Toast notifications (with quiet mode), and `powerSaveBlocker` during runs.
- **One-Click Redeem Browser**: open Microsoft Rewards already signed into a saved session to redeem gift cards without logging in again.

### 📊 Dashboard, Alerts & Full i18n

- **Redemption Goal Tracker & ETA**: track every account toward your target reward with real daily-average day estimates.
- **Smart Pending Retry**: _"Retry pending"_ targets only accounts with real failures or search cooldowns — skipping healthy accounts or benign Level 1 notices.
- **Visual Webhooks**: configure **Discord**, **Telegram**, and **Ntfy** in Settings with redacted secret preservation and live **"Test send"** buttons.
- **Live SSE Console**: real-time log streaming with level filters (`All`, `Info+`, `Warnings`, `Errors`) and instant text search.
- **Full System i18n (`pt-BR`, `en`, `es`)**: instant live language switching across UI, notices, dates/numbers, system tray, scheduler, native Windows notifications, backup dialogs, and updater.

### 🔐 Security & Encrypted Backups

- **AES-256-GCM `.lumina` Backups**: export and restore accounts (`.env`), `config.json`, sessions (`sessions.db`), run history, and desktop settings in a single password-encrypted archive (`scrypt` key derivation).
- **Local Folder Import**: migrate files directly from an existing folder or repository clone in one click.
- **Isolated User Data**: all user data persists cleanly in `%APPDATA%\lumina-rewards` (or `REWARDS_DATA_DIR`), safely surviving upgrades and reinstalls.

---

## 📦 Getting Started

### Option 1 — Windows Desktop Installer (Recommended)

1. Download **`Lumina-Setup-x.y.z.exe`** from the [**Latest Release**](https://github.com/oPaozinh0/Lumina-Rewards/releases/latest).
2. Run the setup wizard and launch **Lumina**.
3. On first launch, Lumina automatically downloads the bundled Patchright Chromium binary (one-time setup).
4. Click **`+ Add account`**, enter your account details (or use **Manual Login**), and hit **Start run**.

> [!TIP]
> Updates are detected automatically via the **Updates** pill in Lumina's titlebar and installed using fast incremental `.blockmap` downloads.

---

### Option 2 — Run from Source (Windows / Linux / macOS)

Requires **Node.js 24** or newer.

```bash
git clone https://github.com/oPaozinh0/Lumina-Rewards.git
cd Lumina-Rewards
npm ci
npm run install:browser
npm run build
```

> On **Linux**, also install Chromium's system libraries via `npx patchright install --with-deps chromium`.

Then pick how you want to run it:

```bash
# Launch the Electron desktop app in dev mode
npm run desktop

# Or launch the web UI + Control API in your browser
npm run ui

# Or run headless CLI mode
cp env.example .env
cp config.example.json config.json
npm start
```

---

### Option 3 — Docker

Create `.env` from `env.example`, review [compose.yaml](compose.yaml), and start:

```bash
docker compose up -d --build
docker compose logs -f
```

See [docs/usage.md](docs/usage.md#docker) and [docs/control-api.md](docs/control-api.md#docker) for persistent volumes and Control API Docker options.

---

## 🛠️ Developer Scripts

| Script                                          | Description                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------- |
| `npm run desktop`                               | Build TypeScript/UI and launch Lumina Desktop (Electron)                        |
| `npm run ui`                                    | Start Control API + Web UI and open in default browser                          |
| `npm run build`                                 | Compile TypeScript (`tsc`) and copy runtime assets to `dist/`                   |
| `npm run check`                                 | Run `build`, `check:api`, `eslint`, and `prettier --check`                      |
| `npm run desktop:build`                         | Build Windows NSIS installer `release/Lumina-Setup-<version>.exe` + `.blockmap` |
| `npm run desktop:release`                       | Build locally and publish GitHub Release via GitHub CLI (`gh`)                  |
| `npm run manual-login -- email --platform both` | Run CLI manual login for Desktop & Mobile                                       |

---

## ⚠️ Disclaimer & License

- This software is provided for **educational and personal automation purposes**. Automated interaction may violate Microsoft Rewards Terms of Service — use responsibly with conservative delays.
- **Author:** [**oPaozinh0**](https://github.com/oPaozinh0)
- **Credits:** Built upon the open-source [Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) foundation under GPL-3.0.
- **License:** [GNU General Public License v3.0 or later (GPL-3.0-or-later)](LICENSE).
