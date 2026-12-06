;(() => {
    const STORAGE_KEY = 'lumina_language'
    const SUPPORTED = ['pt-BR', 'en', 'es']
    const catalogs = new Map()

    let preferredSetting = loadStoredPreference()
    let activeLocale = resolveLocale(preferredSetting)
    let activeCatalog = {}
    let fallbackCatalog = {}

    function loadStoredPreference() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY)
            if (raw === 'auto' || SUPPORTED.includes(raw)) return raw
        } catch {
            // Ignore storage errors
        }
        return 'auto'
    }

    function resolveLocale(pref) {
        if (pref && pref !== 'auto' && SUPPORTED.includes(pref)) return pref
        const nav = String(navigator.language || navigator.languages?.[0] || 'en').toLowerCase()
        if (nav.startsWith('pt')) return 'pt-BR'
        if (nav.startsWith('es')) return 'es'
        return 'en'
    }

    async function fetchCatalog(code) {
        if (catalogs.has(code)) return catalogs.get(code)
        const res = await fetch(`/ui/locales/${encodeURIComponent(code)}.json`, { cache: 'no-cache' })
        if (!res.ok) throw new Error(`Failed to load locale ${code}`)
        const data = await res.json()
        catalogs.set(code, data)
        return data
    }

    function lookup(obj, keyPath) {
        let cur = obj
        for (const part of String(keyPath).split('.')) {
            if (!cur || typeof cur !== 'object' || !(part in cur)) return undefined
            cur = cur[part]
        }
        return typeof cur === 'string' ? cur : undefined
    }

    function interpolate(template, params) {
        if (!params || typeof params !== 'object') return template
        return template.replace(/\{(\w+)\}/g, (_m, name) =>
            params[name] !== undefined && params[name] !== null ? String(params[name]) : ''
        )
    }

    function t(key, params) {
        const raw = lookup(activeCatalog, key) ?? lookup(fallbackCatalog, key) ?? key
        return interpolate(raw, params)
    }

    function getIntlLocale() {
        return (
            activeCatalog?.meta?.intl ||
            (activeLocale === 'pt-BR' ? 'pt-BR' : activeLocale === 'es' ? 'es-ES' : 'en-US')
        )
    }

    function applyDomTranslations(root = document) {
        document.documentElement.lang = activeLocale
        document.title = t('app.title')

        root.querySelectorAll('[data-i18n]').forEach(el => {
            const key = el.getAttribute('data-i18n')
            if (key) el.textContent = t(key)
        })
        root.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
            const key = el.getAttribute('data-i18n-placeholder')
            if (key) el.setAttribute('placeholder', t(key))
        })
        root.querySelectorAll('[data-i18n-title]').forEach(el => {
            const key = el.getAttribute('data-i18n-title')
            if (key) el.setAttribute('title', t(key))
        })
        root.querySelectorAll('[data-i18n-aria]').forEach(el => {
            const key = el.getAttribute('data-i18n-aria')
            if (key) el.setAttribute('aria-label', t(key))
        })
    }

    async function setLanguage(pref) {
        const cleanPref = pref === 'auto' || SUPPORTED.includes(pref) ? pref : 'auto'
        preferredSetting = cleanPref
        activeLocale = resolveLocale(cleanPref)
        try {
            localStorage.setItem(STORAGE_KEY, cleanPref)
        } catch {
            // Ignore
        }
        const [primary, fallback] = await Promise.all([
            fetchCatalog(activeLocale),
            activeLocale === 'en' ? Promise.resolve(null) : fetchCatalog('en')
        ])
        activeCatalog = primary || {}
        fallbackCatalog = fallback || activeCatalog
        applyDomTranslations(document)
        return activeLocale
    }

    function matchSingleNotice(rawSegment, accountLevel) {
        const text = String(rawSegment || '').trim()
        if (!text) return null
        const lower = text.toLowerCase()

        // Critical failures (real user action needed)
        if (/fraud_userwarning|botscore|unusual search activity|unusual activity/i.test(text)) {
            return {
                key: 'bot-warning',
                severity: 'error',
                title: t('notices.botWarningTitle'),
                detail: t('notices.botWarningDetail'),
                raw: text
            }
        }
        if (/account locked|suspended|restricted|banned|violation/i.test(text)) {
            return {
                key: 'account-restricted',
                severity: 'error',
                title: t('notices.accountRestrictedTitle'),
                detail: t('notices.accountRestrictedDetail'),
                raw: text
            }
        }
        if (
            /login failed|expired session|manual login|2fa|two-factor|select number|captcha|totp|sign-?in|authentication|password/i.test(
                text
            )
        ) {
            return {
                key: 'login-required',
                severity: 'error',
                title: t('notices.loginRequiredTitle'),
                detail: t('notices.loginRequiredDetail'),
                raw: text
            }
        }
        if (/cooldown|throttl|rate limit|too many requests/i.test(text)) {
            return {
                key: 'search-cooldown',
                severity: 'warn',
                title: t('notices.searchCooldownTitle'),
                detail: t('notices.searchCooldownDetail'),
                raw: text
            }
        }
        if (/timeout|timed out|econnrefused|econnreset|enotfound|err_proxy|net::err_|network/i.test(text)) {
            return {
                key: 'network-timeout',
                severity: 'error',
                title: t('notices.networkTimeoutTitle'),
                detail: t('notices.networkTimeoutDetail'),
                raw: text
            }
        }

        // Benign / informational Microsoft Rewards limitations
        if (
            lower.includes('mobile search quota') ||
            lower.includes('mobile-search-quota') ||
            lower.includes('level-1-no-mobile-quota')
        ) {
            if (accountLevel === 1 || lower.includes('level 2') || lower.includes('level-1')) {
                return {
                    key: 'level1-no-mobile',
                    severity: 'info',
                    title: t('notices.level1NoMobileTitle'),
                    detail: t('notices.level1NoMobileDetail'),
                    raw: text
                }
            }
            return {
                key: 'mobile-quota-unavailable',
                severity: 'warn',
                title: t('notices.mobileQuotaUnavailableTitle'),
                detail: t('notices.mobileQuotaUnavailableDetail'),
                raw: text
            }
        }
        if (lower.includes('desktop search quota') || lower.includes('desktop-search-quota')) {
            return {
                key: 'desktop-quota-unavailable',
                severity: 'warn',
                title: t('notices.desktopQuotaUnavailableTitle'),
                detail: t('notices.desktopQuotaUnavailableDetail'),
                raw: text
            }
        }
        if (
            lower.includes('visual search') &&
            (lower.includes('control was not found') ||
                lower.includes('activation-control-missing') ||
                lower.includes('not present') ||
                lower.includes('unavailable'))
        ) {
            return {
                key: 'visual-search-unavailable',
                severity: 'info',
                title: t('notices.visualSearchUnavailableTitle'),
                detail: t('notices.visualSearchUnavailableDetail'),
                raw: text
            }
        }
        if (lower.includes('claimable bonus unknown') || (lower.includes('bonus point') && lower.includes('unknown'))) {
            return {
                key: 'bonus-unknown',
                severity: 'info',
                title: t('notices.bonusUnknownTitle'),
                detail: t('notices.bonusUnknownDetail'),
                raw: text
            }
        }
        if (lower.includes('cookie consent') || lower.includes('cookie-consent-blocked')) {
            return {
                key: 'cookie-consent',
                severity: 'warn',
                title: t('notices.cookieConsentTitle'),
                detail: t('notices.cookieConsentDetail'),
                raw: text
            }
        }
        if (lower.includes('earn page') || lower.includes('earn-page-unavailable')) {
            return {
                key: 'earn-page-unavailable',
                severity: 'warn',
                title: t('notices.earnPageUnavailableTitle'),
                detail: t('notices.earnPageUnavailableDetail'),
                raw: text
            }
        }
        if (lower.includes('no streak protection days') || lower.includes('no-protection-days')) {
            return {
                key: 'no-protection-days',
                severity: 'info',
                title: t('notices.noProtectionDaysTitle'),
                detail: t('notices.noProtectionDaysDetail'),
                raw: text
            }
        }
        if (lower.includes('perk-unavailable') || lower.includes('search multiplier')) {
            return {
                key: 'perk-unavailable',
                severity: 'info',
                title: t('notices.perkUnavailableTitle'),
                detail: t('notices.perkUnavailableDetail'),
                raw: text
            }
        }
        if (lower.includes('offer-locked') || lower.includes('prerequisite')) {
            return {
                key: 'offer-locked',
                severity: 'info',
                title: t('notices.offerLockedTitle'),
                detail: t('notices.offerLockedDetail'),
                raw: text
            }
        }
        if (
            lower.includes('offer-not-present') ||
            lower.includes('offer-unavailable') ||
            lower.includes('not available for this account') ||
            lower.includes('not offered')
        ) {
            return {
                key: 'offer-unavailable',
                severity: 'info',
                title: t('notices.offerUnavailableTitle'),
                detail: t('notices.offerUnavailableDetail'),
                raw: text
            }
        }
        if (
            lower.includes('activation') &&
            (lower.includes('not confirmed') || lower.includes('not found') || lower.includes('missing'))
        ) {
            return {
                key: 'activation-unconfirmed',
                severity: 'info',
                title: t('notices.activationUnconfirmedTitle'),
                detail: t('notices.activationUnconfirmedDetail'),
                raw: text
            }
        }

        // Fallback: if text has "Activity: message" format, keep it concise
        const colonIdx = text.indexOf(':')
        const looksCritical = /\b(error|failed|exception|crash|aborted|fatal)\b/i.test(text)
        return {
            key: `raw:${lower.slice(0, 80)}`,
            severity: looksCritical ? 'error' : 'warn',
            title:
                colonIdx > 0 && colonIdx < 36
                    ? t('notices.genericNoticeTitle', { activity: text.slice(0, colonIdx).trim() })
                    : looksCritical
                      ? t('notices.genericErrorTitle')
                      : text.slice(0, 80),
            detail: colonIdx > 0 && colonIdx < 36 ? text.slice(colonIdx + 1).trim() : text,
            raw: text
        }
    }

    function classifyAccountNotices(account, live) {
        const level = live?.level ?? account?.level ?? null
        const rawCombined = String(live?.error || account?.lastError || '').trim()
        const rawSegments = []

        if (rawCombined) {
            for (const part of rawCombined.split(/\s*;\s*/)) {
                const trimmed = part.trim()
                if (trimmed) rawSegments.push(trimmed)
            }
        }

        const incompleteItems = live?.completion?.incomplete || account?.lastCompletion?.incomplete || []
        for (const item of incompleteItems) {
            if (!item) continue
            const line = `${item.label || item.activity || ''}: ${item.message || item.reason || ''}`.trim()
            if (line && line !== ':') rawSegments.push(line)
        }

        const deduped = new Map()
        for (const seg of rawSegments) {
            const parsed = matchSingleNotice(seg, level)
            if (!parsed) continue
            if (!deduped.has(parsed.key)) {
                deduped.set(parsed.key, parsed)
            }
        }

        const rank = { error: 0, warn: 1, info: 2 }
        const items = [...deduped.values()].sort((a, b) => rank[a.severity] - rank[b.severity])
        const hasCriticalError = items.some(i => i.severity === 'error')
        const hasWarning = items.some(i => i.severity === 'warn')
        const hasInfoOnly = items.length > 0 && !hasCriticalError && !hasWarning

        return {
            items,
            hasCriticalError,
            hasWarning,
            hasInfoOnly,
            rawText: rawCombined || items.map(i => i.raw).join('; ')
        }
    }

    window.luminaI18n = {
        SUPPORTED,
        t,
        setLanguage,
        applyDomTranslations,
        classifyAccountNotices,
        getLocale: () => activeLocale,
        getPreference: () => preferredSetting,
        getIntlLocale
    }
})()
