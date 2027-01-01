export default {
  file: 'docs/readme/README.pt-BR.md',
  language: 'Português',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: 'Uma foto do produto, um&nbsp;anúncio&nbsp;pronto',
  lede: 'Crie as cenas em um canvas e monte tudo na linha do tempo, em&nbsp;um&nbsp;só&nbsp;app.<br>Sem assinatura. Você&nbsp;paga&nbsp;só&nbsp;os&nbsp;modelos&nbsp;que&nbsp;usa.<br>Grátis e de código aberto. Seus vídeos ficam no&nbsp;seu&nbsp;computador.',
  download: { mac: 'Baixar para Mac', windows: 'Baixar para Windows' },
  links: { film: 'Ver&nbsp;o&nbsp;vídeo&nbsp;do&nbsp;Nomi', intel: 'Mac&nbsp;com&nbsp;Intel', guide: 'Guia&nbsp;de&nbsp;instalação' },
  coverAlt: 'O cliente quer mudar algo? Refaça só aquela cena. Um anúncio de perfume acima da linha do tempo: na cena 3, o mesmo frasco sai de uma geleira e vai para um vulcão.',
  films: { tempo: 'Relógio', apex: 'Carro esportivo', roast: 'Café', ember: 'Perfume' },
  adAlt: 'Uma foto de um creme para as mãos, três cenas feitas a partir dela e o anúncio vertical pronto com legendas.',
  adPrice: ({ roughUsd, tier }) => `Gerar a foto do produto e as três cenas custou cerca&nbsp;de&nbsp;${roughUsd}&nbsp;em&nbsp;${tier}.`,
  nav: { made: 'Como&nbsp;foram&nbsp;feitos', can: 'O&nbsp;que&nbsp;mais', cost: 'Preço', download: 'Baixar', questions: 'Perguntas', sponsors: 'Patrocinadores', community: 'Comunidade' },
  headings: {
    made: 'Como estes vídeos foram feitos', can: 'O que mais dá para fazer', cost: 'Quanto custa', download: 'Baixar e instalar', guide: 'Guia de instalação', after: 'Depois de instalar',
    questions: 'Perguntas frequentes', sponsors: 'Patrocinadores', community: 'Comunidade', teams: 'Para equipes', developers: 'Desenvolvedores', license: 'Contribuir e licença',
  },
  made: {
    note: ({ roughUsd }) => `**O anúncio de creme para as mãos** (o que fica embaixo dos botões de download) foi feito de verdade no Nomi. Bastaram cinco mensagens; a foto do produto e as três cenas foram geradas por IA, e essa primeira rodada de imagens custou cerca de ${roughUsd} ([a conta está mais abaixo](#quanto-custa)). Desde então mudamos duas coisas: a última cena foi refeita a partir da mesma foto e teve as bordas cortadas, e a música foi trocada por uma faixa de uso comercial gratuito. O projeto vem com o app, então é só abrir e conferir.

**Os vídeos do relógio, do carro esportivo, do café e do perfume** são demos de 90 segundos, feitas para mostrar como o app funciona. Os projetos, os materiais, algumas respostas do assistente e os valores foram preparados antes. Os anúncios que aparecem neles combinam renderização 3D, composição e geração por IA e não foram feitos do começo ao fim no Nomi, então não se guie pelo preço do creme para as mãos.

A interface é real o tempo todo, e o tempo de espera foi cortado. Os recursos e preços reais dependem da sua versão e dos modelos&nbsp;que&nbsp;você&nbsp;usa.`,
    said: `Estas são as duas primeiras das cinco mensagens que geraram o anúncio de creme para as mãos:`,
    opening: () => [
      'Vendo um creme para as mãos chamado Donghe, bisnaga metálica branca, tampa verde-escura. Ainda não tenho foto do produto, então faça primeiro uma em fundo branco…',
      'Com essa foto, faça um anúncio vertical de 15 segundos para o TikTok. Comece com mãos secas e rachadas no inverno, depois o creme sendo espalhado, e termine com o produto e uma frase…',
    ],
    canvas: '**No canvas,** a foto do produto alimenta as três cenas, então, onde quer que apareça, é a mesma bisnaga.',
    canvasAlt: 'O canvas do Nomi: a foto de uma bisnaga de creme para as mãos ligada a três cenas, mãos secas, o creme saindo da bisnaga e o produto perto da janela.',
    edit: ({ filmSeconds }) => `**Na linha do tempo,** as três cenas, as legendas e a música estão montadas em ${filmSeconds} segundos e prontas para exportar.`,
    editAlt: 'O editor do Nomi: o anúncio vertical pronto na prévia e, abaixo, legendas, cenas e música na linha do tempo.',
    yours: (site) => `Depois de instalar o Nomi, este projeto é a primeira coisa que você vê. Mudar uma legenda ou colocar suas próprias fotos não custa nada. Não gostou de uma cena? [Refaça só ela](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: ['Você quer', 'No Nomi'],
    rows: (site) => [
      ['Manter o produto e as pessoas iguais em todas as cenas', `Dê a cada um uma imagem de referência. Toda cena em que ele aparece usa essa imagem automaticamente. [Como funciona (inglês)](${site}/docs/guides/consistent-product-character)`],
      ['Testar barato primeiro', 'Alguns modelos de vídeo têm um modo de amostra: confira o movimento e o enquadramento em 480p e depois gere a versão em alta qualidade com um clique.'],
      [`Decidir onde fica a câmera`, `Posicione pessoas, objetos, luzes e uma câmera em uma cena 3D e entregue ao modelo aquele quadro ou aquele movimento como referência. No app isso se chama 3D-BOX.`],
      ['Mudar só uma parte da imagem', 'Separe a imagem em camadas e mova, redimensione, apague ou pinte só uma. O resultado é salvo como uma nova versão.'],
      ['Deixar o trabalho pesado com o assistente', 'Ele lê seu roteiro, divide em cenas, cria as imagens e monta a linha do tempo. Por padrão, pergunta antes de gastar.'],
      ['Terminar o vídeo no mesmo lugar', 'Vídeo, imagens, música e legendas têm cada um sua faixa. Vertical, quadrado ou horizontal, exportado em MP4.'],
      [`Usar os modelos que você já tem`, `Entre os provedores integrados estão APIMart, Kie.ai, Volcano Engine, ModelScope e RunningHub. O ComfyUI também funciona, na sua máquina ou na nuvem, assim como [a maioria dos outros provedores](#perguntas-frequentes).`],
    ],
    models: (site) => `Modelos de vídeo, imagem e áudio integrados, incluindo Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream e Suno. [Ver todos os modelos](${site}/models)`,
    more: (site) => `Em inglês: [todos os recursos](${site}/features) · [prompts](${site}/prompts) · [habilidades](${site}/skills) · [guias](${site}/docs)`,
  },
  cost: {
    free: `O Nomi é grátis. Não precisa criar conta nem pagar assinatura. O serviço que você escolher cobra pelo uso dos modelos de IA. Se já usa um serviço compatível com o Nomi, conecte-o diretamente. Se ele exigir uma chave de API, cole sua própria chave no Nomi. [Como conseguir a sua](#depois-de-instalar)`,
    example: `Isto é o que custaram as imagens do anúncio de creme para as mãos, feitas uma vez do começo ao fim:`,
    head: ['O quê', 'Como se calcula', 'Custo'],
    photo: ['Foto do produto', '1 imagem'],
    shots: ({ shots, seconds, tier, rate }) => [`Três cenas, Seedance 2.0 mini, ${tier}`, `${shots} cenas × ${seconds} segundos ×&nbsp;${rate}`],
    total: 'Total',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `Refazer cenas é à parte, e conversar com o assistente também: aquelas cinco mensagens, no ${chatModel}, saíram por cerca de ${chat} a preço de tabela.`,
    after: ({ asOf }) => `A tarifa de vídeo corresponde ao preço público da APIMart em ${asOf('pt-BR')}. Para a foto, foi o valor que realmente nos cobraram. Os preços podem mudar e o valor final é o que o provedor cobrar.`,
    consent: 'Quando há uma estimativa de custo disponível para o modelo, ela aparece ao lado do botão de enviar. Por padrão, nada é gasto até você aprovar, e o que é enviado é exatamente o que você aprovou.',
    disclosure: `**Transparência:** se o serviço exigir uma chave, use a sua e pague diretamente ao provedor. O Nomi não intermedeia pagamentos nem revende nada. Você pode substituir qualquer provedor pela sua própria API. O link da APIMart nesta página contém um código de indicação.`,
    more: (site) => `Em inglês: [tabela de preços](${site}/pricing)`,
  },
  install: {
    latest: (site) => `Clique no nome de um arquivo para baixar a versão mais recente. O que mudou em cada versão está no [histórico de mudanças](${site}/changelog) (em inglês).`,
    head: ['Sistema', 'Build', 'Download'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Instaladores para Linux, Windows arm64 e macOS universal não são publicados no momento. A interface do app está em inglês e chinês.',
    unsigned: 'Os instaladores ainda não são assinados, então seu sistema vai barrar o Nomi na primeira abertura. Abra os passos do seu sistema e siga-os para liberar.',
    mac: { title: `Primeira execução no macOS`, before: `O build atual para macOS **não é assinado nem notarizado com Apple Developer ID**, então o macOS pode bloqueá-lo na primeira abertura. Use apenas os downloads diretos acima ou links do site oficial do Nomi e do repositório no GitHub.

1. Baixe o DMG correspondente, abra-o e arraste o **Nomi** para **Applications** na janela.
2. Abra o Nomi em Applications. Se o macOS disser **“Nomi” Not Opened**, clique em **Done**, abra **System Settings → Privacy & Security**, role até **Security**, clique em **Open Anyway** ao lado da mensagem do Nomi e confirme. A partir do macOS 15, clicar com o botão direito no app e escolher **Open** não ultrapassa mais esse aviso; no macOS 14 e anteriores ainda funciona.

Somente se o macOS disser que o Nomi está “danificado”, confirme primeiro que o instalador veio de um link oficial do Nomi e depois execute:`, after: `Não desative o Gatekeeper globalmente. Para atualizar, baixe o DMG correspondente, encerre o Nomi, arraste o novo Nomi para Applications e escolha **Replace**.` },
    windows: { title: `Primeira execução no Windows`, body: `O instalador não possui assinatura Authenticode. No aviso do SmartScreen, escolha **More info** → **Run anyway**.` },
    slow: '**Download lento?** Os botões e a tabela acima baixam de nomiaqm.com. Se o download parar no meio, retome pela lista de downloads do navegador em vez de começar de novo. Se mesmo assim não terminar, avise no [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions).',
    after: ({ signup }) => [
      '**Abra o vídeo do creme para as mãos** que vem com o app, mude uma legenda e dê play. Sem conta, sem pagar nada.',
      [
        `**Conecte um modelo para criar cenas novas.** Abra **Settings → Models** no Nomi. Se já usa um serviço compatível com o Nomi, conecte-o diretamente. Caso contrário, escolha um provedor que ofereça os modelos de que você precisa. Veja como fazer usando a APIMart como exemplo.`,
        `**Cadastre-se.** Abra uma conta na [APIMart](${signup}) ou entre, se já tiver uma.`,
        `**Coloque crédito.** O site lista Visa, Mastercard, Alipay e PayPal; quais aparecem depende de onde você está. Não há mensalidade, a cobrança é pelo uso, e dá para pedir de volta o que não usou em até 7 dias depois da recarga.`,
        `**Pegue sua chave.** Crie uma na página **API Keys** da APIMart e copie; ela começa com \`sk-\`. De volta ao Nomi, na página **Connect APIMart**, cole no campo **After step 3, paste your key here**. Ela fica no seu computador.`,
      ],
      `**Diga ao Nomi o que você quer fazer.** Escreva para o assistente ou comece por uma história na tabela do storyboard. Guarde as tomadas de que gostar, coloque-as em ordem e exporte o MP4.`,
    ],
    more: (site) => `Em inglês: [início rápido](${site}/quickstart) · [guias](${site}/docs)`,
  },
  questions: [
    [`Posso usar um provedor de modelos que não vem integrado?`, `Muito provavelmente. Tudo que tem uma API compatível com OpenAI se conecta direto, e o ComfyUI também. Para o resto, clique em **Connect with my AI assistant**: o Claude Code ou o Codex lê a documentação do provedor, e você mesmo cola a chave no Nomi, onde eles não a veem. [Passo a passo (inglês)](docs/guide/model-connection-en.md). Ainda não deu certo? Poste o erro nas [Issues](https://github.com/aqm857886159/Nomi/issues), sem a sua chave.`],
    ['Onde ficam meus arquivos?', 'As pastas de projeto, os prompts e as chaves de API criptografadas ficam no seu próprio disco. Diagnósticos básicos e anônimos de falhas e integridade são anunciados no aplicativo antes de qualquer envio (dependendo da sua região, começam ativados ou via opt-in) e podem ser desativados a qualquer momento em **Settings → General → Privacy & diagnostics**. Chaves de API, seus arquivos, imagens e vídeos nunca são coletados.'],
    ['Qual a diferença para uma ferramenta web por assinatura?', 'O app é grátis e de código aberto, seus projetos são pastas comuns no seu disco, e você escolhe os modelos e paga o que usa em vez de uma mensalidade.'],
    ['É o nomi.ai?', 'Não. Aquele é um chatbot de companhia com IA; este Nomi é um app de vídeo com IA.'],
  ],
  sponsors: {
    lede: `Os patrocinadores ajudam a manter o Nomi gratuito e de código aberto. Patrocinar não torna ninguém a opção padrão no Nomi: você escolhe a quem se conectar, usa sua própria chave e paga direto. Os preços abaixo foram escritos pelos próprios patrocinadores. [Quer aparecer aqui?](#comunidade)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — acesse mais de 400 modelos líderes de IA (mais de 8.000 versões, incluindo Seedance, Kling, MiniMax, Nano Banana, Veo e mais) por uma única API, com alta concorrência, cobrança elástica conforme o uso, criptografia de ponta a ponta e teste gratuito da API. O Nomi já inclui o RunningHub como provedor opcional — basta colar sua própria chave de API Enterprise-Shared para usar. <b><a href="https://www.runninghub.ai/call-api?source=github">Testar a API gratuitamente →</a></b> (descontos e testes gratuitos: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Obrigado à RunningHub por patrocinar o Nomi!`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">API de geração de vídeo｜Metaso</a></b><br />【MiniMax H3】 A Metaso conta com 8.000 GPUs para gerar vídeos a partir de ¥0.01/s (RMB). Os preços começam em ¥0.01/s para 768p e ¥0.016/s para 1080p. Com a API compatível com a OpenAI ou com o ComfyUI, você gera vídeos de 30 segundos de uma só vez e paga menos do que gastaria para executar o modelo localmente.<br />【HappyWan】 Aproveite 42% de desconto por tempo limitado!<br />🎁 Cadastre-se pelo <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">link exclusivo do Nomi</a></b> para receber créditos extras e descontos exclusivos.<br /><i>O Nomi ainda não tem um preset integrado para a Metaso. Adicione a Metaso como um endpoint compatível com a OpenAI ou clique em <b>Let AI connect it for me</b> e o Claude Code ou o Codex configurará a conexão com sua chave. Obrigado à Metaso por patrocinar o Nomi!</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plataforma de API focada em vídeo com IA e geração com referência de múltiplas imagens: Seedance 2.0 / 2.5, Wan 3, MiniMax e outros modelos principais, compatível com OpenAI e pagamento conforme o uso. O Nomi ainda não possui preset integrado para ela; clique em <b>Let AI connect it for me</b> e Claude Code ou Codex fazem a integração com sua chave. Obrigado à Gway por patrocinar o Nomi! <i>(Os links da Gway contêm um código de indicação.)</i>`],
    ],
  },
  community: {
    before: `- Dúvidas, fluxos de trabalho, próximos passos: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Bugs e pedidos de recursos: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Notas de versão e demos curtas: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Também temos um grupo de usuários no WeChat. Escaneie o código para nos adicionar (**TZ857886159**) e convidamos você.`,
    qrAlt: `QR Code do WeChat: adicione a gente para entrar no grupo de usuários do Nomi`,
    after: `Se você usa Claude Code ou Codex, passe o erro junto com [este prompt (inglês)](docs/guide/codex-issue-fix-prompt-en.md): muitas vezes ele resolve o problema para você. Se outras pessoas também podem esbarrar nele, conte para nós e corrigimos no&nbsp;próprio&nbsp;Nomi.`,
  },
  teams: `Para equipes que querem usar o Nomi na produção de verdade: recursos sob medida, conexão com os seus sistemas, implantação e suporte contínuo, tudo sob a AGPL. [Conte sobre o seu projeto](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). O formulário é público, então mande só um resumo curto: nada de senhas ou chaves, contatos privados, orçamento ou qualquer coisa&nbsp;sob&nbsp;NDA.`,
  developers: {
    needs: 'Requer Node.js 24.15+ e pnpm. Sem Docker nem banco de dados.',
    checks: 'Verificações úteis: `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Assistentes de IA como Claude Code e Codex podem trabalhar no Nomi via MCP: criar projetos e editar roteiros, storyboards e o canvas. Gastar dinheiro e exportar continuam esperando o seu ok no Nomi. Abra **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** e conecte Claude Code, Codex, Cursor, Claude Desktop ou WorkBuddy com um clique. Copie a configuração de lá em vez de digitá-la: ela inclui uma assinatura que só funciona no seu computador. Ou entregue [este guia (inglês)](docs/integrate-with-your-agent-en.md) ao seu assistente e deixe que ele se conecte sozinho. [Conectar clientes MCP (inglês)](${site}/docs/mcp/connect-clients)`,
  },
  license: `Relatos de bugs, propostas de recursos, documentação e contribuições de código são bem-vindos. Colaboradores não precisam assinar CLA; contribuições são aceitas sob AGPL-3.0-only.

- [Relatar um bug](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Solicitar um recurso](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Fazer uma pergunta ou compartilhar uma ideia](https://github.com/aqm857886159/Nomi/discussions)

As licenças e o código-fonte do FFmpeg e do ffprobe, que vêm com o app, estão nos [avisos de terceiros (inglês)](THIRD_PARTY_NOTICES.md).

Sob AGPL-3.0-only desde 2026-08-01; as versões até a v0.18.1 continuam sob Apache-2.0.

Veja [LICENSE](LICENSE). Não oferecemos uma versão de código fechado do Nomi que esconda o código-fonte.`,
}
