<div align="center">

<img src="build/icon.png" alt="Lumina Rewards Logo" width="112" height="112" />

# Lumina Rewards

**Automação desktop nativa para Microsoft Rewards — com interface Liquid Glass, modos Browser e API, agendador inteligente, analytics, backup criptografado e auto-update.**

<p>
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/releases/latest">
    <img src="https://img.shields.io/github/v/release/oPaozinh0/Lumina-Rewards?style=for-the-badge&color=38bdf8&label=Release" alt="Latest Release" />
  </a>
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/releases">
    <img src="https://img.shields.io/github/downloads/oPaozinh0/Lumina-Rewards/total?style=for-the-badge&color=34d399&label=Downloads" alt="Downloads" />
  </a>
  <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20CLI%20%7C%20Docker-6366f1?style=for-the-badge" alt="Platform" />
  <img src="https://img.shields.io/badge/i18n-PT--BR%20%7C%20EN%20%7C%20ES-a78bfa?style=for-the-badge" alt="Languages" />
  <img src="https://img.shields.io/badge/Node.js-%3E%3D24-22c55e?style=for-the-badge&logo=node.js&logoColor=white" alt="Node.js >= 24" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-GPL--3.0-f59e0b?style=for-the-badge" alt="License GPL-3.0" />
  </a>
</p>

<p>
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/releases/latest"><strong>⬇️ Baixar Instalador Windows (.exe)</strong></a>
  &nbsp;·&nbsp;
  <a href="README.en.md"><strong>🇺🇸 English README</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/usage.md"><strong>📖 Guia Completo</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/control-api.md"><strong>🔌 Control API</strong></a>
  &nbsp;·&nbsp;
  <a href="https://github.com/oPaozinh0/Lumina-Rewards/issues"><strong>🐛 Reportar Bug</strong></a>
</p>

<br />

<img src="docs/assets/preview-dashboard.png" alt="Lumina Rewards — Painel Principal" width="100%" />

</div>

---

## ✨ Por que o Lumina?

O **Lumina Rewards** transforma a automação do Microsoft Rewards em um **aplicativo desktop nativo e completo**, sem precisar editar arquivos na mão nem ficar rodando comandos no terminal:

- **Instale e use em 1 minuto** — instalador nativo para Windows (`.exe`) com download automático do Chromium na primeira execução e **atualizações delta automáticas** direto do GitHub.
- **Cobertura máxima de pontos** — modo duplo **Browser** (Patchright stealth + GhostCursor) ou **API HTTP** ultraleve, cobrindo buscas Desktop/Mobile, Daily Set, Promoções, Punchcards, Check-In do Bing App, Read to Earn, Visual Search e Proteção de Streak.
- **Inteligência nos avisos** — classifica problemas por severidade (**aviso leve**, **alerta** ou **erro crítico**), entende limitações naturais do **Nível 1** (como buscas Mobile desbloqueadas apenas no Nível 2) e traduz tudo em linguagem humana.
- **Feito para rodar sozinho** — agendador diário no Windows com variação aleatória humana (_jitter_), recuperação de coleta perdida (_catch-up_), execução minimizada na bandeja e bloqueio de hibernação enquanto coleta.
- **Privacidade & portabilidade total** — suas contas, sessões e cookies ficam **100% locais** em `%APPDATA%\lumina-rewards`, com **backup criptografado `.lumina` (AES-256-GCM)** para migrar de PC sem perder nada.

---

## 📸 Galeria da Interface

<table>
  <tr>
    <td width="50%">
      <img src="docs/assets/preview-accounts.png" alt="Cartões 3D das Contas" />
      <p align="center"><strong>Cartões 3D &amp; Saúde das Contas</strong><br /><sub>Status individual, meta de resgate com previsão em dias, avisos humanizados por severidade e ações rápidas (Rodar, Resgatar, Login, Editar).</sub></p>
    </td>
    <td width="50%">
      <img src="docs/assets/preview-detail.png" alt="Detalhes da Conta e Avisos" />
      <p align="center"><strong>Detalhes da Conta &amp; Diagnóstico Claro</strong><br /><sub>Quebra de pontos por fonte, média diária real, avisos explicados em português/inglês/espanhol e gaveta técnica recolhível.</sub></p>
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <img src="docs/assets/preview-analytics.png" alt="Evolução de Pontos e Histórico" />
      <p align="center"><strong>Analytics 7/30 Dias &amp; Histórico de Execuções</strong><br /><sub>Gráfico interativo de evolução de pontos (geral ou por conta), KPIs do período, histórico detalhado e capturas de diagnóstico.</sub></p>
    </td>
  </tr>
</table>

---

## 🚀 Recursos Principais

### 🎯 Automação & Coleta de Pontos

