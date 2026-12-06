import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { accountIndexesFromEnv, envStrFrom, normalizeGeoLocale, normalizeLanguageCode } from '../../scripts/lib/env.js'
import projectFiles from '../../scripts/lib/projectFiles.cjs'
import { requestError } from './http.js'

const ACCOUNT_SUFFIXES = [
    'EMAIL',
    'PASSWORD',
    'TOTP_SECRET',
    'RECOVERY_EMAIL',
    'GEO_LOCALE',
    'LANG_CODE',
    'PROXY_HTTP',
    'PROXY_AXIOS',
    'PROXY_URL',
    'PROXY_PORT',
    'PROXY_USERNAME',
    'PROXY_PASSWORD',
    'SAVE_FINGERPRINT_DESKTOP',
    'SAVE_FINGERPRINT_MOBILE'
]

function hasUnsafeEnvChars(value) {
    return /[\r\n\0]/.test(value)
}

function serializeEnvValue(value) {
    const str = String(value)
    if (hasUnsafeEnvChars(str)) {
        throw requestError('Account field values must not contain line breaks or null characters.')
    }
    if (!str.length) return ''
    if (/^\s|\s$/.test(str) || str.startsWith('"') || str.startsWith("'")) {
        if (str.includes('"')) {
            if (str.includes("'")) {
                throw requestError('Values with surrounding spaces cannot contain both single and double quotes.')
            }
            return `'${str}'`
        }
        return `"${str}"`
    }
    return str
}

function envFilePath(projectRoot) {
    return path.join(projectFiles.getDataDir(projectRoot), '.env')
}

function writeEnvAtomic(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    if (fs.existsSync(filePath)) {
        const backupPath = `${filePath}.bak`
        fs.copyFileSync(filePath, backupPath)
        try {
            fs.chmodSync(backupPath, 0o600)
        } catch {
            // Ignore permission changes on platforms that do not support chmod
        }
    }
    const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`
    try {
        fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
        fs.renameSync(tmp, filePath)
    } finally {
        fs.rmSync(tmp, { force: true })
    }
}

function readEnvFileRaw(projectRoot) {
    const filePath = envFilePath(projectRoot)
    if (!fs.existsSync(filePath)) return { filePath, raw: '', eol: process.platform === 'win32' ? '\r\n' : '\n' }
    const raw = fs.readFileSync(filePath, 'utf8')
    const eol = raw.includes('\r\n') ? '\r\n' : '\n'
    return { filePath, raw, eol }
}

function parseLineKey(line) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) return null
    const eq = trimmed.indexOf('=')
    if (eq < 1) return null
    return trimmed.slice(0, eq).trim()
}

function validateStringField(value, name, { maxLength = 512 } = {}) {
    if (typeof value !== 'string') throw requestError(`\`${name}\` must be a string.`)
    if (value.length > maxLength) throw requestError(`\`${name}\` is too long (max ${maxLength} characters).`)
    if (hasUnsafeEnvChars(value)) throw requestError(`\`${name}\` must not contain line breaks or null characters.`)
    return value
}

function validateEmailField(value, name, { required = false } = {}) {
    const trimmed = validateStringField(value, name, { maxLength: 320 }).trim()
    if (!trimmed) {
        if (required) throw requestError(`\`${name}\` is required.`)
        return ''
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
        throw requestError(`\`${name}\` must be a valid email address.`)
    }
    return trimmed
}

function validateGeoLocale(value) {
    const trimmed = validateStringField(value, 'geoLocale', { maxLength: 16 }).trim()
    if (!trimmed || trimmed.toLowerCase() === 'auto') return 'auto'
    if (!/^[a-zA-Z]{2}$/.test(trimmed)) {
        throw requestError('`geoLocale` must be "auto" or a two-letter country code (e.g. BR, US).')
    }
    return normalizeGeoLocale(trimmed)
}

function validateLangCode(value) {
    const trimmed = validateStringField(value, 'langCode', { maxLength: 32 }).trim()
    if (!trimmed) return 'pt-BR'
    if (!/^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(trimmed)) {
        throw requestError('`langCode` must be a valid language tag (e.g. pt-BR, en).')
    }
    return normalizeLanguageCode(trimmed)
}

function validateProxyPort(value) {
    if (value === '' || value === null || value === undefined) return 0
    const num = typeof value === 'number' ? value : Number(String(value).trim())
    if (!Number.isSafeInteger(num) || num < 0 || num > 65535) {
        throw requestError('`proxyPort` must be an integer between 0 and 65535.')
    }
    return num
}

function validateBoolField(value, name) {
    if (typeof value !== 'boolean') throw requestError(`\`${name}\` must be a boolean.`)
    return value
}

function assertNoDuplicateEmail(email, ignoreIndex = null, sourceEnv = process.env) {
    const target = email.toLowerCase()
    for (const idx of accountIndexesFromEnv(sourceEnv)) {
        if (ignoreIndex !== null && idx === ignoreIndex) continue
        const existing = envStrFrom(sourceEnv, `ACCOUNT_${idx}_EMAIL`)
        if (existing && existing.toLowerCase() === target) {
            throw Object.assign(new Error(`An account with email ${email} already exists at slot #${idx}.`), {
                code: 'DUPLICATE_EMAIL',
                status: 409
            })
        }
    }
}

