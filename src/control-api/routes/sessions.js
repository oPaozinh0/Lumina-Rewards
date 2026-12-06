import path from 'node:path'
import { spawn } from 'node:child_process'
import { listStoredSessions, deleteStoredSessions } from '../sessionStore.js'
import { loadConfigSafe } from '../lib.js'
import { sendJson, requestError, containsControlCharacters, readJsonObject, rejectUnknownFields } from '../http.js'
import { loadAccounts, resolveAccountSelection } from '../accounts.js'
import { resolveSessionOptions } from '../../session/SessionGeneration.js'

const VALID_PLATFORMS = new Set(['desktop', 'mobile'])
const VALID_MANUAL_PLATFORMS = new Set(['desktop', 'mobile', 'both'])

function streamChildLogs(child, pm, label) {
    const pushLines = (chunk, level) => {
        for (const raw of String(chunk).split(/\r?\n/)) {
            const line = raw.trim()
            if (line) pm.note(level, `[${label}] ${line}`)
        }
    }
    child.stdout?.on('data', chunk => pushLines(chunk, 'info'))
    child.stderr?.on('data', chunk => pushLines(chunk, 'warn'))
}

export function createSessionRoutes({ projectRoot, dataDir = projectRoot, pm, allowEnvOverrides = false }) {
    let activeManualLogin = null
    const openSessionProcs = new Set()

    return async (req, res, url, method, pathname) => {
        if (method === 'POST' && pathname === '/sessions/manual-login') {
            if (pm.getStatus().state !== 'idle') {
                return sendJson(res, 409, {
                    error: 'Cannot start manual login while a bot run is active. Stop the run first.',
                    code: 'RUN_ACTIVE'
                })
            }
            if (activeManualLogin) {
                return sendJson(res, 409, {
                    error: 'A manual login browser is already open. Finish or close it first.',
                    code: 'MANUAL_LOGIN_ACTIVE'
                })
            }
            const body = await readJsonObject(req)
            rejectUnknownFields(body, ['email', 'platform', 'fresh'])
            const email = typeof body.email === 'string' ? body.email.trim() : ''
            if (!email || !email.includes('@') || containsControlCharacters(email)) {
                return sendJson(res, 400, {
                    error: 'A valid configured account email is required.',
                    code: 'BAD_REQUEST'
                })
            }
            const account = loadAccounts().find(a => a.email.toLowerCase() === email.toLowerCase())
            if (!account) {
                return sendJson(res, 404, {
                    error: `No configured account found for ${email}.`,
                    code: 'ACCOUNT_NOT_FOUND'
                })
            }
            const platform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : 'both'
            if (!VALID_MANUAL_PLATFORMS.has(platform)) {
                return sendJson(res, 400, {
                    error: '`platform` must be desktop, mobile, or both.',
                    code: 'BAD_REQUEST'
                })
            }
            if (body.fresh !== undefined && typeof body.fresh !== 'boolean') {
                return sendJson(res, 400, { error: '`fresh` must be a boolean.', code: 'BAD_REQUEST' })
            }
            const fresh = body.fresh === true
            const scriptPath = path.join(projectRoot, 'scripts', 'main', 'manualLogin.js')
            const args = [scriptPath, '--email', account.email, '--platform', platform, ...(fresh ? ['--fresh'] : [])]
            const child = spawn(process.execPath, args, {
                cwd: dataDir,
                env: process.env,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: false
            })
            activeManualLogin = child
            pm.note('info', `Started manual login (${platform}${fresh ? ', fresh' : ''}) for ${account.email}.`)
            streamChildLogs(child, pm, 'MANUAL-LOGIN')
            child.once('exit', code => {
                if (activeManualLogin === child) activeManualLogin = null
                pm.note(
                    code === 0 ? 'info' : 'warn',
                    `Manual login for ${account.email} finished (code ${code ?? 'null'}).`
                )
            })
            child.once('error', error => {
                if (activeManualLogin === child) activeManualLogin = null
                pm.note('error', `Manual login failed to start: ${error.message}`)
            })
            return sendJson(res, 202, {
                started: true,
                email: account.email,
                platform,
                fresh,
                pid: child.pid ?? null
            })
        }

        if (method === 'POST' && pathname === '/sessions/open') {
            const body = await readJsonObject(req)
            rejectUnknownFields(body, ['email', 'platform'])
            const email = typeof body.email === 'string' ? body.email.trim() : ''
            if (!email || !email.includes('@') || containsControlCharacters(email)) {
                return sendJson(res, 400, { error: 'A valid account email is required.', code: 'BAD_REQUEST' })
            }
            const platform = typeof body.platform === 'string' ? body.platform.trim().toLowerCase() : 'desktop'
            if (!VALID_PLATFORMS.has(platform)) {
                return sendJson(res, 400, { error: '`platform` must be desktop or mobile.', code: 'BAD_REQUEST' })
            }
            const scriptPath = path.join(projectRoot, 'scripts', 'main', 'browserSession.js')
            const args = [scriptPath, '--email', email, '--platform', platform]
            const child = spawn(process.execPath, args, {
                cwd: dataDir,
                env: process.env,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: false
            })
            openSessionProcs.add(child)
            pm.note('info', `Opening saved ${platform} browser session for ${email}.`)
            streamChildLogs(child, pm, 'OPEN-SESSION')
            child.once('exit', code => {
                openSessionProcs.delete(child)
                pm.note('info', `Saved browser session for ${email} (${platform}) closed (code ${code ?? 'null'}).`)
            })
            child.once('error', error => {
                openSessionProcs.delete(child)
                pm.note('error', `Could not open saved browser session: ${error.message}`)
            })
            return sendJson(res, 202, { opened: true, email, platform, pid: child.pid ?? null })
        }

        if (method === 'POST' && pathname === '/sessions/kill-browsers') {
            const scriptPath = path.join(projectRoot, 'scripts', 'main', 'killBrowser.js')
            const child = spawn(process.execPath, [scriptPath], {
                cwd: dataDir,
                env: process.env,
                stdio: ['ignore', 'pipe', 'pipe'],
                windowsHide: true
            })
            let output = ''
            child.stdout?.on('data', chunk => {
                output += String(chunk)
            })
            child.stderr?.on('data', chunk => {
                output += String(chunk)
            })
            const code = await new Promise(resolve => {
                child.once('exit', exitCode => resolve(exitCode ?? 0))
                child.once('error', () => resolve(1))
            })
            const summary = output.trim()
            if (summary) pm.note('info', `[KILL-BROWSER] ${summary}`)
            return sendJson(res, code === 0 ? 200 : 500, {
                ok: code === 0,
                output: summary || 'Completed.'
            })
        }

        if (method === 'POST' && pathname === '/sessions/regenerate') {
            const body = await readJsonObject(req)
            rejectUnknownFields(body, ['accountIndex', 'excludedAccountIndexes', 'platform', 'fresh', 'env'])
            const options = resolveSessionOptions(body)
            if (body.env != null && !allowEnvOverrides) {
                return sendJson(res, 403, {
                    error: 'Per-request env overrides are disabled. Set API_ALLOW_ENV_OVERRIDES=true to enable.'
                })
            }
            const overrides = { env: body.env }
            const effectiveEnv = pm.validateOverrides(overrides)
            const selection = resolveAccountSelection(body, effectiveEnv)
            if (!selection.accounts.length) throw requestError('No accounts configured for session regeneration.')
            if (
                new Set(selection.accounts.map(account => account.email.toLowerCase())).size !==
                selection.accounts.length
            )
                throw requestError('Selected account slots must have distinct email addresses.')
            configuredSessionPath(projectRoot)
            try {
                const info = pm.startSessions({
                    ...options,
                    accounts: selection.accounts,
                    env: { ...(body.env || {}), ...selection.env }
                })
                return sendJson(res, 202, {
                    regenerating: true,
                    ...options,
                    accounts: selection.accounts,
                    selectedAccount: selection.selectedAccount,
                    excludedAccounts: selection.excludedAccounts,
                    ...info
                })
            } catch (error) {
                if (error.code === 'ALREADY_RUNNING') throw requestError(error.message, error.code, 409)
                if (['SHUTTING_DOWN', 'SESSION_RUNNER_UNAVAILABLE'].includes(error.code))
                    throw requestError(error.message, error.code, 503)
                throw error
            }
        }

        // session list
        if (method === 'GET' && pathname === '/sessions') {
            const sessionPath = configuredSessionPath(projectRoot)
            return sendJson(res, 200, listStoredSessions(projectRoot, sessionPath))
        }

        // account-specific session delete; intentionally no delete-all route
        if (method === 'DELETE' && pathname === '/sessions') {
            return sendJson(res, 400, {
                error: 'An account email is required. Use DELETE /sessions/:email.',
                code: 'EMAIL_REQUIRED'
            })
        }

        if (method === 'DELETE' && pathname.startsWith('/sessions/')) {
            if (pm.getStatus().state !== 'idle') {
                return sendJson(res, 409, {
                    error: 'Cannot delete sessions while a bot run is active. Stop the run first.',
                    code: 'RUN_ACTIVE'
                })
            }

            let email
            try {
                email = decodeURIComponent(pathname.slice('/sessions/'.length)).trim()
            } catch {
                return sendJson(res, 400, { error: 'The session email path is not valid URL encoding.' })
            }
            if (!email || email.length > 320 || !email.includes('@') || containsControlCharacters(email)) {
                return sendJson(res, 400, {
                    error: 'A valid account email is required in DELETE /sessions/:email.',
                    code: 'INVALID_EMAIL'
                })
            }

            const sessionPath = configuredSessionPath(projectRoot)
            const result = deleteStoredSessions(projectRoot, sessionPath, email)
            if (!result.found) {
                return sendJson(res, 404, {
                    error: `No stored sessions found for ${email}.`,
                    code: 'SESSION_NOT_FOUND'
                })
            }

            pm.note('info', `Deleted ${result.removed} stored session row(s) for ${result.email} via API.`)
            return sendJson(res, 200, { deleted: true, ...result })
        }

        return sendJson(res, 404, { error: 'Not found', path: pathname })
    }
}

function configuredSessionPath(projectRoot) {
    const loaded = loadConfigSafe(projectRoot)
    if (!loaded) throw requestError('config.json not found', 'CONFIG_NOT_FOUND', 404)
    if (loaded.data == null) throw Object.assign(new Error('config.json is invalid'), { code: 'CONFIG_INVALID' })
    return typeof loaded.data.sessionPath === 'string' ? loaded.data.sessionPath : 'sessions'
}
