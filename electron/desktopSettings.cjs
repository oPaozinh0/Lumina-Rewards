'use strict'

const fs = require('node:fs')
const path = require('node:path')
const { randomUUID } = require('node:crypto')

const SETTINGS_FILENAME = 'desktop-settings.json'
const ALLOWED_LANGUAGES = new Set(['auto', 'pt-BR', 'en', 'es'])

const DEFAULT_SETTINGS = Object.freeze({
    language: 'auto',
    closeToTray: true,
    minimizeNoticeShown: false,
    launchAtLogin: false,
    preventSleepWhileRunning: true,
    schedule: {
        enabled: false,
        time: '09:00',
        jitterMinutes: 20,
        catchUp: true,
        days: [0, 1, 2, 3, 4, 5, 6],
        excludedAccountIndexes: [],
        lastRunDate: null,
        plannedDate: null,
        plannedAt: null
    },
    notifications: {
        silentMode: false,
        onComplete: true,
        onError: true,
        onUpdate: true
    },
    goal: {
        name: 'Gift Card',
        targetPoints: 5000
    }
})

function cloneDefaults() {
    return JSON.parse(JSON.stringify(DEFAULT_SETTINGS))
}

function clampInt(value, min, max, fallback) {
    const n = Number(value)
    if (!Number.isFinite(n)) return fallback
    return Math.max(min, Math.min(max, Math.round(n)))
}

function sanitizeTime(value, fallback) {
    if (typeof value !== 'string') return fallback
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
    return match ? `${match[1]}:${match[2]}` : fallback
}

function sanitizeDays(value, fallback) {
    if (!Array.isArray(value)) return [...fallback]
    const clean = [...new Set(value.map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6))].sort(
        (a, b) => a - b
    )
    return clean.length ? clean : [0, 1, 2, 3, 4, 5, 6]
}

function sanitizeIndexes(value, fallback) {
    if (!Array.isArray(value)) return [...fallback]
    return [...new Set(value.map(Number).filter(n => Number.isSafeInteger(n) && n >= 1))].sort((a, b) => a - b)
}

function sanitizeSettings(raw, base = cloneDefaults()) {
    const src = raw && typeof raw === 'object' ? raw : {}
    const sched = src.schedule && typeof src.schedule === 'object' ? src.schedule : {}
    const notif = src.notifications && typeof src.notifications === 'object' ? src.notifications : {}
    const goal = src.goal && typeof src.goal === 'object' ? src.goal : {}

    const prevSched = base.schedule
    const nextTime = sanitizeTime(sched.time, prevSched.time)
    const nextJitter = clampInt(sched.jitterMinutes, 0, 120, prevSched.jitterMinutes)
    const scheduleTimingChanged =
        (sched.time !== undefined && nextTime !== prevSched.time) ||
        (sched.jitterMinutes !== undefined && nextJitter !== prevSched.jitterMinutes)

    return {
        language:
            typeof src.language === 'string' && ALLOWED_LANGUAGES.has(src.language) ? src.language : base.language,
        closeToTray: typeof src.closeToTray === 'boolean' ? src.closeToTray : base.closeToTray,
        minimizeNoticeShown:
            typeof src.minimizeNoticeShown === 'boolean' ? src.minimizeNoticeShown : base.minimizeNoticeShown,
        launchAtLogin: typeof src.launchAtLogin === 'boolean' ? src.launchAtLogin : base.launchAtLogin,
        preventSleepWhileRunning:
            typeof src.preventSleepWhileRunning === 'boolean'
                ? src.preventSleepWhileRunning
                : base.preventSleepWhileRunning,
        schedule: {
            enabled: typeof sched.enabled === 'boolean' ? sched.enabled : prevSched.enabled,
            time: nextTime,
            jitterMinutes: nextJitter,
            catchUp: typeof sched.catchUp === 'boolean' ? sched.catchUp : prevSched.catchUp,
            days: sanitizeDays(sched.days, prevSched.days),
            excludedAccountIndexes: sanitizeIndexes(sched.excludedAccountIndexes, prevSched.excludedAccountIndexes),
            lastRunDate:
                sched.lastRunDate === null || typeof sched.lastRunDate === 'string'
                    ? sched.lastRunDate
                    : prevSched.lastRunDate,
            plannedDate: scheduleTimingChanged
                ? null
                : sched.plannedDate === null || typeof sched.plannedDate === 'string'
                  ? sched.plannedDate
                  : prevSched.plannedDate,
            plannedAt: scheduleTimingChanged
                ? null
                : sched.plannedAt === null || typeof sched.plannedAt === 'string'
                  ? sched.plannedAt
                  : prevSched.plannedAt
        },
        notifications: {
            silentMode: typeof notif.silentMode === 'boolean' ? notif.silentMode : base.notifications.silentMode,
            onComplete: typeof notif.onComplete === 'boolean' ? notif.onComplete : base.notifications.onComplete,
            onError: typeof notif.onError === 'boolean' ? notif.onError : base.notifications.onError,
            onUpdate: typeof notif.onUpdate === 'boolean' ? notif.onUpdate : base.notifications.onUpdate
        },
        goal: {
            name: typeof goal.name === 'string' && goal.name.trim() ? goal.name.trim().slice(0, 48) : base.goal.name,
            targetPoints: clampInt(goal.targetPoints, 100, 5000000, base.goal.targetPoints)
        }
    }
}

function loadDesktopSettings(dataDir) {
    const filePath = path.join(dataDir, SETTINGS_FILENAME)
    if (!fs.existsSync(filePath)) return cloneDefaults()
    try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'))
        return sanitizeSettings(parsed, cloneDefaults())
    } catch {
        return cloneDefaults()
    }
}

function writeDesktopSettings(dataDir, settings) {
    fs.mkdirSync(dataDir, { recursive: true })
    const filePath = path.join(dataDir, SETTINGS_FILENAME)
    const tmpPath = `${filePath}.${process.pid}.${randomUUID()}.tmp`
    try {
        fs.writeFileSync(tmpPath, JSON.stringify(settings, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 })
        fs.renameSync(tmpPath, filePath)
    } finally {
        fs.rmSync(tmpPath, { force: true })
    }
    return settings
}

module.exports = {
    SETTINGS_FILENAME,
    DEFAULT_SETTINGS,
    cloneDefaults,
    sanitizeSettings,
    loadDesktopSettings,
    writeDesktopSettings
}