function nextAccountSlot(rawEnv, sourceEnv = process.env) {
    const used = new Set(accountIndexesFromEnv(sourceEnv))
    for (const line of rawEnv.split(/\r?\n/)) {
        const key = parseLineKey(line)
        if (!key) continue
        const m = /^ACCOUNT_([1-9]\d*)_/.exec(key)
        if (m) used.add(Number(m[1]))
    }
    let slot = 1
    while (used.has(slot)) slot++
    return slot
}

function buildAccountEntries(index, fields) {
    const p = `ACCOUNT_${index}_`
    /** @type {Array<[string, string | null]>} */
    const entries = []
    const set = (suffix, val) => entries.push([`${p}${suffix}`, val])

    if (fields.email !== undefined) set('EMAIL', fields.email)
    if (fields.password !== undefined) set('PASSWORD', fields.password || null)
    if (fields.totpSecret !== undefined) set('TOTP_SECRET', fields.totpSecret || null)
    if (fields.recoveryEmail !== undefined) set('RECOVERY_EMAIL', fields.recoveryEmail || null)
    if (fields.geoLocale !== undefined) set('GEO_LOCALE', fields.geoLocale)
    if (fields.langCode !== undefined) set('LANG_CODE', fields.langCode)
    if (fields.saveFingerprintDesktop !== undefined)
        set('SAVE_FINGERPRINT_DESKTOP', String(fields.saveFingerprintDesktop))
    if (fields.saveFingerprintMobile !== undefined) set('SAVE_FINGERPRINT_MOBILE', String(fields.saveFingerprintMobile))
    if (fields.proxyHttp !== undefined) {
        set('PROXY_HTTP', String(fields.proxyHttp))
        set('PROXY_AXIOS', null)
    }
    if (fields.proxyUrl !== undefined) set('PROXY_URL', fields.proxyUrl || null)
    if (fields.proxyPort !== undefined) set('PROXY_PORT', fields.proxyPort > 0 ? String(fields.proxyPort) : null)
    if (fields.proxyUsername !== undefined) set('PROXY_USERNAME', fields.proxyUsername || null)
    if (fields.proxyPassword !== undefined) set('PROXY_PASSWORD', fields.proxyPassword || null)
    return entries
}

function normalizePayload(body, { isCreate }) {
    const fields = {}
    if (isCreate || body.email !== undefined) {
        fields.email = validateEmailField(body.email ?? '', 'email', { required: true })
    }
    if (body.clearPassword === true) {
        fields.password = ''
    } else if (body.password !== undefined) {
        const pwd = validateStringField(body.password, 'password', { maxLength: 512 })
        if (isCreate || pwd.length > 0) fields.password = pwd
    }
    if (body.clearTotpSecret === true) {
        fields.totpSecret = ''
    } else if (body.totpSecret !== undefined) {
        const secret = validateStringField(body.totpSecret, 'totpSecret', { maxLength: 256 }).trim()
        if (isCreate || secret.length > 0) fields.totpSecret = secret
    }
    if (body.recoveryEmail !== undefined) {
        fields.recoveryEmail = validateEmailField(body.recoveryEmail, 'recoveryEmail', { required: false })
    }
    if (isCreate || body.geoLocale !== undefined) {
        fields.geoLocale = validateGeoLocale(body.geoLocale ?? 'auto')
    }
    if (isCreate || body.langCode !== undefined) {
        fields.langCode = validateLangCode(body.langCode ?? 'pt-BR')
    }
    if (isCreate || body.saveFingerprintDesktop !== undefined) {
        fields.saveFingerprintDesktop =
            body.saveFingerprintDesktop === undefined
                ? true
                : validateBoolField(body.saveFingerprintDesktop, 'saveFingerprintDesktop')
    }
    if (isCreate || body.saveFingerprintMobile !== undefined) {
        fields.saveFingerprintMobile =
            body.saveFingerprintMobile === undefined
                ? true
                : validateBoolField(body.saveFingerprintMobile, 'saveFingerprintMobile')
    }
    if (body.proxyUrl !== undefined) {
        fields.proxyUrl = validateStringField(body.proxyUrl, 'proxyUrl', { maxLength: 512 }).trim()
    }
    if (body.proxyPort !== undefined) {
        fields.proxyPort = validateProxyPort(body.proxyPort)
    }
    if (body.proxyUsername !== undefined) {
        fields.proxyUsername = validateStringField(body.proxyUsername, 'proxyUsername', { maxLength: 256 }).trim()
    }
    if (body.clearProxyPassword === true) {
        fields.proxyPassword = ''
    } else if (body.proxyPassword !== undefined) {
        const ppwd = validateStringField(body.proxyPassword, 'proxyPassword', { maxLength: 512 })
        if (isCreate || ppwd.length > 0) fields.proxyPassword = ppwd
    }
    if (body.proxyHttp !== undefined) {
        fields.proxyHttp = validateBoolField(body.proxyHttp, 'proxyHttp')
    }
    return fields
}

