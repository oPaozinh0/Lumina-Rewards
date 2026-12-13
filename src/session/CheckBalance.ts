import pkg from '../../package.json'
import { createBot } from '../core/createBot'
import { loadAccounts, loadConfig } from '../config/Load'
import { checkNodeVersion } from '../config/Validator'
import { flushRunResources, installProcessLifecycle } from '../core/ProcessLifecycle'
import { logSystemMessage } from '../logging/LogEvent'
import { logAccountResult, logRunResult } from '../logging/RunSummary'
import { executionContext } from '../core/ExecutionContext'
import type { BotContext } from '../core/BotContext'
import type { Account } from '../core/Account'
import type { AccountStats } from '../core/RunTypes'
import type { RewardsState } from '../rewards/types/RewardsState'
import { createAppIdentity } from '../rewards/app/AppIdentity'
import HttpClient from '../network/HttpClient'
import { resolveAccountLocale, normalizeCountry } from '../util/Locale'
import { loadResolvedRegion, loadSession, saveResolvedRegion, saveStorageState } from './SessionStore'
import { createSessionState } from './SessionState'

class BalanceChecker {
    constructor(private readonly bot: BotContext) {}

    async run(accounts: Account[]): Promise<{ ok: number; failed: number }> {
        const runStartTime = Date.now()
        if (!accounts.length) {
            logRunResult(this.bot.logger, 0, [], runStartTime, false)
            return { ok: 0, failed: 0 }
        }

        this.bot.logger.info(
            'main',
            'RUN-START',
            `Starting Microsoft Rewards Script | v${pkg.version} | Accounts: ${accounts.length} | Clusters: 1`
        )

        const allStats: AccountStats[] = []
        let ok = 0
        let failed = 0

        for (const account of accounts) {
            this.bot.cancellation.signal.throwIfAborted()
            const accountStartTime = Date.now()
            const email = account.email

            this.bot.accountState.reset()
            this.bot.userData.userName = email
            this.bot.userData.timezone = ''
            this.bot.userData.timezoneOffset = ''
            this.bot.userData.initialPoints = 0
            this.bot.userData.currentPoints = 0
            this.bot.cookies = { mobile: [], desktop: [] }
            this.bot.accessTokens = { mobile: '', desktop: '' }
            this.bot.appIdentity = createAppIdentity(email)
            this.bot.browser.userAgentManager.reset()
            this.bot.resetRewardsPageStates()
            this.bot.rewards.reset()

            const cachedRegion =
                account.geoLocale === 'auto' ? loadResolvedRegion(this.bot.config.sessionPath, email) : undefined
            this.bot.accountLocale = resolveAccountLocale(account, cachedRegion)
            this.bot.userData.langCode = this.bot.accountLocale.language
            this.bot.userData.geoLocale = this.bot.accountLocale.country ?? 'US'

            this.bot.logger.info(
                'main',
                'ACCOUNT-START',
                `Starting account: ${email} | geoLocale: ${account.geoLocale} | locale: ${this.bot.accountLocale.locale}${
                    cachedRegion ? ` | cachedRegion: ${cachedRegion}` : ''
                }`
            )

            this.bot.http = new HttpClient(
                account.proxy,
                { 'Accept-Language': this.bot.accountLocale.acceptLanguage },
                { signal: () => this.bot.signal }
            )

            try {
                const { data, via } = await this.fetchAccountBalance(account)
                const balance = data.dashboard.userStatus.availablePoints
                const profileCountry = normalizeCountry(data.dashboard.userProfile.attributes.country)
                if (account.geoLocale === 'auto' && profileCountry) {
                    saveResolvedRegion(this.bot.config.sessionPath, email, profileCountry)
                }

                const duration = parseFloat(((Date.now() - accountStartTime) / 1000).toFixed(1))
                this.bot.logger.info(
                    'main',
                    'BALANCE-CHECK',
                    `Balance verified (${via}) | account=${email} | currentBalance=${balance}`
                )

                const stats: AccountStats = {
                    email,
                    initialPoints: balance,
                    finalPoints: balance,
                    collectedPoints: 0,
                    pointsKnown: true,
                    duration,
                    success: true,
                    status: 'completed'
                }
                allStats.push(stats)
                logAccountResult(this.bot, stats)
                ok++
            } catch (error) {
                const duration = parseFloat(((Date.now() - accountStartTime) / 1000).toFixed(1))
                const message = error instanceof Error ? error.message : String(error)
                const status = this.bot.cancellation.signal.aborted ? 'cancelled' : 'failed'
                this.bot.logger.error('main', 'BALANCE-CHECK', `Balance check failed for ${email}: ${message}`)

                const stats: AccountStats = {
                    email,
                    initialPoints: 0,
                    finalPoints: 0,
                    collectedPoints: 0,
                    pointsKnown: false,
                    duration,
                    success: false,
                    status,
                    error: message
                }
                allStats.push(stats)
                logAccountResult(this.bot, stats)
                failed++
            } finally {
                await this.bot.sessions.closeAll()
            }
        }

        logRunResult(this.bot.logger, accounts.length, allStats, runStartTime, this.bot.cancellation.signal.aborted)
        return { ok, failed }
    }

