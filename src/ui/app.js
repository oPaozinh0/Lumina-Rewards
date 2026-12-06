;(() => {
    const TOKEN_STORAGE_KEY = 'mrs_ui_api_token'
    const GOAL_STORAGE_KEY = 'lumina_goal_settings'
    const MAX_CLIENT_LOGS = 800
    const OUTER_RING_CIRCUMFERENCE = 414.7
    const INNER_RING_CIRCUMFERENCE = 326.7

    const SOURCE_LABELS = {
        desktopSearch: 'Buscas Desktop',
        mobileSearch: 'Buscas Mobile',
        dailySet: 'Daily Set',
        morePromotions: 'Mais Promoções',
        punchCards: 'Punchcards',
        appPromotions: 'Promoções App',
        dailyCheckIn: 'Check-In Diário',
        readToEarn: 'Read to Earn',
        bonusPoints: 'Pontos Bônus',
        bonusSearches: 'Buscas Bônus',
        visualSearch: 'Visual Search',
        unattributed: 'Outras fontes'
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
            throw new Error('Token da API necessário ou inválido.')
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
        return d.toLocaleString('pt-BR', {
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
        return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    }

    function formatNumber(n) {
        if (typeof n !== 'number' || !Number.isFinite(n)) return '—'
        return n.toLocaleString('pt-BR')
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
                return 'Pronto'
            case 'starting':
                return 'Iniciando'
            case 'running':
                return 'Executando'
            case 'stopping':
                return 'Parando'
            default:
                return raw || 'Pronto'
        }
    }

    function statusChipClass(status) {
        if (status === 'completed') return 'chip-ok'
        if (status === 'partial' || status === 'cancelled' || status === 'running') return 'chip-warn'
        if (status === 'failed' || status === 'interrupted') return 'chip-err'
        return 'chip-muted'
    }

    function translateOutcome(status) {
        const map = {
            completed: 'Concluído',
            partial: 'Parcial',
            failed: 'Falhou',
            cancelled: 'Cancelado',
            interrupted: 'Interrompido',
            skipped: 'Pulado',
            running: 'Rodando'
        }
        return map[status] || status || 'Aguardando'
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
                shortLabel: d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }),
                fullLabel: d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }),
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
        const errText = live?.error || acc.lastError
        const status =
            live?.status ||
            acc.lastStatus ||
            (acc.lastSuccess === true ? 'completed' : acc.lastSuccess === false ? 'failed' : null)
        const incompleteCount = live?.completion?.counts?.incomplete ?? acc.lastCompletion?.counts?.incomplete ?? 0
        const earnableRemaining =
            typeof acc.lastEarnable?.remaining === 'number' && acc.lastEarnable.remaining > 0
                ? acc.lastEarnable.remaining
                : 0

        if (status === 'failed' || status === 'interrupted' || acc.lastSuccess === false || errText) {
            return {
                kind: 'err',
                label: 'Erro na última coleta',
                pending: true,
                reason: errText || 'A última execução desta conta falhou ou foi interrompida.'
            }
        }
        if (status === 'partial' || incompleteCount > 0 || earnableRemaining > 0) {
            return {
                kind: 'warn',
                label: earnableRemaining > 0 ? `+${formatNumber(earnableRemaining)} pts restantes` : 'Pontos pendentes',
                pending: true,
                reason: 'Ainda existem tarefas ou buscas disponíveis (ex.: cooldown de busca).'
            }
        }
        if (!hasDesk && !hasMob) {
            return {
                kind: 'err',
                label: 'Sem sessão',
                pending: false,
                reason: 'Nenhuma sessão salva (Desktop/Mobile). Faça login manual.'
            }
        }
        if (!hasDesk || !hasMob) {
            return {
                kind: 'warn',
                label: hasDesk ? 'Falta Mobile' : 'Falta Desktop',
                pending: false,
                reason: 'Apenas uma das sessões está salva.'
            }
        }
        if (status === 'completed' || acc.lastSuccess === true) {
            const todayKey = localDateKey(new Date())
            const ranToday = acc.lastRunAt && localDateKey(acc.lastRunAt) === todayKey
            return {
                kind: 'ok',
                label: ranToday ? 'Completa hoje' : 'Saudável',
                pending: false,
                reason: 'Todas as atividades registradas na última coleta foram concluídas.'
            }
        }
        return {
            kind: 'muted',
            label: 'Aguardando coleta',
            pending: false,
            reason: 'Conta pronta para a primeira coleta.'
        }
    }

    function getPendingAccountIndexes() {
        const liveByEmail = new Map((state.points?.accounts || []).map(a => [a.email.toLowerCase(), a]))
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
        $('hero-goal-badge').textContent = ready ? 'Pronta para resgatar' : 'Meta'
        $('hero-goal-label').textContent = goal.name
        $('hero-goal-account').textContent = state.accounts.length > 1 ? `· ${best.acc.email}` : ''
        $('hero-goal-numbers').textContent =
            `${formatNumber(best.balance)} / ${formatNumber(goal.targetPoints)} pts (${pct}%)`
        $('hero-goal-eta').textContent = ready
            ? '100% atingida!'
            : etaDays !== null
              ? `~${etaDays} ${etaDays === 1 ? 'dia' : 'dias'}`
              : `faltam ${formatNumber(remaining)} pts`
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
                heroChip.textContent = `Agendada: ${sched.nextRunLabel}`
            }
        }

        const textEl = $('schedule-next-text')
        const dotEl = $('schedule-status-dot')
        if (textEl && dotEl && sched) {
            if (sched.enabled) {
                dotEl.className = `status-dot ${sched.catchUpPending ? 'dot-warn' : 'dot-ok'}`
                textEl.textContent = `Próxima coleta automática: ${sched.nextRunLabel}`
            } else {
                dotEl.className = 'status-dot dot-muted'
                textEl.textContent = 'Agendador desativado'
            }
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

        $('btn-start-all').disabled = !isIdle || state.accounts.length === 0
        $('btn-start-label').textContent = isActive ? 'Coletando...' : 'Iniciar coleta'
        $('btn-stop').classList.toggle('hidden', !isActive)
        $('btn-stop').disabled = !isActive
        $('btn-restart').disabled = Boolean(st?.shuttingDown) || procState === 'stopping' || state.accounts.length === 0

        const pendingIndexes = getPendingAccountIndexes()
        const retryBtn = $('btn-retry-pending')
        if (retryBtn) {
            const showRetry = isIdle && pendingIndexes.length > 0 && state.accounts.length > 0
            retryBtn.classList.toggle('hidden', !showRetry)
            retryBtn.disabled = !showRetry
            $('btn-retry-pending-label').textContent = `Reexecutar pendentes (${pendingIndexes.length})`
        }

        const canEditAccounts = isIdle && state.accountsWritable
        $('btn-add-account').disabled = !canEditAccounts
        $('btn-add-account-sessions').disabled = !canEditAccounts

        const quickSession = firstAvailableSession()
        $('btn-quick-redeem').disabled = !quickSession

        // Hero Chips
        const activeSessions = state.sessions.filter(s => s.hasStorageState).length
        $('hero-chip-accounts').textContent = `${state.accounts.length} ${
            state.accounts.length === 1 ? 'conta' : 'contas'
        }`
        const modeText = state.config
            ? `Modo ${state.config.rewardsMode === 'api' ? 'API' : 'Browser'} · ${
                  state.config.headless ? 'Oculto' : 'Janela visível'
              }`
            : 'Modo Browser'
        $('hero-chip-mode').textContent = modeText
        $('hero-chip-sessions').textContent = `${activeSessions} ${
            activeSessions === 1 ? 'sessão salva' : 'sessões salvas'
        }`

        // Combined balance & gain
        const liveByEmail = new Map((state.points?.accounts || []).map(a => [a.email.toLowerCase(), a]))
        let totalBalance = 0
        let hasBalance = false
        for (const acc of state.accounts) {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const bal = live?.balance ?? acc.currentBalance ?? null
            if (typeof bal === 'number' && Number.isFinite(bal)) {
                totalBalance += bal
                hasBalance = true
            }
        }
        const collected = state.points?.collected ?? st?.run?.collected ?? state.history?.[0]?.collected ?? 0

        if (hasBalance) {
            $('hero-metric-label').textContent = 'Saldo combinado'
            $('hero-balance').textContent = formatNumber(totalBalance)
            $('hero-gain').textContent = `+${formatNumber(collected)} pts ${isActive ? 'agora' : 'na última execução'}`
        } else {
            $('hero-metric-label').textContent = isActive ? 'Pontos coletados agora' : 'Última coleta'
            $('hero-balance').textContent = `+${formatNumber(collected)}`
            $('hero-gain').textContent = state.accounts.length
                ? `${activeSessions}/${state.accounts.length * 2} sessões prontas`
                : 'Adicione sua primeira conta'
        }

        // Dynamic Hero Description
        const run = st?.run
        if (isActive && run) {
            if (run.pendingDelay) {
                $('hero-description').textContent = `Aguardando ${run.pendingDelay.seconds}s antes de iniciar ${
                    run.pendingDelay.nextEmail || 'a próxima conta'
                }...`
            } else {
                const op = run.operation === 'session-regeneration' ? 'Regenerando sessões' : 'Coletando Rewards'
                const who = run.live?.currentAccount ? ` em ${run.live.currentAccount}` : ''
                const seen = run.accountsSeen ?? 0
                const total = run.accountsTotal ?? state.accounts.length
                $('hero-description').textContent = `${op}${who} · Progresso de contas: ${seen}/${total}.`
            }
        } else if (!state.accounts.length) {
            $('hero-description').textContent =
                'Nenhuma conta configurada ainda. Clique em "+ Adicionar conta" para começar direto por aqui.'
        } else {
            $('hero-description').textContent =
                'Daily Set, Check-In do Bing App, Read to Earn e buscas prontos. Inicie todas as contas ou abra o navegador já logado para resgatar prêmios.'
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
        $('ring-caption').textContent = totalTasks > 0 ? 'Tarefas' : 'Sessões'
        $('legend-outer-label').textContent =
            totalTasks > 0 ? `Tarefas (${completedTasks}/${totalTasks})` : `Prontidão (${outerPct}%)`
        $('legend-inner-label').textContent = `Sessões (${activeSessions}/${state.accounts.length * 2})`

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
            const who = run.live?.currentAccount || 'em andamento'
            $('dock-title').textContent =
                run.operation === 'session-regeneration' ? `Agora · Regenerando sessões (${who})` : `Agora · ${who}`
            const gained = run.collected ?? run.live?.gained ?? 0
            $('dock-meta').textContent = `+${formatNumber(gained)} pts`
            $('dock-meta').classList.remove('hidden')
        } else {
            $('dock-title').textContent = run?.finished
                ? `Última execução · ${translateOutcome(run.status)}`
                : 'Pronto · Painel conectado ao vivo'
            $('dock-meta').classList.add('hidden')
        }

        const latest = state.logs[state.logs.length - 1]
        if (latest) {
            const tag = [latest.platform, latest.title].filter(Boolean).join(':')
            $('dock-log').textContent = `${tag ? `[${tag}] ` : ''}${latest.message ?? latest.raw ?? ''}`
        } else {
            $('dock-log').textContent = 'Nenhum evento recente — clique em Iniciar coleta para começar.'
        }

        const actionBtn = $('btn-dock-action')
        if (isActive) {
            actionBtn.textContent = 'Parar'
            actionBtn.className = 'btn-danger-glass btn-sm'
            actionBtn.disabled = false
        } else {
            actionBtn.textContent = 'Iniciar'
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

        const liveByEmail = new Map((state.points?.accounts || []).map(a => [a.email.toLowerCase(), a]))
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
                acc.geoLocale && acc.geoLocale !== 'auto' ? acc.geoLocale : 'Auto',
                acc.langCode || 'pt-BR',
                acc.level ? `Nível ${acc.level}${levelGoal ? ` (${levelGoal})` : ''}` : null,
                acc.proxy ? 'Proxy' : null
            ].filter(Boolean)
            info.appendChild(el('div', 'poster-meta', metaParts.join(' · ')))
            idCluster.appendChild(info)
            head.appendChild(idCluster)

            const accStatus =
                live?.status || (acc.lastSuccess === true ? 'completed' : acc.lastSuccess === false ? 'partial' : null)
            head.appendChild(el('span', `status-chip ${statusChipClass(accStatus)}`, translateOutcome(accStatus)))
            body.appendChild(head)

            // Health badge + Details trigger
            const health = evaluateAccountHealth(acc, live, sess)
            const healthRow = el('div', 'poster-health-row')
            const healthPill = el('span', `health-pill health-${health.kind}`, health.label)
            healthPill.title = health.reason
            const detailBtn = el('button', 'poster-detail-link', 'Detalhes')
            detailBtn.type = 'button'
            detailBtn.addEventListener('click', () => openAccountDetailModal(acc.email))
            healthRow.append(healthPill, detailBtn)
            body.appendChild(healthRow)

            // Score + clean meters
            const scoreBlock = el('div')
            const score = el('div', 'poster-score')
            const balance = live?.balance ?? acc.currentBalance ?? null
            const collected = live?.collected ?? acc.lastCollected ?? null
            score.appendChild(el('div', 'poster-balance tabular', balance !== null ? formatNumber(balance) : '—'))
            score.appendChild(
                el(
                    'div',
                    'poster-gain tabular',
                    collected !== null ? `+${formatNumber(collected)} pts` : `${acc.runs ?? 0} exec.`
                )
            )
            scoreBlock.appendChild(score)

            const meters = el('div', 'meter-stack')
            meters.style.marginTop = '12px'

            // Redemption Goal meter per account
            if (typeof balance === 'number' && Number.isFinite(balance)) {
                const goal = getGoalConfig()
                const goalPct = Math.min(100, Math.round((balance / goal.targetPoints) * 100))
                const remaining = Math.max(0, goal.targetPoints - balance)
                const avg = computeAccountDailyAvg(acc.email)
                const eta = remaining === 0 ? 'Pronta!' : avg ? `~${Math.ceil(remaining / avg)}d` : `${goalPct}%`
                meters.appendChild(
                    buildMeterRow(
                        `Meta · ${goal.name}`,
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
                    ? 'Desktop & Mobile'
                    : hasDesk
                      ? 'Desktop pronto'
                      : hasMob
                        ? 'Mobile pronto'
                        : 'Sem sessão'
            meters.appendChild(buildMeterRow('Sessões', sessLabel, sessPct, sessPct === 100 ? '#34d399' : '#38bdf8'))

            const comp = live?.completion?.counts || acc.lastCompletion?.counts
            const streaks = live?.streaks?.length ? live.streaks : acc.streaks || []
            if (comp && (comp.completed || comp.incomplete)) {
                const tot = (comp.completed || 0) + (comp.incomplete || 0)
                const pct = tot > 0 ? Math.round(((comp.completed || 0) / tot) * 100) : 0
                meters.appendChild(
                    buildMeterRow(
                        'Atividades',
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
                        'Cookies salvos',
                        `${deskCookies + mobCookies}`,
                        Math.min(100, deskCookies + mobCookies > 0 ? 100 : 0),
                        '#a78bfa'
                    )
                )
            }

            scoreBlock.appendChild(meters)
            body.appendChild(scoreBlock)

            const errText = live?.error || acc.lastError
            if (errText) {
                const errNode = el('div', 'poster-error')
                errNode.appendChild(el('span', 'poster-error-text', errText))
                errNode.title = `${errText} (clique para expandir)`
                errNode.addEventListener('click', () => errNode.classList.toggle('expanded'))
                body.appendChild(errNode)
            }

            // Actions (clean 2-row grid: primary Run/Redeem + secondary Login/Edit/Remove)
            const actions = el('div', 'poster-actions')
            const primaryRow = el('div', 'poster-actions-primary')
            const secondaryRow = el('div', 'poster-actions-secondary')

            const btnRun = el('button', 'btn-solid', 'Rodar')
            btnRun.type = 'button'
            btnRun.disabled = !isIdle
            btnRun.addEventListener('click', () => startRun({ accountIndex: acc.index }))

            const btnOpen = el('button', 'btn-glass', 'Resgatar')
            btnOpen.type = 'button'
            btnOpen.disabled = !hasDesk && !hasMob
            btnOpen.title = 'Abre o navegador já logado nesta conta'
            btnOpen.addEventListener('click', () => openSavedSession(acc.email, hasDesk ? 'desktop' : 'mobile'))

            const btnManual = el('button', 'btn-glass', 'Login')
            btnManual.type = 'button'
            btnManual.disabled = !isIdle
            btnManual.title = 'Abre login manual (Desktop e Mobile)'
            btnManual.addEventListener('click', () => startManualLogin(acc.email, 'both'))

            const btnEdit = el('button', 'btn-glass', 'Editar')
            btnEdit.type = 'button'
            btnEdit.disabled = !canEditAccounts
            btnEdit.addEventListener('click', () => openAccountModal(acc))

            const btnRemove = el('button', 'btn-danger-glass', 'Remover')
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

        // Final "+ Adicionar nova conta" 3D Poster Card
        const addWrap = el('div', 'poster-wrap')
        const addCard = el('article', 'poster-card poster-add')
        addCard.setAttribute('role', 'button')
        addCard.tabIndex = 0
        addCard.appendChild(el('div', 'poster-glare'))
        const addOrb = el('div', 'poster-add-orb', '+')
        const addTitle = el('div', 'poster-email', 'Adicionar nova conta')
        const addSub = el(
            'div',
            'poster-meta',
            'Salva no .env automaticamente com suporte a senha, TOTP, proxy ou login manual.'
        )
        addSub.style.maxWidth = '230px'
        addCard.append(addOrb, addTitle, addSub)
        const triggerAdd = () => {
            if (!canEditAccounts) {
                toast('Pare a execução atual ou habilite escrita de config para adicionar contas.', 'err')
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
            root.appendChild(el('div', 'glass-empty', 'Nenhuma conta ou sessão encontrada.'))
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
            titleBox.appendChild(el('div', 'poster-meta', acc ? 'Configurada no .env' : 'Apenas em sessions.db'))
            head.appendChild(titleBox)

            const btnDelete = el('button', 'btn-danger-glass btn-sm', 'Apagar sessões')
            btnDelete.type = 'button'
            btnDelete.disabled = !isIdle || (!rows.desktop && !rows.mobile)
            btnDelete.addEventListener('click', () => deleteAccountSessions(email))
            head.appendChild(btnDelete)
            card.appendChild(head)

            for (const platform of ['desktop', 'mobile']) {
                const row = rows[platform]
                const tile = el('div', 'session-tile')
                const info = el('div')
                info.appendChild(el('div', 'session-platform', platform === 'desktop' ? 'Desktop' : 'Mobile'))
                info.appendChild(
                    el(
                        'div',
                        'session-meta',
                        row?.hasStorageState
                            ? `${row.cookieCount ?? '?'} cookies · atualizado ${formatDate(row.updatedAt)}`
                            : 'Nenhuma sessão salva'
                    )
                )
                tile.appendChild(info)

                const btns = el('div', 'toolbar-actions')
                const btnOpen = el('button', 'btn-solid btn-sm', 'Abrir')
                btnOpen.type = 'button'
                btnOpen.disabled = !row?.hasStorageState
                btnOpen.addEventListener('click', () => openSavedSession(email, platform))

                const btnManual = el('button', 'btn-glass btn-sm', 'Login manual')
                btnManual.type = 'button'
                btnManual.disabled = !isIdle || !acc
                btnManual.addEventListener('click', () => startManualLogin(email, platform))

                btns.append(btnOpen, btnManual)
                tile.appendChild(btns)
                card.appendChild(tile)
            }

            if (acc) {
                const footer = el('div', 'session-footer')
                const btnManualBoth = el('button', 'btn-glass btn-sm', 'Login manual (Desktop + Mobile)')
                btnManualBoth.type = 'button'
                btnManualBoth.disabled = !isIdle
                btnManualBoth.addEventListener('click', () => startManualLogin(email, 'both'))

                const btnRegen = el('button', 'btn-glass btn-sm', 'Regenerar auto')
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
            input.placeholder = isRedacted ? 'Configurado (deixe em branco para manter)' : defaultPlaceholder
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
        optAll.textContent = 'Todas as contas'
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
        $('kpi-period-avg').textContent = `${formatNumber(avg)} pts/dia`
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
        const live = (state.points?.accounts || []).find(a => a.email.toLowerCase() === acc.email.toLowerCase())
        const sess = {}
        for (const s of state.sessions) {
            if (s.email.toLowerCase() === acc.email.toLowerCase()) sess[s.platform] = s
        }

        const health = evaluateAccountHealth(acc, live, sess)
        const balance = live?.balance ?? acc.currentBalance ?? null
        const collected = live?.collected ?? acc.lastCollected ?? null
        const avg = computeAccountDailyAvg(acc.email)
        const goal = getGoalConfig()

        $('detail-account-slot').textContent = `#${acc.index}`
        $('detail-account-health').className = `health-pill health-${health.kind}`
        $('detail-account-health').textContent = health.label
        $('detail-account-email').textContent = acc.email
        const meta = [
            acc.geoLocale && acc.geoLocale !== 'auto' ? acc.geoLocale : 'Região Auto',
            acc.langCode || 'pt-BR',
            acc.level ? `Nível ${acc.level}` : null,
            acc.lastRunAt ? `Última coleta: ${formatDate(acc.lastRunAt)}` : 'Ainda não executada'
        ].filter(Boolean)
        $('detail-account-sub').textContent = meta.join(' · ')

        $('detail-balance').textContent = balance !== null ? `${formatNumber(balance)} pts` : '—'
        $('detail-collected').textContent = collected !== null ? `+${formatNumber(collected)} pts` : '—'
        $('detail-avg').textContent = avg !== null ? `${formatNumber(avg)} pts/dia` : '—'

        // Goal box
        const goalBox = $('detail-goal-box')
        goalBox.replaceChildren()
        goalBox.appendChild(el('h3', '', `Meta de Resgate · ${goal.name}`))
        if (balance !== null) {
            const pct = Math.min(100, Math.round((balance / goal.targetPoints) * 100))
            const rem = Math.max(0, goal.targetPoints - balance)
            const etaText =
                rem === 0
                    ? 'Meta atingida! Pronta para resgatar'
                    : avg
                      ? `Faltam ${formatNumber(rem)} pts (~${Math.ceil(rem / avg)} dias)`
                      : `Faltam ${formatNumber(rem)} pts`
            goalBox.appendChild(
                buildMeterRow(
                    `${formatNumber(balance)} / ${formatNumber(goal.targetPoints)} pts`,
                    etaText,
                    pct,
                    rem === 0 ? '#34d399' : '#38bdf8'
                )
            )
        } else {
            goalBox.appendChild(el('div', 'poster-meta', 'Execute uma coleta para carregar o saldo desta conta.'))
        }

        // Breakdown by source
        const sourcesBox = $('detail-sources-box')
        sourcesBox.replaceChildren()
        sourcesBox.appendChild(el('h3', '', 'Pontos por fonte (última coleta)'))
        const bySource = live?.bySource || acc.lastPointsBySource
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
                    const label = SOURCE_LABELS[key] || key
                    list.appendChild(
                        buildMeterRow(
                            label,
                            `+${formatNumber(val)} pts`,
                            Math.round((val / maxSource) * 100),
                            colors[idx % colors.length]
                        )
                    )
                })
            sourcesBox.appendChild(list)
        } else {
            sourcesBox.appendChild(
                el('div', 'poster-meta', 'Sem detalhamento por fonte registrado na última execução.')
            )
        }

        // Streaks
        const streaksBox = $('detail-streaks-box')
        const streaks = live?.streaks?.length ? live.streaks : acc.streaks || []
        streaksBox.replaceChildren()
        if (streaks.length) {
            streaksBox.classList.remove('hidden')
            streaksBox.appendChild(el('h3', '', 'Streaks ativas'))
            const list = el('div', 'detail-streak-list')
            for (const s of streaks) {
                const label = `${s.label || s.partner || 'Streak'}: ${s.completedDays ?? 0}/${s.totalDays ?? '?'}${s.completedToday ? ' ✓' : ''}`
                list.appendChild(el('span', `health-pill ${s.completedToday ? 'health-ok' : 'health-warn'}`, label))
            }
            streaksBox.appendChild(list)
        } else {
            streaksBox.classList.add('hidden')
        }

        // Error box
        const errBox = $('detail-error-box')
        const errText = live?.error || acc.lastError
        if (errText) {
            errBox.textContent = `Último erro: ${errText}`
            errBox.classList.remove('hidden')
        } else {
            errBox.classList.add('hidden')
        }

        const isIdle = (state.status?.state || 'idle') === 'idle'
        const hasSession = Boolean(sess.desktop?.hasStorageState || sess.mobile?.hasStorageState)
        $('btn-detail-run').disabled = !isIdle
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
            root.appendChild(el('div', 'glass-empty', 'Nenhuma execução concluída registrada ainda.'))
        } else {
            for (const run of state.history) {
                const card = el('article', 'history-card')
                const head = el('div', 'history-head')
                const op = run.operation === 'session-regeneration' ? 'Regeneração de sessões' : 'Execução Rewards'
                head.appendChild(el('strong', '', `${op} · ${formatDate(run.startedAt)}`))

                const right = el('div', 'toolbar-actions')
                if (typeof run.collected === 'number') {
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
                            typeof acc.collected === 'number' ? `+${formatNumber(acc.collected)} pts` : null,
                            typeof acc.currentBalance === 'number' ? `saldo ${formatNumber(acc.currentBalance)}` : null,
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
            diagRoot.appendChild(el('div', 'glass-empty', 'Nenhuma captura de diagnóstico encontrada.'))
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
                if (entry.hasScreenshot) addLink('screenshot.png', 'Ver screenshot')
                if (entry.hasError) addLink('error.txt', 'Ver error.txt')
                if (entry.hasHtml) addLink('dump.html', 'Baixar dump.html')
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
            $('version-badge').textContent = `v${healthRes.data?.version || '5.1'}`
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
        } catch (err) {
            if (!/Token da API/.test(err.message)) {
                toast(`Erro ao atualizar dados: ${err.message}`, 'err')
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
            if (!/Token da API/.test(err.message)) {
                toast(`Não foi possível carregar config.json: ${err.message}`, 'err')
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
            $('sse-dot').className = 'status-dot dot-ok'
            $('sse-label').textContent = 'Ao vivo'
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

        es.addEventListener('exit', () => {
            refreshData()
        })

        es.onerror = () => {
            $('sse-dot').className = 'status-dot dot-warn'
            $('sse-label').textContent = 'Reconectando'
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
            toast(body.accountIndex ? `Coleta iniciada para a conta #${body.accountIndex}.` : 'Coleta iniciada!')
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function restartRun() {
        try {
            await api('/restart', { method: 'POST', body: {} })
            toast('Execução reiniciada.')
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function stopRun() {
        try {
            await api('/stop', { method: 'POST', body: { force: false } })
            toast('Sinal de parada enviado.')
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function openSavedSession(email, platform) {
        try {
            await api('/sessions/open', { method: 'POST', body: { email, platform } })
            toast(`Abrindo navegador (${platform}) para ${email}...`)
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function startManualLogin(email, platform) {
        try {
            const fresh = $('session-fresh-toggle').checked
            await api('/sessions/manual-login', { method: 'POST', body: { email, platform, fresh } })
            toast(`Login manual (${platform}) aberto para ${email}.`)
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function regenerateSessions(body = {}) {
        try {
            const fresh = $('session-fresh-toggle').checked
            await api('/sessions/regenerate', { method: 'POST', body: { platform: 'both', fresh, ...body } })
            toast('Regeneração de sessões iniciada.')
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function deleteAccountSessions(email) {
        if (!window.confirm(`Apagar todas as sessões salvas de ${email}?`)) return
        try {
            await api(`/sessions/${encodeURIComponent(email)}`, { method: 'DELETE' })
            toast(`Sessões de ${email} apagadas.`)
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function killBrowsers() {
        try {
            const { data } = await api('/sessions/kill-browsers', { method: 'POST', body: {} })
            toast(data?.output || 'Processos Chromium encerrados.')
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
            toast(
                warnCount
                    ? `Ajustes salvos com ${warnCount} aviso(s).`
                    : 'Ajustes salvos! Aplicam-se na próxima execução.'
            )
        } catch (err) {
            toast(`Erro ao salvar: ${err.message}`, 'err')
        }
    }

    async function syncConfig() {
        try {
            const headers = state.configRevision ? { 'If-Match': state.configRevision } : {}
            const { data } = await api('/config/sync', { method: 'POST', headers, body: {} })
            toast(
                data.patched
                    ? `Adicionadas ${data.addedKeys.length} chave(s) padrão ao config.json.`
                    : 'config.json já está atualizado.'
            )
            await loadConfig()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    function openAccountModal(account = null) {
        state.editingAccountIndex = account ? account.index : null
        const isEdit = Boolean(account)
        $('account-modal-title').textContent = isEdit ? `Editar conta #${account.index}` : 'Adicionar conta'
        $('btn-account-submit').textContent = isEdit ? 'Salvar alterações' : 'Adicionar conta'

        $('acc-email').value = account?.email || ''
        $('acc-password').value = ''
        $('acc-password').placeholder = isEdit
            ? account.hasPassword
                ? 'Deixe vazio para manter a senha atual'
                : 'Opcional — adicionar senha'
            : 'Deixe vazio para login sem senha'
        $('acc-password-hint').textContent = isEdit
            ? account.hasPassword
                ? 'Já existe uma senha salva para esta conta.'
                : 'Nenhuma senha configurada (modo sem senha / Authenticator).'
            : 'Opcional para contas com Authenticator / login manual.'
        $('acc-clear-password').checked = false
        $('acc-clear-password-wrap').classList.toggle('hidden', !(isEdit && account.hasPassword))

        $('acc-totp').value = ''
        $('acc-totp').placeholder = isEdit
            ? account.hasTotp
                ? 'Deixe vazio para manter o segredo atual'
                : 'Opcional — chave Base32'
            : 'Chave Base32 do Authenticator'
        $('acc-totp-hint').textContent = isEdit
            ? account.hasTotp
                ? 'Já existe um segredo TOTP salvo para esta conta.'
                : 'Nenhum segredo TOTP configurado.'
            : 'Usado para gerar códigos 2FA automaticamente.'
        $('acc-clear-totp').checked = false
        $('acc-clear-totp-wrap').classList.toggle('hidden', !(isEdit && account.hasTotp))

        $('acc-recovery').value = account?.recoveryEmail || ''
        $('acc-geo').value = account?.geoLocale || 'auto'
        $('acc-lang').value = account?.langCode || 'pt-BR'
        $('acc-fp-desktop').checked = account?.saveFingerprint?.desktop ?? true
        $('acc-fp-mobile').checked = account?.saveFingerprint?.mobile ?? true

        const proxy = account?.proxy || null
        $('acc-proxy-url').value = proxy?.url || ''
        $('acc-proxy-port').value = proxy?.port ? String(proxy.port) : ''
        $('acc-proxy-user').value = proxy?.username || ''
        $('acc-proxy-pass').value = ''
        $('acc-proxy-pass').placeholder = proxy?.hasCredentials ? 'Deixe vazio para manter' : 'Opcional'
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
                toast(`Conta #${data.account.index} (${data.account.email}) atualizada!`)
            } else {
                const { data } = await api('/accounts', { method: 'POST', body: payload })
                toast(
                    `Conta #${data.account.index} (${data.account.email}) adicionada! Use "Login" ou "Rodar" no cartão.`
                )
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
        $('delete-account-text').textContent =
            `Deseja remover a conta #${account.index} (${account.email}) do arquivo .env?`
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
            toast(`Conta #${account.index} (${account.email}) removida.`)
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
        }
    }

    async function retryPendingAccounts() {
        const pending = getPendingAccountIndexes()
        if (!pending.length) {
            toast('Todas as contas estão concluídas no momento.', 'ok')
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
            toast(`Reexecutando ${pending.length} conta(s) pendente(s)!`)
            refreshData()
        } catch (err) {
            toast(err.message, 'err')
        }
    }

    async function testWebhook(target, button) {
        if (button) button.disabled = true
        try {
            await api('/webhooks/test', { method: 'POST', body: { target } })
            toast(`Teste enviado para ${target.toUpperCase()} com sucesso!`, 'ok')
        } catch (err) {
            toast(`Falha ao testar ${target.toUpperCase()}: ${err.message}`, 'err')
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
                toast(`Erro ao salvar meta: ${err.message}`, 'err')
                return
            }
        }
        renderHeroAndStatus()
        renderAccounts()
        toast(`Meta atualizada: ${state.goal.name} (${formatNumber(state.goal.targetPoints)} pts).`, 'ok')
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
            toast(`Falha ao salvar preferência: ${err.message}`, 'err')
        }
    }

    function openBackupModal(mode) {
        state.backupMode = mode
        const isExport = mode === 'export'
        $('backup-modal-title').textContent = isExport ? 'Exportar backup criptografado' : 'Importar backup (.lumina)'
        $('backup-modal-sub').innerHTML = isExport
            ? 'Defina uma senha para proteger seu arquivo <code>.lumina</code> com criptografia AES-256-GCM.'
            : 'Informe a senha usada ao criar o arquivo <code>.lumina</code>. Um backup automático dos dados atuais será criado antes.'
        $('btn-backup-confirm').textContent = isExport
            ? 'Escolher destino e exportar'
            : 'Selecionar arquivo e restaurar'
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
            toast('Use uma senha com pelo menos 4 caracteres.', 'err')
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
                toast(result?.error || 'Não foi possível concluir a operação de backup.', 'err')
                return
            }
            closeBackupModal()
            if (mode === 'export') {
                toast(`Backup criptografado salvo (${result.fileCount} arquivo(s))!`, 'ok')
            } else {
                toast(`Backup restaurado (${result.restored.length} arquivo(s))! Recarregando dados…`, 'ok')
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
                toast('Nenhuma sessão salva encontrada. Faça login manual primeiro.', 'err')
                return
            }
            openSavedSession(target.email, target.platform)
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
                    toast(result?.error || 'Não foi possível importar da pasta selecionada.', 'err')
                    return
                }
                toast(`Dados migrados (${result.restored.join(', ')})!`, 'ok')
                await handleAfterDataRestore()
            } catch (err) {
                toast(err.message, 'err')
            } finally {
                btn.disabled = false
            }
        })

        // Desktop automation & notifications live auto-save
        $('desk-close-tray')?.addEventListener('change', e =>
            saveDesktopPatch({ closeToTray: e.target.checked }, 'Preferência da bandeja salva.')
        )
        $('desk-launch-login')?.addEventListener('change', e =>
            saveDesktopPatch({ launchAtLogin: e.target.checked }, 'Inicialização com o Windows atualizada.')
        )
        $('desk-prevent-sleep')?.addEventListener('change', e =>
            saveDesktopPatch({ preventSleepWhileRunning: e.target.checked }, 'Controle de suspensão atualizado.')
        )
        $('desk-sched-enabled')?.addEventListener('change', e =>
            saveDesktopPatch(
                { schedule: { enabled: e.target.checked } },
                e.target.checked ? 'Agendador automático ativado!' : 'Agendador automático desativado.'
            )
        )
        $('desk-sched-catchup')?.addEventListener('change', e =>
            saveDesktopPatch({ schedule: { catchUp: e.target.checked } }, 'Catch-up atualizado.')
        )
        $('desk-sched-time')?.addEventListener('change', e =>
            saveDesktopPatch({ schedule: { time: e.target.value } }, 'Horário do agendador atualizado.')
        )
        $('desk-sched-jitter')?.addEventListener('change', e =>
            saveDesktopPatch(
                { schedule: { jitterMinutes: parseInt(e.target.value, 10) || 0 } },
                'Variação aleatória atualizada.'
            )
        )
        document.querySelectorAll('#desk-sched-days .day-pill').forEach(btn => {
            btn.addEventListener('click', () => {
                btn.classList.toggle('active')
                const days = [...document.querySelectorAll('#desk-sched-days .day-pill.active')].map(b =>
                    Number(b.dataset.day)
                )
                if (!days.length) {
                    btn.classList.add('active')
                    toast('Mantenha pelo menos um dia selecionado.', 'err')
                    return
                }
                saveDesktopPatch({ schedule: { days } })
            })
        })
        $('desk-notif-silent')?.addEventListener('change', e =>
            saveDesktopPatch({ notifications: { silentMode: e.target.checked } }, 'Modo silencioso atualizado.')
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
            if (res?.ok) toast('Notificação enviada para o Windows!', 'ok')
            else toast('Notificações do sistema não estão disponíveis neste ambiente.', 'err')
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
                label.textContent = 'Verificando…'
                btn.title = info.message || 'Verificando atualizações no GitHub…'
                break
            case 'available':
                btn.classList.add('is-downloading')
                label.textContent = `v${info.availableVersion || 'nova'} encontrada`
                btn.title = info.message || 'Nova atualização encontrada.'
                break
            case 'downloading':
                btn.classList.add('is-downloading')
                label.textContent = `Baixando ${info.percent || 0}%`
                btn.title = info.message || 'Baixando atualização…'
                break
            case 'downloaded':
                btn.classList.add('is-ready')
                label.textContent = `Instalar v${info.availableVersion || 'nova'}`
                btn.title = 'Clique para reiniciar e instalar a atualização agora'
                break
            case 'not-available':
                btn.classList.add('is-ok')
                label.textContent = 'Atualizado'
                btn.title = info.message || 'Você já está na versão mais recente.'
                break
            case 'error':
                btn.classList.add('is-err')
                label.textContent = 'Atualizações'
                btn.title = info.message || 'Falha ao verificar atualizações. Clique para tentar novamente.'
                break
            case 'dev-mode':
                label.textContent = 'Modo Dev'
                btn.title = info.message || 'Auto-update ativo na versão instalada.'
                break
            default:
                label.textContent = 'Atualizações'
                btn.title = 'Clique para verificar atualizações no GitHub'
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
                toast('Chromium instalado e pronto para uso!', 'ok')
            }
            return
        }

        modal.classList.remove('hidden')
        const progress = Math.max(2, Math.min(100, Number(info.percent || 0)))
        bar.style.width = `${progress}%`
        pct.textContent = `${Math.round(progress)}%`
        status.textContent = info.message || 'Preparando navegador Chromium…'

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
            $('win-max-icon')?.classList.toggle('hidden', Boolean(isMax))
            $('win-restore-icon')?.classList.toggle('hidden', !isMax)
            const maxBtn = $('win-max')
            if (maxBtn) maxBtn.title = isMax ? 'Restaurar' : 'Maximizar'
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
                toast('Reiniciando para aplicar atualização…', 'ok')
                await desktop.installUpdate()
                return
            }
            const next = await desktop.checkForUpdates()
            renderDesktopUpdateState(next)
            if (next?.status === 'not-available') {
                toast(next.message || 'Você já está na versão mais recente.', 'ok')
            } else if (next?.status === 'dev-mode') {
                toast(next.message, 'ok')
            } else if (next?.status === 'error') {
                toast(next.message || 'Não foi possível verificar atualizações.', 'err')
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
                toast(`Atualização v${info.availableVersion} pronta! Clique na barra superior para instalar.`, 'ok')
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
            toast(`Falha ao inicializar integração desktop: ${err.message}`, 'err')
        }
    }

    async function bootstrap() {
        await initDesktopShell()
        populateGoalForm()
        await Promise.all([refreshData(), loadConfig()])
        connectEvents()
    }

    wireEvents()
    bootstrap()
    setInterval(refreshData, 15000)
})()
