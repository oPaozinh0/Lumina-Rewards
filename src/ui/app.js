;(() => {
    const TOKEN_STORAGE_KEY = 'mrs_ui_api_token'
    const MAX_CLIENT_LOGS = 800
    const OUTER_RING_CIRCUMFERENCE = 414.7
    const INNER_RING_CIRCUMFERENCE = 326.7

    const state = {
        token: localStorage.getItem(TOKEN_STORAGE_KEY) || '',
        authRequired: false,
        status: null,
        points: null,
        accounts: [],
        accountsWritable: false,
        editingAccountIndex: null,
        deletingAccount: null,
        sessions: [],
        history: [],
        diagnostics: [],
        config: null,
        configRevision: null,
        configWritable: false,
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

        $('config-readonly-banner').classList.toggle('hidden', state.configWritable)
        $('btn-config-save').disabled = !state.configWritable
        $('btn-config-sync').disabled = !state.configWritable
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
            }
        }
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
                api('/history?limit=15'),
                api('/diagnostics')
            ])

            state.authRequired = Boolean(healthRes.data?.authRequired)
            $('btn-token-modal').classList.toggle('hidden', !state.authRequired)
            $('version-badge').textContent = `v${healthRes.data?.version || '5'}`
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
        if (name === 'settings' && !state.config) loadConfig()
    }

    function wireEvents() {
        document.querySelectorAll('.nav-btn').forEach(btn => {
            btn.addEventListener('click', () => selectTab(btn.dataset.tab))
        })

        $('btn-start-all').addEventListener('click', () => startRun({}))
        $('btn-restart').addEventListener('click', restartRun)
        $('btn-stop').addEventListener('click', stopRun)
        $('btn-kill-browsers').addEventListener('click', killBrowsers)
        $('btn-refresh-all').addEventListener('click', refreshData)
        $('btn-refresh-sessions').addEventListener('click', refreshData)
        $('btn-refresh-history').addEventListener('click', refreshData)
        $('btn-regen-all').addEventListener('click', () => regenerateSessions({}))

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
        desktop.onUpdateStatus(info => {
            const prev = currentUpdateState?.status
            renderDesktopUpdateState(info)
            if (info?.status === 'downloaded' && prev !== 'downloaded') {
                toast(`Atualização v${info.availableVersion} pronta! Clique na barra superior para instalar.`, 'ok')
            }
        })
        desktop.onBrowserSetup(renderBrowserSetup)

        try {
            const [appInfo, managedToken, isMax, initialUpdate, browserStatus] = await Promise.all([
                desktop.getAppInfo(),
                desktop.getApiToken(),
                desktop.isMaximized(),
                desktop.getUpdateState(),
                desktop.getBrowserStatus()
            ])
            if (appInfo?.version && $('tb-version')) {
                $('tb-version').textContent = `v${appInfo.version}`
            }
            if (managedToken) {
                state.token = managedToken
            }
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
        await Promise.all([refreshData(), loadConfig()])
        connectEvents()
    }

    wireEvents()
    bootstrap()
    setInterval(refreshData, 15000)
})()
