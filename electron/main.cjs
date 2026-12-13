'use strict'

const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const http = require('node:http')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const {
    app,
    BrowserWindow,
    Tray,
    Menu,
    Notification,
    ipcMain,
    shell,
    dialog,
    nativeImage,
    screen,
    powerSaveBlocker,
    powerMonitor
} = require('electron')

const { loadDesktopSettings, writeDesktopSettings, sanitizeSettings } = require('./desktopSettings.cjs')
const { createScheduler } = require('./scheduler.cjs')
const { createTranslator, resolveLocale } = require('../scripts/lib/i18n.cjs')
const {
    decryptBackupPayload,
    exportEncryptedBackup,
    importEncryptedBackup,
    inspectFolderForImport,
    importFromLocalFolder
} = require('./backup.cjs')

const APP_ROOT = path.resolve(__dirname, '..')
const APP_TITLE = 'Lumina'
const API_HOST = '127.0.0.1'
const PREFERRED_PORT = 3010
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
const START_HIDDEN = process.argv.includes('--hidden')

const singleInstanceLock = app.requestSingleInstanceLock()
if (!singleInstanceLock) {
    app.quit()
} else if (process.platform === 'win32') {
    app.setAppUserModelId(app.isPackaged ? 'com.opaozinh0.lumina' : 'com.opaozinh0.lumina.dev')
}

let mainWindow = null
let tray = null
let apiChild = null
let apiPort = PREFERRED_PORT
let apiToken = ''
let dataDir = APP_ROOT
let isQuitting = false
let apiShuttingDown = false
let browserInstallChild = null
let updateInterval = null
let windowStateTimer = null
let desktopSettings = null
let scheduler = null
let sseRequest = null
let sseReconnectTimer = null
let powerBlockerId = null
let lastBotState = 'idle'
let lastRunSummaryNotifiedId = null
let lastCriticalNotifyAt = 0
let latestRunProgress = { state: 'idle', gained: 0, ratio: -1 }

let updateState = {
    status: 'idle',
    currentVersion: app.getVersion(),
    availableVersion: null,
    percent: 0,
    message: '',
    releaseNotes: ''
}

let browserSetupState = {
    status: 'unknown',
    installed: false,
    executablePath: null,
    installing: false,
    percent: 0,
    message: '',
    logs: []
}

function getIconPath(filename) {
    const candidate = path.join(APP_ROOT, 'build', filename)
    return fs.existsSync(candidate) ? candidate : null
}

function getTranslator() {
    let sysLocale
    try {
        sysLocale = app.getLocale() || ''
    } catch {
        sysLocale = ''
    }
    const resolved = resolveLocale(desktopSettings?.language || 'auto', sysLocale)
    return createTranslator(resolved, APP_ROOT)
}

function tr(key, params) {
    return getTranslator().t(key, params)
}

function resolveDataDir() {
    const envDir = typeof process.env.REWARDS_DATA_DIR === 'string' ? process.env.REWARDS_DATA_DIR.trim() : ''
    if (envDir) return path.resolve(envDir)
    return app.isPackaged ? app.getPath('userData') : APP_ROOT
}

function migrateLegacyAppDataIfNeeded(targetDir) {
    if (!app.isPackaged || process.env.REWARDS_DATA_DIR) return
    const targetResolved = path.resolve(targetDir)
    const hasOwnAccounts = fs.existsSync(path.join(targetResolved, '.env'))
    const hasOwnSessions = fs.existsSync(path.join(targetResolved, 'sessions', 'sessions.db'))
    if (hasOwnAccounts || hasOwnSessions) return

    const appDataRoot = app.getPath('appData')
    const legacyCandidates = ['microsoft-rewards-script', 'Lumina', 'Microsoft Rewards']
        .map(name => path.join(appDataRoot, name))
        .filter(candidate => path.resolve(candidate).toLowerCase() !== targetResolved.toLowerCase())

    const legacyDir = legacyCandidates.find(
        candidate =>
            fs.existsSync(candidate) &&
            (fs.existsSync(path.join(candidate, '.env')) ||
                fs.existsSync(path.join(candidate, 'sessions', 'sessions.db')) ||
                fs.existsSync(path.join(candidate, 'config', 'run-history.json')))
    )
    if (!legacyDir) return

    const filesToMigrate = [
        '.env',
        'config.json',
        'desktop-settings.json',
        'window-state.json',
        path.join('sessions', 'sessions.db'),
        path.join('sessions', 'sessions.db-wal'),
        path.join('sessions', 'sessions.db-shm'),
        path.join('config', 'run-history.json'),
        path.join('config', 'schedule.json')
    ]

    try {
        fs.mkdirSync(targetResolved, { recursive: true })
        for (const rel of filesToMigrate) {
            const src = path.join(legacyDir, rel)
            const dest = path.join(targetResolved, rel)
            if (!fs.existsSync(src)) continue
            fs.mkdirSync(path.dirname(dest), { recursive: true })
            fs.copyFileSync(src, dest)
        }
        const legacyBackups = path.join(legacyDir, 'backups')
        const destBackups = path.join(targetResolved, 'backups')
        if (fs.existsSync(legacyBackups) && !fs.existsSync(destBackups)) {
            fs.cpSync(legacyBackups, destBackups, { recursive: true })
        }
        console.log(`[LUMINA] Migrated user data from ${legacyDir} -> ${targetResolved}`)
    } catch (error) {
        console.error('[LUMINA] Legacy data migration skipped:', error)
    }
}