- **Modo Duplo (`browser` e `api`)**: execute com Chromium furtivo (**Patchright** + **GhostCursor** + fingerprints persistentes) ou via modo API HTTP rápido com baixíssimo consumo de memória.
- **Atividades completas**: Daily Set, Mais Promoções, Punchcards (com resgate automático), Pontos Bônus, Explore on Bing, Visual Search, **Check-In Diário do Bing App** e **Read to Earn**.
- **Buscas Desktop & Mobile**: termos localizados pelo país/idioma da conta, rolagem e cliques aleatórios, busca paralela opcional e reconhecimento automático de contas **Nível 1** (sem alertas falsos para cota Mobile).
- **Proteção de Streak**: ativa e verifica a proteção de sequência automaticamente via API.
- **Multi-contas, 2FA e Proxies**: gerencie múltiplas contas direto pela interface, com suporte a senha, **TOTP (2FA automático)**, login manual com Authenticator/Passkey, **sessões persistentes** (`sessions.db`) e proxy individual (HTTP/SOCKS5).

### 🖥️ Aplicativo Desktop Nativo (Windows)

- **Barra superior personalizada** estilo Liquid Glass com indicador de versão, botão de **Auto-Update**, seletor rápido de idioma (`PT / EN / ES`), atalho para a pasta de dados e minimizar para a bandeja.
- **Agendador automático integrado**: defina horário base, dias da semana, variação aleatória humana (`± minutos`) e _catch-up_ automático caso o computador estivesse desligado.
- **Integração completa com o Windows**: iniciar minimizado com o sistema, fechar para a bandeja (_System Tray_) com menu contextual vivo, barra de progresso no ícone da barra de tarefas, notificações nativas (com modo silencioso) e `powerSaveBlocker` para impedir hibernação durante a coleta.
- **Abrir para Resgate em 1 clique**: abre o navegador já autenticado na sessão salva da conta escolhida para resgatar Gift Cards e prêmios sem precisar fazer login novamente.

### 📊 Painel, Alertas & Internacionalização

- **Meta de Resgate com ETA**: acompanhe o progresso de cada conta até o prêmio desejado (ex.: _Gift Card R$30 — 5.000 pts_) com estimativa automática em dias baseada na sua média real.
- **Reexecução Inteligente**: o botão _"Reexecutar pendentes"_ roda apenas as contas que realmente tiveram erro crítico ou cooldown — ignorando contas já concluídas ou apenas com avisos informativos leves.
- **Webhooks Visuais**: configure **Discord**, **Telegram** e **Ntfy** direto na aba _Ajustes_, com proteção de segredos e botão **"Testar envio"** ao vivo.
- **Console ao Vivo (SSE)**: acompanhe todos os eventos do bot em tempo real com filtros por nível (`Todos`, `Info+`, `Avisos`, `Erros`) e busca instantânea.
- **Internacionalização completa (`pt-BR`, `en`, `es`)**: interface, avisos, datas/números, bandeja, agendador, notificações nativas, diálogos de backup e auto-updater traduzidos de ponta a ponta — com troca instantânea sem recarregar.

### 🔐 Segurança & Backup Criptografado

- **Backup `.lumina` com AES-256-GCM**: exporte e restaure contas (`.env`), `config.json`, sessões (`sessions.db`), histórico e preferências em um único arquivo protegido por senha (derivação de chave via `scrypt`).
- **Migração de pasta local**: importe configurações e sessões diretamente de uma instalação antiga ou clone do repositório em 1 clique.
- **Dados fora do executável**: tudo é salvo em `%APPDATA%\lumina-rewards` (ou no diretório definido em `REWARDS_DATA_DIR`), preservando seus dados entre atualizações e reinstalações.

---

## 📦 Instalação

### Opção 1 — Instalador Desktop para Windows (Recomendado)

