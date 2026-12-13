import { requestError } from './http.js'
import {
    accountIndexesFromEnv,
    envBool,
    envStrFrom,
    normalizeGeoLocale,
    normalizeLanguageCode
} from '../../scripts/lib/env.js'
import { normalizeAccountLevel } from '../rewards/shared/parsers/NormalizeRewards.js'

function sanitizeProxyUrl(value) {
    try {
        const url = new URL(value)
        url.username = ''
        url.password = ''
        return url.toString().replace(/\/$/, '')
    } catch {
        return value.replace(/^(?:[^/@\s]+@|([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@)/i, '$1')
    }
}

export function loadAccounts(sourceEnv = process.env) {
    const accounts = []

    for (const i of accountIndexesFromEnv(sourceEnv)) {
        const email = envStrFrom(sourceEnv, `ACCOUNT_${i}_EMAIL`)
        if (!email) continue

        const proxyUrl = envStrFrom(sourceEnv, `ACCOUNT_${i}_PROXY_URL`)
        const recoveryEmail = envStrFrom(sourceEnv, `ACCOUNT_${i}_RECOVERY_EMAIL`) ?? ''
        const proxyHttp = (() => {
            try {
                if (envStrFrom(sourceEnv, `ACCOUNT_${i}_PROXY_HTTP`) !== undefined) {
                    return envBool(`ACCOUNT_${i}_PROXY_HTTP`, false, sourceEnv)
                }
                return envBool(`ACCOUNT_${i}_PROXY_AXIOS`, false, sourceEnv)
            } catch {
                return false
            }
        })()
        const safeBool = (key, fallback) => {
            try {
                return envBool(key, fallback, sourceEnv)
            } catch {
                return fallback
            }
        }
        accounts.push({
            index: i,
            email,
            emailKey: email, // internal history join key; removed before returning the response
            geoLocale: normalizeGeoLocale(envStrFrom(sourceEnv, `ACCOUNT_${i}_GEO_LOCALE`) ?? 'auto'),
            langCode: normalizeLanguageCode(envStrFrom(sourceEnv, `ACCOUNT_${i}_LANG_CODE`) ?? 'en'),
            hasPassword: Boolean(envStrFrom(sourceEnv, `ACCOUNT_${i}_PASSWORD`)),
            hasRecoveryEmail: Boolean(recoveryEmail),
            recoveryEmail: recoveryEmail || null,
            hasTotp: Boolean(envStrFrom(sourceEnv, `ACCOUNT_${i}_TOTP_SECRET`)),
            saveFingerprint: {
                desktop: safeBool(`ACCOUNT_${i}_SAVE_FINGERPRINT_DESKTOP`, true),
                mobile: safeBool(`ACCOUNT_${i}_SAVE_FINGERPRINT_MOBILE`, true)
            },
            proxy: proxyUrl
                ? {
                      url: sanitizeProxyUrl(proxyUrl),
                      port: envStrFrom(sourceEnv, `ACCOUNT_${i}_PROXY_PORT`) ?? null,
                      proxyHttp,
                      username: envStrFrom(sourceEnv, `ACCOUNT_${i}_PROXY_USERNAME`) ?? null,
                      hasCredentials: Boolean(
                          envStrFrom(sourceEnv, `ACCOUNT_${i}_PROXY_USERNAME`) &&
                          envStrFrom(sourceEnv, `ACCOUNT_${i}_PROXY_PASSWORD`)
                      )
                  }
                : null
        })
    }
    return accounts
}

function buildSingleAccountEnv(accountIndex, sourceEnv = process.env) {
    const index = accountIndex
    if (!Number.isSafeInteger(index) || index < 1) {
        throw requestError('`accountIndex` must be a positive integer.')
    }

    const selectedPrefix = `ACCOUNT_${index}_`
    const selected = Object.entries(sourceEnv).filter(([key]) => key.startsWith(selectedPrefix))
    const email = envStrFrom(sourceEnv, `${selectedPrefix}EMAIL`)
    if (!email) {
        throw requestError(`ACCOUNT_${index} is not configured.`)
    }

    const env = {}

    for (const key of Object.keys(sourceEnv)) {
        if (/^ACCOUNT_\d+_/.test(key)) env[key] = ''
    }

    for (const [key, value] of selected) {
        const suffix = key.slice(selectedPrefix.length)
        env[`ACCOUNT_1_${suffix}`] = value
    }

    return {
        env,
        account: { index, email }
    }
}

export function buildExcludedAccountsEnv(excludedAccountIndexes, sourceEnv = process.env) {
    if (!Array.isArray(excludedAccountIndexes)) {
        throw requestError('`excludedAccountIndexes` must be an array of positive integers.')
    }

    const excluded = [...new Set(excludedAccountIndexes)]
    if (excluded.some(index => !Number.isSafeInteger(index) || index < 1)) {
        throw requestError('`excludedAccountIndexes` must contain only positive integers.')
    }

    const accounts = loadAccounts(sourceEnv)
    const knownIndexes = new Set(accounts.map(account => account.index))
    const unknown = excluded.filter(index => !knownIndexes.has(index))
    if (unknown.length) {
        throw requestError(
            `Unknown account slot${unknown.length === 1 ? '' : 's'}: ${unknown.map(index => `ACCOUNT_${index}`).join(', ')}.`
        )
    }

    const excludedSet = new Set(excluded)
    const included = accounts.filter(account => !excludedSet.has(account.index))
    if (!included.length) {
        throw requestError('A scheduled run cannot exclude every configured account.')
    }

    const env = {}
    for (const key of Object.keys(sourceEnv)) {
        if (/^ACCOUNT_\d+_/.test(key)) env[key] = ''
    }

    included.forEach((account, position) => {
        const sourcePrefix = `ACCOUNT_${account.index}_`
        const targetPrefix = `ACCOUNT_${position + 1}_`
        for (const [key, value] of Object.entries(sourceEnv)) {
            if (!key.startsWith(sourcePrefix)) continue
            env[`${targetPrefix}${key.slice(sourcePrefix.length)}`] = value
        }
    })

    return {
        env,
        excludedAccounts: accounts
            .filter(account => excludedSet.has(account.index))
            .map(({ index, email }) => ({ index, email })),
        includedAccounts: included.map(({ index, email }) => ({ index, email }))
    }
}

export function resolveAccountSelection(body, sourceEnv = process.env) {
    if (body.accountIndex != null && body.excludedAccountIndexes != null) {
        throw requestError('`accountIndex` and `excludedAccountIndexes` cannot be used together.')
    }
    if (body.accountIndex != null) {
        const selection = buildSingleAccountEnv(body.accountIndex, sourceEnv)
        return {
            env: selection.env,
            selectedAccount: selection.account,
            excludedAccounts: [],
            accounts: [selection.account]
        }
    }
    if (body.excludedAccountIndexes != null) {
        const selection = buildExcludedAccountsEnv(body.excludedAccountIndexes, sourceEnv)
        return {
            env: selection.env,
            selectedAccount: null,
            excludedAccounts: selection.excludedAccounts,
            accounts: selection.includedAccounts
        }
    }
    return {
        env: {},
        selectedAccount: null,
        excludedAccounts: [],
        accounts: loadAccounts(sourceEnv).map(({ index, email }) => ({ index, email }))
    }
}

function localDateKey(input) {
    if (!input) return null
    const d = input instanceof Date ? input : new Date(input)
    if (Number.isNaN(d.getTime())) return null
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function mergeAccountStats(accounts, runs, liveAccounts = []) {
    const todayKey = localDateKey(new Date())

    // Index history results by email (preserving operation so balance-check never overwrites automated run metadata).
    const byEmail = new Map()
    for (const run of runs) {
        if (run.operation === 'session-regeneration') continue
        const when = run.endedAt || run.startedAt || null
        const operation = run.operation || 'rewards'
        for (const acc of run.accounts || []) {
            const key = acc.email.toLowerCase()
            if (!byEmail.has(key)) byEmail.set(key, [])
            byEmail.get(key).push({ ...acc, when, operation })
        }
    }

    return accounts.map(a => {
        const lowerEmail = a.emailKey.toLowerCase()
        const allResults = byEmail.get(lowerEmail) || [] // already most-recent-first
        const rewardResults = allResults.filter(r => r.operation !== 'balance-check')
        const lastReward = rewardResults[0] || null
        const lastBalanceCheck = allResults.find(r => r.operation === 'balance-check') || null
        const activeLive = liveAccounts.filter(account => account.email.toLowerCase() === lowerEmail)
        const observations = [...activeLive, ...allResults]

        const level =
            observations.map(account => normalizeAccountLevel(account.level)).find(value => value !== null) ?? null
        const latestPoints = key =>
            observations.find(
                account => typeof account[key] === 'number' && Number.isFinite(account[key]) && account[key] >= 0
            )?.[key] ?? null
        const currentBalance =
            observations
                .map(account => account.balance ?? account.currentBalance ?? account.finalPoints ?? null)
                .find(value => typeof value === 'number' && Number.isFinite(value) && value >= 0) ?? null
        const streakProtection = observations.find(result => result.streakProtection != null)?.streakProtection ?? null
        const edgeBrowsing = observations.find(result => result.edgeBrowsing != null)?.edgeBrowsing ?? null

        const pointsKnown = allResults.every(
            result => result.pointsKnown !== false && Number.isFinite(result.collected)
        )
        const verifiedCollected = allResults.reduce(
            (total, result) =>
                total + (result.pointsKnown !== false && Number.isFinite(result.collected) ? result.collected : 0),
            0
        )

        // Daily accumulated gains (automated rewards runs + manual gains detected by balance checks)
        const todayResults = allResults.filter(r => localDateKey(r.when) === todayKey)
        let collectedTodaySum = 0
        let manualTodaySum = 0
        /** @type {Record<string, number>} */
        const todaySources = {}
        const addSources = src => {
            if (!src || typeof src !== 'object') return
            for (const [k, v] of Object.entries(src)) {
                if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
                    todaySources[k] = (todaySources[k] || 0) + v
                }
            }
        }
        for (const r of todayResults) {
            if (
                r.pointsKnown !== false &&
                typeof r.collected === 'number' &&
                Number.isFinite(r.collected) &&
                r.collected > 0
            ) {
                collectedTodaySum += r.collected
                if (r.operation === 'balance-check') manualTodaySum += r.collected
            }
            addSources(r.bySource)
        }
        const inProgressLive = activeLive.filter(acc => acc.done === false)
        for (const liveAcc of inProgressLive) {
            if (
                liveAcc.pointsKnown !== false &&
                typeof liveAcc.collected === 'number' &&
                Number.isFinite(liveAcc.collected) &&
                liveAcc.collected > 0
            ) {
                collectedTodaySum += liveAcc.collected
            }
            addSources(liveAcc.bySource)
        }
        const ranToday = todayResults.length > 0 || inProgressLive.length > 0
        const todayPointsBySource = Object.keys(todaySources).length > 0 ? todaySources : null

        let successStreak = 0
        for (const r of rewardResults) {
            if (r.success === true) successStreak++
            else break
        }

        const { emailKey, ...safe } = a
        void emailKey
        return {
            ...safe,
            level,
            currentBalance,
            pointsProgress: latestPoints('pointsProgress'),
            pointsRemaining: latestPoints('pointsRemaining'),
            lifetimeEarn: latestPoints('lifetimeEarn'),
            accountUpdatedAt: observations.find(account => account.accountUpdatedAt != null)?.accountUpdatedAt ?? null,
            resetAt: observations.find(account => account.resetAt != null)?.resetAt ?? null,
            resetAtSource: observations.find(account => account.resetAt != null)?.resetAtSource ?? null,
            runs: rewardResults.length,
            totalCollected: pointsKnown ? verifiedCollected : null,
            pointsKnown,
            verifiedCollected,
            successStreak,
            ranToday,
            collectedToday: ranToday ? collectedTodaySum : null,
            manualToday: manualTodaySum,
            todayPointsBySource,
            lastBalanceCheckAt: lastBalanceCheck?.when ?? null,
            lastRunAt: lastReward?.when ?? lastBalanceCheck?.when ?? null,
            lastCollected: lastReward
                ? lastReward.pointsKnown === false
                    ? null
                    : (lastReward.collected ?? null)
                : null,
            lastSuccess: lastReward ? lastReward.success : null,
            lastStatus: lastReward?.status ?? null,
            lastError: lastReward?.error ?? null,
            lastCompletion: lastReward?.completion ?? null,
            lastPointsBySource: lastReward?.bySource ?? null,
            lastSearchSummary: lastReward?.searchSummary ?? null,
            lastEarnable: lastReward?.earnable ?? null,
            lastActivities: lastReward?.activities ?? [],
            streaks: observations.find(account => account.streaks?.length)?.streaks ?? [],
            punchCards: observations.find(account => account.punchCards?.length)?.punchCards ?? [],
            streakProtection,
            edgeBrowsing
        }
    })
}