function ensureInitialUserFiles(targetDir) {
    fs.mkdirSync(targetDir, { recursive: true })
    const configPath = path.join(targetDir, 'config.json')
    if (!fs.existsSync(configPath)) {
        try {
            const defaultsMod = require(path.join(APP_ROOT, 'dist', 'config', 'Defaults.js'))
            const defaultConfig = defaultsMod?.defaultConfig
            if (defaultConfig) {
                fs.writeFileSync(configPath, JSON.stringify(defaultConfig, null, 2) + '\n', {
                    encoding: 'utf8',
                    mode: 0o600
                })
            }
        } catch (error) {
            console.error('[LUMINA] Could not initialize default config.json:', error)
        }
    }
}

function applyLoginItemSetting(enabled) {
    if (!app.isPackaged) return
    try {
        app.setLoginItemSettings({
            openAtLogin: Boolean(enabled),
            path: process.execPath,
            args: ['--hidden']
        })
    } catch (error) {
        console.error('[LUMINA] Could not apply launchAtLogin:', error)
    }
}

function updateDesktopSettings(patch) {
    const next = sanitizeSettings(patch, desktopSettings)
    desktopSettings = writeDesktopSettings(dataDir, next)
    if (patch && typeof patch === 'object' && 'launchAtLogin' in patch) {
        applyLoginItemSetting(desktopSettings.launchAtLogin)
    }
    syncPowerSaveBlocker()
    scheduler?.refresh()
    updateTrayMenu()
    return desktopSettings
}

function loadWindowState() {
    const fallback = { width: 1380, height: 880, maximized: false }
    const filePath = path.join(dataDir, 'window-state.json')
    try {
        if (!fs.existsSync(filePath)) return fallback
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
        const width = Number.isFinite(parsed.width) ? Math.max(940, Math.min(3840, parsed.width)) : fallback.width
        const height = Number.isFinite(parsed.height) ? Math.max(620, Math.min(2160, parsed.height)) : fallback.height
        const maximized = parsed.maximized === true
        if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) {
            const display = screen.getDisplayMatching({ x: parsed.x, y: parsed.y, width, height })
            const area = display?.workArea
            if (
                area &&
                parsed.x >= area.x - width + 120 &&
                parsed.x <= area.x + area.width - 120 &&
                parsed.y >= area.y - 40 &&
                parsed.y <= area.y + area.height - 80
            ) {
                return { x: parsed.x, y: parsed.y, width, height, maximized }
            }
        }
        return { width, height, maximized }
    } catch {
        return fallback
    }
}

function saveWindowState() {
    if (windowStateTimer) {
        clearTimeout(windowStateTimer)
        windowStateTimer = null
    }
    if (!mainWindow || mainWindow.isDestroyed()) return
    const filePath = path.join(dataDir, 'window-state.json')
    try {
        const maximized = mainWindow.isMaximized()
        const bounds = maximized ? mainWindow.getNormalBounds() : mainWindow.getBounds()
        fs.writeFileSync(
            filePath,
            JSON.stringify(
                {
                    x: bounds.x,
                    y: bounds.y,
                    width: bounds.width,
                    height: bounds.height,
                    maximized
                },
                null,
                2
            ) + '\n',
            'utf8'
        )
    } catch {
        // Ignore window state write errors
    }
}

function scheduleSaveWindowState() {
    if (windowStateTimer) clearTimeout(windowStateTimer)
    windowStateTimer = setTimeout(() => {
        windowStateTimer = null
        saveWindowState()
    }, 350)
}

function checkPortAvailable(port) {
    return new Promise(resolve => {
        const probe = net.createServer()
        probe.unref()
        probe.once('error', () => resolve(false))
        probe.once('listening', () => {
            probe.close(() => resolve(true))
        })
        probe.listen(port, API_HOST)
    })
}

async function pickFreePort() {
    if (await checkPortAvailable(PREFERRED_PORT)) return PREFERRED_PORT
    return new Promise((resolve, reject) => {
        const probe = net.createServer()
        probe.unref()
        probe.once('error', reject)
        probe.listen(0, API_HOST, () => {
            const addr = probe.address()
            const chosen = typeof addr === 'object' && addr ? addr.port : PREFERRED_PORT
            probe.close(() => resolve(chosen))
        })
    })
}

function apiRequest(method, apiPath, bodyObj = null) {
    return new Promise((resolve, reject) => {
        const payload = bodyObj !== null ? JSON.stringify(bodyObj) : null
        const headers = { Authorization: `Bearer ${apiToken}` }
        if (payload !== null) {
            headers['Content-Type'] = 'application/json'
            headers['Content-Length'] = Buffer.byteLength(payload)
        }
        const req = http.request(
            {
                hostname: API_HOST,
                port: apiPort,
                path: apiPath,
                method,
                headers,
                timeout: 8000
            },
            res => {
                let raw = ''
                res.on('data', chunk => {
                    raw += String(chunk)
                })
                res.once('end', () => {
                    let parsed
                    try {
                        parsed = raw ? JSON.parse(raw) : null
                    } catch {
                        parsed = { raw }
                    }
                    resolve({ status: res.statusCode ?? 0, data: parsed })
                })
            }
        )
        req.once('error', reject)
        req.once('timeout', () => {
            req.destroy(new Error('Internal Control API request timed out'))
        })
        if (payload !== null) req.write(payload)
        req.end()
    })
}