function applyEntriesToEnvFile(projectRoot, index, entries, { isNewAccount }) {
    const { filePath, raw, eol } = readEnvFileRaw(projectRoot)
    const lines = raw ? raw.split(/\r?\n/) : []
    // Trim trailing empty element caused by final newline
    if (lines.length && lines[lines.length - 1] === '') lines.pop()

    const updates = new Map(entries)
    const writtenKeys = new Set()
    const prefix = `ACCOUNT_${index}_`
    const result = []
    let lastSlotLineIdx = -1

    for (const line of lines) {
        const key = parseLineKey(line)
        if (key && updates.has(key)) {
            const val = updates.get(key)
            writtenKeys.add(key)
            if (val !== null) {
                result.push(`${key}=${serializeEnvValue(val)}`)
                lastSlotLineIdx = result.length - 1
            }
            continue
        }
        result.push(line)
        if (key && key.startsWith(prefix)) {
            lastSlotLineIdx = result.length - 1
        }
    }

    const remainingLines = []
    for (const [key, val] of entries) {
        if (writtenKeys.has(key) || val === null) continue
        remainingLines.push(`${key}=${serializeEnvValue(val)}`)
    }

    if (remainingLines.length) {
        if (lastSlotLineIdx >= 0) {
            result.splice(lastSlotLineIdx + 1, 0, ...remainingLines)
        } else {
            if (result.length && result[result.length - 1] !== '') result.push('')
            if (isNewAccount) result.push(`# Account ${index}`)
            result.push(...remainingLines)
        }
    }

    writeEnvAtomic(filePath, result.join(eol) + eol)

    for (const [key, val] of entries) {
        if (val === null) delete process.env[key]
        else process.env[key] = val
    }
}

export function createAccountInEnv(projectRoot, body) {
    const fields = normalizePayload(body, { isCreate: true })
    assertNoDuplicateEmail(fields.email)
    const { raw } = readEnvFileRaw(projectRoot)
    const index = nextAccountSlot(raw)
    const entries = buildAccountEntries(index, fields)
    applyEntriesToEnvFile(projectRoot, index, entries, { isNewAccount: true })
    return { index, email: fields.email }
}

export function updateAccountInEnv(projectRoot, index, body) {
    if (!Number.isSafeInteger(index) || index < 1) {
        throw requestError('Account slot index must be a positive integer.')
    }
    const existingEmail = envStrFrom(process.env, `ACCOUNT_${index}_EMAIL`)
    if (!existingEmail) {
        throw Object.assign(new Error(`Account slot #${index} does not exist.`), {
            code: 'ACCOUNT_NOT_FOUND',
            status: 404
        })
    }
    const fields = normalizePayload(body, { isCreate: false })
    const nextEmail = fields.email ?? existingEmail
    if (fields.email !== undefined) {
        assertNoDuplicateEmail(fields.email, index)
    }
    const entries = buildAccountEntries(index, fields)
    if (entries.length) {
        applyEntriesToEnvFile(projectRoot, index, entries, { isNewAccount: false })
    }
    return { index, email: nextEmail }
}

export function deleteAccountFromEnv(projectRoot, index) {
    if (!Number.isSafeInteger(index) || index < 1) {
        throw requestError('Account slot index must be a positive integer.')
    }
    const existingEmail = envStrFrom(process.env, `ACCOUNT_${index}_EMAIL`)
    if (!existingEmail) {
        throw Object.assign(new Error(`Account slot #${index} does not exist.`), {
            code: 'ACCOUNT_NOT_FOUND',
            status: 404
        })
    }

    const { filePath, raw, eol } = readEnvFileRaw(projectRoot)
    const prefix = `ACCOUNT_${index}_`
    const headerRe = new RegExp(`^#\\s*Account\\s+${index}\\b`, 'i')
    const lines = raw ? raw.split(/\r?\n/) : []
    if (lines.length && lines[lines.length - 1] === '') lines.pop()

    const filtered = []
    for (let i = 0; i < lines.length; i++) {
        const line = lines[i] ?? ''
        const key = parseLineKey(line)
        if (key && key.startsWith(prefix)) continue
        if (headerRe.test(line.trim())) {
            const nextKey = i + 1 < lines.length ? parseLineKey(lines[i + 1] ?? '') : null
            if (nextKey && nextKey.startsWith(prefix)) continue
        }
        filtered.push(line)
    }

    // Collapse duplicate blank lines introduced by deletion
    const compact = []
    for (const line of filtered) {
        if (line === '' && compact.length > 0 && compact[compact.length - 1] === '') continue
        compact.push(line)
    }
    while (compact.length && compact[compact.length - 1] === '') compact.pop()

    writeEnvAtomic(filePath, compact.length ? compact.join(eol) + eol : '')

    for (const suffix of ACCOUNT_SUFFIXES) {
        delete process.env[`${prefix}${suffix}`]
    }
    for (const key of Object.keys(process.env)) {
        if (key.startsWith(prefix)) delete process.env[key]
    }

    return { index, email: existingEmail }
}
