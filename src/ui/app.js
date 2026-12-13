;(() => {
    const TOKEN_STORAGE_KEY = 'mrs_ui_api_token'
    const GOAL_STORAGE_KEY = 'lumina_goal_settings'
    const MAX_CLIENT_LOGS = 800
    const OUTER_RING_CIRCUMFERENCE = 414.7
    const INNER_RING_CIRCUMFERENCE = 326.7

    const i18n = window.luminaI18n
    const t = (key, params) => (i18n ? i18n.t(key, params) : key)
    const intlLocale = () => (i18n ? i18n.getIntlLocale() : 'pt-BR')

    function sourceLabel(key) {
        const path = `sources.${key}`
        const val = t(path)
        return val !== path ? val : key
    }

    function loadStoredGoal() {
        try {
            const raw = JSON.parse(localStorage.getItem(GOAL_STORAGE_KEY) || 'null')
            if (raw && typeof raw.targetPoints === 'number' && raw.targetPoints >= 100) {
                return {
                    name: String(raw.name || 'Gift Card').slice(0, 48),
                    targetPoints: Math.round(raw.targetPoints)
                }
            }
        } catch {
            // Ignore malformed local goal
        }
        return { name: 'Gift Card', targetPoints: 5000 }
    }

    const state = {
        token: localStorage.getItem(TOKEN_STORAGE_KEY) || '',
        authRequired: false,
        status: null,
        points: null,
        accounts: [],
        accountsWritable: false,
        editingAccountIndex: null,
        deletingAccount: null,
        detailAccountEmail: null,
        backupMode: null,
        sessions: [],
        history: [],
        diagnostics: [],
        config: null,
        configRevision: null,
        configWritable: false,
        desktopSettings: null,
        scheduleState: null,
        sseStatus: 'connecting',
        isMaximized: false,
        goal: loadStoredGoal(),
        analyticsDays: 7,
        analyticsAccount: 'all',
        logs: [],
        logLevel: 'all',
        logSearch: '',
        errorCount: 0,
        eventSource: null,
        reconnectTimer: null,
        refreshTimer: null
    }

    const $ = id => document.getElementById(id)

    function toast(message, kind = 'ok') {
        const container = $('toast-container')
        const node = document.createElement('div')
        node.className = `toast toast-${kind}`
        node.textContent = message
        container.appendChild(node)
        setTimeout(() => node.remove(), 4200)
    }

    function authHeaders(extra = {}) {
        const headers = { ...extra }
        if (state.token) headers.Authorization = `Bearer ${state.token}`
        return headers
    }

    async function api(path, options = {}) {
        const init = {
            method: options.method || 'GET',
            headers: authHeaders(options.headers || {})
        }
        if (options.body !== undefined) {
            init.headers['Content-Type'] = 'application/json'
            init.body = JSON.stringify(options.body)
        }
        const res = await fetch(path, init)
        if (res.status === 401) {
            state.authRequired = true
            $('btn-token-modal').classList.remove('hidden')
            openTokenModal()
            const authErr = new Error(t('toasts.apiTokenError'))
            authErr.isAuthError = true
            throw authErr
        }
        const text = await res.text()
        let data
        try {
            data = text ? JSON.parse(text) : null
        } catch {
            data = { raw: text }
        }
        if (!res.ok) {
            throw new Error(data?.error || data?.message || `HTTP ${res.status}`)
        }
        return { data, etag: res.headers.get('ETag') }
    }

    function openTokenModal() {
        $('token-input').value = state.token
        $('token-modal').classList.remove('hidden')
        $('token-input').focus()
    }

    function closeTokenModal() {
        $('token-modal').classList.add('hidden')
    }

    function formatDate(ts) {
        if (!ts) return '—'
        const d = new Date(ts)
        if (Number.isNaN(d.getTime())) return '—'
        return d.toLocaleString(intlLocale(), {
            day: '2-digit',
            month: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        })
    }

    function formatTime(ts) {
        if (!ts) return ''
        const d = new Date(ts)
        if (Number.isNaN(d.getTime())) return ''
        return d.toLocaleTimeString(intlLocale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    function formatNumber(n) {
        if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
        return n.toLocaleString(intlLocale())
    }

    function formatUptime(sec) {
        if (typeof sec !== 'number' || !Number.isFinite(sec)) return '—'
        const h = Math.floor(sec / 3600)
        const m = Math.floor((sec % 3600) / 60)
        const s = sec % 60
        if (h > 0) return `${h}h ${m}m`
        if (m > 0) return `${m}m ${s}s`
        return `${s}s`
    }

    function translateState(raw) {
        switch (raw) {
            case 'idle':
                return t('state.idle')
            case 'starting':
                return t('state.starting')
            case 'running':
                return t('state.running')
            case 'stopping':
                return t('state.stopping')
            default:
                return raw || t('state.idle')
        }
    }

    function statusChipClass(status) {
        if (status === 'completed') return 'chip-ok'
        if (status === 'partial' || status === 'cancelled' || status === 'running') return 'chip-warn'
        if (status === 'failed' || status === 'interrupted') return 'chip-err'
        return 'chip-muted'
    }

    function translateOutcome(status) {
        const known = ['completed', 'partial', 'failed', 'cancelled', 'interrupted', 'skipped', 'running']
        if (known.includes(status)) return t(`outcome.${status}`)
        return status || t('outcome.waiting')
    }

    function el(tag, className, text) {
        const node = document.createElement(tag)
        if (className) node.className = className
        if (text !== undefined) node.textContent = text
        return node
    }

    function attachTilt(card) {
        card.addEventListener('mousemove', event => {
            const rect = card.getBoundingClientRect()
            if (!rect.width || !rect.height) return
            const x = (event.clientX - rect.left) / rect.width
            const y = (event.clientY - rect.top) / rect.height
            const rotY = (x - 0.5) * 10
            const rotX = (0.5 - y) * 8
            card.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`)
            card.style.setProperty('--my', `${(y * 100).toFixed(1)}%`)
            card.style.transform = `rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) scale(1.028)`
        })
        card.addEventListener('mouseleave', () => {
            card.style.transform = 'rotateX(0deg) rotateY(0deg) scale(1)'
        })
    }

    function firstAvailableSession() {
        for (const acc of state.accounts) {
            const desktop = state.sessions.find(
                s => s.email.toLowerCase() === acc.email.toLowerCase() && s.platform === 'desktop' && s.hasStorageState
            )
            if (desktop) return { email: acc.email, platform: 'desktop' }
            const mobile = state.sessions.find(
                s => s.email.toLowerCase() === acc.email.toLowerCase() && s.platform === 'mobile' && s.hasStorageState
            )
            if (mobile) return { email: acc.email, platform: 'mobile' }
        }
        const fallback = state.sessions.find(s => s.hasStorageState)
        return fallback ? { email: fallback.email, platform: fallback.platform } : null
    }

    function localDateKey(input) {
        const d = input instanceof Date ? input : new Date(input)
        if (Number.isNaN(d.getTime())) return null
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
    }

    function getGoalConfig() {
        const g = state.desktopSettings?.goal || state.goal || { name: 'Gift Card', targetPoints: 5000 }
        return {
            name: g.name || 'Gift Card',
            targetPoints: Math.max(100, Number(g.targetPoints) || 5000)
        }
    }

    function buildDailyPointsSeries(days, accountFilter = 'all') {
        const now = new Date()
        const buckets = new Map()
        const keys = []
        for (let i = days - 1; i >= 0; i--) {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
            const key = localDateKey(d)
            keys.push({
                key,
                shortLabel: d.toLocaleDateString(intlLocale(), { day: '2-digit', month: '2-digit' }),
                fullLabel: d.toLocaleDateString(intlLocale(), { weekday: 'short', day: '2-digit', month: '2-digit' }),
                points: 0
            })
            buckets.set(key, keys[keys.length - 1])
        }

        const filterLower = accountFilter && accountFilter !== 'all' ? accountFilter.toLowerCase() : null

        for (const run of state.history) {
            if (run.operation === 'session-regeneration') continue
            const key = localDateKey(run.endedAt || run.startedAt)
            if (!key || !buckets.has(key)) continue
            const bucket = buckets.get(key)
            if (filterLower) {
                const match = (run.accounts || []).find(a => a.email?.toLowerCase() === filterLower)
                if (match && typeof match.collected === 'number' && match.collected > 0) {
                    bucket.points += match.collected
                }
            } else if (typeof run.collected === 'number' && run.collected > 0) {
                bucket.points += run.collected
            } else if (Array.isArray(run.accounts)) {
                for (const a of run.accounts) {
                    if (typeof a.collected === 'number' && a.collected > 0) bucket.points += a.collected
                }
            }
        }
        return keys
    }

    function computeAccountDailyAvg(email) {
        const series = buildDailyPointsSeries(30, email)
        const activeDays = series.filter(d => d.points > 0)
        if (!activeDays.length) return null
        const total = activeDays.reduce((sum, d) => sum + d.points, 0)
        return Math.round(total / activeDays.length)
    }

    function evaluateAccountHealth(acc, live, sess) {
        const hasDesk = Boolean(sess?.desktop?.hasStorageState)
        const hasMob = Boolean(sess?.mobile?.hasStorageState)
        const notices = i18n
            ? i18n.classifyAccountNotices(acc, live)
            : { items: [], hasCriticalError: false, hasWarning: false, hasInfoOnly: false, rawText: '' }
        const status =
            live?.status ||
            acc.lastStatus ||
            (acc.lastSuccess === true ? 'completed' : acc.lastSuccess === false ? 'failed' : null)
        const incompleteCount = live?.completion?.counts?.incomplete ?? acc.lastCompletion?.counts?.incomplete ?? 0
        const earnableRemaining =
            typeof acc.lastEarnable?.remaining === 'number' && acc.lastEarnable.remaining > 0
                ? acc.lastEarnable.remaining
                : 0

        const isCriticalFailure =
            notices.hasCriticalError ||
            status === 'failed' ||
            status === 'interrupted' ||
            (acc.lastSuccess === false && !notices.hasInfoOnly && !notices.hasWarning && status !== 'partial')

        if (isCriticalFailure) {
            return {
                kind: 'err',
                label: t('health.lastRunError'),
                pending: true,
                reason: notices.items[0]?.detail || t('health.reasonCriticalError'),
                notices
            }
        }
        if (!hasDesk && !hasMob) {
            return {
                kind: 'err',
                label: t('health.noSession'),
                pending: false,
                reason: t('health.reasonNoSession'),
                notices
            }
        }
        if (earnableRemaining > 0 || notices.hasWarning) {
            return {
                kind: 'warn',
                label:
                    earnableRemaining > 0
                        ? t('health.pendingPointsCount', { points: formatNumber(earnableRemaining) })
                        : t('health.pendingPoints'),
                pending: true,
                reason: notices.items.find(item => item.severity === 'warn')?.detail || t('health.reasonPendingPoints'),
                notices
            }
        }
        if (notices.hasInfoOnly) {
            return {
                kind: 'info',
                label:
                    notices.items.length === 1
                        ? t('health.minorNoticesOne')
                        : t('health.minorNotices', { count: notices.items.length }),
                pending: false,
                reason: t('health.reasonMinorNotices'),
                notices
            }
        }
        if (status === 'partial' || incompleteCount > 0) {
            return {
                kind: 'warn',
                label: t('health.pendingPoints'),
                pending: true,
                reason: t('health.reasonPendingPoints'),
                notices
            }
        }
        if (!hasDesk || !hasMob) {
            return {
                kind: 'warn',
                label: hasDesk ? t('health.missingMobile') : t('health.missingDesktop'),
                pending: false,
                reason: t('health.reasonPartialSession'),
                notices
            }
        }
        if (status === 'completed' || acc.lastSuccess === true) {
            const todayKey = localDateKey(new Date())
            const ranToday = acc.lastRunAt && localDateKey(acc.lastRunAt) === todayKey
            return {
                kind: 'ok',
                label: ranToday ? t('health.completeToday') : t('health.healthy'),
                pending: false,
                reason: t('health.reasonHealthy'),
                notices
            }
        }
        return {
            kind: 'muted',
            label: t('health.waiting'),
            pending: false,
            reason: t('health.reasonWaiting'),
            notices
        }
    }

    function getActiveLiveByEmail() {
        if (!state.points?.running) return new Map()
        return new Map((state.points.accounts || []).map(a => [a.email.toLowerCase(), a]))
    }

    function getPendingAccountIndexes() {
        const liveByEmail = getActiveLiveByEmail()
        const sessionsByEmail = new Map()
        for (const s of state.sessions) {
            const key = s.email.toLowerCase()
            if (!sessionsByEmail.has(key)) sessionsByEmail.set(key, {})
            sessionsByEmail.get(key)[s.platform] = s
        }
        const pending = []
        for (const acc of state.accounts) {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const sess = sessionsByEmail.get(acc.email.toLowerCase()) || {}
            const health = evaluateAccountHealth(acc, live, sess)
            // Exclude accounts that simply have no session yet from auto-pending retry unless they had a run
            if (health.pending && (sess.desktop?.hasStorageState || sess.mobile?.hasStorageState || acc.hasPassword)) {
                pending.push(acc.index)
            }
        }
        return pending
    }

    function renderHeroGoal(liveByEmail) {
        const strip = $('hero-goal-strip')
        if (!strip) return
        if (!state.accounts.length) {
            strip.classList.add('hidden')
            return
        }

        const goal = getGoalConfig()
        let best = null
        for (const acc of state.accounts) {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const bal = live?.balance ?? acc.currentBalance ?? null
            if (typeof bal !== 'number' || !Number.isFinite(bal)) continue
            if (!best || bal > best.balance) {
                best = { acc, balance: bal }
            }
        }

        if (!best) {
            strip.classList.add('hidden')
            return
        }

        const pct = Math.min(100, Math.round((best.balance / goal.targetPoints) * 100))
        const remaining = Math.max(0, goal.targetPoints - best.balance)
        const avg = computeAccountDailyAvg(best.acc.email)
        const etaDays = remaining === 0 ? 0 : avg && avg > 0 ? Math.ceil(remaining / avg) : null
        const ready = remaining === 0

        strip.classList.remove('hidden')
        strip.classList.toggle('is-ready', ready)
        $('hero-goal-badge').textContent = ready ? t('hero.goalReadyBadge') : t('hero.goalBadge')
        $('hero-goal-label').textContent = goal.name
        $('hero-goal-account').textContent = state.accounts.length > 1 ? `· ${best.acc.email}` : ''
        $('hero-goal-numbers').textContent = t('hero.goalNumbers', {
            current: formatNumber(best.balance),
            target: formatNumber(goal.targetPoints),
            pct
        })
        $('hero-goal-eta').textContent = ready
            ? t('hero.goalReadyEta')
            : etaDays !== null
              ? etaDays === 1
                  ? t('hero.goalDaysOne', { days: etaDays })
                  : t('hero.goalDaysMany', { days: etaDays })
              : t('hero.goalRemaining', { points: formatNumber(remaining) })
        $('hero-goal-fill').style.width = `${pct}%`
    }

    function renderScheduleBanner() {
        const sched = state.scheduleState
        const heroChip = $('hero-schedule-chip')
        const heroSep = $('hero-schedule-sep')
        if (heroChip && heroSep) {
            const show = Boolean(sched?.enabled && sched.nextRunLabel)
            heroChip.classList.toggle('hidden', !show)
            heroSep.classList.toggle('hidden', !show)
            if (show) {
                heroChip.textContent = t('hero.scheduledBadge', { label: sched.nextRunLabel })
            }
        }

        const textEl = $('schedule-next-text')
        const dotEl = $('schedule-status-dot')
        if (textEl && dotEl && sched) {
            if (sched.enabled) {
                dotEl.className = `status-dot ${sched.catchUpPending ? 'dot-warn' : 'dot-ok'}`
                textEl.textContent = t('scheduler.nextAuto', { label: sched.nextRunLabel })
            } else {
                dotEl.className = 'status-dot dot-muted'
                textEl.textContent = t('scheduler.disabled')
            }
        }
    }

    function renderSseBadge() {
        const dot = $('sse-dot')
        const lbl = $('sse-label')
        if (!dot || !lbl) return
        if (state.sseStatus === 'live') {
            dot.className = 'status-dot dot-ok'
            lbl.textContent = t('header.live')
        } else if (state.sseStatus === 'reconnecting') {
            dot.className = 'status-dot dot-warn'
            lbl.textContent = t('header.reconnecting')
        } else {
            dot.className = 'status-dot dot-muted'
            lbl.textContent = t('header.connecting')
        }
    }

    function renderHeroAndStatus() {
        const st = state.status
        const procState = st?.state || 'idle'
        const isIdle = procState === 'idle' && !st?.shuttingDown
        const isActive = procState === 'running' || procState === 'starting'

        document.body.classList.toggle('is-running', isActive)
        document.body.classList.toggle('is-stopping', procState === 'stopping')

        $('state-pill-label').textContent = translateState(procState)
        $('state-pill-dot').className = `status-dot ${
            isActive ? 'dot-ok' : procState === 'stopping' ? 'dot-warn' : 'dot-muted'
        }`

        const activeOp = st?.run?.operation || st?.operation || 'rewards'
        const isBalanceChecking = isActive && activeOp === 'balance-check'

        $('btn-start-all').disabled = !isIdle || state.accounts.length === 0
        $('btn-start-label').textContent = isActive && !isBalanceChecking ? t('hero.collecting') : t('hero.startAll')
        const checkBalBtn = $('btn-check-balance')
        if (checkBalBtn) {
            checkBalBtn.disabled = !isIdle || state.accounts.length === 0
            checkBalBtn.classList.toggle('is-checking', isBalanceChecking)
            const checkLbl = $('btn-check-balance-label')
            if (checkLbl) checkLbl.textContent = isBalanceChecking ? t('hero.checkingBalance') : t('hero.checkBalance')
        }
        $('btn-stop').classList.toggle('hidden', !isActive)
        $('btn-stop').disabled = !isActive
        $('btn-restart').disabled = Boolean(st?.shuttingDown) || procState === 'stopping' || state.accounts.length === 0

        const pendingIndexes = getPendingAccountIndexes()
        const retryBtn = $('btn-retry-pending')
        if (retryBtn) {
            const showRetry = isIdle && pendingIndexes.length > 0 && state.accounts.length > 0
            retryBtn.classList.toggle('hidden', !showRetry)
            retryBtn.disabled = !showRetry
            $('btn-retry-pending-label').textContent = t('hero.retryPending', { count: pendingIndexes.length })
        }

        const canEditAccounts = isIdle && state.accountsWritable
        $('btn-add-account').disabled = !canEditAccounts
        $('btn-add-account-sessions').disabled = !canEditAccounts

        const quickSession = firstAvailableSession()
        $('btn-quick-redeem').disabled = !quickSession

        // Hero Chips
        const activeSessions = state.sessions.filter(s => s.hasStorageState).length
        $('hero-chip-accounts').textContent =
            state.accounts.length === 1
                ? t('hero.accountOne', { count: state.accounts.length })
                : t('hero.accountMany', { count: state.accounts.length })
        const modeText = state.config
            ? `${state.config.rewardsMode === 'api' ? t('hero.modeApi') : t('hero.modeBrowser')} · ${
                  state.config.headless ? t('hero.headlessOn') : t('hero.headlessOff')
              }`
            : t('hero.modeBrowser')
        $('hero-chip-mode').textContent = modeText
        $('hero-chip-sessions').textContent =
            activeSessions === 1
                ? t('hero.sessionsSavedOne', { count: activeSessions })
                : t('hero.sessionsSavedMany', { count: activeSessions })

        // Combined balance & daily accumulated gain
        const liveByEmail = getActiveLiveByEmail()
        let totalBalance = 0
        let hasBalance = false
        let totalCollectedToday = 0
        let totalManualToday = 0
        let anyRanToday = false
        for (const acc of state.accounts) {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const bal = live?.balance ?? acc.currentBalance ?? null
            if (typeof bal === 'number' && Number.isFinite(bal)) {
                totalBalance += bal
                hasBalance = true
            }
            if (acc.ranToday || typeof acc.collectedToday === 'number') {
                anyRanToday = true
                totalCollectedToday += acc.collectedToday ?? 0
                totalManualToday += acc.manualToday ?? 0
            }
        }
        const liveCollected = state.points?.collected ?? st?.run?.collected ?? 0
        const fallbackCollected = state.history?.[0]?.collected ?? 0

        if (hasBalance) {
            $('hero-metric-label').textContent = t('hero.combinedBalance')
            $('hero-balance').textContent = formatNumber(totalBalance)
            if (isActive && activeOp === 'rewards') {
                $('hero-gain').textContent = t('hero.ptsNow', { points: formatNumber(liveCollected) })
            } else if (anyRanToday) {
                $('hero-gain').textContent =
                    totalManualToday > 0
                        ? t('hero.ptsTodayWithManual', {
                              points: formatNumber(totalCollectedToday),
                              manual: formatNumber(totalManualToday)
                          })
                        : t('hero.ptsToday', { points: formatNumber(totalCollectedToday) })
            } else {
                $('hero-gain').textContent = t('hero.ptsLastRun', { points: formatNumber(fallbackCollected) })
            }
        } else {
            $('hero-metric-label').textContent = isActive ? t('hero.pointsCollectedNow') : t('hero.lastCollection')
            $('hero-balance').textContent = `+${formatNumber(anyRanToday ? totalCollectedToday : fallbackCollected)}`
            $('hero-gain').textContent = state.accounts.length
                ? t('hero.sessionsReady', { active: activeSessions, total: state.accounts.length * 2 })
                : t('hero.addFirstAccount')
        }

        // Dynamic Hero Description
        const run = st?.run
        if (isActive && run) {
            if (run.pendingDelay) {
                $('hero-description').textContent = t('hero.descPendingDelay', {
                    seconds: run.pendingDelay.seconds,
                    nextEmail: run.pendingDelay.nextEmail || t('hero.descNextAccount')
                })
            } else {
                const op =
                    run.operation === 'session-regeneration'
                        ? t('hero.opRegen')
                        : run.operation === 'balance-check'
                          ? t('hero.opBalance')
                          : t('hero.opRewards')
                const who = run.live?.currentAccount ? t('hero.whoIn', { email: run.live.currentAccount }) : ''
                const seen = run.accountsSeen ?? 0
                const total = run.accountsTotal ?? state.accounts.length
                $('hero-description').textContent = t('hero.descCollecting', { op, who, seen, total })
            }
        } else if (!state.accounts.length) {
            $('hero-description').textContent = t('hero.descNoAccounts')
        } else {
            $('hero-description').textContent = t('hero.descDefault')
        }

        // Dual Optical Activity Rings
        const expectedSessions = Math.max(1, state.accounts.length * 2)
        const sessionRatio = Math.min(1, activeSessions / expectedSessions)

        let completedTasks = 0
        let totalTasks = 0
        for (const acc of state.accounts) {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const counts = live?.completion?.counts || acc.lastCompletion?.counts
            if (counts) {
                completedTasks += counts.completed || 0
                totalTasks += (counts.completed || 0) + (counts.incomplete || 0)
            }
        }
        const outerRatio = totalTasks > 0 ? Math.min(1, completedTasks / totalTasks) : sessionRatio
        const outerPct = Math.round(outerRatio * 100)

        $('ring-outer').style.strokeDashoffset = String((OUTER_RING_CIRCUMFERENCE * (1 - outerRatio)).toFixed(1))
        $('ring-inner').style.strokeDashoffset = String((INNER_RING_CIRCUMFERENCE * (1 - sessionRatio)).toFixed(1))
        $('ring-value').textContent = `${outerPct}%`
        $('ring-caption').textContent = totalTasks > 0 ? t('hero.ringTasks') : t('hero.ringSessions')
        $('legend-outer-label').textContent =
            totalTasks > 0
                ? t('hero.legendTasks', { done: completedTasks, total: totalTasks })
                : t('hero.legendReadiness', { pct: outerPct })
        $('legend-inner-label').textContent = t('hero.legendSessions', {
            active: activeSessions,
            total: state.accounts.length * 2
        })

        renderHeroGoal(liveByEmail)
        renderScheduleBanner()
        renderDock()
    }

    function renderDock() {
        const st = state.status
        const procState = st?.state || 'idle'
        const isActive = procState === 'running' || procState === 'starting'
        const run = st?.run

        $('dock-dot').className = `status-dot ${
            isActive ? 'dot-ok' : procState === 'stopping' ? 'dot-warn' : 'dot-muted'
        }`

        if (isActive && run) {
            const who = run.live?.currentAccount || t('dock.inProgress')
            $('dock-title').textContent =
                run.operation === 'session-regeneration'
                    ? t('dock.regenNow', { who })
                    : run.operation === 'balance-check'
                      ? t('dock.balanceNow', { who })
                      : t('dock.runningNow', { who })
            const gained = run.collected ?? run.live?.gained ?? 0
            $('dock-meta').textContent = `+${formatNumber(gained)} pts`
            $('dock-meta').classList.toggle('hidden', run.operation === 'balance-check' && gained === 0)
        } else {
            $('dock-title').textContent = run?.finished
                ? t('dock.lastRunTitle', { status: translateOutcome(run.status) })
                : t('dock.idleTitle')
            $('dock-meta').classList.add('hidden')
        }

        const latest = state.logs[state.logs.length - 1]
        if (latest) {
            const tag = [latest.platform, latest.title].filter(Boolean).join(':')
            $('dock-log').textContent = `${tag ? `[${tag}] ` : ''}${latest.message ?? latest.raw ?? ''}`
        } else {
            $('dock-log').textContent = t('dock.noEvents')
        }

        const actionBtn = $('btn-dock-action')
        if (isActive) {
            actionBtn.textContent = t('dock.stop')
            actionBtn.className = 'btn-danger-glass btn-sm'
            actionBtn.disabled = false
        } else {
            actionBtn.textContent = t('dock.start')
            actionBtn.className = 'btn-solid btn-sm'
            actionBtn.disabled = procState !== 'idle' || state.accounts.length === 0
        }
    }

    function buildMeterRow(label, valueText, pct, color) {
        const row = el('div', 'meter-row')
        const labels = el('div', 'meter-labels')
        labels.appendChild(el('span', '', label))
        labels.appendChild(el('strong', 'tabular', valueText))
        const track = el('div', 'meter-track')
        const fill = el('div', 'meter-fill')
        fill.style.width = `${Math.max(0, Math.min(100, pct))}%`
        fill.style.background = color
        track.appendChild(fill)
        row.append(labels, track)
        return row
    }

    function renderAccounts() {
        const grid = $('accounts-grid')
        grid.replaceChildren()
        const isIdle = (state.status?.state || 'idle') === 'idle'
        const canEditAccounts = isIdle && state.accountsWritable

        const liveByEmail = getActiveLiveByEmail()
        const sessionsByEmail = new Map()
        for (const s of state.sessions) {
            const key = s.email.toLowerCase()
            if (!sessionsByEmail.has(key)) sessionsByEmail.set(key, {})
            sessionsByEmail.get(key)[s.platform] = s
        }

        state.accounts.forEach((acc, idx) => {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const sess = sessionsByEmail.get(acc.email.toLowerCase()) || {}

            const wrap = el('div', 'poster-wrap')
            const card = el('article', `poster-card poster-tone-${idx % 4}`)
            card.appendChild(el('div', 'poster-glare'))

            const body = el('div', 'poster-body')

            // Header
            const head = el('div', 'poster-head')
            const idCluster = el('div', 'poster-id')
            idCluster.appendChild(el('div', 'avatar-glass', `#${acc.index}`))
            const info = el('div')
            info.appendChild(el('div', 'poster-email', acc.email))
            const levelGoal =
                typeof acc.pointsProgress === 'number' && typeof acc.pointsRemaining === 'number'
                    ? `${formatNumber(acc.pointsProgress)}/${formatNumber(acc.pointsProgress + acc.pointsRemaining)}`
                    : null
            const metaParts = [
                acc.geoLocale && acc.geoLocale !== 'auto' ? acc.geoLocale : t('accounts.autoRegion'),
                acc.langCode || 'pt-BR',
                acc.level ? `${t('accounts.level', { level: acc.level })}${levelGoal ? ` (${levelGoal})` : ''}` : null,
                acc.proxy ? t('accounts.proxyTag') : null
            ].filter(Boolean)
            info.appendChild(el('div', 'poster-meta', metaParts.join(' · ')))
            idCluster.appendChild(info)
            head.appendChild(idCluster)

            const accStatus =
                live?.status ||
                acc.lastStatus ||
                (acc.lastSuccess === true ? 'completed' : acc.lastSuccess === false ? 'failed' : null)
            head.appendChild(el('span', `status-chip ${statusChipClass(accStatus)}`, translateOutcome(accStatus)))
            body.appendChild(head)

            // Health badge + Balance Check & Details triggers
            const health = evaluateAccountHealth(acc, live, sess)
            const healthRow = el('div', 'poster-health-row')
            const healthPill = el('span', `health-pill health-${health.kind}`, health.label)
            healthPill.title = health.reason

            const healthActions = el('div', 'poster-health-actions')
            const balanceBtn = el('button', 'poster-balance-link', `↻ ${t('accounts.checkBalanceShort')}`)
            balanceBtn.type = 'button'
            balanceBtn.disabled = !isIdle
            balanceBtn.title = t('accounts.checkBalanceTitle')
            balanceBtn.addEventListener('click', () => checkBalance({ accountIndex: acc.index }))

            const detailBtn = el('button', 'poster-detail-link', t('accounts.details'))
            detailBtn.type = 'button'
            detailBtn.addEventListener('click', () => openAccountDetailModal(acc.email))

            healthActions.append(balanceBtn, detailBtn)
            healthRow.append(healthPill, healthActions)
            body.appendChild(healthRow)

            // Score + clean meters
            const scoreBlock = el('div')
            const score = el('div', 'poster-score')
            const balance = live?.balance ?? acc.currentBalance ?? null
            const hasToday = acc.ranToday || typeof acc.collectedToday === 'number'
            const displayCollected = hasToday
                ? (acc.collectedToday ?? 0)
                : (live?.collected ?? acc.lastCollected ?? null)
            score.appendChild(el('div', 'poster-balance tabular', balance !== null ? formatNumber(balance) : '—'))
            const gainText = hasToday
                ? t('accounts.ptsTodayShort', { points: formatNumber(displayCollected) })
                : displayCollected !== null
                  ? `+${formatNumber(displayCollected)} pts`
                  : t('accounts.runsCount', { count: acc.runs ?? 0 })
            const gainEl = el('div', 'poster-gain tabular', gainText)
            if ((acc.manualToday ?? 0) > 0) {
                gainEl.title = t('accounts.manualGainTooltip', { manual: formatNumber(acc.manualToday) })
            }
            score.appendChild(gainEl)
            scoreBlock.appendChild(score)

            const meters = el('div', 'meter-stack')
            meters.style.marginTop = '12px'

            // Redemption Goal meter per account
            if (typeof balance === 'number' && Number.isFinite(balance)) {
                const goal = getGoalConfig()
                const goalPct = Math.min(100, Math.round((balance / goal.targetPoints) * 100))
                const remaining = Math.max(0, goal.targetPoints - balance)
                const avg = computeAccountDailyAvg(acc.email)
                const eta =
                    remaining === 0
                        ? t('accounts.goalReadyShort')
                        : avg
                          ? t('accounts.daysShort', { days: Math.ceil(remaining / avg) })
                          : t('accounts.remainingShort', { points: formatNumber(remaining) })
                meters.appendChild(
                    buildMeterRow(
                        t('accounts.goalMeter', { name: goal.name }),
                        `${goalPct}% · ${eta}`,
                        goalPct,
                        remaining === 0 ? '#34d399' : '#38bdf8'
                    )
                )
            }

            const hasDesk = Boolean(sess.desktop?.hasStorageState)
            const hasMob = Boolean(sess.mobile?.hasStorageState)
            const sessPct = (hasDesk ? 50 : 0) + (hasMob ? 50 : 0)
            const sessLabel =
                hasDesk && hasMob
                    ? t('accounts.sessBoth')
                    : hasDesk
                      ? t('accounts.sessDesktop')
                      : hasMob
                        ? t('accounts.sessMobile')
                        : t('accounts.sessNone')
            meters.appendChild(
                buildMeterRow(t('accounts.sessionsLabel'), sessLabel, sessPct, sessPct === 100 ? '#34d399' : '#38bdf8')
            )

            const comp = live?.completion?.counts || acc.lastCompletion?.counts
            const streaks = live?.streaks?.length ? live.streaks : acc.streaks || []
            if (comp && (comp.completed || comp.incomplete)) {
                const tot = (comp.completed || 0) + (comp.incomplete || 0)
                const pct = tot > 0 ? Math.round(((comp.completed || 0) / tot) * 100) : 0
                meters.appendChild(
                    buildMeterRow(
                        t('accounts.activitiesLabel'),
                        `${comp.completed || 0}/${tot}`,
                        pct,
                        comp.incomplete ? '#fbbf24' : '#34d399'
                    )
                )
            } else if (streaks.length) {
                const s = streaks[0]
                const pct = s.totalDays ? Math.round(((s.completedDays || 0) / s.totalDays) * 100) : 0
                meters.appendChild(
                    buildMeterRow(
                        s.label || s.partner || 'Streak',
                        `${s.completedDays ?? 0}/${s.totalDays ?? '?'}${s.completedToday ? ' ✓' : ''}`,
                        pct,
                        s.completedToday ? '#34d399' : '#fbbf24'
                    )
                )
            } else {
                const deskCookies = sess.desktop?.cookieCount ?? 0
                const mobCookies = sess.mobile?.cookieCount ?? 0
                meters.appendChild(
                    buildMeterRow(
                        t('accounts.cookiesLabel'),
                        `${deskCookies + mobCookies}`,
                        Math.min(100, deskCookies + mobCookies > 0 ? 100 : 0),
                        '#a78bfa'
                    )
                )
            }

            scoreBlock.appendChild(meters)
            body.appendChild(scoreBlock)

            const notices = health.notices
            if (notices?.items?.length) {
                const topSeverity = notices.hasCriticalError ? 'error' : notices.hasWarning ? 'warn' : 'info'
                const noticeBox = el('div', `poster-notices severity-${topSeverity}`)
                noticeBox.setAttribute('role', 'button')
                noticeBox.tabIndex = 0
                noticeBox.title = notices.items.map(item => item.title).join(' · ')

                const visibleItems = notices.items.slice(0, 2)
                for (const item of visibleItems) {
                    const line = el('div', 'notice-line')
                    line.appendChild(el('span', `notice-dot notice-dot-${item.severity}`))
                    line.appendChild(el('span', '', item.title))
                    noticeBox.appendChild(line)
                }
                if (notices.items.length > 2) {
                    noticeBox.appendChild(
                        el('div', 'notice-more', t('accounts.moreNotices', { count: notices.items.length - 2 }))
                    )
                }
                const openDetails = () => openAccountDetailModal(acc.email)
                noticeBox.addEventListener('click', openDetails)
                noticeBox.addEventListener('keydown', event => {
                    if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault()
                        openDetails()
                    }
                })
                body.appendChild(noticeBox)
            }

            // Actions (clean 2-row grid: primary Run/Redeem + secondary Login/Edit/Remove)
            const actions = el('div', 'poster-actions')
            const primaryRow = el('div', 'poster-actions-primary')
            const secondaryRow = el('div', 'poster-actions-secondary')

            const btnRun = el('button', 'btn-solid', t('accounts.run'))
            btnRun.type = 'button'
            btnRun.disabled = !isIdle
            btnRun.addEventListener('click', () => startRun({ accountIndex: acc.index }))

            const btnOpen = el('button', 'btn-glass', t('accounts.redeem'))
            btnOpen.type = 'button'
            btnOpen.disabled = !hasDesk && !hasMob
            btnOpen.title = t('accounts.redeemTitle')
            btnOpen.addEventListener('click', () => openSavedSession(acc.email, hasDesk ? 'desktop' : 'mobile'))

            const btnManual = el('button', 'btn-glass', t('accounts.login'))
            btnManual.type = 'button'
            btnManual.disabled = !isIdle
            btnManual.title = t('accounts.loginTitle')
            btnManual.addEventListener('click', () => startManualLogin(acc.email, 'both'))

            const btnEdit = el('button', 'btn-glass', t('accounts.edit'))
            btnEdit.type = 'button'
            btnEdit.disabled = !canEditAccounts
            btnEdit.addEventListener('click', () => openAccountModal(acc))

            const btnRemove = el('button', 'btn-danger-glass', t('accounts.remove'))
            btnRemove.type = 'button'
            btnRemove.disabled = !canEditAccounts
            btnRemove.addEventListener('click', () => openDeleteAccountModal(acc))

            primaryRow.append(btnRun, btnOpen)
            secondaryRow.append(btnManual, btnEdit, btnRemove)
            actions.append(primaryRow, secondaryRow)
            body.appendChild(actions)
            card.appendChild(body)
            attachTilt(card)
            wrap.appendChild(card)
            grid.appendChild(wrap)
        })

        // Final "+ Add account" 3D Poster Card
        const addWrap = el('div', 'poster-wrap')
        const addCard = el('article', 'poster-card poster-add')
        addCard.setAttribute('role', 'button')
        addCard.tabIndex = 0
        addCard.appendChild(el('div', 'poster-glare'))
        const addOrb = el('div', 'poster-add-orb', '+')
        const addTitle = el('div', 'poster-email', t('accounts.addCardTitle'))
        const addSub = el('div', 'poster-meta', t('accounts.addCardSub'))
        addSub.style.maxWidth = '230px'
        addCard.append(addOrb, addTitle, addSub)
        const triggerAdd = () => {
            if (!canEditAccounts) {
                toast(t('toasts.stopToEditAccounts'), 'err')
                return
            }
            openAccountModal(null)
        }
        addCard.addEventListener('click', triggerAdd)
        addCard.addEventListener('keydown', event => {
            if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                triggerAdd()
            }
        })
        attachTilt(addCard)
        addWrap.appendChild(addCard)
        grid.appendChild(addWrap)
    }

    function renderSessions() {
        const root = $('sessions-list')
        root.replaceChildren()
        const isIdle = (state.status?.state || 'idle') === 'idle'

        const emails = new Set(state.accounts.map(a => a.email))
        for (const s of state.sessions) emails.add(s.email)

        if (!emails.size) {
            root.appendChild(el('div', 'glass-empty', t('sessions.empty')))
            return
        }

        const byEmail = new Map()
        for (const s of state.sessions) {
            const key = s.email.toLowerCase()
            if (!byEmail.has(key)) byEmail.set(key, {})
            byEmail.get(key)[s.platform] = s
        }

        for (const email of emails) {
            const card = el('article', 'session-card')
            const acc = state.accounts.find(a => a.email.toLowerCase() === email.toLowerCase())
            const rows = byEmail.get(email.toLowerCase()) || {}

            const head = el('div', 'poster-head')
            const titleBox = el('div')
            titleBox.appendChild(el('div', 'poster-email', acc ? `#${acc.index} · ${email}` : email))
            titleBox.appendChild(el('div', 'poster-meta', acc ? t('sessions.configuredInEnv') : t('sessions.onlyInDb')))
            head.appendChild(titleBox)

            const btnDelete = el('button', 'btn-danger-glass btn-sm', t('sessions.deleteSessions'))
            btnDelete.type = 'button'
            btnDelete.disabled = !isIdle || (!rows.desktop && !rows.mobile)
            btnDelete.addEventListener('click', () => deleteAccountSessions(email))
            head.appendChild(btnDelete)
            card.appendChild(head)

            for (const platform of ['desktop', 'mobile']) {
                const row = rows[platform]
                const tile = el('div', 'session-tile')
                const info = el('div')
                info.appendChild(
                    el('div', 'session-platform', platform === 'desktop' ? t('sessions.desktop') : t('sessions.mobile'))
                )
                info.appendChild(
                    el(
                        'div',
                        'session-meta',
                        row?.hasStorageState
                            ? `${t('sessions.cookiesCount', { count: row.cookieCount ?? '?' })} · ${t('sessions.saved', { date: formatDate(row.updatedAt) })}`
                            : t('sessions.notSaved')
                    )
                )
                tile.appendChild(info)

                const btns = el('div', 'toolbar-actions')
                const btnOpen = el('button', 'btn-solid btn-sm', t('sessions.openBrowser'))
                btnOpen.type = 'button'
                btnOpen.disabled = !row?.hasStorageState
                btnOpen.addEventListener('click', () => openSavedSession(email, platform))

                const btnManual = el('button', 'btn-glass btn-sm', t('sessions.manualLogin'))
                btnManual.type = 'button'
                btnManual.disabled = !isIdle || !acc
                btnManual.addEventListener('click', () => startManualLogin(email, platform))

                btns.append(btnOpen, btnManual)
                tile.appendChild(btns)
                card.appendChild(tile)
            }

            if (acc) {
                const footer = el('div', 'session-footer')
                const btnManualBoth = el(
                    'button',
                    'btn-glass btn-sm',
                    `${t('sessions.manualLogin')} (${t('sessions.desktop')} + ${t('sessions.mobile')})`
                )
                btnManualBoth.type = 'button'
                btnManualBoth.disabled = !isIdle
                btnManualBoth.addEventListener('click', () => startManualLogin(email, 'both'))

                const btnRegen = el('button', 'btn-glass btn-sm', t('sessions.regenerate'))
                btnRegen.type = 'button'
                btnRegen.disabled = !isIdle
                btnRegen.addEventListener('click', () => regenerateSessions({ accountIndex: acc.index }))

                footer.append(btnManualBoth, btnRegen)
                card.appendChild(footer)
            }

            root.appendChild(card)
        }
    }

    function levelMatches(entryLevel, filter) {
        const rank = { debug: 0, info: 1, warn: 2, error: 3 }
        if (filter === 'all') return true
        return (rank[entryLevel] ?? 1) >= (rank[filter] ?? 0)
    }

    function buildLogRow(entry) {
        const row = el('div', 'log-row')
        row.appendChild(el('span', 'log-time', formatTime(entry.ts || entry.receivedAt)))
        const lvl = (entry.level || 'info').toLowerCase()
        row.appendChild(el('span', `log-lvl log-lvl-${lvl}`, lvl))
        const tagParts = [entry.platform, entry.title].filter(Boolean)
        if (tagParts.length) {
            row.appendChild(el('span', 'log-tag', `[${tagParts.join(':')}]`))
        }
        const userPrefix = entry.user && entry.user !== 'MAIN' ? `(${entry.user}) ` : ''
        row.appendChild(el('span', 'log-msg', `${userPrefix}${entry.message ?? entry.raw ?? ''}`))
        return row
    }

    function renderLogs() {
        const full = $('full-log-list')
        const query = state.logSearch.trim().toLowerCase()

        const filtered = state.logs.filter(entry => {
            if (!levelMatches((entry.level || 'info').toLowerCase(), state.logLevel)) return false
            if (!query) return true
            const hay = `${entry.user || ''} ${entry.platform || ''} ${entry.title || ''} ${entry.message || ''} ${
                entry.raw || ''
            }`.toLowerCase()
            return hay.includes(query)
        })

        full.replaceChildren(...filtered.map(buildLogRow))
        if ($('log-autoscroll').checked) {
            full.scrollTop = full.scrollHeight
        }

        const errBadge = $('tab-errors-badge')
        if (state.errorCount > 0) {
            errBadge.textContent = String(state.errorCount)
            errBadge.classList.remove('hidden')
        } else {
            errBadge.classList.add('hidden')
        }

        renderDock()
    }

    function pushLog(entry) {
        if (!entry) return
        if (entry.id != null && state.logs.some(existing => existing.id === entry.id)) return
        state.logs.push(entry)
        if (state.logs.length > MAX_CLIENT_LOGS) {
            state.logs.splice(0, state.logs.length - MAX_CLIENT_LOGS)
        }
        if ((entry.level || '').toLowerCase() === 'error') {
            state.errorCount++
        }
    }

    function populateConfigForm() {
        const cfg = state.config
        if (!cfg) return
        $('cfg-rewardsMode').value = cfg.rewardsMode || 'browser'
        $('cfg-clusters').value = String(cfg.clusters ?? 1)
        $('cfg-globalTimeout').value = String(cfg.globalTimeout ?? '30sec')
        $('cfg-headless').checked = Boolean(cfg.headless)
        $('cfg-ensureStreakProtection').checked = Boolean(cfg.ensureStreakProtection)
        $('cfg-autoClaimPunchcardRewards').checked = Boolean(cfg.autoClaimPunchcardRewards)
        $('cfg-skipNonPointTasks').checked = Boolean(cfg.skipNonPointTasks)
        $('cfg-continueOnBotWarning').checked = Boolean(cfg.continueOnBotWarning)
        $('cfg-debugLogs').checked = Boolean(cfg.debugLogs)
        $('cfg-errorDiagnostics').checked = Boolean(cfg.errorDiagnostics)

        $('cfg-accountDelay-min').value = String(cfg.accountDelay?.min ?? '1min')
        $('cfg-accountDelay-max').value = String(cfg.accountDelay?.max ?? '3min')
        $('cfg-taskDelay-min').value = String(cfg.taskDelay?.min ?? '15sec')
        $('cfg-taskDelay-max').value = String(cfg.taskDelay?.max ?? '30sec')
        $('cfg-searchDelay-min').value = String(cfg.searchSettings?.searchDelay?.min ?? '30sec')
        $('cfg-searchDelay-max').value = String(cfg.searchSettings?.searchDelay?.max ?? '1min')
        $('cfg-readDelay-min').value = String(cfg.searchSettings?.readDelay?.min ?? '30sec')
        $('cfg-readDelay-max').value = String(cfg.searchSettings?.readDelay?.max ?? '1min')

        const w = cfg.workers || {}
        $('cfg-w-doDailySet').checked = Boolean(w.doDailySet)
        $('cfg-w-doMorePromotions').checked = Boolean(w.doMorePromotions)
        $('cfg-w-doClaimBonusPoints').checked = Boolean(w.doClaimBonusPoints)
        $('cfg-w-doPunchCards').checked = Boolean(w.doPunchCards)
        $('cfg-w-doAppPromotions').checked = Boolean(w.doAppPromotions)
        $('cfg-w-doDailyCheckIn').checked = Boolean(w.doDailyCheckIn)
        $('cfg-w-doReadToEarn').checked = Boolean(w.doReadToEarn)
        $('cfg-w-doDesktopSearch').checked = Boolean(w.doDesktopSearch)
        $('cfg-w-doMobileSearch').checked = Boolean(w.doMobileSearch)
        $('cfg-w-doBonusSearches').checked = Boolean(w.doBonusSearches)
        $('cfg-w-doActivateSearchPerk').checked = Boolean(w.doActivateSearchPerk)
        $('cfg-w-doVisualSearch').checked = Boolean(w.doVisualSearch)

        $('cfg-a-urlReward').checked = Boolean(cfg.activities?.urlReward)
        $('cfg-a-searchOnBing').checked = Boolean(cfg.activities?.searchOnBing)

        const s = cfg.searchSettings || {}
        $('cfg-maxSearchOnBingAttempts').value = String(s.maxSearchOnBingAttempts ?? 3)
        $('cfg-maxBonusSearches').value = String(s.maxBonusSearches ?? 110)
        $('cfg-s-parallelSearching').checked = Boolean(s.parallelSearching)
        $('cfg-s-clusterSearch').checked = Boolean(s.clusterSearch)
        $('cfg-s-useAccountLocale').checked = Boolean(s.useAccountLocale)
        $('cfg-s-scrollRandomResults').checked = Boolean(s.scrollRandomResults)
        $('cfg-s-clickRandomResults').checked = Boolean(s.clickRandomResults)
        $('cfg-s-runOnZeroPoints').checked = Boolean(s.runOnZeroPoints)

        const e = cfg.experimental || {}
        $('cfg-e-blockMedia').checked = Boolean(e.blockMedia)
        $('cfg-e-edgeBrowsing').checked = Boolean(e.edgeBrowsing)
        $('cfg-e-browserSearchApiReport').checked = Boolean(e.browserSearchApiReport)

        // Webhooks (preserve redacted secrets safely)
        const wh = cfg.webhook || {}
        const setSecretInput = (id, rawValue, defaultPlaceholder) => {
            const input = $(id)
            if (!input) return
            const isRedacted = rawValue === '***REDACTED***'
            input.dataset.redacted = isRedacted ? '1' : '0'
            input.value = isRedacted ? '' : rawValue || ''
            input.placeholder = isRedacted ? t('settings.secretKeptPlaceholder') : defaultPlaceholder
        }
        $('cfg-wh-discord-enabled').checked = Boolean(wh.discord?.enabled)
        setSecretInput('cfg-wh-discord-url', wh.discord?.url, 'https://discord.com/api/webhooks/...')

        $('cfg-wh-telegram-enabled').checked = Boolean(wh.telegram?.enabled)
        setSecretInput('cfg-wh-telegram-token', wh.telegram?.botToken, '123456:ABC-DEF...')
        setSecretInput(
            'cfg-wh-telegram-chatId',
            wh.telegram?.chatId !== undefined && wh.telegram?.chatId !== null ? String(wh.telegram.chatId) : '',
            '-1001234567890'
        )

        $('cfg-wh-ntfy-enabled').checked = Boolean(wh.ntfy?.enabled)
        setSecretInput('cfg-wh-ntfy-url', wh.ntfy?.url, 'https://ntfy.sh')
        $('cfg-wh-ntfy-topic').value = wh.ntfy?.topic || ''
        setSecretInput('cfg-wh-ntfy-token', wh.ntfy?.token, 'tk_...')

        $('config-readonly-banner').classList.toggle('hidden', state.configWritable)
        $('btn-config-save').disabled = !state.configWritable
        $('btn-config-sync').disabled = !state.configWritable
        document.querySelectorAll('[data-webhook-test]').forEach(btn => {
            btn.disabled = !state.configWritable
        })
    }

    function readSecretInputValue(id) {
        const input = $(id)
        if (!input) return ''
        const val = input.value.trim()
        if (!val && input.dataset.redacted === '1') return '***REDACTED***'
        return val
    }

    function readConfigPatchFromForm() {
        return {
            rewardsMode: $('cfg-rewardsMode').value,
            clusters: Math.max(1, parseInt($('cfg-clusters').value, 10) || 1),
            globalTimeout: $('cfg-globalTimeout').value.trim() || '30sec',
            headless: $('cfg-headless').checked,
            ensureStreakProtection: $('cfg-ensureStreakProtection').checked,
            autoClaimPunchcardRewards: $('cfg-autoClaimPunchcardRewards').checked,
            skipNonPointTasks: $('cfg-skipNonPointTasks').checked,
            continueOnBotWarning: $('cfg-continueOnBotWarning').checked,
            debugLogs: $('cfg-debugLogs').checked,
            errorDiagnostics: $('cfg-errorDiagnostics').checked,
            accountDelay: {
                min: $('cfg-accountDelay-min').value.trim() || '1min',
                max: $('cfg-accountDelay-max').value.trim() || '3min'
            },
            taskDelay: {
                min: $('cfg-taskDelay-min').value.trim() || '15sec',
                max: $('cfg-taskDelay-max').value.trim() || '30sec'
            },
            workers: {
                doDailySet: $('cfg-w-doDailySet').checked,
                doMorePromotions: $('cfg-w-doMorePromotions').checked,
                doClaimBonusPoints: $('cfg-w-doClaimBonusPoints').checked,
                doPunchCards: $('cfg-w-doPunchCards').checked,
                doAppPromotions: $('cfg-w-doAppPromotions').checked,
                doDailyCheckIn: $('cfg-w-doDailyCheckIn').checked,
                doReadToEarn: $('cfg-w-doReadToEarn').checked,
                doDesktopSearch: $('cfg-w-doDesktopSearch').checked,
                doMobileSearch: $('cfg-w-doMobileSearch').checked,
                doBonusSearches: $('cfg-w-doBonusSearches').checked,
                doActivateSearchPerk: $('cfg-w-doActivateSearchPerk').checked,
                doVisualSearch: $('cfg-w-doVisualSearch').checked
            },
            activities: {
                urlReward: $('cfg-a-urlReward').checked,
                searchOnBing: $('cfg-a-searchOnBing').checked
            },
            searchSettings: {
                maxSearchOnBingAttempts: Math.max(1, parseInt($('cfg-maxSearchOnBingAttempts').value, 10) || 3),
                maxBonusSearches: Math.max(0, parseInt($('cfg-maxBonusSearches').value, 10) || 0),
                parallelSearching: $('cfg-s-parallelSearching').checked,
                clusterSearch: $('cfg-s-clusterSearch').checked,
                useAccountLocale: $('cfg-s-useAccountLocale').checked,
                scrollRandomResults: $('cfg-s-scrollRandomResults').checked,
                clickRandomResults: $('cfg-s-clickRandomResults').checked,
                runOnZeroPoints: $('cfg-s-runOnZeroPoints').checked,
                searchDelay: {
                    min: $('cfg-searchDelay-min').value.trim() || '30sec',
                    max: $('cfg-searchDelay-max').value.trim() || '1min'
                },
                readDelay: {
                    min: $('cfg-readDelay-min').value.trim() || '30sec',
                    max: $('cfg-readDelay-max').value.trim() || '1min'
                }
            },
            experimental: {
                blockMedia: $('cfg-e-blockMedia').checked,
                edgeBrowsing: $('cfg-e-edgeBrowsing').checked,
                browserSearchApiReport: $('cfg-e-browserSearchApiReport').checked
            },
            webhook: {
                discord: {
                    enabled: $('cfg-wh-discord-enabled').checked,
                    url: readSecretInputValue('cfg-wh-discord-url')
                },
                telegram: {
                    enabled: $('cfg-wh-telegram-enabled').checked,
                    botToken: readSecretInputValue('cfg-wh-telegram-token'),
                    chatId: readSecretInputValue('cfg-wh-telegram-chatId')
                },
                ntfy: {
                    enabled: $('cfg-wh-ntfy-enabled').checked,
                    url: readSecretInputValue('cfg-wh-ntfy-url'),
                    topic: $('cfg-wh-ntfy-topic').value.trim(),
                    token: readSecretInputValue('cfg-wh-ntfy-token')
                }
            }
        }
    }

    function syncAnalyticsAccountOptions() {
        const select = $('analytics-account-filter')
        if (!select) return
        const emails = new Set(state.accounts.map(a => a.email))
        for (const run of state.history) {
            for (const a of run.accounts || []) {
                if (a.email) emails.add(a.email)
            }
        }
        const current = state.analyticsAccount
        select.replaceChildren()
        const optAll = document.createElement('option')
        optAll.value = 'all'
        optAll.textContent = t('history.allAccounts')
        select.appendChild(optAll)
        for (const email of emails) {
            const opt = document.createElement('option')
            opt.value = email
            opt.textContent = email
            select.appendChild(opt)
        }
        if (current === 'all' || [...emails].includes(current)) {
            select.value = current
        } else {
            state.analyticsAccount = 'all'
            select.value = 'all'
        }
    }

    function renderAnalytics() {
        const svg = $('analytics-chart')
        if (!svg) return
        syncAnalyticsAccountOptions()

        const series = buildDailyPointsSeries(state.analyticsDays, state.analyticsAccount)
        const total = series.reduce((sum, d) => sum + d.points, 0)
        const activeDays = series.filter(d => d.points > 0)
        const avg = activeDays.length ? Math.round(total / activeDays.length) : 0
        const best = series.reduce((top, d) => (d.points > (top?.points ?? -1) ? d : top), null)

        $('kpi-period-total').textContent = `+${formatNumber(total)} pts`
        $('kpi-period-avg').textContent = t('detail.ptsPerDay', { points: formatNumber(avg) })
        $('kpi-period-best').textContent =
            best && best.points > 0 ? `+${formatNumber(best.points)} (${best.shortLabel})` : '—'

        const W = 860
        const H = 220
        const padL = 44
        const padR = 16
        const padT = 18
        const padB = 30
        const plotW = W - padL - padR
        const plotH = H - padT - padB
        const maxVal = Math.max(100, ...series.map(d => d.points))
        const niceMax = Math.ceil(maxVal / 50) * 50

        const NS = 'http://www.w3.org/2000/svg'
        const svgEl = (tag, attrs = {}) => {
            const node = document.createElementNS(NS, tag)
            for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v))
            return node
        }

        svg.replaceChildren()

        const defs = svgEl('defs')
        const barGrad = svgEl('linearGradient', { id: 'analyticsBarGrad', x1: '0', y1: '0', x2: '0', y2: '1' })
        barGrad.append(
            svgEl('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': '0.92' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#34d399', 'stop-opacity': '0.28' })
        )
        const areaGrad = svgEl('linearGradient', { id: 'analyticsAreaGrad', x1: '0', y1: '0', x2: '0', y2: '1' })
        areaGrad.append(
            svgEl('stop', { offset: '0%', 'stop-color': '#38bdf8', 'stop-opacity': '0.28' }),
            svgEl('stop', { offset: '100%', 'stop-color': '#38bdf8', 'stop-opacity': '0.01' })
        )
        defs.append(barGrad, areaGrad)
        svg.appendChild(defs)

        // Horizontal grid lines & Y labels
        for (const frac of [0, 0.5, 1]) {
            const y = padT + plotH * (1 - frac)
            svg.appendChild(svgEl('line', { class: 'chart-grid-line', x1: padL, x2: W - padR, y1: y, y2: y }))
            const lbl = svgEl('text', {
                class: 'chart-axis-label',
                x: padL - 8,
                y: y + 4,
                'text-anchor': 'end'
            })
            lbl.textContent = formatNumber(Math.round(niceMax * frac))
            svg.appendChild(lbl)
        }

        const step = plotW / Math.max(1, series.length)
        const barW = Math.max(6, Math.min(34, step * 0.52))
        const pointsCoords = series.map((item, idx) => {
            const cx = padL + step * idx + step / 2
            const barH = (item.points / niceMax) * plotH
            const cy = padT + plotH - barH
            return { ...item, cx, cy, barH }
        })

        // Area + luminous line behind/over bars when > 7 days
        if (pointsCoords.length > 1) {
            const lineD = pointsCoords
                .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.cx.toFixed(1)} ${p.cy.toFixed(1)}`)
                .join(' ')
            const areaD = `${lineD} L ${pointsCoords[pointsCoords.length - 1].cx.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pointsCoords[0].cx.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
            svg.appendChild(svgEl('path', { d: areaD, fill: 'url(#analyticsAreaGrad)' }))
            if (state.analyticsDays > 7) {
                svg.appendChild(svgEl('path', { class: 'chart-line', d: lineD }))
            }
        }

        const tooltip = $('analytics-tooltip')
        const showTip = p => {
            if (!tooltip) return
            tooltip.textContent = `${p.fullLabel} · +${formatNumber(p.points)} pts`
            tooltip.style.left = `${(p.cx / W) * 100}%`
            tooltip.style.top = `${(p.cy / H) * 100}%`
            tooltip.classList.remove('hidden')
        }
        const hideTip = () => tooltip?.classList.add('hidden')

        const labelStride = series.length <= 7 ? 1 : series.length <= 14 ? 2 : 5
        pointsCoords.forEach((p, idx) => {
            if (p.points > 0) {
                const rect = svgEl('rect', {
                    class: 'chart-bar',
                    x: (p.cx - barW / 2).toFixed(1),
                    y: p.cy.toFixed(1),
                    width: barW.toFixed(1),
                    height: Math.max(3, p.barH).toFixed(1)
                })
                rect.addEventListener('mouseenter', () => showTip(p))
                rect.addEventListener('mouseleave', hideTip)
                svg.appendChild(rect)
            }

            const dot = svgEl('circle', {
                class: 'chart-dot',
                cx: p.cx.toFixed(1),
                cy: p.cy.toFixed(1),
                r: p.points > 0 ? '3.5' : '2'
            })
            dot.addEventListener('mouseenter', () => showTip(p))
            dot.addEventListener('mouseleave', hideTip)
            svg.appendChild(dot)

            if (idx % labelStride === 0 || idx === pointsCoords.length - 1) {
                const xl = svgEl('text', {
                    class: 'chart-axis-label',
                    x: p.cx.toFixed(1),
                    y: H - 8,
                    'text-anchor': 'middle'
                })
                xl.textContent = p.shortLabel
                svg.appendChild(xl)
            }
        })
    }

    function openAccountDetailModal(email) {
        const acc = state.accounts.find(a => a.email.toLowerCase() === email.toLowerCase())
        if (!acc) return
        state.detailAccountEmail = acc.email
        const live = state.points?.running
            ? (state.points.accounts || []).find(a => a.email.toLowerCase() === acc.email.toLowerCase())
            : null
        const sess = {}
        for (const s of state.sessions) {
            if (s.email.toLowerCase() === acc.email.toLowerCase()) sess[s.platform] = s
        }

        const health = evaluateAccountHealth(acc, live, sess)
        const balance = live?.balance ?? acc.currentBalance ?? null
        const hasToday = acc.ranToday || typeof acc.collectedToday === 'number'
        const collected = hasToday ? (acc.collectedToday ?? 0) : (live?.collected ?? acc.lastCollected ?? null)
        const avg = computeAccountDailyAvg(acc.email)
        const goal = getGoalConfig()

        $('detail-account-slot').textContent = `#${acc.index}`
        $('detail-account-health').className = `health-pill health-${health.kind}`
        $('detail-account-health').textContent = health.label
        $('detail-account-email').textContent = acc.email
        const meta = [
            acc.geoLocale && acc.geoLocale !== 'auto' ? acc.geoLocale : t('accounts.autoRegionLong'),
            acc.langCode || 'pt-BR',
            acc.level ? t('accounts.level', { level: acc.level }) : null,
            acc.lastRunAt ? t('detail.lastRunAt', { date: formatDate(acc.lastRunAt) }) : t('detail.neverRun'),
            acc.lastBalanceCheckAt ? t('detail.lastBalanceAt', { date: formatDate(acc.lastBalanceCheckAt) }) : null
        ].filter(Boolean)
        $('detail-account-sub').textContent = meta.join(' · ')

        $('detail-balance').textContent = balance !== null ? `${formatNumber(balance)} pts` : '—'
        const collectedLabelEl = $('detail-collected-label')
        if (collectedLabelEl) {
            collectedLabelEl.textContent = hasToday ? t('detail.earnedToday') : t('detail.lastCollection')
        }
        $('detail-collected').textContent = collected !== null ? `+${formatNumber(collected)} pts` : '—'
        $('detail-collected').title =
            (acc.manualToday ?? 0) > 0 ? t('accounts.manualGainTooltip', { manual: formatNumber(acc.manualToday) }) : ''
        $('detail-avg').textContent = avg !== null ? t('detail.ptsPerDay', { points: formatNumber(avg) }) : '—'

        // Goal box
        const goalBox = $('detail-goal-box')
        goalBox.replaceChildren()
        goalBox.appendChild(el('h3', '', t('detail.goalSection', { name: goal.name })))
        if (balance !== null) {
            const pct = Math.min(100, Math.round((balance / goal.targetPoints) * 100))
            const rem = Math.max(0, goal.targetPoints - balance)
            const etaText =
                rem === 0
                    ? t('detail.goalReached')
                    : avg
                      ? t('detail.goalMissingWithEta', { points: formatNumber(rem), days: Math.ceil(rem / avg) })
                      : t('detail.goalMissing', { points: formatNumber(rem) })
            goalBox.appendChild(
                buildMeterRow(
                    `${formatNumber(balance)} / ${formatNumber(goal.targetPoints)} pts`,
                    etaText,
                    pct,
                    rem === 0 ? '#34d399' : '#38bdf8'
                )
            )
        } else {
            goalBox.appendChild(el('div', 'poster-meta', t('detail.goalNoBalance')))
        }

        // Breakdown by source (today accumulated when available, including manual gains)
        const sourcesBox = $('detail-sources-box')
        sourcesBox.replaceChildren()
        const useTodaySources = Boolean(hasToday && acc.todayPointsBySource)
        sourcesBox.appendChild(
            el('h3', '', useTodaySources ? t('detail.sourcesSectionToday') : t('detail.sourcesSection'))
        )
        const bySource = useTodaySources ? acc.todayPointsBySource : live?.bySource || acc.lastPointsBySource
        const entries = bySource
            ? Object.entries(bySource).filter(([, value]) => typeof value === 'number' && value > 0)
            : []
        if (entries.length) {
            const maxSource = Math.max(1, ...entries.map(([, v]) => v))
            const list = el('div', 'source-bar-list')
            const colors = ['#38bdf8', '#34d399', '#a78bfa', '#fbbf24', '#f472b6', '#60a5fa']
            entries
                .sort((a, b) => b[1] - a[1])
                .forEach(([key, val], idx) => {
                    list.appendChild(
                        buildMeterRow(
                            sourceLabel(key),
                            `+${formatNumber(val)} pts`,
                            Math.round((val / maxSource) * 100),
                            colors[idx % colors.length]
                        )
                    )
                })
            sourcesBox.appendChild(list)
        } else {
            sourcesBox.appendChild(el('div', 'poster-meta', t('detail.sourcesEmpty')))
        }

        // Streaks
        const streaksBox = $('detail-streaks-box')
        const streaks = live?.streaks?.length ? live.streaks : acc.streaks || []
        streaksBox.replaceChildren()
        if (streaks.length) {
            streaksBox.classList.remove('hidden')
            streaksBox.appendChild(el('h3', '', t('detail.streaksSection')))
            const list = el('div', 'detail-streak-list')
            for (const s of streaks) {
                const label = `${s.label || s.partner || 'Streak'}: ${s.completedDays ?? 0}/${s.totalDays ?? '?'}${s.completedToday ? ' ✓' : ''}`
                list.appendChild(el('span', `health-pill ${s.completedToday ? 'health-ok' : 'health-warn'}`, label))
            }
            streaksBox.appendChild(list)
        } else {
            streaksBox.classList.add('hidden')
        }

        // Humanized Notices & Raw Diagnostic Drawer
        const noticesBox = $('detail-notices-box')
        if (noticesBox) {
            noticesBox.replaceChildren()
            const notices = health.notices
            if (notices?.items?.length) {
                noticesBox.classList.remove('hidden')
                noticesBox.appendChild(el('h3', '', t('detail.noticesSection')))
                const list = el('div', 'detail-notice-list')
                for (const item of notices.items) {
                    const card = el('div', `detail-notice-item severity-${item.severity}`)
                    card.appendChild(el('div', 'detail-notice-title', item.title))
                    card.appendChild(el('div', 'detail-notice-desc', item.detail))
                    list.appendChild(card)
                }
                noticesBox.appendChild(list)
                if (notices.rawText) {
                    const drawer = el('details', 'detail-raw-drawer')
                    drawer.appendChild(el('summary', '', t('notices.technicalDetails')))
                    drawer.appendChild(el('pre', '', notices.rawText))
                    noticesBox.appendChild(drawer)
                }
            } else {
                noticesBox.classList.add('hidden')
            }
        }

        const isIdle = (state.status?.state || 'idle') === 'idle'
        const hasSession = Boolean(sess.desktop?.hasStorageState || sess.mobile?.hasStorageState)
        $('btn-detail-run').disabled = !isIdle
        if ($('btn-detail-balance')) $('btn-detail-balance').disabled = !isIdle
        $('btn-detail-login').disabled = !isIdle
        $('btn-detail-redeem').disabled = !hasSession

        $('account-detail-modal').classList.remove('hidden')
    }

    function closeAccountDetailModal() {
        state.detailAccountEmail = null
        $('account-detail-modal')?.classList.add('hidden')
    }

    function renderHistory() {
        const root = $('history-list')
        root.replaceChildren()
        if (!state.history.length) {
            root.appendChild(el('div', 'glass-empty', t('history.empty')))
        } else {
            for (const run of state.history) {
                const card = el('article', 'history-card')
                const head = el('div', 'history-head')
                const op =
                    run.operation === 'session-regeneration'
                        ? t('history.opSessions')
                        : run.operation === 'balance-check'
                          ? t('history.opBalance')
                          : t('history.opRewards')
                head.appendChild(el('strong', '', `${op} · ${formatDate(run.startedAt)}`))

                const right = el('div', 'toolbar-actions')
                if (run.operation === 'balance-check') {
                    if (typeof run.collected === 'number' && run.collected > 0) {
                        right.appendChild(
                            el('span', 'status-chip chip-ok tabular', `+${formatNumber(run.collected)} pts`)
                        )
                    } else {
                        right.appendChild(el('span', 'status-chip chip-muted', t('history.balanceUpdated')))
                    }
                } else if (typeof run.collected === 'number') {
                    right.appendChild(el('span', 'status-chip chip-ok tabular', `+${formatNumber(run.collected)} pts`))
                }
                right.appendChild(
                    el('span', `status-chip ${statusChipClass(run.status)}`, translateOutcome(run.status))
                )
                head.appendChild(right)
                card.appendChild(head)

                if (run.accounts?.length) {
                    const list = el('div', 'history-rows')
                    for (const acc of run.accounts) {
                        const row = el('div', 'history-acc')
                        row.appendChild(el('span', '', acc.email))
                        const details = [
                            typeof acc.collected === 'number' &&
                            (run.operation !== 'balance-check' || acc.collected > 0)
                                ? `+${formatNumber(acc.collected)} pts`
                                : null,
                            typeof acc.redeemedPoints === 'number' && acc.redeemedPoints > 0
                                ? t('history.redeemedShort', { points: formatNumber(acc.redeemedPoints) })
                                : null,
                            typeof acc.currentBalance === 'number'
                                ? t('history.balanceShort', { balance: formatNumber(acc.currentBalance) })
                                : null,
                            acc.durationSeconds ? `${Math.round(acc.durationSeconds)}s` : null,
                            translateOutcome(acc.status)
                        ]
                            .filter(Boolean)
                            .join(' · ')
                        row.appendChild(el('span', 'poster-meta tabular', details))
                        list.appendChild(row)
                    }
                    card.appendChild(list)
                }
                root.appendChild(card)
            }
        }

        const diagRoot = $('diagnostics-list')
        diagRoot.replaceChildren()
        if (!state.diagnostics.length) {
            diagRoot.appendChild(el('div', 'glass-empty', t('history.diagEmpty')))
        } else {
            for (const entry of state.diagnostics) {
                const card = el('article', 'diag-card')
                const head = el('div', 'history-head')
                head.appendChild(el('strong', '', entry.name))
                head.appendChild(el('span', 'poster-meta', formatDate(entry.createdAt)))
                card.appendChild(head)
                if (entry.error) {
                    card.appendChild(el('div', 'diag-error', entry.error))
                }
                const links = el('div', 'toolbar-actions')
                const addLink = (file, label) => {
                    const a = document.createElement('a')
                    a.className = 'btn-glass btn-sm'
                    a.href = `/diagnostics/${encodeURIComponent(entry.name)}/${encodeURIComponent(file)}`
                    a.target = '_blank'
                    a.rel = 'noopener'
                    a.textContent = label
                    links.appendChild(a)
                }
                if (entry.hasScreenshot) addLink('screenshot.png', t('history.viewScreenshot'))
                if (entry.hasError) addLink('error.txt', t('history.viewError'))
                if (entry.hasHtml) addLink('dump.html', t('history.downloadHtml'))
                card.appendChild(links)
                diagRoot.appendChild(card)
            }
        }
    }

    async function refreshData() {
        try {
            const [healthRes, statusRes, pointsRes, accountsRes, sessionsRes, historyRes, diagRes] = await Promise.all([
                api('/health'),
                api('/status'),
                api('/points'),
                api('/accounts'),
                api('/sessions'),
                api('/history?limit=100'),
                api('/diagnostics')
            ])

            state.authRequired = Boolean(healthRes.data?.authRequired)
            $('btn-token-modal').classList.toggle('hidden', !state.authRequired || Boolean(desktop))
            $('version-badge').textContent = `v${healthRes.data?.version || '5.3'}`
            $('uptime-label').textContent = formatUptime(healthRes.data?.uptimeSec)

            state.status = statusRes.data
            state.points = pointsRes.data
            state.accounts = accountsRes.data?.accounts || []
            state.accountsWritable = accountsRes.data?.writable === true
            state.sessions = sessionsRes.data?.sessions || []
            state.history = historyRes.data?.runs || []
            state.diagnostics = diagRes.data?.entries || []

            renderHeroAndStatus()
            renderAccounts()
            renderSessions()
            renderAnalytics()
            renderHistory()
            if (state.detailAccountEmail) {
                openAccountDetailModal(state.detailAccountEmail)
            }
        } catch (err) {
            if (!err?.isAuthError) {
                toast(t('toasts.refreshError', { message: err.message }), 'err')
            }
        }
    }

    async function loadConfig() {
        try {
            const { data, etag } = await api('/config')
            state.config = data.config
            state.configRevision = etag || data.revision || null
            state.configWritable = data.writable === true
            populateConfigForm()
            renderHeroAndStatus()
        } catch (err) {
            if (!err?.isAuthError) {
                toast(t('toasts.configLoadError', { message: err.message }), 'err')
            }
        }
    }

    function connectEvents() {
        if (state.eventSource) {
            state.eventSource.close()
            state.eventSource = null
        }
        if (state.reconnectTimer) {
            clearTimeout(state.reconnectTimer)
            state.reconnectTimer = null
        }

        const qs = new URLSearchParams({ replay: '180' })
        if (state.token) qs.set('token', state.token)
        const es = new EventSource(`/events?${qs.toString()}`)
        state.eventSource = es

        es.addEventListener('open', () => {
            state.sseStatus = 'live'
            renderSseBadge()
        })

        es.addEventListener('hello', event => {
            try {
                const payload = JSON.parse(event.data)
                if (payload.status) {
                    state.status = payload.status
                    renderHeroAndStatus()
                }
            } catch {
                // Ignore malformed event
            }
        })

        es.addEventListener('status', event => {
            try {
                const payload = JSON.parse(event.data)
                if (payload.status) {
                    state.status = payload.status
                    renderHeroAndStatus()
                }
                scheduleLightRefresh()
            } catch {
                // Ignore
            }
        })

        es.addEventListener('log', event => {
            try {
                const entry = JSON.parse(event.data)
                pushLog(entry)
                renderLogs()
            } catch {
                // Ignore
            }
        })

        es.addEventListener('exit', event => {
            try {
                const payload = JSON.parse(event.data || '{}')
                if (payload?.operation === 'balance-check' && payload.status !== 'cancelled') {
                    const gained = Number(payload.collected ?? 0)
                    if (gained > 0) {
                        toast(t('toasts.balanceCheckGain', { points: formatNumber(gained) }), 'ok')
                    } else if (payload.status === 'completed') {
                        toast(t('toasts.balanceCheckNoChange'), 'ok')
                    }
                }
            } catch {
                // Ignore malformed exit payload
            }
            refreshData()
        })

        es.onerror = () => {
            state.sseStatus = 'reconnecting'
            renderSseBadge()
            es.close()
            if (state.eventSource === es) state.eventSource = null
            state.reconnectTimer = setTimeout(connectEvents, 3000)
        }
    }

    function scheduleLightRefresh() {
        if (state.refreshTimer) return
        state.refreshTimer = setTimeout(() => {
            state.refreshTimer = null
            refreshData()
        }, 700)
    }

    async function startRun(body = {}) {
        try {
            await api('/start', { method: 'POST', body })
            toast(
                body.accountIndex ? t('toasts.runStartedAccount', { index: body.accountIndex }) : t('toasts.runStarted')
            )
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function checkBalance(body = {}) {
        try {
            await api('/balance/check', { method: 'POST', body })
            toast(
                body.accountIndex
                    ? t('toasts.balanceCheckStartedAccount', { index: body.accountIndex })
                    : t('toasts.balanceCheckStarted')
            )
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function restartRun() {
        try {
            await api('/restart', { method: 'POST', body: {} })
            toast(t('toasts.runRestarted'))
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function stopRun() {
        try {
            await api('/stop', { method: 'POST', body: { force: false } })
            toast(t('toasts.runStopped'))
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function openSavedSession(email, platform) {
        try {
            await api('/sessions/open', { method: 'POST', body: { email, platform } })
            toast(t('toasts.openingBrowser', { platform, email }))
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function startManualLogin(email, platform) {
        try {
            const fresh = $('session-fresh-toggle').checked
            await api('/sessions/manual-login', { method: 'POST', body: { email, platform, fresh } })
            toast(t('toasts.manualLoginOpened', { platform, email }))
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function regenerateSessions(body = {}) {
        try {
            const fresh = $('session-fresh-toggle').checked
            await api('/sessions/regenerate', { method: 'POST', body: { platform: 'both', fresh, ...body } })
            toast(t('toasts.regenStarted'))
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function deleteAccountSessions(email) {
        if (!window.confirm(t('sessions.deleteConfirm', { email }))) return
        try {
            await api(`/sessions/${encodeURIComponent(email)}`, { method: 'DELETE' })
            toast(t('toasts.sessionsDeleted', { email }))
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function killBrowsers() {
        try {
            const { data } = await api('/sessions/kill-browsers', { method: 'POST', body: {} })
            toast(data?.output || t('toasts.browsersKilled'))
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function saveConfig() {
        try {
            const patch = readConfigPatchFromForm()
            const headers = state.configRevision ? { 'If-Match': state.configRevision } : {}
            const { data, etag } = await api('/config', { method: 'PATCH', headers, body: patch })
            state.config = data.config
            state.configRevision = etag || data.revision || null
            populateConfigForm()
            renderHeroAndStatus()
            const warnCount = data.warnings?.length || 0
            toast(warnCount ? t('toasts.configSavedWarnings', { count: warnCount }) : t('toasts.configSaved'))
        } catch (err) {
            toast(t('toasts.configSaveError', { message: err.message }), 'err')
        }
    }

    async function syncConfig() {
        try {
            const headers = state.configRevision ? { 'If-Match': state.configRevision } : {}
            const { data } = await api('/config/sync', { method: 'POST', headers, body: {} })
            toast(
                data.patched ? t('toasts.configSynced', { count: data.addedKeys.length }) : t('toasts.configUpToDate')
            )
            await loadConfig()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    function openAccountModal(account = null) {
        state.editingAccountIndex = account ? account.index : null
        const isEdit = Boolean(account)
        $('account-modal-title').textContent = isEdit
            ? t('modals.accountEditTitle', { index: account.index })
            : t('modals.accountAddTitle')
        $('btn-account-submit').textContent = isEdit ? t('modals.saveChangesBtn') : t('modals.addAccountBtn')

        $('acc-email').value = account?.email || ''
        $('acc-password').value = ''
        $('acc-password').placeholder =
            isEdit && account.hasPassword ? t('modals.passwordKeepPlaceholder') : t('modals.passwordNewPlaceholder')
        $('acc-password-hint').textContent = ''
        $('acc-clear-password').checked = false
        $('acc-clear-password-wrap').classList.toggle('hidden', !(isEdit && account.hasPassword))

        $('acc-totp').value = ''
        $('acc-totp').placeholder =
            isEdit && account.hasTotp ? t('modals.passwordKeepPlaceholder') : t('modals.totpHint')
        $('acc-totp-hint').textContent = t('modals.totpHint')
        $('acc-clear-totp').checked = false
        $('acc-clear-totp-wrap').classList.toggle('hidden', !(isEdit && account.hasTotp))

        $('acc-recovery').value = account?.recoveryEmail || ''
        $('acc-geo').value = account?.geoLocale || 'auto'
        $('acc-lang').value = account?.langCode || (i18n ? i18n.getLocale() : 'pt-BR')
        $('acc-fp-desktop').checked = account?.saveFingerprint?.desktop ?? true
        $('acc-fp-mobile').checked = account?.saveFingerprint?.mobile ?? true

        const proxy = account?.proxy || null
        $('acc-proxy-url').value = proxy?.url || ''
        $('acc-proxy-port').value = proxy?.port ? String(proxy.port) : ''
        $('acc-proxy-user').value = proxy?.username || ''
        $('acc-proxy-pass').value = ''
        $('acc-proxy-pass').placeholder = proxy?.hasCredentials
            ? t('modals.passwordKeepPlaceholder')
            : t('modals.proxyPassPlaceholder')
        $('acc-clear-proxy-pass').checked = false
        $('acc-clear-proxy-pass-wrap').classList.toggle('hidden', !(isEdit && proxy?.hasCredentials))
        $('acc-proxy-http').checked = Boolean(proxy?.proxyHttp)
        $('acc-proxy-details').open = Boolean(proxy?.url)

        $('account-modal').classList.remove('hidden')
        $('acc-email').focus()
    }

    function closeAccountModal() {
        state.editingAccountIndex = null
        $('account-modal').classList.add('hidden')
    }

    async function submitAccountForm(event) {
        event.preventDefault()
        const isEdit = state.editingAccountIndex !== null
        const payload = {
            email: $('acc-email').value.trim(),
            recoveryEmail: $('acc-recovery').value.trim(),
            geoLocale: $('acc-geo').value.trim() || 'auto',
            langCode: $('acc-lang').value.trim() || 'pt-BR',
            saveFingerprintDesktop: $('acc-fp-desktop').checked,
            saveFingerprintMobile: $('acc-fp-mobile').checked,
            proxyUrl: $('acc-proxy-url').value.trim(),
            proxyPort: $('acc-proxy-port').value.trim() ? Number($('acc-proxy-port').value.trim()) : 0,
            proxyUsername: $('acc-proxy-user').value.trim(),
            proxyHttp: $('acc-proxy-http').checked
        }

        const pwd = $('acc-password').value
        if (isEdit && $('acc-clear-password').checked) payload.clearPassword = true
        else if (pwd) payload.password = pwd

        const totp = $('acc-totp').value.trim()
        if (isEdit && $('acc-clear-totp').checked) payload.clearTotpSecret = true
        else if (totp) payload.totpSecret = totp

        const proxyPass = $('acc-proxy-pass').value
        if (isEdit && $('acc-clear-proxy-pass').checked) payload.clearProxyPassword = true
        else if (proxyPass) payload.proxyPassword = proxyPass

        const submitBtn = $('btn-account-submit')
        submitBtn.disabled = true
        try {
            if (isEdit) {
                const { data } = await api(`/accounts/${state.editingAccountIndex}`, {
                    method: 'PATCH',
                    body: payload
                })
                toast(t('toasts.accountUpdated', { index: data.account.index }))
            } else {
                const { data } = await api('/accounts', { method: 'POST', body: payload })
                toast(t('toasts.accountAdded', { index: data.account.index }))
            }
            closeAccountModal()
            await refreshData()
        } catch (err) {
            toast(err.message, 'err')
        } finally {
            submitBtn.disabled = false
        }
    }

    function openDeleteAccountModal(account) {
        state.deletingAccount = account
        $('delete-account-text').textContent = t('modals.deleteText', {
            index: account.index,
            email: account.email
        })
        $('delete-account-sessions').checked = true
        $('delete-account-modal').classList.remove('hidden')
    }

    function closeDeleteAccountModal() {
        state.deletingAccount = null
        $('delete-account-modal').classList.add('hidden')
    }

    async function confirmDeleteAccount() {
        const account = state.deletingAccount
        if (!account) return
        const deleteSessions = $('delete-account-sessions').checked
        const btn = $('btn-delete-confirm')
        btn.disabled = true
        try {
            const qs = deleteSessions ? '?deleteSessions=true' : ''
            await api(`/accounts/${account.index}${qs}`, { method: 'DELETE' })
            toast(t('toasts.accountRemoved', { index: account.index }))
            closeDeleteAccountModal()
            await refreshData()
        } catch (err) {
            toast(err.message, 'err')
        } finally {
            btn.disabled = false
        }
    }

    function selectTab(name) {
        document.querySelectorAll('.nav-btn').forEach(btn => {
            const active = btn.dataset.tab === name
            btn.classList.toggle('active', active)
            btn.setAttribute('aria-selected', String(active))
        })
        document.querySelectorAll('.tab-panel').forEach(panel => {
            panel.classList.toggle('active', panel.id === `tab-${name}`)
        })
        if (name === 'logs') renderLogs()
        if (name === 'history') renderAnalytics()
        if (name === 'settings') {
            if (!state.config) loadConfig()
            populateGoalForm()
            populateDesktopSettingsForm()
            syncLanguageControls()
        }
    }

    async function retryPendingAccounts() {
        const pending = getPendingAccountIndexes()
        if (!pending.length) {
            toast(t('toasts.allComplete'), 'ok')
            return
        }
        if (pending.length === 1) {
            await startRun({ accountIndex: pending[0] })
            return
        }
        const pendingSet = new Set(pending)
        const excludedAccountIndexes = state.accounts.filter(a => !pendingSet.has(a.index)).map(a => a.index)
        try {
            await api('/start', {
                method: 'POST',
                body: excludedAccountIndexes.length ? { excludedAccountIndexes } : {}
            })
            toast(t('toasts.runRetryingPending', { count: pending.length }))
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function testWebhook(target, button) {
        if (button) button.disabled = true
        try {
            await api('/webhooks/test', { method: 'POST', body: { target } })
            toast(t('toasts.webhookSent', { target: target.toUpperCase() }), 'ok')
        } catch (err) {
            toast(t('toasts.webhookFailed', { target: target.toUpperCase(), message: err.message }), 'err')
        } finally {
            if (button) button.disabled = !state.configWritable
        }
    }

    function populateGoalForm() {
        const goal = getGoalConfig()
        if ($('goal-name-input')) $('goal-name-input').value = goal.name
        if ($('goal-points-input')) $('goal-points-input').value = String(goal.targetPoints)
    }

    async function saveGoalSettings() {
        const name = ($('goal-name-input')?.value || '').trim() || 'Gift Card'
        const targetPoints = Math.max(100, Math.min(5000000, parseInt($('goal-points-input')?.value, 10) || 5000))
        state.goal = { name: name.slice(0, 48), targetPoints }
        try {
            localStorage.setItem(GOAL_STORAGE_KEY, JSON.stringify(state.goal))
        } catch {
            // Ignore storage errors
        }
        if (desktop) {
            try {
                const res = await desktop.saveDesktopSettings({ goal: state.goal })
                if (res?.settings) state.desktopSettings = res.settings
            } catch (err) {
                toast(t('toasts.configSaveError', { message: err.message }), 'err')
                return
            }
        }
        renderHeroAndStatus()
        renderAccounts()
        toast(t('toasts.goalUpdated', { name: state.goal.name, points: formatNumber(state.goal.targetPoints) }), 'ok')
    }

    function syncLanguageControls() {
        const tbLang = $('tb-lang-btn')
        if (tbLang) {
            tbLang.textContent = t('meta.short')
            tbLang.title = t('titlebar.languageTooltip')
        }
        const select = $('lang-select')
        if (select && i18n) {
            select.value = i18n.getPreference()
        }
    }

    async function applyLanguagePreference(pref, { persist = true, notify = false } = {}) {
        if (!i18n) return
        await i18n.setLanguage(pref)
        syncLanguageControls()
        if (persist && desktop) {
            try {
                const res = await desktop.saveDesktopSettings({ language: pref })
                if (res?.settings) state.desktopSettings = res.settings
                if (res?.scheduleState) state.scheduleState = res.scheduleState
            } catch {
                // Keep browser preference active even if desktop save fails
            }
        }
        renderSseBadge()
        renderHeroAndStatus()
        renderAccounts()
        renderSessions()
        renderLogs()
        renderAnalytics()
        renderHistory()
        populateConfigForm()
        renderDesktopUpdateState(currentUpdateState)
        if ($('win-max')) {
            $('win-max').title = state.isMaximized ? t('titlebar.restore') : t('titlebar.maximize')
        }
        if (state.detailAccountEmail) {
            openAccountDetailModal(state.detailAccountEmail)
        }
        if (notify) {
            toast(t('toasts.languageChanged'), 'ok')
        }
    }

    function populateDesktopSettingsForm() {
        const s = state.desktopSettings
        if (!s) return
        if ($('desk-close-tray')) $('desk-close-tray').checked = Boolean(s.closeToTray)
        if ($('desk-launch-login')) $('desk-launch-login').checked = Boolean(s.launchAtLogin)
        if ($('desk-prevent-sleep')) $('desk-prevent-sleep').checked = Boolean(s.preventSleepWhileRunning)

        const sched = s.schedule || {}
        if ($('desk-sched-enabled')) $('desk-sched-enabled').checked = Boolean(sched.enabled)
        if ($('desk-sched-catchup')) $('desk-sched-catchup').checked = Boolean(sched.catchUp)
        if ($('desk-sched-time')) $('desk-sched-time').value = sched.time || '09:00'
        if ($('desk-sched-jitter')) $('desk-sched-jitter').value = String(sched.jitterMinutes ?? 20)
        const daysSet = new Set(Array.isArray(sched.days) ? sched.days : [0, 1, 2, 3, 4, 5, 6])
        document.querySelectorAll('#desk-sched-days .day-pill').forEach(btn => {
            btn.classList.toggle('active', daysSet.has(Number(btn.dataset.day)))
        })

        const notif = s.notifications || {}
        if ($('desk-notif-silent')) $('desk-notif-silent').checked = Boolean(notif.silentMode)
        if ($('desk-notif-complete')) $('desk-notif-complete').checked = Boolean(notif.onComplete)
        if ($('desk-notif-error')) $('desk-notif-error').checked = Boolean(notif.onError)
        if ($('desk-notif-update')) $('desk-notif-update').checked = Boolean(notif.onUpdate)

        syncLanguageControls()
        renderScheduleBanner()
    }

    async function saveDesktopPatch(patch, feedbackMessage = null) {
        if (!desktop) return
        try {
            const res = await desktop.saveDesktopSettings(patch)
            if (res?.settings) {
                state.desktopSettings = res.settings
                state.goal = res.settings.goal || state.goal
            }
            if (res?.scheduleState) {
                state.scheduleState = res.scheduleState
            }
            populateDesktopSettingsForm()
            renderHeroAndStatus()
            if (feedbackMessage) toast(feedbackMessage, 'ok')
        } catch (err) {
            toast(t('toasts.configSaveError', { message: err.message }), 'err')
        }
    }

    function openBackupModal(mode) {
        state.backupMode = mode
        const isExport = mode === 'export'
        $('backup-modal-title').textContent = isExport ? t('modals.backupExportTitle') : t('modals.backupImportTitle')
        $('backup-modal-sub').textContent = isExport ? t('modals.backupExportSub') : t('modals.backupImportSub')
        $('btn-backup-confirm').textContent = isExport
            ? t('modals.backupExportConfirm')
            : t('modals.backupImportConfirm')
        $('backup-password-input').value = ''
        $('backup-modal').classList.remove('hidden')
        $('backup-password-input').focus()
    }

    function closeBackupModal() {
        state.backupMode = null
        $('backup-modal')?.classList.add('hidden')
        if ($('backup-password-input')) $('backup-password-input').value = ''
    }

    async function submitBackupForm(event) {
        event.preventDefault()
        if (!desktop || !state.backupMode) return
        const password = $('backup-password-input').value
        if (!password || (state.backupMode === 'export' && password.length < 4)) {
            toast(t('toasts.backupMinPass'), 'err')
            return
        }
        const mode = state.backupMode
        const btn = $('btn-backup-confirm')
        btn.disabled = true
        try {
            const result =
                mode === 'export' ? await desktop.exportBackup(password) : await desktop.importBackup(password)
            if (result?.canceled) return
            if (!result?.ok) {
                toast(result?.error || t('electron.backupInvalidFile'), 'err')
                return
            }
            closeBackupModal()
            if (mode === 'export') {
                toast(t('toasts.backupExported', { count: result.fileCount }), 'ok')
            } else {
                toast(t('toasts.backupRestored', { count: result.restored.length }), 'ok')
                await handleAfterDataRestore()
            }
        } catch (err) {
            toast(err.message, 'err')
        } finally {
            btn.disabled = false
        }
    }

    async function handleAfterDataRestore() {
        if (desktop) {
            const [settings, sched] = await Promise.all([desktop.getDesktopSettings(), desktop.getScheduleState()])
            if (settings) {
                state.desktopSettings = settings
                if (settings.goal) state.goal = settings.goal
                if (settings.language) {
                    await applyLanguagePreference(settings.language, { persist: false, notify: false })
                }
            }
            if (sched) state.scheduleState = sched
            populateDesktopSettingsForm()
            populateGoalForm()
        }
        await Promise.all([refreshData(), loadConfig()])
        connectEvents()
    }

    function wireEvents() {
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', () => selectTab(btn.dataset.tab))
        })

        $('btn-start-all').addEventListener('click', () => startRun({}))
        $('btn-check-balance')?.addEventListener('click', () => checkBalance({}))
        $('btn-retry-pending')?.addEventListener('click', retryPendingAccounts)
        $('btn-restart').addEventListener('click', restartRun)
        $('btn-stop').addEventListener('click', stopRun)
        $('btn-kill-browsers').addEventListener('click', killBrowsers)
        $('btn-refresh-all').addEventListener('click', refreshData)
        $('btn-refresh-sessions').addEventListener('click', refreshData)
        $('btn-refresh-history').addEventListener('click', refreshData)
        $('btn-regen-all').addEventListener('click', () => regenerateSessions({}))

        $('btn-edit-goal')?.addEventListener('click', () => {
            selectTab('settings')
            $('goal-name-input')?.scrollIntoView({ behavior: 'smooth', block: 'center' })
            $('goal-name-input')?.focus()
        })

        $('btn-quick-redeem').addEventListener('click', () => {
            const target = firstAvailableSession()
            if (!target) {
                toast(t('toasts.noSessionForRedeem'), 'err')
                return
            }
            openSavedSession(target.email, target.platform)
        })

        // Live language switchers (titlebar pill + Settings dropdown)
        $('lang-select')?.addEventListener('change', event => {
            void applyLanguagePreference(event.target.value, { persist: true, notify: true })
        })
        $('tb-lang-btn')?.addEventListener('click', () => {
            if (!i18n) return
            const order = i18n.SUPPORTED || ['pt-BR', 'en', 'es']
            const idx = order.indexOf(i18n.getLocale())
            const next = order[(idx + 1) % order.length]
            void applyLanguagePreference(next, { persist: true, notify: true })
        })

        $('btn-dock-console').addEventListener('click', () => selectTab('logs'))
        $('btn-dock-action').addEventListener('click', () => {
            const procState = state.status?.state || 'idle'
            if (procState === 'running' || procState === 'starting') stopRun()
            else startRun({})
        })

        $('btn-config-save').addEventListener('click', saveConfig)
        $('btn-config-reload').addEventListener('click', loadConfig)
        $('btn-config-sync').addEventListener('click', syncConfig)

        document.querySelectorAll('[data-webhook-test]').forEach(btn => {
            btn.addEventListener('click', () => testWebhook(btn.dataset.webhookTest, btn))
        })

        // Goal presets & save
        document.querySelectorAll('[data-goal-preset-pts]').forEach(btn => {
            btn.addEventListener('click', () => {
                if ($('goal-name-input')) $('goal-name-input').value = btn.dataset.goalPresetName || 'Gift Card'
                if ($('goal-points-input')) $('goal-points-input').value = btn.dataset.goalPresetPts || '5000'
            })
        })
        $('btn-save-goal')?.addEventListener('click', saveGoalSettings)

        // Analytics controls
        document.querySelectorAll('[data-analytics-days]').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('[data-analytics-days]').forEach(b => b.classList.remove('active'))
                btn.classList.add('active')
                state.analyticsDays = Number(btn.dataset.analyticsDays) || 7
                renderAnalytics()
            })
        })
        $('analytics-account-filter')?.addEventListener('change', event => {
            state.analyticsAccount = event.target.value || 'all'
            renderAnalytics()
        })

        // Account Detail modal actions
        $('btn-detail-close')?.addEventListener('click', closeAccountDetailModal)
        $('btn-detail-run')?.addEventListener('click', () => {
            const acc = state.accounts.find(a => a.email === state.detailAccountEmail)
            if (!acc) return
            closeAccountDetailModal()
            startRun({ accountIndex: acc.index })
        })
        $('btn-detail-balance')?.addEventListener('click', () => {
            const acc = state.accounts.find(a => a.email === state.detailAccountEmail)
            if (!acc) return
            closeAccountDetailModal()
            checkBalance({ accountIndex: acc.index })
        })
        $('btn-detail-login')?.addEventListener('click', () => {
            const email = state.detailAccountEmail
            if (!email) return
            closeAccountDetailModal()
            startManualLogin(email, 'both')
        })
        $('btn-detail-redeem')?.addEventListener('click', () => {
            const email = state.detailAccountEmail
            if (!email) return
            const hasDesk = state.sessions.some(
                s => s.email.toLowerCase() === email.toLowerCase() && s.platform === 'desktop' && s.hasStorageState
            )
            closeAccountDetailModal()
            openSavedSession(email, hasDesk ? 'desktop' : 'mobile')
        })

        // Backup modal
        $('btn-backup-export')?.addEventListener('click', () => openBackupModal('export'))
        $('btn-backup-import')?.addEventListener('click', () => openBackupModal('import'))
        $('btn-backup-cancel')?.addEventListener('click', closeBackupModal)
        $('backup-form')?.addEventListener('submit', submitBackupForm)
        $('btn-backup-import-folder')?.addEventListener('click', async () => {
            if (!desktop) return
            const btn = $('btn-backup-import-folder')
            btn.disabled = true
            try {
                const result = await desktop.importFromFolder()
                if (result?.canceled) return
                if (!result?.ok) {
                    toast(result?.error || t('electron.backupFolderEmpty'), 'err')
                    return
                }
                toast(t('toasts.folderImported', { files: result.restored.join(', ') }), 'ok')
                await handleAfterDataRestore()
            } catch (err) {
                toast(err.message, 'err')
            } finally {
                btn.disabled = false
            }
        })

        // Desktop automation & notifications live auto-save
        $('desk-close-tray')?.addEventListener('change', e =>
            saveDesktopPatch({ closeToTray: e.target.checked }, t('toasts.prefSaved'))
        )
        $('desk-launch-login')?.addEventListener('change', e =>
            saveDesktopPatch({ launchAtLogin: e.target.checked }, t('toasts.prefSaved'))
        )
        $('desk-prevent-sleep')?.addEventListener('change', e =>
            saveDesktopPatch({ preventSleepWhileRunning: e.target.checked }, t('toasts.prefSaved'))
        )
        $('desk-sched-enabled')?.addEventListener('change', e =>
            saveDesktopPatch(
                { schedule: { enabled: e.target.checked } },
                e.target.checked ? t('toasts.schedEnabled') : t('toasts.schedDisabled')
            )
        )
        $('desk-sched-catchup')?.addEventListener('change', e =>
            saveDesktopPatch({ schedule: { catchUp: e.target.checked } }, t('toasts.prefSaved'))
        )
        $('desk-sched-time')?.addEventListener('change', e =>
            saveDesktopPatch({ schedule: { time: e.target.value } }, t('toasts.prefSaved'))
        )
        $('desk-sched-jitter')?.addEventListener('change', e =>
            saveDesktopPatch({ schedule: { jitterMinutes: parseInt(e.target.value, 10) || 0 } }, t('toasts.prefSaved'))
        )
        document.querySelectorAll('#desk-sched-days .day-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                btn.classList.toggle('active')
                const days = [...document.querySelectorAll('#desk-sched-days .day-pill.active')].map(b =>
                    Number(b.dataset.day)
                )
                if (!days.length) {
                    btn.classList.add('active')
                    toast(t('toasts.minOneDay'), 'err')
                    return
                }
                saveDesktopPatch({ schedule: { days } })
            })
        })
        $('desk-notif-silent')?.addEventListener('change', e =>
            saveDesktopPatch({ notifications: { silentMode: e.target.checked } }, t('toasts.prefSaved'))
        )
        $('desk-notif-complete')?.addEventListener('change', e =>
            saveDesktopPatch({ notifications: { onComplete: e.target.checked } })
        )
        $('desk-notif-error')?.addEventListener('change', e =>
            saveDesktopPatch({ notifications: { onError: e.target.checked } })
        )
        $('desk-notif-update')?.addEventListener('change', e =>
            saveDesktopPatch({ notifications: { onUpdate: e.target.checked } })
        )
        $('btn-test-win-notify')?.addEventListener('click', async () => {
            if (!desktop) return
            const res = await desktop.sendTestNotification()
            if (res?.ok) toast(t('toasts.winNotifySent'), 'ok')
            else toast(t('toasts.winNotifyUnavailable'), 'err')
        })

        document.querySelectorAll('.filter-chip[data-level]').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.filter-chip[data-level]').forEach(b => b.classList.remove('active'))
                btn.classList.add('active')
                state.logLevel = btn.dataset.level
                renderLogs()
            })
        })

        $('log-search').addEventListener('input', event => {
            state.logSearch = event.target.value
            renderLogs()
        })

        $('btn-clear-logs').addEventListener('click', () => {
            state.logs = []
            state.errorCount = 0
            renderLogs()
        })

        $('btn-token-modal').addEventListener('click', openTokenModal)
        $('btn-token-cancel').addEventListener('click', closeTokenModal)
        $('token-form').addEventListener('submit', event => {
            event.preventDefault()
            state.token = $('token-input').value.trim()
            if (state.token) localStorage.setItem(TOKEN_STORAGE_KEY, state.token)
            else localStorage.removeItem(TOKEN_STORAGE_KEY)
            closeTokenModal()
            bootstrap()
        })

        $('btn-add-account').addEventListener('click', () => openAccountModal(null))
        $('btn-add-account-sessions').addEventListener('click', () => openAccountModal(null))
        $('btn-account-cancel').addEventListener('click', closeAccountModal)
        $('account-form').addEventListener('submit', submitAccountForm)
        $('btn-delete-cancel').addEventListener('click', closeDeleteAccountModal)
        $('btn-delete-confirm').addEventListener('click', confirmDeleteAccount)

        document.addEventListener('keydown', event => {
            if (event.key === 'Escape') {
                closeAccountModal()
                closeDeleteAccountModal()
                closeTokenModal()
                closeAccountDetailModal()
                closeBackupModal()
            }
        })
    }

    const desktop = typeof window !== 'undefined' && window.desktopApp?.isElectron ? window.desktopApp : null
    let currentUpdateState = null
    let desktopInitialized = false

    function renderDesktopUpdateState(info) {
        if (!desktop || !info) return
        currentUpdateState = info
        const btn = $('desktop-update-btn')
        const label = $('desktop-update-label')
        if (!btn || !label) return
        btn.classList.remove('is-checking', 'is-downloading', 'is-ready', 'is-ok', 'is-err')

        switch (info.status) {
            case 'checking':
                btn.classList.add('is-checking')
                label.textContent = t('updater.checking')
                btn.title = info.message || t('updater.checkingMsg')
                break
            case 'available':
                btn.classList.add('is-downloading')
                label.textContent = t('updater.available', { version: info.availableVersion || '' })
                btn.title = info.message || t('updater.availableMsg', { version: info.availableVersion || '' })
                break
            case 'downloading':
                btn.classList.add('is-downloading')
                label.textContent = t('updater.downloading', { percent: info.percent || 0 })
                btn.title = info.message || t('updater.downloadingMsg', { percent: info.percent || 0 })
                break
            case 'downloaded':
                btn.classList.add('is-ready')
                label.textContent = t('updater.ready', { version: info.availableVersion || '' })
                btn.title = t('updater.tooltipInstall')
                break
            case 'not-available':
                btn.classList.add('is-ok')
                label.textContent = t('updater.ok')
                btn.title = info.message || t('updater.notAvailableMsg', { version: info.currentVersion || '' })
                break
            case 'error':
                btn.classList.add('is-err')
                label.textContent = t('updater.updates')
                btn.title = info.message || t('updater.noNetworkErr')
                break
            case 'dev-mode':
                label.textContent = t('updater.devMode')
                btn.title = info.message || t('updater.devModeMsg')
                break
            default:
                label.textContent = t('updater.updates')
                btn.title = t('updater.tooltipCheck')
                break
        }
    }

    function renderBrowserSetup(info) {
        if (!desktop || !info) return
        const modal = $('browser-setup-modal')
        const bar = $('browser-setup-bar')
        const status = $('browser-setup-status')
        const pct = $('browser-setup-pct')
        const logBox = $('browser-setup-log')
        const retryBtn = $('btn-browser-setup-retry')
        const dismissBtn = $('btn-browser-setup-dismiss')
        if (!modal) return

        if (info.installed && !info.installing) {
            modal.classList.add('hidden')
            if (info.status === 'installed') {
                toast(t('toasts.browserInstalled'), 'ok')
            }
            return
        }

        modal.classList.remove('hidden')
        const progress = Math.max(2, Math.min(100, Number(info.percent || 0)))
        bar.style.width = `${progress}%`
        pct.textContent = `${Math.round(progress)}%`
        status.textContent = info.message || t('electron.browserInstalling')

        if (Array.isArray(info.logs) && info.logs.length) {
            logBox.classList.remove('hidden')
            logBox.textContent = info.logs.slice(-14).join('\n')
            logBox.scrollTop = logBox.scrollHeight
        }

        const isError = info.status === 'error'
        retryBtn.classList.toggle('hidden', !isError)
        dismissBtn.classList.toggle('hidden', !isError)
    }

    async function initDesktopShell() {
        if (!desktop || desktopInitialized) return
        desktopInitialized = true
        document.documentElement.classList.add('is-desktop')
        document.body.classList.add('is-desktop')
        $('desktop-titlebar')?.classList.remove('hidden')
        $('btn-token-modal')?.classList.add('hidden')

        const syncMaximized = isMax => {
            state.isMaximized = Boolean(isMax)
            $('win-max-icon')?.classList.toggle('hidden', state.isMaximized)
            $('win-restore-icon')?.classList.toggle('hidden', !state.isMaximized)
            const maxBtn = $('win-max')
            if (maxBtn) maxBtn.title = state.isMaximized ? t('titlebar.restore') : t('titlebar.maximize')
        }

        $('win-min')?.addEventListener('click', () => desktop.minimize())
        $('win-max')?.addEventListener('click', async () => {
            const isMax = await desktop.toggleMaximize()
            syncMaximized(isMax)
        })
        $('win-close')?.addEventListener('click', () => desktop.close())
        $('desktop-tray-btn')?.addEventListener('click', () => desktop.hideToTray())
        $('desktop-data-btn')?.addEventListener('click', () => desktop.openDataFolder())
        $('desktop-update-btn')?.addEventListener('click', async () => {
            if (currentUpdateState?.status === 'downloaded') {
                toast(t('toasts.restartingForUpdate'), 'ok')
                await desktop.installUpdate()
                return
            }
            const next = await desktop.checkForUpdates()
            renderDesktopUpdateState(next)
            if (next?.status === 'not-available') {
                toast(next.message || t('updater.notAvailableMsg', { version: next.currentVersion || '' }), 'ok')
            } else if (next?.status === 'dev-mode') {
                toast(next.message || t('updater.devModeMsg'), 'ok')
            } else if (next?.status === 'error') {
                toast(next.message || t('updater.noNetworkErr'), 'err')
            }
        })

        $('btn-browser-setup-retry')?.addEventListener('click', async () => {
            const next = await desktop.installBrowser()
            renderBrowserSetup(next)
        })
        $('btn-browser-setup-dismiss')?.addEventListener('click', () => {
            $('browser-setup-modal')?.classList.add('hidden')
        })

        desktop.onMaximizedChange(syncMaximized)
        desktop.onNavigateTab(tab => {
            if (typeof tab === 'string') selectTab(tab)
        })
        desktop.onScheduleState(sched => {
            state.scheduleState = sched
            renderScheduleBanner()
        })
        desktop.onDataRestored(() => {
            void handleAfterDataRestore()
        })
        desktop.onUpdateStatus(info => {
            const prev = currentUpdateState?.status
            renderDesktopUpdateState(info)
            if (info?.status === 'downloaded' && prev !== 'downloaded') {
                toast(t('toasts.updateReady', { version: info.availableVersion }), 'ok')
            }
        })
        desktop.onBrowserSetup(renderBrowserSetup)

        try {
            const [appInfo, managedToken, isMax, initialUpdate, browserStatus, settings, sched] = await Promise.all([
                desktop.getAppInfo(),
                desktop.getApiToken(),
                desktop.isMaximized(),
                desktop.getUpdateState(),
                desktop.getBrowserStatus(),
                desktop.getDesktopSettings(),
                desktop.getScheduleState()
            ])
            if (appInfo?.version && $('tb-version')) {
                $('tb-version').textContent = `v${appInfo.version}`
            }
            if (managedToken) {
                state.token = managedToken
            }
            if (settings) {
                state.desktopSettings = settings
                if (settings.goal) state.goal = settings.goal
            }
            if (sched) {
                state.scheduleState = sched
            }
            if (i18n) {
                await i18n.setLanguage(settings?.language || i18n.getPreference() || 'auto')
            }
            populateDesktopSettingsForm()
            populateGoalForm()
            syncMaximized(isMax)
            renderDesktopUpdateState(initialUpdate)
            if (browserStatus && !browserStatus.installed) {
                renderBrowserSetup(browserStatus)
                const started = await desktop.installBrowser()
                renderBrowserSetup(started)
            }
        } catch (err) {
            toast(t('toasts.refreshError', { message: err.message }), 'err')
        }
    }

    async function bootstrap() {
        await initDesktopShell()
        if (i18n) {
            const pref = state.desktopSettings?.language || i18n.getPreference() || 'auto'
            await i18n.setLanguage(pref)
            syncLanguageControls()
        }
        renderSseBadge()
        populateGoalForm()
        await Promise.all([refreshData(), loadConfig()])
        connectEvents()
    }

    wireEvents()
    bootstrap()
    setInterval(refreshData, 15000)
})()