function startApiServer(port, token) {
    apiShuttingDown = false
    return new Promise((resolve, reject) => {
        const serverScript = path.join(APP_ROOT, 'dist', 'control-api', 'server.js')
        if (!fs.existsSync(serverScript)) {
            reject(new Error(`Control API entrypoint not found at ${serverScript}`))
            return
        }

        const child = spawn(process.execPath, [serverScript, '--ui', '--host', API_HOST, '--port', String(port)], {
            cwd: dataDir,
            env: {
                ...process.env,
                ELECTRON_RUN_AS_NODE: '1',
                REWARDS_DATA_DIR: dataDir,
                API_HOST,
                API_PORT: String(port),
                API_TOKEN: token,
                API_CORS_ORIGIN: `http://${API_HOST}:${port}`,
                API_ALLOW_CONFIG_WRITE: 'true',
                API_RUN_HISTORY: '100'
            },
            stdio: ['ignore', 'pipe', 'pipe'],
            windowsHide: true
        })

        apiChild = child
        let settled = false
        let stdoutBuffer = ''
        let stderrBuffer = ''

        const timer = setTimeout(() => {
            if (settled) return
            settled = true
            reject(new Error(`Control API did not become ready in time.\n${stderrBuffer.trim()}`))
        }, 20000)

        const finish = (err, info) => {
            if (settled) return
            settled = true
            clearTimeout(timer)
            if (err) reject(err)
            else resolve(info)
        }

        child.stdout.on('data', chunk => {
            const text = String(chunk)
            stdoutBuffer += text
            const lines = stdoutBuffer.split(/\r?\n/)
            stdoutBuffer = lines.pop() ?? ''
            for (const line of lines) {
                const idx = line.indexOf('__API_READY__ ')
                if (idx !== -1) {
                    try {
                        const info = JSON.parse(line.slice(idx + '__API_READY__ '.length))
                        finish(null, info)
                    } catch {
                        finish(null, { host: API_HOST, port, uiUrl: `http://${API_HOST}:${port}/ui` })
                    }
                }
            }
        })

        child.stderr.on('data', chunk => {
            stderrBuffer = (stderrBuffer + String(chunk)).slice(-4000)
        })

        child.once('error', error => finish(error))

        child.once('exit', (code, signal) => {
            if (apiChild === child) apiChild = null
            if (!settled) {
                finish(
                    new Error(
                        `Control API exited before becoming ready (code=${code ?? 'null'}, signal=${signal ?? 'null'}).\n${stderrBuffer.trim()}`
                    )
                )
            }
        })
    })
}

function disconnectApiEventStream() {
    if (sseReconnectTimer) {
        clearTimeout(sseReconnectTimer)
        sseReconnectTimer = null
    }
    if (sseRequest) {
        try {
            sseRequest.destroy()
        } catch {
            // Ignore
        }
        sseRequest = null
    }
}

async function stopApiServer() {
    if (apiShuttingDown) return
    apiShuttingDown = true
    disconnectApiEventStream()

    if (browserInstallChild && browserInstallChild.exitCode === null) {
        try {
            browserInstallChild.kill()
        } catch {
            // Ignore
        }
        browserInstallChild = null
    }

    const child = apiChild
    if (!child || child.exitCode !== null) return

    try {
        await apiRequest('POST', '/shutdown', {})
    } catch {
        // Fallback to process signals below
    }

    await new Promise(resolve => {
        if (child.exitCode !== null) {
            resolve()
            return
        }
        const killTimer = setTimeout(() => {
            if (child.exitCode === null) {
                try {
                    child.kill('SIGTERM')
                } catch {
                    // Ignore
                }
                setTimeout(() => {
                    if (child.exitCode === null) {
                        try {
                            child.kill('SIGKILL')
                        } catch {
                            // Ignore
                        }
                    }
                    resolve()
                }, 800)
            } else {
                resolve()
            }
        }, 3500)

        child.once('exit', () => {
            clearTimeout(killTimer)
            resolve()
        })
    })
}

async function restartApiServer() {
    await stopApiServer()
    apiShuttingDown = false
    ensureInitialUserFiles(dataDir)
    await startApiServer(apiPort, apiToken)
    connectApiEventStream()
}

function emitToRenderer(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
        mainWindow.webContents.send(channel, payload)
    }
}

function showWindowsNotification({ title, body, kind = 'info', tab = 'overview', force = false }) {
    if (!Notification.isSupported()) return false
    const prefs = desktopSettings?.notifications ?? {
        silentMode: false,
        onComplete: true,
        onError: true,
        onUpdate: true
    }

    if (!force) {
        if (kind === 'error' && !prefs.onError) return false
        if (kind === 'complete' && (prefs.silentMode || !prefs.onComplete)) return false
        if (kind === 'update' && (prefs.silentMode || !prefs.onUpdate)) return false
        if (kind === 'info' && prefs.silentMode) return false
    }

    try {
        const iconFile = getIconPath('icon.png') ?? getIconPath('icon.ico')
        const notif = new Notification({
            title: title || APP_TITLE,
            body: body || '',
            icon: iconFile ?? undefined,
            silent: false
        })
        notif.on('click', () => {
            showMainWindow()
            if (tab) emitToRenderer('desktop:navigate-tab', tab)
        })
        notif.show()
        return true
    } catch {
        return false
    }
}

function syncPowerSaveBlocker() {
    const active = lastBotState === 'running' || lastBotState === 'starting'
    const shouldBlock = active && desktopSettings?.preventSleepWhileRunning !== false

    if (shouldBlock && powerBlockerId === null) {
        try {
            powerBlockerId = powerSaveBlocker.start('prevent-app-suspension')
        } catch {
            powerBlockerId = null
        }
    } else if (!shouldBlock && powerBlockerId !== null) {
        try {
            if (powerSaveBlocker.isStarted(powerBlockerId)) {
                powerSaveBlocker.stop(powerBlockerId)
            }
        } catch {
            // Ignore
        }
        powerBlockerId = null
    }
}