    private async fetchAccountBalance(account: Account): Promise<{ data: RewardsState; via: 'http' | 'browser' }> {
        // 1. Fast path: reuse saved session cookies over HTTP without launching Chromium
        const desktopSession = loadSession(this.bot.config.sessionPath, account.email, false)
        const mobileSession = desktopSession?.storageState?.cookies?.length
            ? null
            : loadSession(this.bot.config.sessionPath, account.email, true)
        const fastSession = desktopSession?.storageState?.cookies?.length ? desktopSession : mobileSession
        const fastIsMobile = !desktopSession?.storageState?.cookies?.length && Boolean(mobileSession)

        if (fastSession?.storageState?.cookies?.length) {
            try {
                const data = await executionContext.run({ isMobile: fastIsMobile, account }, async () => {
                    this.bot.cookies[fastIsMobile ? 'mobile' : 'desktop'] = [...fastSession.storageState!.cookies]
                    this.bot.browser.userAgentManager.hydrateFromFingerprint(fastSession.fingerprint, fastIsMobile)
                    const fetched = await this.bot.rewards.getDashboardData()
                    const updatedCookies = this.bot.cookies[fastIsMobile ? 'mobile' : 'desktop']
                    if (updatedCookies.length) {
                        saveStorageState(
                            this.bot.config.sessionPath,
                            account.email,
                            fastIsMobile,
                            createSessionState(updatedCookies)
                        )
                    }
                    return fetched
                })
                return { data, via: 'http' }
            } catch (error) {
                this.bot.signal.throwIfAborted()
                const reason = error instanceof Error ? error.message : String(error)
                this.bot.logger.info(
                    'main',
                    'BALANCE-CHECK',
                    `Saved HTTP cookies need refresh for ${account.email}; falling back to quick browser check (${reason.slice(0, 120)})`
                )
            }
        }

        // 2. Fallback: open quick browser session to refresh auth & read dashboard
        this.bot.accountState.reset()
        this.bot.cookies = { mobile: [], desktop: [] }
        this.bot.browser.userAgentManager.reset()
        this.bot.rewards.reset()

        const data = await executionContext.run({ isMobile: false, account }, async () => {
            await this.bot.sessions.signIn(account, false, false)
            return await this.bot.rewards.getDashboardData()
        })
        return { data, via: 'browser' }
    }
}

async function main(): Promise<void> {
    checkNodeVersion()
    const bot = createBot(loadConfig())
    installProcessLifecycle(bot.context)
    try {
        const result = await new BalanceChecker(bot.context).run(loadAccounts())
        process.exitCode = bot.context.cancellation.signal.aborted ? 143 : result.failed > 0 && result.ok === 0 ? 1 : 0
    } finally {
        await bot.context.sessions.closeAll()
        await flushRunResources()
        if (process.connected) process.disconnect()
    }
}

if (require.main === module) {
    main()
        .then(() => {
            process.exit(process.exitCode ?? 0)
        })
        .catch(async (error: unknown) => {
            logSystemMessage('error', 'BALANCE-ERROR', error instanceof Error ? error.message : String(error))
            await flushRunResources()
            process.exitCode = 1
            if (process.connected) process.disconnect()
            process.exit(1)
        })
}
