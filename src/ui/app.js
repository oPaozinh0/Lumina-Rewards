;(() => {
    const TOKEN_STORAGE_KEY = 'mrs_ui_api_token'
    const MAX_CLIENT_LOGS = 800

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
        const el = document.createElement('div')
        el.className = `toast toast-${kind}`
        el.textContent = message
        container.appendChild(el)
        setTimeout(() => {
            el.remove()
        }, 4200)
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
            const msg = data?.error || data?.message || `HTTP ${res.status}`
            throw new Error(msg)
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
        if (h > 0) return `API ativa há ${h}h ${m}m`
        if (m > 0) return `API ativa há ${m}m ${s}s`
        return `API ativa há ${s}s`
    }

    function translateState(raw) {
        switch (raw) {
            case 'idle':
                return 'Parado'
            case 'starting':
                return 'Iniciando'
            case 'running':
                return 'Em execução'
            case 'stopping':
                return 'Parando'
            default:
                return raw || 'Desconhecido'
        }
    }

    function statusPillClass(status) {
        if (status === 'completed') return 'pill-ok'
        if (status === 'partial' || status === 'cancelled') return 'pill-warn'
        if (status === 'failed' || status === 'interrupted') return 'pill-err'
        return 'pill-muted'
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
        return map[status] || status || '—'
    }

    function el(tag, className, text) {
        const node = document.createElement(tag)
        if (className) node.className = className
        if (text !== undefined) node.textContent = text
        return node
    }

    function renderStatus() {
        const st = state.status
        if (!st) return
        const procState = st.state || 'idle'
        const badge = $('bot-state-badge')
        badge.textContent = translateState(procState)
        badge.className = `state-badge state-${procState}`

        const isIdle = procState === 'idle' && !st.shuttingDown
        const isActive = procState === 'running' || procState === 'starting'
        $('btn-start-all').disabled = !isIdle || state.accounts.length === 0
        $('btn-restart').disabled = st.shuttingDown || procState === 'stopping' || state.accounts.length === 0
        $('btn-stop').disabled = !isActive
        const canEditAccounts = isIdle && state.accountsWritable
        $('btn-add-account').disabled = !canEditAccounts
        $('btn-add-account-sessions').disabled = !canEditAccounts

        const banner = $('live-banner')
        const run = st.run
        if (!isIdle && run) {
            banner.classList.remove('hidden')
            const opLabel = run.operation === 'session-regeneration' ? 'Regenerando sessões' : 'Executando Rewards'
            $('live-banner-title').textContent = run.live?.currentAccount
                ? `${opLabel} — ${run.live.currentAccount}`
                : opLabel
            if (run.pendingDelay) {
                $('live-banner-sub').textContent =
                    `Aguardando ${run.pendingDelay.seconds}s antes de iniciar ${run.pendingDelay.nextEmail || 'próxima conta'}...`
            } else {
                const seen = run.accountsSeen ?? 0
                const total = run.accountsTotal ?? state.accounts.length
                $('live-banner-sub').textContent = `Contas processadas: ${seen}/${total}`
            }
            const gained = run.collected ?? run.live?.gained ?? 0
            $('live-banner-meta').textContent = `+${formatNumber(gained)} pts | PID ${st.pid ?? '—'}`
        } else {
            banner.classList.add('hidden')
        }
    }

    function renderKpis() {
        $('kpi-accounts').textContent = String(state.accounts.length)
        const activeSessions = state.sessions.filter(s => s.hasStorageState).length
        $('kpi-sessions').textContent = String(activeSessions)
        $('kpi-sessions-sub').textContent = `${state.sessions.length} registro(s) no banco`

        const collected = state.points?.collected ?? state.status?.run?.collected ?? state.history?.[0]?.collected ?? 0
        $('kpi-points').textContent = `+${formatNumber(collected)}`
        $('kpi-points-sub').textContent = state.points?.live
            ? 'execução em andamento'
            : state.status?.run?.finished
              ? `última execução (${translateOutcome(state.status.run.status)})`
              : 'última execução'

        if (state.config) {
            $('kpi-mode').textContent = state.config.rewardsMode === 'api' ? 'API' : 'Browser'
            $('kpi-mode-sub').textContent = state.config.headless ? 'janela oculta (headless)' : 'janela visível'
        }
    }

    function renderAccounts() {
        const grid = $('accounts-grid')
        grid.replaceChildren()
        const isIdle = (state.status?.state || 'idle') === 'idle'
        const canEditAccounts = isIdle && state.accountsWritable
        if (!state.accounts.length) {
            const empty = el('div', 'empty-state')
            empty.appendChild(
                el('div', '', 'Nenhuma conta configurada ainda. Adicione sua primeira conta Microsoft clicando abaixo.')
            )
            if (canEditAccounts) {
                const btn = el('button', 'btn btn-primary btn-sm mt-sm', '+ Adicionar primeira conta')
                btn.type = 'button'
                btn.addEventListener('click', () => openAccountModal(null))
                empty.appendChild(btn)
            }
            grid.appendChild(empty)
            return
        }

        const liveByEmail = new Map((state.points?.accounts || []).map(a => [a.email.toLowerCase(), a]))
        const sessionsByEmail = new Map()
        for (const s of state.sessions) {
            const key = s.email.toLowerCase()
            if (!sessionsByEmail.has(key)) sessionsByEmail.set(key, {})
            sessionsByEmail.get(key)[s.platform] = s
        }

        for (const acc of state.accounts) {
            const live = liveByEmail.get(acc.email.toLowerCase())
            const sess = sessionsByEmail.get(acc.email.toLowerCase()) || {}
            const card = el('article', 'account-card')

            const head = el('div', 'account-head')
            const left = el('div')
            left.appendChild(el('div', 'account-email', `#${acc.index} · ${acc.email}`))
            const metaParts = [
                acc.geoLocale ? `Região: ${acc.geoLocale}` : null,
                acc.langCode ? `Idioma: ${acc.langCode}` : null,
                acc.level ? `Nível ${acc.level}` : null,
                acc.proxy ? 'Proxy ativo' : null
            ].filter(Boolean)
            left.appendChild(el('div', 'account-meta', metaParts.join(' · ')))
            head.appendChild(left)

            const accStatus =
                live?.status || (acc.lastSuccess === true ? 'completed' : acc.lastSuccess === false ? 'partial' : null)
            head.appendChild(
                el('span', `pill ${statusPillClass(accStatus)}`, accStatus ? translateOutcome(accStatus) : 'Aguardando')
            )
            card.appendChild(head)

            const stats = el('div', 'account-stats')
            const balance = live?.balance ?? acc.pointsProgress ?? null
            const collected = live?.collected ?? acc.lastCollected ?? null
            const s1 = el('div')
            s1.appendChild(el('div', 'stat-label', 'Saldo'))
            s1.appendChild(el('div', 'stat-value', balance !== null ? formatNumber(balance) : '—'))
            const s2 = el('div')
            s2.appendChild(el('div', 'stat-label', 'Coletado'))
            s2.appendChild(
                el('div', 'stat-value accent-emerald', collected !== null ? `+${formatNumber(collected)}` : '—')
            )
            const s3 = el('div')
            s3.appendChild(el('div', 'stat-label', 'Execuções'))
            s3.appendChild(el('div', 'stat-value', String(acc.runs ?? 0)))
            stats.append(s1, s2, s3)
            card.appendChild(stats)

            const tags = el('div', 'tag-row')
            const addSessPill = (label, row) => {
                if (row?.hasStorageState) {
                    tags.appendChild(el('span', 'pill pill-ok', `${label}: ${row.cookieCount ?? '?'} cookies`))
                } else {
                    tags.appendChild(el('span', 'pill pill-muted', `${label}: sem sessão`))
                }
            }
            addSessPill('Desktop', sess.desktop)
            addSessPill('Mobile', sess.mobile)

            const streaks = live?.streaks?.length ? live.streaks : acc.streaks || []
            for (const st of streaks) {
                const text = `${st.label || st.partner}: ${st.completedDays ?? '?'}/${st.totalDays ?? '?'}${st.completedToday ? ' ✓' : ''}`
                tags.appendChild(el('span', `pill ${st.completedToday ? 'pill-ok' : 'pill-info'}`, text))
            }

            const comp = live?.completion || acc.lastCompletion
            if (comp?.counts) {
                if (comp.counts.completed) {
                    tags.appendChild(el('span', 'pill pill-ok', `${comp.counts.completed} ok`))
                }
                if (comp.counts.incomplete) {
                    tags.appendChild(el('span', 'pill pill-warn', `${comp.counts.incomplete} incompletas`))
                }
            }
            card.appendChild(tags)

            const errText = live?.error || acc.lastError
            if (errText) {
                card.appendChild(el('div', 'account-error', errText))
            }

            const actions = el('div', 'account-actions')
            const btnRun = el('button', 'btn btn-primary btn-sm', 'Rodar conta')
            btnRun.type = 'button'
            btnRun.disabled = !isIdle
            btnRun.addEventListener('click', () => startRun({ accountIndex: acc.index }))

            const btnOpen = el('button', 'btn btn-secondary btn-sm', 'Abrir navegador')
            btnOpen.type = 'button'
            btnOpen.disabled = !sess.desktop?.hasStorageState && !sess.mobile?.hasStorageState
            btnOpen.title = 'Abre o Microsoft Rewards já logado (ideal para resgatar prêmios)'
            btnOpen.addEventListener('click', () =>
                openSavedSession(acc.email, sess.desktop?.hasStorageState ? 'desktop' : 'mobile')
            )

            const btnManual = el('button', 'btn btn-ghost btn-sm', 'Login manual')
            btnManual.type = 'button'
            btnManual.disabled = !isIdle
            btnManual.addEventListener('click', () => startManualLogin(acc.email, 'both'))

            const btnEdit = el('button', 'btn btn-ghost btn-sm', 'Editar')
            btnEdit.type = 'button'
            btnEdit.disabled = !canEditAccounts
            btnEdit.addEventListener('click', () => openAccountModal(acc))

            const btnRemove = el('button', 'btn btn-danger btn-sm', 'Remover')
            btnRemove.type = 'button'
            btnRemove.disabled = !canEditAccounts
            btnRemove.addEventListener('click', () => openDeleteAccountModal(acc))

            actions.append(btnRun, btnOpen, btnManual, btnEdit, btnRemove)
            card.appendChild(actions)
            grid.appendChild(card)
        }
    }

    function renderSessions() {
        const root = $('sessions-list')
        root.replaceChildren()
        const isIdle = (state.status?.state || 'idle') === 'idle'

        const emails = new Set(state.accounts.map(a => a.email))
        for (const s of state.sessions) emails.add(s.email)

        if (!emails.size) {
            root.appendChild(el('div', 'empty-state', 'Nenhuma conta ou sessão encontrada.'))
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

            const head = el('div', 'account-head')
            const titleBox = el('div')
            titleBox.appendChild(el('div', 'account-email', acc ? `#${acc.index} · ${email}` : email))
            titleBox.appendChild(el('div', 'account-meta', acc ? 'Configurada no .env' : 'Apenas em sessions.db'))
            head.appendChild(titleBox)

            const btnDelete = el('button', 'btn btn-danger btn-sm', 'Apagar sessões')
            btnDelete.type = 'button'
            btnDelete.disabled = !isIdle || (!rows.desktop && !rows.mobile)
            btnDelete.addEventListener('click', () => deleteAccountSessions(email))
            head.appendChild(btnDelete)
            card.appendChild(head)

            for (const platform of ['desktop', 'mobile']) {
                const row = rows[platform]
                const box = el('div', 'session-row')
                const info = el('div')
                info.appendChild(el('div', 'session-platform', platform === 'desktop' ? 'Desktop' : 'Mobile'))
                info.appendChild(
                    el(
                        'div',
                        'session-info',
                        row?.hasStorageState
                            ? `${row.cookieCount ?? '?'} cookies · atualizado ${formatDate(row.updatedAt)}`
                            : 'Nenhuma sessão salva'
                    )
                )
                box.appendChild(info)

                const btns = el('div', 'section-actions')
                const btnOpen = el('button', 'btn btn-secondary btn-sm', 'Abrir')
                btnOpen.type = 'button'
                btnOpen.disabled = !row?.hasStorageState
                btnOpen.addEventListener('click', () => openSavedSession(email, platform))

                const btnManual = el('button', 'btn btn-ghost btn-sm', 'Login manual')
                btnManual.type = 'button'
                btnManual.disabled = !isIdle || !acc
                btnManual.addEventListener('click', () => startManualLogin(email, platform))

                btns.append(btnOpen, btnManual)
                box.appendChild(btns)
                card.appendChild(box)
            }

            if (acc) {
                const footer = el('div', 'account-actions')
                const btnManualBoth = el('button', 'btn btn-ghost btn-sm', 'Login manual (Desktop + Mobile)')
                btnManualBoth.type = 'button'
                btnManualBoth.disabled = !isIdle
                btnManualBoth.addEventListener('click', () => startManualLogin(email, 'both'))

                const btnRegen = el('button', 'btn btn-ghost btn-sm', 'Regenerar auto')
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
        const mini = $('mini-log-list')
        const full = $('full-log-list')
        const query = state.logSearch.trim().toLowerCase()

        const filtered = state.logs.filter(entry => {
            if (!levelMatches((entry.level || 'info').toLowerCase(), state.logLevel)) return false
            if (!query) return true
            const hay =
                `${entry.user || ''} ${entry.platform || ''} ${entry.title || ''} ${entry.message || ''} ${entry.raw || ''}`.toLowerCase()
            return hay.includes(query)
        })

        full.replaceChildren(...filtered.map(buildLogRow))
        if ($('log-autoscroll').checked) {
            full.scrollTop = full.scrollHeight
        }

        const recent = state.logs.slice(-14)
        mini.replaceChildren(...recent.map(buildLogRow))
        mini.scrollTop = mini.scrollHeight

        const errBadge = $('tab-errors-badge')
        if (state.errorCount > 0) {
            errBadge.textContent = String(state.errorCount)
            errBadge.classList.remove('hidden')
        } else {
            errBadge.classList.add('hidden')
        }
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

        const roBanner = $('config-readonly-banner')
        roBanner.classList.toggle('hidden', state.configWritable)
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
            root.appendChild(el('div', 'empty-state', 'Nenhuma execução concluída registrada ainda.'))
        } else {
            for (const run of state.history) {
                const card = el('article', 'history-card')
                const head = el('div', 'history-head')
                const left = el('div')
                const op = run.operation === 'session-regeneration' ? 'Regeneração de sessões' : 'Execução Rewards'
                left.appendChild(el('strong', '', `${op} · ${formatDate(run.startedAt)}`))
                head.appendChild(left)

                const right = el('div', 'section-actions')
                if (typeof run.collected === 'number') {
                    right.appendChild(el('span', 'pill pill-ok', `+${formatNumber(run.collected)} pts`))
                }
                right.appendChild(el('span', `pill ${statusPillClass(run.status)}`, translateOutcome(run.status)))
                head.appendChild(right)
                card.appendChild(head)

                if (run.accounts?.length) {
                    const list = el('div', 'history-accounts')
                    for (const acc of run.accounts) {
                        const row = el('div', 'history-acc-row')
                        row.appendChild(el('span', '', acc.email))
                        const details = [
                            typeof acc.collected === 'number' ? `+${formatNumber(acc.collected)} pts` : null,
                            typeof acc.currentBalance === 'number' ? `saldo ${formatNumber(acc.currentBalance)}` : null,
                            acc.durationSeconds ? `${Math.round(acc.durationSeconds)}s` : null,
                            translateOutcome(acc.status)
                        ]
                            .filter(Boolean)
                            .join(' · ')
                        row.appendChild(el('span', 'muted', details))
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
            diagRoot.appendChild(el('div', 'empty-state', 'Nenhuma captura de diagnóstico encontrada.'))
        } else {
            for (const entry of state.diagnostics) {
                const card = el('article', 'diag-card')
                const head = el('div', 'history-head')
                head.appendChild(el('strong', '', entry.name))
                head.appendChild(el('span', 'muted', formatDate(entry.createdAt)))
                card.appendChild(head)
                if (entry.error) {
                    card.appendChild(el('div', 'diag-error', entry.error))
                }
                const links = el('div', 'section-actions')
                const addLink = (file, label) => {
                    const a = document.createElement('a')
                    a.className = 'btn btn-ghost btn-sm'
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

            renderStatus()
            renderKpis()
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
            renderKpis()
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
            $('sse-dot').className = 'dot dot-ok'
            $('sse-label').textContent = 'Conectado ao vivo'
        })

        es.addEventListener('hello', event => {
            try {
                const payload = JSON.parse(event.data)
                if (payload.status) {
                    state.status = payload.status
                    renderStatus()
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
                    renderStatus()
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
            $('sse-dot').className = 'dot dot-warn'
            $('sse-label').textContent = 'Reconectando...'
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
            toast(body.accountIndex ? `Execução iniciada para a conta #${body.accountIndex}.` : 'Execução iniciada!')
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
            renderKpis()
            const warnCount = data.warnings?.length || 0
            toast(
                warnCount
                    ? `Configurações salvas com ${warnCount} aviso(s). Aplicam-se na próxima execução.`
                    : 'Configurações salvas! Aplicam-se na próxima execução.'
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

    function selectTab(name) {
        document.querySelectorAll('.tab').forEach(btn => {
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
                    `Conta #${data.account.index} (${data.account.email}) adicionada! Use "Login manual" ou "Rodar conta".`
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

    function wireEvents() {
        document.querySelectorAll('.tab').forEach(btn => {
            btn.addEventListener('click', () => selectTab(btn.dataset.tab))
        })

        $('btn-start-all').addEventListener('click', () => startRun({}))
        $('btn-restart').addEventListener('click', restartRun)
        $('btn-stop').addEventListener('click', stopRun)
        $('btn-kill-browsers').addEventListener('click', killBrowsers)
        $('btn-refresh-all').addEventListener('click', refreshData)
        $('btn-refresh-sessions').addEventListener('click', refreshData)
        $('btn-refresh-history').addEventListener('click', refreshData)
        $('btn-open-logs-tab').addEventListener('click', () => selectTab('logs'))
        $('btn-regen-all').addEventListener('click', () => regenerateSessions({}))

        $('btn-config-save').addEventListener('click', saveConfig)
        $('btn-config-reload').addEventListener('click', loadConfig)
        $('btn-config-sync').addEventListener('click', syncConfig)

        document.querySelectorAll('.chip[data-level]').forEach(btn => {
            btn.addEventListener('click', () => {
                document.querySelectorAll('.chip[data-level]').forEach(b => b.classList.remove('active'))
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

    async function bootstrap() {
        await Promise.all([refreshData(), loadConfig()])
        connectEvents()
    }

    wireEvents()
    bootstrap()
    setInterval(refreshData, 15000)
})()