function syncTaskbarProgress(statusPayload) {
    if (!mainWindow || mainWindow.isDestroyed()) return
    const state = statusPayload?.state ?? 'idle'
    if (state === 'idle') {
        latestRunProgress = { state: 'idle', gained: 0, ratio: -1 }
        mainWindow.setProgressBar(-1)
        return
    }
    if (state === 'stopping') {
        latestRunProgress = { ...latestRunProgress, state: 'stopping' }
        mainWindow.setProgressBar(0.5, { mode: 'paused' })
        return
    }

    const accounts = Array.isArray(statusPayload?.run?.accounts) ? statusPayload.run.accounts : []
    const total = accounts.length
    const finished = accounts.filter(
        a => a.status === 'completed' || a.status === 'failed' || a.status === 'skipped'
    ).length
    const gained = Number(statusPayload?.run?.collected ?? 0)

    if (total > 0 && finished > 0) {
        const ratio = Math.max(0.06, Math.min(0.98, finished / total))
        latestRunProgress = { state, gained, ratio }
        mainWindow.setProgressBar(ratio, { mode: 'normal' })
    } else {
        latestRunProgress = { state, gained, ratio: 2 }
        mainWindow.setProgressBar(2, { mode: 'indeterminate' })
    }
}

function handleRunCompletionNotification(statusPayload) {
    const run = statusPayload?.run
    const runId = statusPayload?.runId ?? run?.runId ?? null
    if (!run || !runId || runId === lastRunSummaryNotifiedId) return
    const operation = run.operation ?? 'rewards'
    if (operation !== 'rewards') return

    lastRunSummaryNotifiedId = runId
    const accounts = Array.isArray(run.accounts) ? run.accounts : []
    const failedCount = accounts.filter(a => a.success === false || a.status === 'failed').length
    const totalCount = accounts.length
    const okCount = Math.max(0, totalCount - failedCount)
    const gained = Number(run.collected ?? 0)
    const intl = getTranslator().intl
    const gainedText =
        gained > 0
            ? tr('electron.notifGained', { points: gained.toLocaleString(intl) })
            : tr('electron.notifZeroGained')

    if (failedCount > 0) {
        showWindowsNotification({
            title: tr('electron.notifDoneWarnTitle'),
            body: tr('electron.notifDoneBodyWarn', {
                gained: gainedText,
                ok: okCount,
                total: totalCount,
                failed: failedCount
            }),
            kind: 'error',
            tab: 'overview'
        })
    } else {
        showWindowsNotification({
            title: tr('electron.notifDoneTitle'),
            body: tr('electron.notifDoneBodyOk', {
                gained: gainedText,
                ok: okCount,
                total: totalCount
            }),
            kind: 'complete',
            tab: 'overview'
        })
    }
}

function handleCriticalLogLine(entry) {
    if (!entry) return
    const msg = String(entry.message ?? entry.raw ?? '')
    const level = String(entry.level ?? '').toLowerCase()
    const isActionNeeded =
        /Fraud_UserWarning|BotScore|account locked|suspended|captcha|select number|two-factor|2FA|manual login|expired session|login failed/i.test(
            msg
        )
    if (!isActionNeeded && level !== 'error') return
    if (!isActionNeeded) return

    const now = Date.now()
    if (now - lastCriticalNotifyAt < 45000) return
    lastCriticalNotifyAt = now

    showWindowsNotification({
        title: tr('electron.notifActionTitle'),
        body: msg.slice(0, 140),
        kind: 'error',
        tab: 'logs'
    })
}

function processSseEvent(eventName, dataText) {
    if (!dataText) return
    let data
    try {
        data = JSON.parse(dataText)
    } catch {
        return
    }

    if (eventName === 'hello' || eventName === 'status') {
        const statusObj = data?.status && typeof data.status === 'object' ? data.status : data
        const nextState = statusObj?.state ?? lastBotState
        const wasRunning = lastBotState === 'running' || lastBotState === 'starting' || lastBotState === 'stopping'

        if (statusObj && typeof statusObj === 'object') {
            syncTaskbarProgress(statusObj)
        }

        if (wasRunning && nextState === 'idle') {
            handleRunCompletionNotification(statusObj)
            scheduler?.refresh()
        }

        lastBotState = nextState
        syncPowerSaveBlocker()
        updateTrayMenu()
    } else if (eventName === 'exit') {
        void apiRequest('GET', '/status')
            .then(res => {
                if (res.status === 200 && res.data) {
                    syncTaskbarProgress(res.data)
                    handleRunCompletionNotification(res.data)
                    lastBotState = res.data.state ?? 'idle'
                    syncPowerSaveBlocker()
                    scheduler?.refresh()
                    updateTrayMenu()
                }
            })
            .catch(() => {})
    } else if (eventName === 'log') {
        handleCriticalLogLine(data)
    }
}

function connectApiEventStream() {
    disconnectApiEventStream()
    if (isQuitting || apiShuttingDown || !apiPort || !apiToken) return

    const req = http.get(
        {
            hostname: API_HOST,
            port: apiPort,
            path: `/events?token=${encodeURIComponent(apiToken)}`,
            headers: { Accept: 'text/event-stream' }
        },
        res => {
            if (res.statusCode !== 200) {
                res.resume()
                scheduleSseReconnect()
                return
            }
            let buffer = ''
            let currentEvent = 'message'
            let dataLines = []

            res.on('data', chunk => {
                buffer += String(chunk)
                const lines = buffer.split(/\r?\n/)
                buffer = lines.pop() ?? ''
                for (const line of lines) {
                    if (line === '') {
                        if (dataLines.length) {
                            processSseEvent(currentEvent, dataLines.join('\n'))
                        }
                        currentEvent = 'message'
                        dataLines = []
                    } else if (line.startsWith('event:')) {
                        currentEvent = line.slice(6).trim()
                    } else if (line.startsWith('data:')) {
                        dataLines.push(line.slice(5).trim())
                    }
                }
            })

            res.once('end', () => scheduleSseReconnect())
            res.once('error', () => scheduleSseReconnect())
        }
    )

    sseRequest = req
    req.once('error', () => scheduleSseReconnect())
}

