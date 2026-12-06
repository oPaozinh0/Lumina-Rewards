import { appPromotionType } from './AppPromotion'
import { activityResult } from '../shared/ActivityResult'
import type { BotContext } from '../../core/BotContext'
import type { AppDashboardData, Promotion } from './types/AppDashboardData'
import type { AppEarnablePoints } from '../types/Points'
import { HttpError, isTerminalHttpError } from '../../network/HttpError'
import { readStreak } from '../shared/Streaks'
import {
    DAILY_CHECKIN_IOS_CHANNEL,
    DAILY_CHECKIN_IOS_HEADERS,
    DEFAULT_DAILY_CHECKIN_OFFER_ID
} from './actions/DailyCheckIn'

export interface PreparedAppActivities {
    data: AppDashboardData | null
    earnable: AppEarnablePoints | null
    dailyCheckIn?: Promotion
    readToEarn?: Promotion
}

export class AppActivityRunner {
    constructor(private readonly bot: BotContext) {}

    async prepare(): Promise<PreparedAppActivities> {
        const workers = this.bot.config.workers
        const enabled = workers.doDailyCheckIn || workers.doAppPromotions || workers.doReadToEarn
        const prepared: PreparedAppActivities = { data: null, earnable: null }
        if (!enabled) return prepared

        if (this.bot.accessTokens.mobile) {
            try {
                prepared.data = await this.bot.appPlatform.getDashboard()
                prepared.earnable = await this.bot.appPlatform.getEarnablePoints(prepared.data)
            } catch (error) {
                if (error instanceof HttpError && error.status === 401) this.bot.accessTokens.mobile = ''
                this.bot.signal.throwIfAborted()
                this.bot.logger.warn(
                    this.bot.isMobile,
                    'LOGIN-APP',
                    `App data unavailable; skipping app activities | ${error instanceof Error ? error.message : String(error)}`
                )
                prepared.data = null
            }
        }
        if (!this.bot.accessTokens.mobile || !prepared.data) {
            this.bot.logger.event('main', 'POINTS', 'App points unavailable', {
                kind: 'quota',
                app: null,
                appState: 'unavailable'
            })
            this.bot.recordActivity('app-data', activityResult('unconfirmed', 'app-data-unavailable'))
            return prepared
        }

        this.bot.recordActivity('app-data', activityResult('confirmed', 'app-data-loaded'))
        prepared.dailyCheckIn = prepared.data.response.promotions.find(
            promotion => appPromotionType(promotion) === 'checkin'
        )
        if (workers.doDailyCheckIn && !prepared.dailyCheckIn) {
            await this.resolveIosOrStreakCheckIn(prepared)
        }
        prepared.readToEarn = prepared.data.response.promotions.find(
            promotion => appPromotionType(promotion) === 'msnreadearn'
        )
        this.bot.logger.event(
            'main',
            'POINTS',
            `App points available: ${prepared.earnable!.totalEarnablePoints ?? 'unknown'}`,
            {
                kind: 'quota',
                app: prepared.earnable!.totalEarnablePoints,
                appState: 'available'
            }
        )
        if (workers.doDailyCheckIn && !prepared.dailyCheckIn) {
            this.bot.logger.debug('main', 'DAILY-CHECK-IN', 'No Daily Check-In promotion is available; skipping')
        }
        if (workers.doReadToEarn && !prepared.readToEarn) {
            this.bot.logger.debug('main', 'READ-TO-EARN', 'No Read to Earn promotion is available; skipping')
        }
        return prepared
    }

    private async resolveIosOrStreakCheckIn(prepared: PreparedAppActivities): Promise<void> {
        try {
            const iosDashboard = await this.bot.appPlatform.getDashboard(
                DAILY_CHECKIN_IOS_HEADERS,
                DAILY_CHECKIN_IOS_CHANNEL
            )
            const iosCheckIn = iosDashboard.response.promotions.find(
                promotion => appPromotionType(promotion) === 'checkin'
            )
            if (iosCheckIn) {
                prepared.dailyCheckIn = iosCheckIn
                const iosEarnable = await this.bot.appPlatform.getEarnablePoints(iosDashboard)
                if (prepared.earnable && (prepared.earnable.checkIn ?? 0) === 0 && iosEarnable.checkIn !== null) {
                    const readToEarn = prepared.earnable.readToEarn
                    prepared.earnable = {
                        readToEarn,
                        checkIn: iosEarnable.checkIn,
                        totalEarnablePoints: readToEarn === null ? null : readToEarn + iosEarnable.checkIn
                    }
                }
                this.bot.logger.debug(
                    'main',
                    'DAILY-CHECK-IN',
                    'Resolved Daily Check-In promotion from iOS (SAIOS) app dashboard'
                )
                return
            }
        } catch (error) {
            this.bot.signal.throwIfAborted()
            if (isTerminalHttpError(error)) throw error
            this.bot.logger.debug(
                'main',
                'DAILY-CHECK-IN',
                `iOS Daily Check-In lookup unavailable | ${error instanceof Error ? error.message : String(error)}`
            )
        }

        const streak = await readStreak(this.bot, 'bing-app', 'DAILY-CHECK-IN')
        if (streak && streak.isEnabled !== false) {
            prepared.dailyCheckIn = {
                name: DEFAULT_DAILY_CHECKIN_OFFER_ID,
                attributes: { offerid: DEFAULT_DAILY_CHECKIN_OFFER_ID, type: 'checkin' }
            }
            this.bot.logger.debug(
                'main',
                'DAILY-CHECK-IN',
                'Using fallback Daily Check-In promotion based on active Bing App streak'
            )
        }
    }

    async run(prepared: PreparedAppActivities): Promise<void> {
        if (!this.bot.accessTokens.mobile || !prepared.data) return
        const workers = this.bot.config.workers
        if (workers.doDailyCheckIn && prepared.dailyCheckIn)
            await this.bot.activities.dailyCheckIn(prepared.dailyCheckIn)
        if (workers.doAppPromotions) await this.bot.activities.runAppPromotions(prepared.data)
        if (workers.doReadToEarn && prepared.readToEarn) await this.bot.activities.readToEarn(prepared.readToEarn)
    }
}
