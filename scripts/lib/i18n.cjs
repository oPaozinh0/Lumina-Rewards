'use strict'

const fs = require('node:fs')
const path = require('node:path')

const SUPPORTED_LOCALES = ['pt-BR', 'en', 'es']
const catalogCache = new Map()

function resolveLocale(preferred = 'auto', systemLocale = '') {
    if (preferred && preferred !== 'auto' && SUPPORTED_LOCALES.includes(preferred)) {
        return preferred
    }
    const raw = String(systemLocale || Intl.DateTimeFormat().resolvedOptions().locale || 'en').toLowerCase()
    if (raw.startsWith('pt')) return 'pt-BR'
    if (raw.startsWith('es')) return 'es'
    return 'en'
}

function loadCatalog(locale, appRoot) {
    const code = SUPPORTED_LOCALES.includes(locale) ? locale : 'en'
    const cacheKey = `${appRoot}:${code}`
    if (catalogCache.has(cacheKey)) return catalogCache.get(cacheKey)

    const candidates = [
        path.join(appRoot, 'dist', 'ui', 'locales', `${code}.json`),
        path.join(appRoot, 'src', 'ui', 'locales', `${code}.json`)
    ]
    for (const file of candidates) {
        if (fs.existsSync(file)) {
            const parsed = JSON.parse(fs.readFileSync(file, 'utf8'))
            catalogCache.set(cacheKey, parsed)
            return parsed
        }
    }
    return {}
}

function getPathValue(obj, keyPath) {
    let cur = obj
    for (const part of String(keyPath).split('.')) {
        if (!cur || typeof cur !== 'object' || !(part in cur)) return undefined
        cur = cur[part]
    }
    return typeof cur === 'string' ? cur : undefined
}

function interpolate(template, params) {
    if (!params || typeof params !== 'object') return template
    return template.replace(/\{(\w+)\}/g, (_match, name) =>
        params[name] !== undefined && params[name] !== null ? String(params[name]) : ''
    )
}

function createTranslator(locale, appRoot) {
    const code = resolveLocale(locale)
    const primary = loadCatalog(code, appRoot)
    const fallback = code === 'en' ? primary : loadCatalog('en', appRoot)
    const intl = primary?.meta?.intl || (code === 'pt-BR' ? 'pt-BR' : code === 'es' ? 'es-ES' : 'en-US')

    function t(key, params) {
        const template = getPathValue(primary, key) ?? getPathValue(fallback, key) ?? key
        return interpolate(template, params)
    }

    return { locale: code, intl, t }
}

module.exports = {
    SUPPORTED_LOCALES,
    resolveLocale,
    loadCatalog,
    createTranslator
}