1. Acesse a página de [**Última Release**](https://github.com/oPaozinh0/Lumina-Rewards/releases/latest) e baixe **`Lumina-Setup-x.y.z.exe`**.
2. Execute o instalador e abra o **Lumina** pelo atalho criado na Área de Trabalho ou Menu Iniciar.
3. Na primeira execução, o Lumina baixa automaticamente o Chromium otimizado em segundo plano (feito apenas uma vez).
4. Clique em **`+ Adicionar conta`**, informe seu e-mail (e senha/TOTP se desejar, ou use **Login manual**) e clique em **Iniciar coleta**.

> [!TIP]
> Novas versões são detectadas automaticamente pelo botão **Atualizações** na barra superior do Lumina e aplicadas em segundo plano usando downloads incrementais (`.blockmap`).

---

### Opção 2 — Rodar pelo Código-Fonte (Windows / Linux / macOS)

Requer **Node.js 24** ou superior.

```bash
git clone https://github.com/oPaozinh0/Lumina-Rewards.git
cd Lumina-Rewards
npm ci
npm run install:browser
npm run build
```

> Em sistemas **Linux**, instale também as dependências de sistema do Chromium com `npx patchright install --with-deps chromium`.

Depois escolha como prefere executar:

```bash
# Abrir o aplicativo desktop (Electron) em modo desenvolvimento
npm run desktop

# Ou iniciar apenas o painel web + Control API no navegador
npm run ui

# Ou executar somente o bot em linha de comando (CLI)
cp env.example .env
cp config.example.json config.json
npm start
```

---

### Opção 3 — Docker (Servidor / 24x7)

Crie seu `.env` a partir de `env.example`, ajuste o fuso horário e agendamento em [compose.yaml](compose.yaml) e suba o container:

```bash
docker compose up -d --build
docker compose logs -f
```

Os dados persistem nos volumes `./config`, `./sessions` e `./diagnostics`. Veja mais detalhes em [docs/usage.md](docs/usage.md#docker) e [docs/control-api.md](docs/control-api.md#docker).

---

## ⚙️ Principais Configurações

Todas as opções podem ser editadas visualmente na aba **Ajustes** do Lumina ou diretamente no arquivo `config.json`:

| Opção                             | Descrição                                                                                                    |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `rewardsMode`                     | `"browser"` (Chromium com GhostCursor — recomendado) ou `"api"` (requisições HTTP leves)                     |
| `headless`                        | Executa o navegador oculto em segundo plano (`true`) ou visível (`false`)                                    |
| `clusters`                        | Quantidade de contas processadas em paralelo                                                                 |
| `workers`                         | Liga/desliga cada atividade individualmente (Daily Set, Buscas, Read to Earn, Check-In, Visual Search, etc.) |
| `accountDelay` / `taskDelay`      | Intervalos aleatórios entre contas e tarefas para comportamento natural                                      |
| `searchSettings.searchDelay`      | Intervalo entre buscas para reduzir chance de cooldown da Microsoft                                          |
| `searchSettings.useAccountLocale` | Seleciona termos de busca no idioma/país da conta                                                            |
| `ensureStreakProtection`          | Mantém a proteção de sequência ativada automaticamente                                                       |
| `webhook`                         | Alertas configuráveis para **Discord**, **Telegram** e **Ntfy**                                              |

Consulte a referência completa em [docs/usage.md](docs/usage.md#settings-reference) e todos os endpoints da API em [docs/control-api.md](docs/control-api.md).

---

## 🛠️ Comandos para Desenvolvedores

| Comando                                         | O que faz                                                                   |
| ----------------------------------------------- | --------------------------------------------------------------------------- |
| `npm run desktop`                               | Compila TypeScript/UI e abre o Lumina Desktop (Electron)                    |
| `npm run ui`                                    | Inicia o servidor Control API com o painel web e abre no navegador          |
| `npm run build`                                 | Compila o projeto (`tsc`) e copia assets para `dist/`                       |
| `npm run check`                                 | Executa `build`, `check:api`, `eslint` e `prettier --check`                 |
| `npm run desktop:build`                         | Gera o instalador Windows `release/Lumina-Setup-<versão>.exe` + `.blockmap` |
| `npm run desktop:release`                       | Compila localmente e publica a release no GitHub via GitHub CLI (`gh`)      |
| `npm run manual-login -- email --platform both` | Abre login manual via CLI para Desktop e Mobile                             |
| `npm run kill-chrome-win`                       | Encerra instâncias travadas do Chromium no Windows                          |

### Publicando uma nova versão localmente (sem GitHub Actions)

O script [releaseDesktop.js](scripts/main/releaseDesktop.js) gera o instalador, calcula os hashes SHA-512 (`latest.yml`) para o `electron-updater` e publica direto via `gh cli`:

```bash
# Compila tudo e publica uma nova release no GitHub
npm run desktop:release -- --notes "Resumo das novidades"

# Ou apenas publica um build já gerado em release/
npm run desktop:release -- --skip-build --notes "Resumo das novidades"
```

---

## 📁 Estrutura de Dados Locais

No aplicativo Desktop, os arquivos pessoais ficam isolados da pasta de instalação:

- **Windows:** `%APPDATA%\lumina-rewards\`
    - `.env` — contas e credenciais (nunca compartilhadas)
    - `config.json` — ajustes do bot e webhooks
    - `desktop-settings.json` — idioma, agendador, meta de resgate e preferências do Windows
    - `sessions/sessions.db` — cookies e fingerprints persistentes (SQLite)
    - `config/run-history.json` — histórico usado nos gráficos de Analytics
    - `diagnostics/` — capturas opcionais de erro para depuração

> [!IMPORTANT]
> Nunca compartilhe seus arquivos `.env`, `sessions.db` ou backups `.lumina` (nem sua senha) em issues ou repositórios públicos.

---

## ⚠️ Aviso & Licença

- Este projeto é fornecido apenas para fins **educacionais e de automação pessoal**. O uso de ferramentas automatizadas pode violar os Termos de Uso do Microsoft Rewards — utilize por sua conta e risco e com intervalos conservadores.
- **Autor:** [**oPaozinh0**](https://github.com/oPaozinh0)
- **Créditos:** Construído sobre a base open-source [Microsoft-Rewards-Script](https://github.com/TheNetsky/Microsoft-Rewards-Script) sob a licença GPL-3.0.
- **Licença:** [GNU General Public License v3.0 or later (GPL-3.0-or-later)](LICENSE).