function scheduleSseReconnect() {
    if (isQuitting || apiShuttingDown || sseReconnectTimer) return
    sseReconnectTimer = setTimeout(() => {
        sseReconnectTimer = null
        connectApiEventStream()
    }, 3000)
    sseReconnectTimer.unref()
}

function setUpdateState(patch) {
    const prevStatus = updateState.status
    updateState = { ...updateState, ...patch, currentVersion: app.getVersion() }
    emitToRenderer('desktop:update-status', updateState)
    updateTrayMenu()

    if (updateState.status === 'downloaded' && prevStatus !== 'downloaded') {
        showWindowsNotification({
            title: tr('electron.notifUpdateTitle', { version: updateState.availableVersion ?? '' }),
            body: tr('electron.notifUpdateBody'),
            kind: 'update',
            tab: 'overview'
        })
    }
}

function detectBrowserInstallation() {
    try {
        const { chromium } = require('patchright')
        const executablePath = chromium.executablePath()
        const installed = Boolean(executablePath && fs.existsSync(executablePath))
        browserSetupState = {
            ...browserSetupState,
            installed,
            executablePath: executablePath || null,
            status: browserSetupState.installing ? 'installing' : installed ? 'installed' : 'missing'
        }
    } catch (error) {
        browserSetupState = {
            ...browserSetupState,
            installed: false,
            status: 'error',
            message: error instanceof Error ? error.message : String(error)
        }
    }
    return browserSetupState
}

function pushBrowserSetupState(patch) {
    browserSetupState = { ...browserSetupState, ...patch }
    emitToRenderer('desktop:browser-setup', browserSetupState)
}

function startBrowserInstall() {
    if (browserInstallChild) return browserSetupState
    const cliPath = path.join(APP_ROOT, 'node_modules', 'patchright', 'cli.js')
    if (!fs.existsSync(cliPath)) {
        pushBrowserSetupState({
            status: 'error',
            installing: false,
            message: tr('electron.browserInstallerMissing')
        })
        return browserSetupState
    }

    pushBrowserSetupState({
        status: 'installing',
        installing: true,
        percent: 2,
        message: tr('electron.browserInstalling'),
        logs: [tr('electron.browserInstalling')]
    })

    const child = spawn(process.execPath, [cliPath, 'install', 'chromium'], {
        cwd: APP_ROOT,
        env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1'
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true
    })

    browserInstallChild = child

    const handleOutput = chunk => {
        const rawLines = String(chunk)
            .split(/[\r\n]+/)
            .map(line => line.trim())
            .filter(Boolean)
        if (!rawLines.length) return
        const nextLogs = [...browserSetupState.logs, ...rawLines].slice(-40)
        let percent = browserSetupState.percent
        let message = browserSetupState.message
        for (const line of rawLines) {
            const pctMatch = /(\d{1,3})%/.exec(line)
            if (pctMatch) {
                const parsed = Number(pctMatch[1])
                if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
                    percent = Math.max(percent, parsed)
                }
            }
            if (/downloading|extracting|installed|chromium/i.test(line)) {
                message = line.slice(0, 120)
            }
        }
        pushBrowserSetupState({
            status: 'installing',
            installing: true,
            percent,
            message,
            logs: nextLogs
        })
    }

    child.stdout.on('data', handleOutput)
    child.stderr.on('data', handleOutput)

    child.once('error', error => {
        if (browserInstallChild === child) browserInstallChild = null
        pushBrowserSetupState({
            status: 'error',
            installing: false,
            message: `Falha ao iniciar instalação do Chromium: ${error.message}`
        })
    })

    child.once('exit', code => {
        if (browserInstallChild === child) browserInstallChild = null
        const check = detectBrowserInstallation()
        if (code === 0 && check.installed) {
            pushBrowserSetupState({
                status: 'installed',
                installed: true,
                installing: false,
                percent: 100,
                message: tr('electron.browserReady')
            })
        } else {
            pushBrowserSetupState({
                status: 'error',
                installed: check.installed,
                installing: false,
                message: tr('electron.browserInstallFailed', { code: code ?? '?' })
            })
        }
    })

    return browserSetupState
}

let autoUpdater = null

