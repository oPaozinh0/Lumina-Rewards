import { loadAccounts, mergeAccountStats } from '../accounts.js'
import { createAccountInEnv, updateAccountInEnv, deleteAccountFromEnv } from '../accountEditor.js'
import { deleteStoredSessions } from '../sessionStore.js'
import { toHistoryRecord } from '../history.js'
import { loadConfigSafe } from '../lib.js'
import { readJsonObject, rejectUnknownFields, sendJson } from '../http.js'

const ACCOUNT_FIELDS = [
    'email',
    'password',
    'clearPassword',
    'totpSecret',
    'clearTotpSecret',
    'recoveryEmail',
    'geoLocale',
    'langCode',
    'saveFingerprintDesktop',
    'saveFingerprintMobile',
    'proxyUrl',
    'proxyPort',
    'proxyUsername',
    'proxyPassword',
    'clearProxyPassword',
    'proxyHttp'
]

function configuredSessionPath(projectRoot) {
    const loaded = loadConfigSafe(projectRoot)
    return typeof loaded?.data?.sessionPath === 'string' ? loaded.data.sessionPath : 'sessions'
}

function buildAccountsResponse(pm, allowConfigWrite) {
    const pts = pm.getPoints()
    const liveAccounts = pts.running ? pts.accounts : []
    const accounts = mergeAccountStats(loadAccounts(), pm.getHistory().map(toHistoryRecord), liveAccounts)
    return { accounts, count: accounts.length, writable: allowConfigWrite }
}

function parseSlotIndex(raw) {
    if (!/^[1-9]\d*$/.test(raw)) return null
    const index = Number(raw)
    return Number.isSafeInteger(index) ? index : null
}

export function createAccountRoutes({ projectRoot, pm, allowConfigWrite }) {
    return async (req, res, url, method, pathname) => {
        if (method === 'GET' && pathname === '/accounts') {
            return sendJson(res, 200, buildAccountsResponse(pm, allowConfigWrite))
        }

        if (method === 'POST' && pathname === '/accounts') {
            if (!allowConfigWrite) {
                return sendJson(res, 403, {
                    error: 'Account management is disabled. Start with npm run ui or set API_ALLOW_CONFIG_WRITE=true.'
                })
            }
            if (pm.getStatus().state !== 'idle') {
                return sendJson(res, 409, {
                    error: 'Cannot add accounts while a bot run is active. Stop the run first.',
                    code: 'RUN_ACTIVE'
                })
            }
            const body = await readJsonObject(req)
            rejectUnknownFields(body, ACCOUNT_FIELDS)
            try {
                const created = createAccountInEnv(projectRoot, body)
                pm.note('info', `Added account #${created.index} (${created.email}) to .env via UI/API.`)
                const response = buildAccountsResponse(pm, allowConfigWrite)
                const account = response.accounts.find(a => a.index === created.index) ?? created
                return sendJson(res, 201, { created: true, account, accounts: response.accounts })
            } catch (err) {
                const status = err.status ?? (err.code === 'BAD_REQUEST' ? 400 : 500)
                return sendJson(res, status, { error: err.message, code: err.code })
            }
        }

        if (pathname.startsWith('/accounts/')) {
            const rawSlot = pathname.slice('/accounts/'.length)
            const index = parseSlotIndex(rawSlot)
            if (index === null) {
                return sendJson(res, 400, {
                    error: 'A positive account slot number is required in /accounts/:index.',
                    code: 'BAD_REQUEST'
                })
            }

            if (method === 'PATCH' || method === 'PUT') {
                if (!allowConfigWrite) {
                    return sendJson(res, 403, {
                        error: 'Account management is disabled. Start with npm run ui or set API_ALLOW_CONFIG_WRITE=true.'
                    })
                }
                if (pm.getStatus().state !== 'idle') {
                    return sendJson(res, 409, {
                        error: 'Cannot edit accounts while a bot run is active. Stop the run first.',
                        code: 'RUN_ACTIVE'
                    })
                }
                const body = await readJsonObject(req)
                rejectUnknownFields(body, ACCOUNT_FIELDS)
                try {
                    const updated = updateAccountInEnv(projectRoot, index, body)
                    pm.note('info', `Updated account #${updated.index} (${updated.email}) in .env via UI/API.`)
                    const response = buildAccountsResponse(pm, allowConfigWrite)
                    const account = response.accounts.find(a => a.index === updated.index) ?? updated
                    return sendJson(res, 200, { updated: true, account, accounts: response.accounts })
                } catch (err) {
                    const status = err.status ?? (err.code === 'BAD_REQUEST' ? 400 : 500)
                    return sendJson(res, status, { error: err.message, code: err.code })
                }
            }

            if (method === 'DELETE') {
                if (!allowConfigWrite) {
                    return sendJson(res, 403, {
                        error: 'Account management is disabled. Start with npm run ui or set API_ALLOW_CONFIG_WRITE=true.'
                    })
                }
                if (pm.getStatus().state !== 'idle') {
                    return sendJson(res, 409, {
                        error: 'Cannot delete accounts while a bot run is active. Stop the run first.',
                        code: 'RUN_ACTIVE'
                    })
                }
                try {
                    const removed = deleteAccountFromEnv(projectRoot, index)
                    let sessionsRemoved = 0
                    if (url.searchParams.get('deleteSessions') === 'true') {
                        const result = deleteStoredSessions(
                            projectRoot,
                            configuredSessionPath(projectRoot),
                            removed.email
                        )
                        sessionsRemoved = result.removed ?? 0
                    }
                    pm.note(
                        'info',
                        `Removed account #${removed.index} (${removed.email}) from .env via UI/API${
                            sessionsRemoved ? ` and deleted ${sessionsRemoved} saved session(s)` : ''
                        }.`
                    )
                    const response = buildAccountsResponse(pm, allowConfigWrite)
                    return sendJson(res, 200, {
                        deleted: true,
                        index: removed.index,
                        email: removed.email,
                        sessionsRemoved,
                        accounts: response.accounts
                    })
                } catch (err) {
                    const status = err.status ?? (err.code === 'BAD_REQUEST' ? 400 : 500)
                    return sendJson(res, status, { error: err.message, code: err.code })
                }
            }

            return sendJson(res, 405, { error: 'Method not allowed' })
        }

        return sendJson(res, 404, { error: 'Not found', path: pathname })
    }
}
