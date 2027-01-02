export default {
  file: 'docs/readme/README.fr.md',
  language: 'Français',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: 'Une photo produit, une&nbsp;pub&nbsp;terminée',
  lede: 'Créez les plans sur un canevas et montez-les sur une timeline, dans&nbsp;une&nbsp;seule&nbsp;application.<br>Sans abonnement. Vous&nbsp;ne&nbsp;payez que&nbsp;les&nbsp;modèles&nbsp;utilisés.<br>Gratuit et open source. Vos films sont enregistrés sur&nbsp;votre&nbsp;ordinateur.',
  download: { mac: 'Télécharger pour Mac', windows: 'Télécharger pour Windows' },
  links: { film: 'Voir&nbsp;le&nbsp;film&nbsp;Nomi', intel: 'Mac&nbsp;Intel', guide: 'Installation&nbsp;pas&nbsp;à&nbsp;pas' },
  coverAlt: 'Le client veut un changement ? Ne refaites que ce plan. Une pub de parfum au-dessus de sa timeline : dans le plan 3, le même flacon passe d’un glacier à un volcan.',
  films: { tempo: 'Montre', apex: 'Voiture de sport', roast: 'Café', ember: 'Parfum' },
  adAlt: 'Une photo produit d’une crème pour les mains, les trois plans qui en sont tirés et la pub verticale terminée avec ses sous-titres.',
  adPrice: ({ roughUsd, tier }) => `Générer la photo produit et les trois plans a coûté environ&nbsp;${roughUsd}&nbsp;en&nbsp;${tier}.`,
  nav: { made: 'Comment&nbsp;c’est&nbsp;fait', can: 'Et&nbsp;aussi', cost: 'Prix', download: 'Télécharger', questions: 'Questions', sponsors: 'Sponsors', community: 'Communauté' },
  headings: {
    made: 'Comment ces films ont été faits', can: 'Ce que vous pouvez faire aussi', cost: 'Combien ça coûte', download: 'Télécharger et installer', guide: 'Installation pas à pas', after: 'Une fois installé',
    questions: 'Questions fréquentes', sponsors: 'Sponsors', community: 'Communauté', teams: 'Pour les équipes', developers: 'Développeurs', license: 'Contribuer et licence',
  },
  made: {
    note: ({ roughUsd }) => `**La pub de crème pour les mains** (celle sous les boutons de téléchargement) a vraiment été faite dans Nomi. Cinq messages ont suffi ; la photo produit et les trois plans sont générés par IA, et cette première passe d’images a coûté environ ${roughUsd} ([le calcul est plus bas](#combien-ça-coûte)). Depuis, nous avons changé deux choses : le dernier plan a été refait à partir de la même photo et rogné sur les bords, et la musique a été remplacée par un morceau libre pour un usage commercial. Le projet est fourni avec l’application : ouvrez-le et voyez par vous-même.

**Les films de la montre, de la voiture de sport, du café et du parfum** sont des démos de 90 secondes, faites pour montrer comment fonctionne l’application. Leurs projets, leurs ressources, certaines réponses de l’assistant et les montants ont été préparés à l’avance. Les pubs qu’on y voit mêlent rendu 3D, compositing et génération par IA et n’ont pas été faites de bout en bout dans Nomi : ne vous basez donc pas sur le prix de la crème pour les mains.

L’interface est réelle partout et les temps d’attente sont coupés. Les fonctions et les prix réels dépendent de votre version et des modèles&nbsp;utilisés.`,
    said: `Voici les deux premiers des cinq messages qui ont donné la pub de crème pour les mains&nbsp;:`,
    opening: () => [
      'Je vends une crème pour les mains qui s’appelle Donghe, tube métallique blanc, bouchon vert foncé. Je n’ai pas encore de photo du produit, alors fais-m’en d’abord une sur fond blanc…',
      'Avec cette photo, fais une pub verticale de 15 secondes pour TikTok. Commence sur des mains sèches et gercées en hiver, puis la crème qu’on étale, et termine sur le produit et une phrase…',
    ],
    canvas: '**Sur le canevas,** la photo produit alimente les trois plans : partout où il apparaît, c’est le même tube.',
    canvasAlt: 'Le canevas de Nomi : la photo d’un tube de crème pour les mains reliée à trois plans, des mains sèches, la crème qui sort du tube et le tube posé près d’une fenêtre.',
    edit: ({ filmSeconds }) => `**Sur la timeline,** les trois plans, les sous-titres et la musique sont montés en ${filmSeconds} secondes et prêts à exporter.`,
    editAlt: 'L’éditeur de Nomi : la pub verticale terminée dans l’aperçu et, dessous, les sous-titres, les plans et la musique sur la timeline.',
    yours: (site) => `Une fois Nomi installé, ce projet est la première chose que vous voyez. Changer un sous-titre ou mettre vos propres photos ne coûte rien. Un plan ne vous plaît pas&nbsp;? [Ne refaites que celui-là](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: ['Vous voulez', 'Dans Nomi'],
    rows: (site) => [
      ['Garder le même produit et les mêmes personnes dans chaque plan', `Donnez à chacun une image de référence. Tous les plans où il apparaît l’utilisent automatiquement. [Comment ça marche (anglais)](${site}/docs/guides/consistent-product-character)`],
      ['Essayer d’abord à petit prix', 'Certains modèles vidéo ont un mode échantillon : vérifiez le mouvement et le cadrage en 480p, puis générez la version haute qualité en un clic.'],
      [`Décider où va la caméra`, `Placez personnages, objets, lumières et caméra dans une scène 3D, puis donnez au modèle cette image ou ce mouvement de caméra comme référence. Dans l’application, cela s’appelle 3D-BOX.`],
      ['Ne changer qu’une partie d’une image', 'Séparez l’image en calques, puis déplacez, redimensionnez, supprimez ou peignez-en un seul. Le résultat est enregistré comme nouvelle version.'],
      ['Confier les tâches longues à l’assistant', 'Il lit votre script, le découpe en plans, crée les images et monte la timeline. Par défaut, il demande avant toute dépense.'],
      ['Finir le film au même endroit', 'Vidéo, images, musique et sous-titres ont chacun leur piste. Vertical, carré ou horizontal, exporté en MP4.'],
      [`Utiliser les modèles que vous avez déjà`, `Parmi les fournisseurs intégrés figurent APIMart, Kie.ai, Volcano Engine, ModelScope et RunningHub. ComfyUI fonctionne aussi, sur votre machine ou dans le cloud, tout comme [la plupart des autres fournisseurs](#questions-fréquentes).`],
    ],
    models: (site) => `Modèles vidéo, image et audio intégrés, dont Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream et Suno. [Voir tous les modèles](${site}/models)`,
    more: (site) => `En anglais : [toutes les fonctions](${site}/features) · [prompts](${site}/prompts) · [compétences](${site}/skills) · [guides](${site}/docs)`,
  },
  cost: {
    free: `Nomi est gratuit. Pas de compte à créer ni d’abonnement. Le service que vous choisissez facture l’utilisation des modèles. Si vous utilisez déjà un service compatible avec Nomi, connectez-le directement. S’il demande une clé API, collez votre propre clé dans Nomi. [Comment l’obtenir](#une-fois-installé)`,
    example: `Voici ce qu’ont coûté les images de la pub de crème pour les mains, faites une fois du début à la fin&nbsp;:`,
    head: ['Quoi', 'Le calcul', 'Coût'],
    photo: ['Photo produit', '1 image'],
    shots: ({ shots, seconds, tier, rate }) => [`Trois plans, Seedance 2.0 mini, ${tier}`, `${shots} plans × ${seconds} secondes ×&nbsp;${rate}`],
    total: 'Total',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `Les reprises sont en plus, et les échanges avec l’assistant aussi : ces cinq messages, avec ${chatModel}, sont revenus à environ ${chat} au tarif affiché.`,
    after: ({ asOf }) => `Le tarif vidéo correspond au prix public d’APIMart au ${asOf('fr-FR')}. Pour la photo, il s’agit du montant qui nous a réellement été facturé. Les prix peuvent changer. Le montant final est celui facturé par le fournisseur.`,
    consent: 'Lorsqu’une estimation du coût est disponible pour un modèle, elle s’affiche à côté du bouton d’envoi. Par défaut, rien n’est dépensé sans votre accord, et ce que vous validez est exactement ce qui est envoyé.',
    disclosure: `**Transparence :** si le service exige une clé, utilisez la vôtre et payez directement le fournisseur. Nomi ne sert pas d’intermédiaire et ne revend rien. Vous pouvez remplacer n’importe quel fournisseur par votre propre point de terminaison API. Le lien APIMart de cette page contient un code de parrainage.`,
    more: (site) => `En anglais : [grille des prix](${site}/pricing)`,
  },
  install: {
    latest: (site) => `Cliquez sur un nom de fichier pour télécharger la dernière version. Les changements de chaque version sont dans le [journal des modifications](${site}/changelog) (en anglais).`,
    head: ['Système', 'Version', 'Téléchargement'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Les installateurs Linux, Windows arm64 et macOS universel ne sont pas publiés pour le moment. L’interface de l’application est en anglais et en chinois.',
    unsigned: 'Les installateurs ne sont pas encore signés : votre système bloquera Nomi à la première ouverture. Dépliez les étapes de votre système et suivez-les pour l’autoriser.',
    mac: { title: `Premier lancement sur macOS`, before: `La version macOS actuelle **n'est ni signée ni notariée avec Apple Developer ID**, de sorte que macOS peut la bloquer au premier lancement. Utilisez uniquement les téléchargements directs ci-dessus ou les liens du site officiel de Nomi et du dépôt GitHub.

1. Téléchargez le DMG correspondant, ouvrez-le et glissez **Nomi** sur **Applications** dans la fenêtre.
2. Ouvrez Nomi depuis Applications. Si macOS affiche **“Nomi” Not Opened**, cliquez sur **Done**, ouvrez **System Settings → Privacy & Security**, descendez jusqu'à **Security**, cliquez sur **Open Anyway** à côté du message Nomi et confirmez. Depuis macOS 15, un clic droit suivi de **Open** ne contourne plus cet avertissement ; sous macOS 14 et versions antérieures cela fonctionne encore.

Uniquement si macOS indique que Nomi est « endommagé », vérifiez d'abord que l'installateur provient d'un lien officiel Nomi, puis exécutez :`, after: `Ne désactivez pas Gatekeeper globalement. Pour mettre à jour, téléchargez le DMG correspondant, quittez Nomi, puis glissez le nouveau Nomi sur Applications et choisissez **Replace**.` },
    windows: { title: `Premier lancement sur Windows`, body: `L'installateur n'a pas de signature Authenticode. Dans l'invite SmartScreen, choisissez **More info** → **Run anyway**.` },
    slow: '**Téléchargement lent&nbsp;?** Les boutons et le tableau ci-dessus téléchargent depuis nomiaqm.com. Si le téléchargement s’arrête en route, reprenez-le depuis la liste de votre navigateur au lieu de tout recommencer. S’il n’aboutit toujours pas, dites-le-nous dans [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions).',
    after: ({ signup }) => [
      '**Ouvrez le film de crème pour les mains** fourni avec l’application, changez un sous-titre et lancez la lecture. Pas de compte, rien à payer.',
      [
        `**Connectez un modèle pour créer de nouveaux plans.** Dans Nomi, ouvrez **Settings → Models**. Si vous utilisez déjà un service compatible avec Nomi, connectez-le directement. Sinon, choisissez un fournisseur qui propose les modèles dont vous avez besoin. Voici comment faire avec APIMart, à titre d’exemple.`,
        `**Inscrivez-vous.** Ouvrez un compte sur [APIMart](${signup}), ou connectez-vous si vous en avez déjà un.`,
        `**Rechargez.** Son site affiche Visa, Mastercard, Alipay et PayPal ; ce que vous voyez dépend de votre pays. Il n’y a pas de forfait mensuel, vous êtes débité à l’usage, et vous pouvez demander le remboursement du solde inutilisé dans les 7 jours qui suivent la recharge.`,
        `**Récupérez votre clé.** Créez-la sur la page **API Keys** d’APIMart et copiez-la ; elle commence par \`sk-\`. De retour dans Nomi, sur la page **Connect APIMart**, collez-la dans le champ **After step 3, paste your key here**. Elle reste sur votre ordinateur.`,
      ],
      `**Dites à Nomi ce que vous voulez faire.** Écrivez-le à l’assistant ou commencez par une histoire dans le tableau du storyboard. Gardez les prises qui vous plaisent, mettez-les dans l’ordre et exportez le MP4.`,
    ],
    more: (site) => `En anglais : [démarrage rapide](${site}/quickstart) · [guides](${site}/docs)`,
  },
  questions: [
    [`Puis-je utiliser un fournisseur de modèles qui n’est pas intégré&nbsp;?`, `Très probablement. Tout ce qui a une API compatible OpenAI se connecte directement, et ComfyUI aussi. Pour le reste, cliquez sur **Connect with my AI assistant** : Claude Code ou Codex lit la documentation du fournisseur, et vous collez vous-même la clé dans Nomi, où ils ne la voient pas. [Pas à pas (anglais)](docs/guide/model-connection-en.md). Toujours bloqué&nbsp;? Publiez l’erreur dans les [Issues](https://github.com/aqm857886159/Nomi/issues), sans votre clé.`],
    ['Où sont mes fichiers&nbsp;?', 'Les dossiers de projet, les prompts et les clés API chiffrées restent sur votre propre disque. Les diagnostics anonymes de base (plantages et santé) sont annoncés dans l’application avant tout envoi (selon votre région, ils démarrent activés ou sur opt-in) et peuvent être désactivés à tout moment dans **Settings → General → Privacy & diagnostics**. Vos clés API, fichiers, images et vidéos ne sont jamais collectés.'],
    ['Quelle différence avec un outil web par abonnement&nbsp;?', 'L’application est gratuite et open source, vos projets sont de simples dossiers sur votre disque, et vous choisissez les modèles et payez ce que vous utilisez au lieu d’un forfait mensuel.'],
    ['Est-ce nomi.ai&nbsp;?', 'Non. Là-bas, c’est un chatbot de compagnie ; ce Nomi est une application vidéo IA.'],
  ],
  sponsors: {
    lede: `Les sponsors aident Nomi à rester gratuit et open source. Sponsoriser Nomi ne fait de personne le choix par défaut : vous choisissez à qui vous connecter, avec votre propre clé, et vous payez directement. Les prix ci-dessous sont ceux annoncés par les sponsors. [Envie d’apparaître ici&nbsp;?](#communauté)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — accédez à plus de 400 modèles IA de premier plan (plus de 8 000 versions, dont Seedance, Kling, MiniMax, Nano Banana, Veo et bien d'autres) via une seule API, avec haute concurrence, facturation élastique à l'usage, chiffrement de bout en bout et test gratuit de l'API. Nomi inclut déjà RunningHub comme fournisseur optionnel : collez simplement votre clé API Enterprise-Shared pour l'utiliser. <b><a href="https://www.runninghub.ai/call-api?source=github">Tester l'API gratuitement →</a></b> (remises et tests gratuits : <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Merci à RunningHub de sponsoriser Nomi !`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">API de génération vidéo｜Metaso</a></b><br />【MiniMax H3】 Metaso s’appuie sur 8 000 GPU pour générer des vidéos dès ¥0.01/s (RMB). Les tarifs commencent à ¥0.01/s en 768p et à ¥0.016/s en 1080p. Avec l’API compatible avec OpenAI ou ComfyUI, générez des vidéos de 30 secondes en une seule passe. Cela coûte moins cher qu’un déploiement local.<br />【HappyWan】 Profitez de 42 % de réduction pendant une durée limitée !<br />🎁 Inscrivez-vous via le <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">lien exclusif de Nomi</a></b> pour obtenir des crédits bonus et des réductions exclusives.<br /><i>Nomi ne propose pas encore de préréglage intégré pour Metaso. Ajoutez Metaso comme point de terminaison compatible avec OpenAI ou cliquez sur <b>Let AI connect it for me</b>. Claude Code ou Codex configurera alors la connexion avec votre clé. Merci à Metaso de sponsoriser Nomi !</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plateforme API dédiée à la vidéo IA et à la génération avec références multi-images : Seedance 2.0 / 2.5, Wan 3, MiniMax et autres modèles majeurs, compatible OpenAI et facturée à l'usage. Nomi n'a pas encore de préréglage intégré pour Gway ; cliquez sur <b>Let AI connect it for me</b> et Claude Code ou Codex le connectent avec votre clé. Merci à Gway de sponsoriser Nomi ! <i>(Les liens Gway contiennent un code de parrainage.)</i>`],
    ],
  },
  community: {
    before: `- Questions, workflows, suite du projet : [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Bugs et demandes de fonctionnalités : [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Notes de version et courtes démos : [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Nous avons aussi un groupe d’utilisateurs sur WeChat. Scannez le code pour nous ajouter (**TZ857886159**) et nous vous inviterons.`,
    qrAlt: `QR code WeChat : ajoutez-nous pour rejoindre le groupe d’utilisateurs Nomi`,
    after: `Si vous utilisez Claude Code ou Codex, donnez-lui l’erreur avec [ce prompt (anglais)](docs/guide/codex-issue-fix-prompt-en.md) : il peut souvent régler le problème pour vous. Si d’autres risquent de le rencontrer, dites-le-nous et nous le corrigerons dans Nomi.`,
  },
  teams: `Pour les équipes qui veulent utiliser Nomi dans leur production réelle : fonctions sur mesure, raccordement à vos systèmes, déploiement et suivi dans la durée, le tout sous AGPL. [Parlez-nous de votre projet](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). Le formulaire est public : tenez-vous-en à un court résumé, sans mots de passe ni clés, coordonnées privées, budget ni information couverte par un NDA.`,
  developers: {
    needs: 'Nécessite Node.js 24.15+ et pnpm. Ni Docker ni base de données.',
    checks: 'Vérifications utiles : `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Des assistants IA comme Claude Code et Codex peuvent travailler dans Nomi via MCP : créer des projets, modifier scripts, storyboards et canevas. Les dépenses et l’export attendent toujours votre accord dans Nomi. Ouvrez **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** et connectez Claude Code, Codex, Cursor, Claude Desktop ou WorkBuddy en un clic. Copiez la configuration depuis cet écran plutôt que de la saisir : elle contient une signature qui ne fonctionne que sur votre ordinateur. Ou donnez [ce guide (anglais)](docs/integrate-with-your-agent-en.md) à votre assistant et laissez-le se connecter tout seul. [Connecter des clients MCP (anglais)](${site}/docs/mcp/connect-clients)`,
  },
  license: `Rapports de bugs, propositions de fonctionnalités, documentation et contributions de code sont les bienvenus. Les contributeurs n'ont pas besoin de signer de CLA ; les contributions sont acceptées sous AGPL-3.0-only.

- [Signaler un bug](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Demander une fonctionnalité](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Poser une question ou partager une idée](https://github.com/aqm857886159/Nomi/discussions)

Les licences et le code source de FFmpeg et ffprobe, fournis avec l’application, figurent dans les [mentions tierces (anglais)](THIRD_PARTY_NOTICES.md).

Sous licence AGPL-3.0-only depuis le 2026-08-01 ; les versions jusqu’à la v0.18.1 restent sous Apache-2.0.

Voir [LICENSE](LICENSE). Nous ne proposons pas de version propriétaire de Nomi qui cacherait son code source.`,
}
