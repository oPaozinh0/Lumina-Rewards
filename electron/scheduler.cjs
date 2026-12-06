'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

const TICK_INTERVAL_MS = 30 * 1000
const CATCH_UP_GRACE_MS = 45 * 1000

function localDateKey(date = new Date()) {
    const y = date.getFullYear()
    const m = String(date.getMonth() + 1).padStart(2, '0')
    const d = String(date.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
}

function parseTimeOnDate(timeStr, baseDate) {
    const [hh, mm] = String(timeStr || '09:00')
        .split(':')
        .map(Number)
    const target = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate(), hh || 9, mm || 0, 0, 0)
    return target
}

function randomOffsetMinutes(jitter) {
    if (!jitter || jitter <= 0) return 0
    return crypto.randomInt(-jitter, jitter + 1)
}

function computePlannedTimeForDate(date, timeStr, jitterMinutes) {
    const base = parseTimeOnDate(timeStr, date)
    const offset = randomOffsetMinutes(jitterMinutes)
    const startOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0).getTime()
    const endOfDay = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 23, 59, 0, 0).getTime()
    const clamped = Math.max(startOfDay, Math.min(endOfDay, base.getTime() + offset * 60 * 1000))
    return new Date(clamped)
}

function hasRewardsRunToday(dataDir, todayKey) {
    const historyFile = path.join(dataDir, 'config', 'run-history.json')
    try {
        if (!fs.existsSync(historyFile)) return false
        const items = JSON.parse(fs.readFileSync(historyFile, 'utf8'))
        if (!Array.isArray(items)) return false
        return items.some(entry => {
            const op = entry?.run?.operation ?? entry?.exit?.operation ?? 'rewards'
            if (op !== 'rewards') return false
            const ts = entry?.endedAt ?? entry?.startedAt
            if (!ts) return false
            const date = new Date(ts)
            if (Number.isNaN(date.getTime())) return false
            const status = entry?.exit?.status ?? entry?.run?.status
            return localDateKey(date) === todayKey && (status === 'completed' || status === 'partial')
        })
    } catch {
        return false
    }
}

function findNextEnabledDate(fromDate, days, includeFromDate) {
    const enabledDays = Array.isArray(days) && days.length ? days : [0, 1, 2, 3, 4, 5, 6]
    const startOffset = includeFromDate ? 0 : 1
    for (let offset = startOffset; offset <= 7; offset++) {
        const candidate = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() + offset)
        if (enabledDays.includes(candidate.getDay())) return candidate
    }
    return new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate() + 1)
}

function formatRunLabel(targetDate, tr, now = new Date()) {
    if (!targetDate) return ''
    const intl = tr?.intl || 'pt-BR'
    const t = tr?.t || (k => k)
    const timeLabel = targetDate.toLocaleTimeString(intl, { hour: '2-digit', minute: '2-digit' })
    const todayKey = localDateKey(now)
    const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const targetKey = localDateKey(targetDate)
    if (targetKey === todayKey) return t('scheduler.todayAt', { time: timeLabel })
    if (targetKey === localDateKey(tomorrow)) return t('scheduler.tomorrowAt', { time: timeLabel })
    const weekday = targetDate.toLocaleDateString(intl, { weekday: 'short', day: '2-digit', month: '2-digit' })
    return t('scheduler.dayAt', { day: weekday, time: timeLabel })
}

