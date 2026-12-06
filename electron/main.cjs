'use strict'

const fs = require('node:fs')
const path = require('node:path')
const net = require('node:net')
const http = require('node:http')
const crypto = require('node:crypto')
const { spawn } = require('node:child_process')
const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, nativeImage, screen } = require('electron')

const APP_ROOT = path.resolve(__dirname, '..')
const API_HOST = '127.0.0.1'
const PREFERRED_PORT = 3010
const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000

const singleInstanceLock = app.requestSingleInstanceLock()
if (!singleInstanceLock) {
    app.quit()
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

function resolveDataDir() {
    const envDir = typeof process.env.REWARDS_DATA_DIR === 'string' ? process.env.REWARDS_DATA_DIR.trim() : ''
    if (envDir) return path.resolve(envDir)
    return app.isPackaged ? app.getPath('userData') : APP_ROOT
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
            console.error('[DESKTOP] Could not initialize default config.json:', error)
        }
    }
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

function startApiServer(port, token) {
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
                API_ALLOW_CONFIG_WRITE: 'true'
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
            const text = String(chunk)
            stderrBuffer = (stderrBuffer + text).slice(-4000)
        })

        child.once('error', error => {
            finish(error)
        })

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

function requestApiShutdown() {
    return new Promise(resolve => {
        if (!apiPort || !apiToken) {
            resolve()
            return
        }
        const req = http.request(
            {
                hostname: API_HOST,
                port: apiPort,
                path: '/shutdown',
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${apiToken}`,
                    'Content-Type': 'application/json'
                },
                timeout: 2500
            },
            res => {
                res.resume()
                res.once('end', resolve)
            }
        )
        req.once('error', resolve)
        req.once('timeout', () => {
            req.destroy()
            resolve()
        })
        req.end('{}')
    })
}

async function stopApiServer() {
    if (apiShuttingDown) return
    apiShuttingDown = true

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

    await requestApiShutdown()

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

function emitToRenderer(channel, payload) {
    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents) {
        mainWindow.webContents.send(channel, payload)
    }
}

function setUpdateState(patch) {
    updateState = { ...updateState, ...patch, currentVersion: app.getVersion() }
    emitToRenderer('desktop:update-status', updateState)
    updateTrayMenu()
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
            message: 'Instalador do Patchright Chromium não encontrado no pacote.'
        })
        return browserSetupState
    }

    pushBrowserSetupState({
        status: 'installing',
        installing: true,
        percent: 2,
        message: 'Baixando o navegador Chromium otimizado…',
        logs: ['Iniciando instalação do Chromium (Patchright)…']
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
                message: 'Chromium instalado e pronto para uso.'
            })
        } else {
            pushBrowserSetupState({
                status: 'error',
                installed: check.installed,
                installing: false,
                message: `Instalação finalizou com código ${code ?? 'desconhecido'}. Verifique sua conexão e tente novamente.`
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
            message: 'Modo desenvolvimento (auto-update ativo no instalador oficial).'
        }
        return
    }

    try {
        ;({ autoUpdater } = require('electron-updater'))
    } catch (error) {
        setUpdateState({
            status: 'error',
            message: `Auto-updater indisponível: ${error instanceof Error ? error.message : String(error)}`
        })
        return
    }

    autoUpdater.autoDownload = true
    autoUpdater.autoInstallOnAppQuit = true
    autoUpdater.allowPrerelease = false

    autoUpdater.on('checking-for-update', () => {
        setUpdateState({
            status: 'checking',
            message: 'Verificando atualizações no GitHub…'
        })
    })

    autoUpdater.on('update-available', info => {
        setUpdateState({
            status: 'available',
            availableVersion: info?.version ?? null,
            percent: 0,
            releaseNotes: typeof info?.releaseNotes === 'string' ? info.releaseNotes : '',
            message: `Nova versão v${info?.version ?? ''} encontrada. Baixando…`
        })
    })

    autoUpdater.on('update-not-available', () => {
        setUpdateState({
            status: 'not-available',
            availableVersion: null,
            percent: 0,
            message: `Você já está na versão mais recente (v${app.getVersion()}).`
        })
    })

    autoUpdater.on('download-progress', progress => {
        const percent = Math.max(0, Math.min(100, Math.round(progress?.percent ?? 0)))
        setUpdateState({
            status: 'downloading',
            percent,
            message: `Baixando atualização… ${percent}%`
        })
    })

    autoUpdater.on('update-downloaded', info => {
        setUpdateState({
            status: 'downloaded',
            availableVersion: info?.version ?? updateState.availableVersion,
            percent: 100,
            message: `Versão v${info?.version ?? updateState.availableVersion ?? ''} pronta para instalar.`
        })
    })

    autoUpdater.on('error', error => {
        const raw = error instanceof Error ? error.message : String(error)
        const friendly = /404|Cannot find latest\.yml|No published versions/i.test(raw)
            ? 'Nenhuma release publicada no GitHub ainda.'
            : /ERR_INTERNET_DISCONNECTED|ENOTFOUND|ETIMEDOUT|ECONNREFUSED/i.test(raw)
              ? 'Sem conexão com o GitHub para verificar atualizações.'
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
            message: 'Auto-update disponível apenas na versão instalada (.exe).'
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

function updateTrayMenu() {
    if (!tray) return
    const updateLabel =
        updateState.status === 'downloaded'
            ? `Instalar atualização v${updateState.availableVersion}`
            : 'Verificar atualizações'
    const menu = Menu.buildFromTemplate([
        {
            label: 'Abrir Microsoft Rewards',
            click: () => showMainWindow()
        },
        {
            label: 'Abrir pasta de dados',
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
            label: 'Sair',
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
    tray.setToolTip(`Microsoft Rewards v${app.getVersion()}`)
    tray.on('click', () => showMainWindow())
    tray.on('double-click', () => showMainWindow())
    updateTrayMenu()
}

function createMainWindow(uiUrl) {
    const saved = loadWindowState()
    const iconFile = getIconPath('icon.ico') ?? getIconPath('icon.png')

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
        title: 'Microsoft Rewards',
        icon: iconFile ?? undefined,
        webPreferences: {
            preload: path.join(__dirname, 'preload.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: false,
            spellcheck: false
        }
    })

    Menu.setApplicationMenu(null)

    if (saved.maximized) {
        mainWindow.maximize()
    }

    mainWindow.once('ready-to-show', () => {
        if (!mainWindow || mainWindow.isDestroyed()) return
        mainWindow.show()
        mainWindow.focus()
        emitToRenderer('desktop:maximized', mainWindow.isMaximized())
        emitToRenderer('desktop:update-status', updateState)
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

    mainWindow.on('close', () => {
        saveWindowState()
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
        name: app.getName(),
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
        isQuitting = true
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close()
        app.quit()
    })

    ipcMain.handle('desktop:window-hide-to-tray', () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            saveWindowState()
            mainWindow.hide()
        }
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
        if (updateInterval) clearInterval(updateInterval)
        if (tray) {
            tray.destroy()
            tray = null
        }
        void stopApiServer().finally(() => {
            app.quit()
        })
    })

    app.on('window-all-closed', () => {
        if (process.platform !== 'darwin') {
            isQuitting = true
            app.quit()
        }
    })

    app.whenReady()
        .then(async () => {
            app.setAppUserModelId('com.opaozinh0.microsoft-rewards')
            dataDir = resolveDataDir()
            ensureInitialUserFiles(dataDir)

            apiToken = crypto.randomBytes(32).toString('hex')
            apiPort = await pickFreePort()
            const ready = await startApiServer(apiPort, apiToken)

            registerIpcHandlers()
            setupAutoUpdater()
            createTray()
            createMainWindow(ready?.uiUrl || `http://${API_HOST}:${apiPort}/ui`)
        })
        .catch(error => {
            const message = error instanceof Error ? error.message : String(error)
            dialog.showErrorBox('Microsoft Rewards — Erro ao iniciar', message)
            void stopApiServer().finally(() => app.exit(1))
        })
}
