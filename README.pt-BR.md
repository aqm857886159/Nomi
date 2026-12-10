<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi: Canvas de vídeo com IA de nível profissional. Sem assinatura. O canvas do Nomi com seis planos gerados." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — Canvas de vídeo com IA de nível profissional. Sem assinatura.</h1>

<p align="center">
  Conecte seu próprio relay, chave de API ou ComfyUI local. Do roteiro ao corte final em um só lugar; você paga apenas ao canal de modelos que escolher.<br />
  Código aberto (AGPL-3.0), local-first, para macOS e Windows.
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="https://nomiaqm.com/en/">Site</a> ·
  <a href="https://nomiaqm.com/en/features">Recursos</a> ·
  <a href="https://nomiaqm.com/en/models">Modelos</a> ·
  <a href="https://nomiaqm.com/en/pricing">Preços</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Início rápido</a> ·
  <a href="https://nomiaqm.com/en/docs">Documentação</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Notas de versão</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">Espelho AtomGit</a> ·
  <a href="#comunidade">Comunidade</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Última versão" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Plataforma" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="Licença" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ Assistir ao filme completo de 90s (01:30 · com áudio)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 direto</a> ·
  <a href="https://nomiaqm.com/?film=1#film">Versão em chinês (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

## Em resumo

- **O que é:** um canvas desktop de vídeo com IA de nível profissional. Divida uma história em planos, gere quadros-chave e vídeo por plano, organize tudo em uma linha do tempo real e exporte em MP4.
- **Preço:** o Nomi em si é gratuito: sem conta Nomi e sem taxa de assinatura. Conecte sua própria chave de API (BYOK) ou conta pré-paga por uso (como o APIMart integrado), veja o custo estimado antes de clicar em Gerar e pague apenas ao canal de modelos que escolher.
- **Conectar:** APIMart integrado, Kie.ai, Volcano Engine, ModelScope, RunningHub, qualquer endpoint ou relay compatível com OpenAI e importação em um clique de fluxos ComfyUI locais ou na nuvem.
- **Agentes:** orquestração por agente integrada ao canvas mais um servidor MCP que permite que Claude Code, Codex ou Cursor controlem o Nomi.
- **Local-first:** um projeto é uma pasta comum no seu disco; as chaves ficam armazenadas criptografadas na sua máquina.
- **Plataformas:** macOS (Apple Silicon e Intel) e Windows.
- **Licença:** AGPL-3.0-only desde 2026-08-01. Versões até a v0.18.1 foram publicadas sob Apache-2.0 e mantêm essa licença.
- **Nome:** este Nomi é um aplicativo de vídeo com IA. Não tem relação com o chatbot companheiro Nomi AI em nomi.ai.
- **Explore nomiaqm.com:** [Recursos](https://nomiaqm.com/en/features) · [Modelos](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Habilidades](https://nomiaqm.com/en/skills) · [Preços](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Início rápido](https://nomiaqm.com/en/quickstart) · [Documentação](https://nomiaqm.com/en/docs) · [Notas de versão](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## Download

| Sistema | Build | Download |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

Os alvos de lançamento suportados são macOS arm64/x64 e Windows x64. Instaladores para Linux, Windows arm64 e macOS universal não são publicados no momento.

<details>
<summary><b>Primeira execução no macOS</b></summary>

O build atual para macOS **não é assinado nem notarizado com Apple Developer ID**, então o macOS pode bloqueá-lo na primeira abertura. Use apenas os downloads diretos acima ou links do site oficial do Nomi e do repositório no GitHub.

1. Baixe o DMG correspondente, abra-o e arraste o **Nomi** para **Applications** na janela.
2. Abra o Nomi em Applications. Se o macOS disser **“Nomi” Not Opened**, clique em **Done**, abra **System Settings → Privacy & Security**, role até **Security**, clique em **Open Anyway** ao lado da mensagem do Nomi e confirme. A partir do macOS 15, clicar com o botão direito no app e escolher **Open** não ultrapassa mais esse aviso; no macOS 14 e anteriores ainda funciona.

Somente se o macOS disser que o Nomi está “danificado”, confirme primeiro que o instalador veio de um link oficial do Nomi e depois execute:

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

Não desative o Gatekeeper globalmente. Para atualizar, baixe o DMG correspondente, encerre o Nomi, arraste o novo Nomi para Applications e escolha **Replace**.
</details>

<details>
<summary><b>Primeira execução no Windows</b></summary>

O instalador não possui assinatura Authenticode. No aviso do SmartScreen, escolha **More info** → **Run anyway**.
</details>

## Início rápido

1. **Conecte um modelo.** Escolha o APIMart integrado e cole uma chave, ou adicione seu próprio relay, endpoint compatível com OpenAI ou ComfyUI local ou na nuvem. Prefere não configurar manualmente? Entregue [Deixe sua IA conectar o Nomi](docs/integrate-with-your-agent-en.md) ao Claude Code ou Codex.
2. **Diga o que você quer fazer.** Digite no painel do agente ou comece por uma história no storyboard.
3. **Dirija e exporte.** Guarde as tomadas de que gostar, organize a linha do tempo e exporte em MP4.

> **Transparência:** o link da APIMart contém um código de indicação. Você sempre paga diretamente aos provedores com sua própria chave. O Nomi nunca faz proxy nem revende inferência, e todo provedor pode ser trocado pelo seu próprio endpoint.

Mais: [início rápido](https://nomiaqm.com/en/quickstart) · [recursos](https://nomiaqm.com/en/features) · [modelos](https://nomiaqm.com/en/models) · [prompts](https://nomiaqm.com/en/prompts) · [habilidades](https://nomiaqm.com/en/skills) · [preços](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [conecte seu primeiro modelo (inglês)](docs/guide/model-connection-en.md) · [guia do usuário](docs/user-guide.md) · [provedores](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## Patrocinadores

Os patrocinadores ajudam a manter o Nomi gratuito e de código aberto. Um patrocínio nunca compra destaque padrão nem rota obrigatória: você conecta apenas o que escolher, com sua própria chave, e paga diretamente a eles. [Quer aparecer aqui?](#comunidade)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — acesse mais de 400 modelos líderes de IA (mais de 8.000 versões, incluindo Seedance, Kling, MiniMax, Nano Banana, Veo e mais) por uma única API, com alta concorrência, cobrança elástica conforme o uso, criptografia de ponta a ponta e teste gratuito da API. O Nomi já inclui o RunningHub como provedor opcional — basta colar sua própria chave de API Enterprise-Shared para usar. <b><a href="https://www.runninghub.ai/call-api?source=github">Testar a API gratuitamente →</a></b> (descontos e testes gratuitos: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Obrigado à RunningHub por patrocinar o Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plataforma de API focada em vídeo com IA e geração com referência de múltiplas imagens: Seedance 2.0 / 2.5, Wan 3, MiniMax e outros modelos principais, compatível com OpenAI e pagamento conforme o uso. O Nomi ainda não possui preset integrado para ela; clique em <b>Let AI connect it for me</b> e Claude Code ou Codex fazem a integração com sua chave. Obrigado à Gway por patrocinar o Nomi! <i>(Os links da Gway contêm um código de indicação.)</i></td>
</tr>
</table>

## O que você pode fazer

### Divida a história em planos, um por linha

<img src="docs/assets/readme/en/storyboard.webp" alt="A tabela de storyboard: um plano por linha com prompt, modelo, duração e barra de referências no topo" width="100%" />

A tabela de storyboard coloca cada plano em uma linha: descrição, modelo, duração e proporção, e gera tudo em lote. A faixa no topo, «Keep consistent across shots», guarda cartões de referência de personagens, cenários e objetos; trave um deles e todo plano que o utilizar fará referência a ele.

### Canvas e lista: o mesmo conjunto de planos, duas formas de visualizar

<img src="docs/assets/readme/en/canvas.webp" alt="O canvas de geração com seis nós de plano" width="100%" />

Conecte, ramifique e agrupe nós livremente no canvas. Um nó guarda todas as versões anteriores quando você o regenera, para que você possa voltar atrás e trocar a versão principal.

<img src="docs/assets/readme/en/list.webp" alt="A visualização em lista: os mesmos planos em cartões, com Generate all" width="100%" />

O ícone ao lado de «Generate» na barra superior alterna para lista: os mesmos planos em visão geral; abra um para ver a imagem grande e gerar ali mesmo.

### Peça ao agente e decida quando o dinheiro é gasto

<img src="docs/assets/readme/en/agent.webp" alt="O menu de permissões do agente: Ask first e Auto-run" width="100%" />

O agente lê seu roteiro e canvas, divide planos, organiza gerações e a linha do tempo. Dois modos:

- **Ask first** (padrão). Edições reversíveis como reescrever texto ou posicionar nós acontecem diretamente. Tudo o que gera conteúdo ou não pode ser desfeito aguarda primeiro sua confirmação.
- **Auto-run**. A geração começa imediatamente, sem confirmação a cada vez. Se um plano falhar repetidamente ou uma geração sair do planejado, ele para e pergunta a você. Você pode clicar em Parar a qualquer momento. Gerar a partir de um plano de storyboard no seu documento ainda pede confirmação uma vez por lote. Nesse modo, ações irreversíveis continuam sendo confirmadas todas as vezes.

Quando o agente não tem certeza, ele pergunta a você ou mostra um plano para confirmar antes de agir.

### Veja a estimativa antes de gerar

<img src="docs/assets/readme/en/price.webp" alt="O selo de estimativa e dica ao lado do botão enviar" width="100%" />

O botão de enviar mostra uma estimativa de custo para o plano que você está prestes a gerar (com alternância de unidade entre créditos, CNY ou USD quando disponível). Os valores são estimativas calculadas pela tarifa pública da APIMart e são registrados pelo valor real cobrado pela APIMart após a conclusão.

### Conecte o que você já usa

<img src="docs/assets/readme/en/comfyui.webp" alt="Configurações: ComfyUI local ou na nuvem com Import custom workflow" width="100%" />

- **APIMart**, integrado: uma chave para os principais modelos de vídeo, imagem e áudio.
- **Qualquer endpoint ou relay compatível com OpenAI.** Modelo novo hoje? Clique em **Let AI connect it for me** e Claude Code ou Codex pesquisam o endpoint, parâmetros e IDs de modelo; você cola a chave na própria página do Nomi (o assistente nunca a vê), um teste real é executado e o modelo entra na lista assim que funciona.
- **ComfyUI**, local, LAN ou nuvem, sem chave. Cole um `workflow.json` (ou um `workflow_api.json` exportado); o Nomi verifica contra o `/object_info` daquela máquina e informa nós ou modelos ausentes na hora. Fluxos que exigem nós personalizados não instalados não serão executados.

### E mais

- **Modo amostra (Sample mode):** renderize primeiro uma amostra 480p mais barata (como Seedance 2.5 Sample mode) e atualize para 1080p HD com um clique assim que gostar do movimento e do enquadramento.
- **Separação de camadas (Layer split):** divida uma imagem gerada em imagem base e camadas transparentes para mover, redimensionar, excluir ou pintar no quadro branco.
- **@ referência e `/` predefinições:** mencione um arquivo com `@` no prompt (ou digite `/` no campo do agente para habilidades e predefinições de prompt) para que a geração o referencie diretamente.
- **Linha do tempo:** envie imagens, clipes, áudio e legendas gerados para a linha do tempo em um clique, edite e exporte em MP4.
- **Traga seu próprio agente:** um servidor MCP permite que Claude Code, Codex ou Cursor operem o Nomi, reaproveitando os créditos incluídos na sua assinatura de agente. Veja [Deixe sua IA conectar o Nomi](docs/integrate-with-your-agent-en.md).
- **Seu:** um projeto é uma pasta comum no seu disco: canvas, storyboard, linha do tempo, cada arquivo gerado e o filme exportado. Sem conta. A coleta de feedback de dados é anunciada no aplicativo antes de qualquer envio. Dependendo da sua região, começa ativada ou desativada, e você pode desativá-la a qualquer momento em Settings → Privacy & diagnostics. Chaves de API, seus arquivos, imagens e vídeos nunca são coletados.

## Preços na APIMart

Os valores abaixo são estimativas lidas na [página de preços da APIMart](https://apimart.ai/pricing) em 2026-12-07 junto com o «preço oficial» listado ao lado na mesma página. Tarifas mudam; sua própria conta e a estimativa no aplicativo prevalecem. Veja a página completa [Preços transparentes](https://nomiaqm.com/en/pricing) para mais modelos principais e fontes.

| Modelo · especificação | Preço APIMart | Preço oficial (conforme página da APIMart) |
|---|---|---|
| Kling 3.0 · 720p, mudo | $0.0672 / segundo | $0.084 / segundo |
| Kling 3.0 · 1080p, mudo | $0.0896 / segundo | $0.112 / segundo |
| Nano Banana Pro · 1K / 2K | $0.1072 / imagem | $0.134 / imagem |
| Nano Banana Pro · 4K | $0.192 / imagem | $0.24 / imagem |
| GPT Image 2 (canal oficial) · saída de imagem | $24 / milhão de tokens | $30 / milhão de tokens |

## Comunidade

- Dúvidas, fluxos de trabalho, próximos passos: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Bugs e pedidos de recursos: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Notas de versão e demos curtas: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Usuários do WeChat podem escanear para entrar no grupo de usuários (à esquerda). Se o código do grupo tiver expirado, adicione o mantenedor (à direita) em **TZ857886159**.

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg" alt="QR Code do WeChat do grupo de usuários do Nomi" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="QR Code do WeChat do mantenedor do Nomi" width="180" /></a>
</p>

Encontrou um bug? O código é aberto — envie o erro e o [prompt de correção de issues](docs/guide/codex-issue-fix-prompt-en.md) para o Claude Code ou Codex, e ele frequentemente consegue corrigi-lo para você. Qualquer problema que afete todos, conte para nós para entrar na linha principal.

## Para equipes

**Builds personalizados**, **integrações**, **implantação conforme à AGPL** e **iteração contínua** para equipes que querem o Nomi dentro de um fluxo de produção real. [Discutir um projeto](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — o formulário é público, portanto compartilhe apenas um resumo não confidencial e nunca publique credenciais, contatos privados, detalhes de orçamento ou informações protegidas por NDA.

## Desenvolvedores

Requer Node.js 22+ e pnpm.

```bash
git clone https://github.com/aqm857886159/Nomi.git
cd Nomi
corepack enable
pnpm install
pnpm dev
```

```text
electron/    Electron main process, local runtime, storage, and model calls
src/         React + Vite + Tailwind workbench
skills/      Skill Pack v2; see docs/skill-pack-format.md
```

Verificações úteis: `pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

Ferramentas de pesquisa (para buscar o que criadores dizem no Douyin / Xiaohongshu / Bilibili / X) leem sua chave apenas da variável de ambiente `TIKHUB_API_KEY` — veja [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md).

## Contribuir

Relatos de bugs, propostas de recursos, documentação e contribuições de código são bem-vindos. Colaboradores não precisam assinar CLA; contribuições são aceitas sob AGPL-3.0-only.

- [Relatar um bug](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Solicitar um recurso](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Fazer uma pergunta ou compartilhar uma ideia](https://github.com/aqm857886159/Nomi/discussions)

## Licença

As versões atuais são licenciadas sob AGPL-3.0-only; versões históricas publicadas sob Apache-2.0 mantêm sua licença original.

Veja [LICENSE](LICENSE). Serviços pagos podem incluir desenvolvimento personalizado, integração, implantação, treinamento e iteração contínua em conformidade com a AGPL. O Nomi não oferece uma distribuição de código fechado que retenha o código-fonte correspondente.