function setupAutoUpdater() {
    if (!app.isPackaged) {
        updateState = {
            ...updateState,
            status: 'dev-mode',
            message: tr('updater.devModeMsg')
        }
        return
    }

    try {
        ;({ autoUpdater } = require('electron-updater'))
    } catch (error) {
        setUpdateState({
            status: 'error',
            message: `Auto-updater: ${error instanceof Error ? error.message : String(error)}`
        })
        return
    }

    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false

    autoUpdater.on('checking-for-update', () => {
        setUpdateState({
            status: 'checking',
            message: tr('updater.checkingMsg')
        })
    })

    autoUpdater.on('update-available', info => {
        setUpdateState({
            status: 'available',
            availableVersion: info?.version ?? null,
            percent: 0,
            releaseNotes: typeof info?.releaseNotes === 'string' ? info.releaseNotes : '',
            message: tr('updater.availableMsg', { version: info?.version ?? '' })
        })
    })

    autoUpdater.on('update-not-available', () => {
        setUpdateState({
            status: 'not-available',
            availableVersion: null,
            percent: 0,
            message: tr('updater.notAvailableMsg', { version: app.getVersion() })
        })
    })

    autoUpdater.on('download-progress', progress => {
        const percent = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)))
        setUpdateState({
            status: 'downloading',
            percent,
            message: tr('updater.downloadingMsg', { percent })
        })
    })

    autoUpdater.on('update-downloaded', info => {
        setUpdateState({
            status: 'downloaded',
            availableVersion: info?.version ?? updateState.availableVersion,
            percent: 100,
            message: tr('updater.downloadedMsg', { version: info?.version ?? updateState.availableVersion ?? '' })
        })
    })

    autoUpdater.on('error', error => {
        const raw = error instanceof Error ? error.message : String(error)
        const friendly = /404|Cannot find latest\.yml|No published versions/i.test(raw)
            ? tr('updater.noReleaseErr')
            : /ERR_INTERNET_DISCONNECTED|ENOTFOUND|ETIMEDOUT|ECONNREFUSED/i.test(raw)
              ? tr('updater.noNetworkErr')
              : raw.slice(0, 140)
        setUpdateState({
            status: 'error',
            message: friendly
        })
    })

    setTimeout(() => {
        if (!isQuitting) {
            void checkForUpdatesNow()
        }
    }, 4500)

    updateInterval = setInterval(() => {
        if (!isQuitting) {
            void checkForUpdatesNow()
        }
    }, UPDATE_CHECK_INTERVAL_MS)
    updateInterval.unref()
}

async function checkForUpdatesNow() {
    if (!app.isPackaged || !autoUpdater) {
        setUpdateState({
            status: 'dev-mode',
            message: tr('updater.devModeMsg')
        })
        return updateState
    }
    if (updateState.status === 'checking' || updateState.status === 'downloading') {
        return updateState
    }
    try {
        await autoUpdater.checkForUpdates()
    } catch (error) {
        setUpdateState({
            status: 'error',
            message: error instanceof Error ? error.message.slice(0, 140) : String(error)
        })
    }
    return updateState
}

async function installDownloadedUpdate() {
    if (!app.isPackaged || !autoUpdater || updateState.status !== 'downloaded') {
        return { ok: false, reason: 'no-update-ready' }
    }
    isQuitting = true
    scheduler?.stop()
    if (updateInterval) clearInterval(updateInterval)
    if (tray) {
        tray.destroy()
        tray = null
    }
    await stopApiServer()
    autoUpdater.quitAndInstall(false, true)
    return { ok: true }
}

function showMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.show()
    mainWindow.focus()
}

function hideWindowToTray({ notifyIfFirst = false } = {}) {
    if (!mainWindow || mainWindow.isDestroyed()) return
    saveWindowState()
    mainWindow.hide()
    if (notifyIfFirst && desktopSettings && !desktopSettings.minimizeNoticeShown) {
        updateDesktopSettings({ minimizeNoticeShown: true })
        showWindowsNotification({
            title: tr('electron.notifBgTitle'),
            body: tr('electron.notifBgBody'),
            kind: 'info',
            force: true
        })
    }
}

function updateTrayMenu() {
    if (!tray) return
    const isRunning = lastBotState === 'running' || lastBotState === 'starting'
    const schedState = scheduler?.getState()
    const statusLine = isRunning
        ? tr('electron.trayStatusRunning', {
              gain: latestRunProgress.gained > 0 ? ` (+${latestRunProgress.gained} pts)` : '…'
          })
        : schedState?.enabled
          ? tr('electron.trayStatusScheduled', { label: schedState.nextRunLabel })
          : tr('electron.trayStatusReady')

    tray.setToolTip(`${APP_TITLE} v${app.getVersion()} — ${statusLine}`)

    const updateLabel =
        updateState.status === 'downloaded'
            ? tr('electron.trayInstallUpdate', { version: updateState.availableVersion ?? '' })
            : tr('electron.trayCheckUpdates')

    const menu = Menu.buildFromTemplate([
        {
            label: `${APP_TITLE} · ${statusLine}`,
            enabled: false
        },
        { type: 'separator' },
        {
            label: tr('electron.trayOpen'),
            click: () => showMainWindow()
        },
        {
            label: isRunning ? tr('electron.trayStop') : tr('electron.trayStart'),
            click: () => {
                if (isRunning) {
                    void apiRequest('POST', '/stop', {}).catch(() => {})
                } else {
                    void apiRequest('POST', '/start', {}).catch(() => {})
                }
            }
        },
        {
            label: tr('electron.trayCheckBalance'),
            enabled: !isRunning,
            click: () => {
                void apiRequest('POST', '/balance/check', {}).catch(() => {})
            }
        },
        {
            label: tr('electron.trayOpenData'),
            click: () => void shell.openPath(dataDir)
        },
        {
            label: updateLabel,
            click: () => {
                if (updateState.status === 'downloaded') {
                    void installDownloadedUpdate()
                } else {
                    showMainWindow()
                    void checkForUpdatesNow()
                }
            }
        },
        { type: 'separator' },
        {
            label: tr('electron.trayQuit'),
            click: () => {
                isQuitting = true
                app.quit()
            }
        }
    ])
    tray.setContextMenu(menu)
}

function createTray() {
    const iconFile = getIconPath('tray.png') ?? getIconPath('icon.ico') ?? getIconPath('icon.png')
    if (!iconFile) return
    const image = nativeImage.createFromPath(iconFile)
    tray = new Tray(image)
    tray.setToolTip(`${APP_TITLE} v${app.getVersion()}`)
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
    updateTrayMenu()
}

