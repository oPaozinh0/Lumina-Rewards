import { readJsonObject, rejectUnknownFields, requestError, sendJson } from '../http.js'
import { readConfig } from '../configEditor.js'

const ALLOWED_TARGETS = new Set(['discord', 'telegram', 'ntfy'])

function validateHttpUrl(value, label) {
    let parsed
    try {
        parsed = new URL(value)
    } catch {
        throw requestError(`URL inválida para ${label}.`)
    }
    if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw requestError(`${label} deve usar protocolo http:// ou https://.`)
    }
    return parsed.toString()
}

async function postWithTimeout(url, init) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 10000)
    try {
        const response = await fetch(url, { ...init, signal: controller.signal })
        const body = await response.text().catch(() => '')
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}${body ? `: ${body.slice(0, 160)}` : ''}`)
        }
        return response.status
    } finally {
        clearTimeout(timer)
    }
}

async function testDiscord(cfg, message) {
    const url = typeof cfg?.url === 'string' ? cfg.url.trim() : ''
    if (!url) throw requestError('URL do webhook Discord não configurada. Salve primeiro nos Ajustes.')
    const validUrl = validateHttpUrl(url, 'Discord')
    const status = await postWithTimeout(validUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            embeds: [
                {
                    title: 'Lumina — Teste de Webhook',
                    description: message,
                    color: 0x38bdf8
                }
            ],
            allowed_mentions: { parse: [] }
        })
    })
    return { target: 'discord', ok: true, status }
}

async function testTelegram(cfg, message) {
    const botToken = typeof cfg?.botToken === 'string' ? cfg.botToken.trim() : ''
    const chatId = cfg?.chatId !== undefined && cfg?.chatId !== null ? String(cfg.chatId).trim() : ''
    if (!botToken || !chatId) {
        throw requestError('Informe Bot Token e Chat ID do Telegram e salve antes de testar.')
    }
    const url = `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`
    const status = await postWithTimeout(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            chat_id: chatId,
            text: `✨ Lumina — Teste de Webhook\n${message}`
        })
    })
    return { target: 'telegram', ok: true, status }
}

async function testNtfy(cfg, message) {
    const rawUrl = typeof cfg?.url === 'string' ? cfg.url.trim().replace(/\/+$/, '') : ''
    if (!rawUrl) throw requestError('URL do servidor Ntfy não configurada. Salve primeiro nos Ajustes.')
    const topic = typeof cfg?.topic === 'string' ? cfg.topic.trim().replace(/^\/+/, '') : ''
    const endpoint = validateHttpUrl(topic ? `${rawUrl}/${topic}` : rawUrl, 'Ntfy')
    /** @type {Record<string, string>} */
    const headers = {
        'Content-Type': 'text/plain; charset=utf-8',
        Title: typeof cfg?.title === 'string' && cfg.title.trim() ? cfg.title.trim() : 'Lumina — Teste'
    }
    if (Array.isArray(cfg?.tags) && cfg.tags.length) headers.Tags = cfg.tags.join(',')
    if (cfg?.priority) headers.Priority = String(cfg.priority)
    if (typeof cfg?.token === 'string' && cfg.token.trim()) headers.Authorization = `Bearer ${cfg.token.trim()}`

    const status = await postWithTimeout(endpoint, {
        method: 'POST',
        headers,
        body: message
    })
    return { target: 'ntfy', ok: true, status }
}

export function createWebhookRoutes({ projectRoot, pm, allowConfigWrite = false }) {
    return async (req, res, _url, method, pathname) => {
        if (method === 'POST' && pathname === '/webhooks/test') {
            if (!allowConfigWrite) {
                return sendJson(res, 403, {
                    error: 'Webhook testing requires local config write permissions.'
                })
            }
            const body = await readJsonObject(req)
            rejectUnknownFields(body, ['target'])
            const target = typeof body.target === 'string' ? body.target.trim().toLowerCase() : ''
            if (!ALLOWED_TARGETS.has(target)) {
                throw requestError('`target` must be one of: discord, telegram, ntfy.')
            }
            const { data: config } = readConfig(projectRoot)
            const webhook = config?.webhook ?? {}
            const now = new Date().toLocaleString('pt-BR')
            const message = `Notificação de teste enviada pelo Lumina em ${now}. Seus alertas estão funcionando!`

            let result
            if (target === 'discord') result = await testDiscord(webhook.discord, message)
            else if (target === 'telegram') result = await testTelegram(webhook.telegram, message)
            else result = await testNtfy(webhook.ntfy, message)

            pm.note('info', `Test webhook sent successfully to ${target}.`)
            return sendJson(res, 200, result)
        }

        return sendJson(res, 404, { error: 'Not found', path: pathname })
    }
}