function createScheduler({ getSettings, saveSettings, getDataDir, getTranslator, isApiIdle, startRun, onStateChange }) {
    let timer = null
    let readyAfterMs = Date.now() + CATCH_UP_GRACE_MS
    let triggering = false
    let currentState = null

    function ensureTodayPlan(settings, now) {
        const sched = settings.schedule
        const todayKey = localDateKey(now)
        if (!sched.enabled) return null
        if (!sched.days.includes(now.getDay())) return null

        if (sched.plannedDate === todayKey && sched.plannedAt) {
            const parsed = new Date(sched.plannedAt)
            if (!Number.isNaN(parsed.getTime()) && localDateKey(parsed) === todayKey) {
                return parsed
            }
        }

        const planned = computePlannedTimeForDate(now, sched.time, sched.jitterMinutes)
        saveSettings({
            schedule: {
                plannedDate: todayKey,
                plannedAt: planned.toISOString()
            }
        })
        return planned
    }

    function buildState(now = new Date()) {
        const settings = getSettings()
        const sched = settings.schedule
        const todayKey = localDateKey(now)
        const dataDir = getDataDir()
        const tr = typeof getTranslator === 'function' ? getTranslator() : { intl: 'pt-BR', t: k => k }
        const t = tr.t

        if (!sched.enabled) {
            return {
                enabled: false,
                time: sched.time,
                jitterMinutes: sched.jitterMinutes,
                catchUp: sched.catchUp,
                days: sched.days,
                lastRunDate: sched.lastRunDate,
                ranToday: sched.lastRunDate === todayKey || hasRewardsRunToday(dataDir, todayKey),
                nextRunAt: null,
                nextRunLabel: t('scheduler.disabled'),
                catchUpPending: false
            }
        }

        const ranToday = sched.lastRunDate === todayKey || hasRewardsRunToday(dataDir, todayKey)
        const plannedToday = ensureTodayPlan(settings, now)

        if (!ranToday && plannedToday) {
            const isPast = now.getTime() >= plannedToday.getTime()
            if (!isPast) {
                return {
                    enabled: true,
                    time: sched.time,
                    jitterMinutes: sched.jitterMinutes,
                    catchUp: sched.catchUp,
                    days: sched.days,
                    lastRunDate: sched.lastRunDate,
                    ranToday: false,
                    nextRunAt: plannedToday.toISOString(),
                    nextRunLabel: formatRunLabel(plannedToday, tr, now),
                    catchUpPending: false
                }
            }
            if (sched.catchUp) {
                const eta = new Date(Math.max(now.getTime(), readyAfterMs))
                return {
                    enabled: true,
                    time: sched.time,
                    jitterMinutes: sched.jitterMinutes,
                    catchUp: sched.catchUp,
                    days: sched.days,
                    lastRunDate: sched.lastRunDate,
                    ranToday: false,
                    nextRunAt: eta.toISOString(),
                    nextRunLabel: t('scheduler.catchUpSoon'),
                    catchUpPending: true
                }
            }
        }

        const nextDay = findNextEnabledDate(now, sched.days, false)
        const nextPreview = parseTimeOnDate(sched.time, nextDay)
        return {
            enabled: true,
            time: sched.time,
            jitterMinutes: sched.jitterMinutes,
            catchUp: sched.catchUp,
            days: sched.days,
            lastRunDate: sched.lastRunDate,
            ranToday,
            nextRunAt: nextPreview.toISOString(),
            nextRunLabel: `${formatRunLabel(nextPreview, tr, now)}${sched.jitterMinutes > 0 ? ` (±${sched.jitterMinutes}m)` : ''}`,
            catchUpPending: false
        }
    }

    function emitState(state) {
        const prevJson = JSON.stringify(currentState)
        const nextJson = JSON.stringify(state)
        currentState = state
        if (prevJson !== nextJson && typeof onStateChange === 'function') {
            onStateChange(state)
        }
    }

    async function tick() {
        const now = new Date()
        const settings = getSettings()
        const sched = settings.schedule
        const todayKey = localDateKey(now)
        const dataDir = getDataDir()

        if (!sched.enabled) {
            emitState(buildState(now))
            return
        }

        const plannedToday = ensureTodayPlan(settings, now)
        const ranToday = sched.lastRunDate === todayKey || hasRewardsRunToday(dataDir, todayKey)

        if (!ranToday && plannedToday && !triggering) {
            const deltaMs = now.getTime() - plannedToday.getTime()
            const withinWindow = deltaMs >= 0 && deltaMs <= 5 * 60 * 1000
            const shouldCatchUp = deltaMs > 5 * 60 * 1000 && sched.catchUp && now.getTime() >= readyAfterMs

            if (withinWindow || shouldCatchUp) {
                const idle = await isApiIdle()
                if (idle) {
                    triggering = true
                    try {
                        saveSettings({ schedule: { lastRunDate: todayKey } })
                        await startRun({
                            excludedAccountIndexes: sched.excludedAccountIndexes,
                            reason: shouldCatchUp ? 'catch-up' : 'scheduled'
                        })
                    } catch (error) {
                        console.error('[SCHEDULER] Failed to start scheduled run:', error)
                    } finally {
                        triggering = false
                    }
                }
            }
        }

        emitState(buildState(new Date()))
    }

    function refresh() {
        const state = buildState(new Date())
        emitState(state)
        return state
    }

    function markSystemResumed() {
        readyAfterMs = Date.now() + CATCH_UP_GRACE_MS
        refresh()
    }

    function start() {
        if (timer) return
        readyAfterMs = Date.now() + CATCH_UP_GRACE_MS
        refresh()
        timer = setInterval(() => {
            void tick()
        }, TICK_INTERVAL_MS)
        timer.unref()
    }

    function stop() {
        if (timer) {
            clearInterval(timer)
            timer = null
        }
    }

    function getState() {
        return currentState ?? refresh()
    }

    return { start, stop, refresh, tick, markSystemResumed, getState }
}

module.exports = { createScheduler }