function createMainWindow(uiUrl) {
    const saved = loadWindowState()
    const iconFile = getIconPath('icon.ico') ?? getIconPath('icon.png')
    const windowIcon = iconFile ? nativeImage.createFromPath(iconFile) : null

    mainWindow = new BrowserWindow({
        width: saved.width,
        height: saved.height,
        x: saved.x,
        y: saved.y,
        minWidth: 940,
        minHeight: 620,
        frame: false,
        show: false,
        backgroundColor: '#050609',
        title: APP_TITLE,
        icon: iconFile ?? undefined,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            spellcheck: false
        }
    })

    if (windowIcon && !windowIcon.isEmpty()) {
        mainWindow.setIcon(windowIcon)
    }

    Menu.setApplicationMenu(null)

    if (saved.maximized && !START_HIDDEN) {
        mainWindow.maximize()
    }

    mainWindow.once('ready-to-show', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        if (!START_HIDDEN) {
            mainWindow.show()
            mainWindow.focus()
        }
        emitToRenderer('desktop:maximized', mainWindow.isMaximized())
        emitToRenderer('desktop:update-status', updateState)
        if (scheduler) emitToRenderer('desktop:schedule-state', scheduler.getState())
    })

    const pushMaxState = () => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        emitToRenderer('desktop:maximized', mainWindow.isMaximized())
    }
    mainWindow.on('maximize', pushMaxState)
    mainWindow.on('unmaximize', pushMaxState)
    mainWindow.on('enter-full-screen', pushMaxState)
    mainWindow.on('leave-full-screen', pushMaxState)
    mainWindow.on('resize', scheduleSaveWindowState)
    mainWindow.on('move', scheduleSaveWindowState)

    mainWindow.on('close', event => {
        saveWindowState()
        if (!isQuitting && desktopSettings?.closeToTray && tray) {
            event.preventDefault()
            hideWindowToTray({ notifyIfFirst: true })
        } else {
            isQuitting = true
        }
    })

    mainWindow.on('closed', () => {
        mainWindow = null
    })

    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (/^https?:\/\//i.test(url)) {
            void shell.openExternal(url)
        }
        return { action: 'deny' }
    })

    mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
        const allowedPrefix = `http://${API_HOST}:${apiPort}/`
        if (!targetUrl.startsWith(allowedPrefix)) {
            event.preventDefault()
            if (/^https?:\/\//i.test(targetUrl)) {
                void shell.openExternal(targetUrl)
            }
        }
    })

    void mainWindow.loadURL(uiUrl)
}

function registerIpcHandlers() {
    ipcMain.handle('desktop:get-app-info', () => ({
        name: APP_TITLE,
        version: app.getVersion(),
        isPackaged: app.isPackaged,
        dataDir,
        port: apiPort
    }))

    ipcMain.handle('desktop:get-api-token', () => apiToken)

    ipcMain.handle('desktop:window-minimize', () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.minimize()
    })

    ipcMain.handle('desktop:window-toggle-maximize', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return false
        if (mainWindow.isMaximized()) mainWindow.unmaximize()
        else mainWindow.maximize()
        return mainWindow.isMaximized()
    })

    ipcMain.handle('desktop:window-close', () => {
        if (desktopSettings?.closeToTray && tray) {
            hideWindowToTray({ notifyIfFirst: true })
            return { action: 'tray' }
        }
        isQuitting = true
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
        app.quit()
        return { action: 'quit' }
    })

    ipcMain.handle('desktop:quit', () => {
        isQuitting = true
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
        app.quit()
        return { ok: true }
    })

    ipcMain.handle('desktop:window-hide-to-tray', () => {
        hideWindowToTray({ notifyIfFirst: false })
    })

    ipcMain.handle('desktop:window-is-maximized', () => {
        return Boolean(mainWindow && !mainWindow.isDestroyed() && mainWindow.isMaximized())
    })

    ipcMain.handle('desktop:open-data-folder', async () => {
        await shell.openPath(dataDir)
        return dataDir
    })

    ipcMain.handle('desktop:open-external', async (_event, url) => {
        if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
            await shell.openExternal(url)
            return true
        }
        return false
    })

    ipcMain.handle('desktop:settings-get', () => desktopSettings)

    ipcMain.handle('desktop:settings-save', (_event, patch) => {
        const updated = updateDesktopSettings(patch)
        return {
            settings: updated,
            scheduleState: scheduler ? scheduler.getState() : null
        }
    })

    ipcMain.handle('desktop:schedule-get', () => (scheduler ? scheduler.getState() : null))

    ipcMain.handle('desktop:notify-test', () => {
        const shown = showWindowsNotification({
            title: tr('electron.notifTestTitle'),
            body: tr('electron.notifTestBody'),
            kind: 'info',
            force: true
        })
        return { ok: shown }
    })

    ipcMain.handle('desktop:backup-export', async (_event, { password } = {}) => {
        if (typeof password !== 'string' || password.length < 4) {
            return { ok: false, error: tr('electron.backupMinPass') }
        }
        const dateStamp = new Date().toISOString().slice(0, 10)
        const result = await dialog.showSaveDialog(mainWindow ?? undefined, {
            title: tr('electron.dialogExportTitle'),
            defaultPath: path.join(app.getPath('documents'), `Lumina-Backup-${dateStamp}.lumina`),
            filters: [{ name: tr('electron.dialogExportFilter'), extensions: ['lumina'] }]
        })
        if (result.canceled || !result.filePath) {
            return { ok: false, canceled: true }
        }
        try {
            const exported = exportEncryptedBackup({
                dataDir,
                appRoot: APP_ROOT,
                appVersion: app.getVersion(),
                password,
                outputPath: result.filePath,
                t: tr
            })
            return { ok: true, ...exported }
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
    })

    ipcMain.handle('desktop:backup-import', async (_event, { password } = {}) => {
        if (typeof password !== 'string' || !password.length) {
            return { ok: false, error: tr('electron.backupNeedPass') }
        }
        if (lastBotState !== 'idle') {
            return { ok: false, error: tr('electron.backupStopBeforeRestore') }
        }
        const picked = await dialog.showOpenDialog(mainWindow ?? undefined, {
            title: tr('electron.dialogImportTitle'),
            properties: ['openFile'],
            filters: [{ name: tr('electron.dialogExportFilter'), extensions: ['lumina'] }]
        })
        if (picked.canceled || !picked.filePaths?.length) {
            return { ok: false, canceled: true }
        }
        const inputPath = picked.filePaths[0]
        try {
            decryptBackupPayload(fs.readFileSync(inputPath), password, tr)

            await stopApiServer()
            try {
                const imported = importEncryptedBackup({ dataDir, inputPath, password, t: tr })
                desktopSettings = loadDesktopSettings(dataDir)
                applyLoginItemSetting(desktopSettings.launchAtLogin)
                await restartApiServer()
                scheduler?.refresh()
                updateTrayMenu()
                emitToRenderer('desktop:data-restored', imported)
                return { ok: true, ...imported }
            } catch (err) {
                await restartApiServer()
                throw err
            }
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
    })

    ipcMain.handle('desktop:backup-import-folder', async () => {
        if (lastBotState !== 'idle') {
            return { ok: false, error: tr('electron.backupStopBeforeRestore') }
        }
        const picked = await dialog.showOpenDialog(mainWindow ?? undefined, {
            title: tr('electron.dialogFolderTitle'),
            properties: ['openDirectory']
        })
        if (picked.canceled || !picked.filePaths?.length) {
            return { ok: false, canceled: true }
        }
        const folderPath = picked.filePaths[0]
        const found = inspectFolderForImport(folderPath)
        if (!found.length) {
            return { ok: false, error: tr('electron.backupFolderEmpty') }
        }
        try {
            await stopApiServer()
            try {
                const imported = importFromLocalFolder({ dataDir, appRoot: APP_ROOT, folderPath, t: tr })
                desktopSettings = loadDesktopSettings(dataDir)
                await restartApiServer()
                scheduler?.refresh()
                updateTrayMenu()
                emitToRenderer('desktop:data-restored', imported)
                return { ok: true, ...imported }
            } catch (err) {
                await restartApiServer()
                throw err
            }
        } catch (error) {
            return { ok: false, error: error instanceof Error ? error.message : String(error) }
        }
    })

    ipcMain.handle('desktop:update-get-state', () => updateState)
    ipcMain.handle('desktop:update-check', () => checkForUpdatesNow())
    ipcMain.handle('desktop:update-download', async () => {
        if (!app.isPackaged || !autoUpdater) return updateState
        try {
            await autoUpdater.downloadUpdate()
        } catch (error) {
            setUpdateState({
                status: 'error',
                message: error instanceof Error ? error.message.slice(0, 140) : String(error)
            })
        }
        return updateState
    })
    ipcMain.handle('desktop:update-install', () => installDownloadedUpdate())

    ipcMain.handle('desktop:browser-status', () => detectBrowserInstallation())
    ipcMain.handle('desktop:browser-install', () => startBrowserInstall())
}

if (singleInstanceLock) {
    app.on('second-instance', () => {
        showMainWindow()
    })

    app.on('before-quit', event => {
        if (apiShuttingDown) return
        event.preventDefault()
        isQuitting = true
        scheduler?.stop()
        if (updateInterval) clearInterval(updateInterval)
        if (powerBlockerId !== null) {
            try {
                powerSaveBlocker.stop(powerBlockerId)
            } catch {
                // Ignore
            }
            powerBlockerId = null
        }
        if (tray) {
            tray.destroy()
            tray = null
        }
        void stopApiServer().finally(() => {
            app.quit()
        })
    })

    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin' && isQuitting) {
            app.quit()
        }
    })

    app.whenReady()
        .then(async () => {
            app.setName(APP_TITLE)
            dataDir = resolveDataDir()
            migrateLegacyAppDataIfNeeded(dataDir)
            ensureInitialUserFiles(dataDir)
            desktopSettings = loadDesktopSettings(dataDir)

            apiToken = crypto.randomBytes(32).toString('hex')
            apiPort = await pickFreePort()
            const ready = await startApiServer(apiPort, apiToken)

            scheduler = createScheduler({
                getSettings: () => desktopSettings,
                saveSettings: patch => updateDesktopSettings(patch),
                getDataDir: () => dataDir,
                getTranslator: () => getTranslator(),
                isApiIdle: async () => {
                    try {
                        const res = await apiRequest('GET', '/status')
                        return res.status === 200 && res.data?.state === 'idle'
                    } catch {
                        return false
                    }
                },
                startRun: async ({ excludedAccountIndexes }) => {
                    const body =
                        Array.isArray(excludedAccountIndexes) && excludedAccountIndexes.length
                            ? { excludedAccountIndexes }
                            : {}
                    await apiRequest('POST', '/start', body)
                },
                onStateChange: state => {
                    emitToRenderer('desktop:schedule-state', state)
                    updateTrayMenu()
                }
            })

            powerMonitor.on('resume', () => {
                scheduler?.markSystemResumed()
            })

            registerIpcHandlers()
            setupAutoUpdater()
            createTray()
            createMainWindow(ready?.uiUrl || `http://${API_HOST}:${apiPort}/ui`)
            connectApiEventStream()
            scheduler.start()
        })
        .catch(error => {
            const message = error instanceof Error ? error.message : String(error)
            dialog.showErrorBox(tr('electron.startupErrorTitle'), message)
            void stopApiServer().finally(() => app.exit(1))
        })
}
