<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi : Canevas vidéo IA de niveau professionnel. Sans abonnement. Le canevas Nomi avec six plans générés." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — Canevas vidéo IA de niveau professionnel. Sans abonnement.</h1>

<p align="center">
  Connectez votre propre relais, clé API ou ComfyUI local. Du script au montage final en un seul endroit ; vous ne payez que le canal de modèles choisi.<br />
  Open source (AGPL-3.0), local-first, pour macOS et Windows.
</p>

<p align="center">
  <a href="#téléchargement"><b>Téléchargement</b></a> ·
  <a href="https://nomiaqm.com/en/">Site web</a> ·
  <a href="https://nomiaqm.com/en/features">Fonctionnalités</a> ·
  <a href="https://nomiaqm.com/en/models">Modèles</a> ·
  <a href="https://nomiaqm.com/en/pricing">Tarifs</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Démarrage rapide</a> ·
  <a href="https://nomiaqm.com/en/docs">Documentation</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Notes de version</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">Miroir AtomGit</a> ·
  <a href="#communauté">Communauté</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Dernière version" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Plateforme" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="Licence" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ Voir le film complet de 90s (01:30 · avec son)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 direct</a> ·
  <a href="https://nomiaqm.com/?film=1#film">Version chinoise (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

## En un coup d'œil

- **Ce que c'est :** un canevas vidéo IA de bureau de niveau professionnel. Découpez une histoire en plans, générez des images clés et des vidéos par plan, disposez-les sur une vraie timeline et exportez en MP4.
- **Prix :** Nomi est gratuit : aucun compte Nomi, aucun abonnement. Connectez votre propre clé API (BYOK) ou compte à l'usage (comme APIMart intégré), affichez une estimation avant de cliquer sur Générer et ne payez que le canal de modèles choisi.
- **Connexion :** APIMart intégré, Kie.ai, Volcano Engine, ModelScope, RunningHub, tout endpoint ou relais compatible OpenAI, et import en un clic de workflows ComfyUI locaux ou cloud.
- **Agents :** orchestration par agent intégrée dans le canevas ainsi qu'un serveur MCP permettant à Claude Code, Codex ou Cursor de piloter Nomi.
- **Local-first :** un projet est un simple dossier sur votre disque ; les clés sont stockées chiffrées sur votre machine.
- **Plateformes :** macOS (Apple Silicon et Intel) et Windows.
- **Licence :** AGPL-3.0-only depuis le 2026-08-01. Les versions jusqu'à la v0.18.1 ont été publiées sous Apache-2.0 et conservent cette licence.
- **Nom :** ce Nomi est une application vidéo IA. Il n'a aucun lien avec le chatbot compagnon Nomi AI sur nomi.ai.
- **Explorer nomiaqm.com :** [Fonctionnalités](https://nomiaqm.com/en/features) · [Modèles](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Compétences](https://nomiaqm.com/en/skills) · [Tarifs](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Démarrage rapide](https://nomiaqm.com/en/quickstart) · [Documentation](https://nomiaqm.com/en/docs) · [Notes de version](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## Téléchargement

| Système | Version | Téléchargement |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

Les cibles de publication prises en charge sont macOS arm64/x64 et Windows x64. Les installateurs Linux, Windows arm64 et macOS universel ne sont pas publiés pour le moment.

<details>
<summary><b>Premier lancement sur macOS</b></summary>

La version macOS actuelle **n'est ni signée ni notariée avec Apple Developer ID**, de sorte que macOS peut la bloquer au premier lancement. Utilisez uniquement les téléchargements directs ci-dessus ou les liens du site officiel de Nomi et du dépôt GitHub.

1. Téléchargez le DMG correspondant, ouvrez-le et glissez **Nomi** sur **Applications** dans la fenêtre.
2. Ouvrez Nomi depuis Applications. Si macOS affiche **“Nomi” Not Opened**, cliquez sur **Done**, ouvrez **System Settings → Privacy & Security**, descendez jusqu'à **Security**, cliquez sur **Open Anyway** à côté du message Nomi et confirmez. Depuis macOS 15, un clic droit suivi de **Open** ne contourne plus cet avertissement ; sous macOS 14 et versions antérieures cela fonctionne encore.

Uniquement si macOS indique que Nomi est « endommagé », vérifiez d'abord que l'installateur provient d'un lien officiel Nomi, puis exécutez :

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

Ne désactivez pas Gatekeeper globalement. Pour mettre à jour, téléchargez le DMG correspondant, quittez Nomi, puis glissez le nouveau Nomi sur Applications et choisissez **Replace**.
</details>

<details>
<summary><b>Premier lancement sur Windows</b></summary>

L'installateur n'a pas de signature Authenticode. Dans l'invite SmartScreen, choisissez **More info** → **Run anyway**.
</details>

## Démarrage rapide

1. **Connectez un modèle.** Choisissez APIMart intégré et collez une clé, ou ajoutez votre propre relais, endpoint compatible OpenAI ou ComfyUI local ou cloud. Vous préférez ne pas le faire vous-même ? Confiez [Laissez votre IA connecter Nomi](docs/integrate-with-your-agent-en.md) à Claude Code ou Codex.
2. **Dites ce que vous voulez réaliser.** Saisissez-le dans le panneau de l'agent ou commencez par une histoire dans le storyboard.
3. **Dirigez et exportez.** Gardez les prises qui vous plaisent, arrangez la timeline et exportez en MP4.

> **Transparence :** le lien APIMart contient un code de parrainage. Vous payez toujours directement les fournisseurs avec votre propre clé. Nomi ne relaie ni ne revend jamais l'inférence, et chaque fournisseur peut être remplacé par votre propre endpoint.

Plus : [démarrage rapide](https://nomiaqm.com/en/quickstart) · [fonctionnalités](https://nomiaqm.com/en/features) · [modèles](https://nomiaqm.com/en/models) · [prompts](https://nomiaqm.com/en/prompts) · [compétences](https://nomiaqm.com/en/skills) · [tarifs](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [connecter votre premier modèle (anglais)](docs/guide/model-connection-en.md) · [guide utilisateur](docs/user-guide.md) · [fournisseurs](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## Sponsors

Les sponsors aident Nomi à rester gratuit et open source. Un parrainage n'achète jamais une mise en avant par défaut ni une route imposée : vous connectez uniquement ce que vous choisissez, avec votre propre clé, et vous payez directement. [Vous souhaitez apparaître ici ?](#communauté)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — accédez à plus de 400 modèles IA de premier plan (plus de 8 000 versions, dont Seedance, Kling, MiniMax, Nano Banana, Veo et bien d'autres) via une seule API, avec haute concurrence, facturation élastique à l'usage, chiffrement de bout en bout et test gratuit de l'API. Nomi inclut déjà RunningHub comme fournisseur optionnel : collez simplement votre clé API Enterprise-Shared pour l'utiliser. <b><a href="https://www.runninghub.ai/call-api?source=github">Tester l'API gratuitement →</a></b> (remises et tests gratuits : <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Merci à RunningHub de sponsoriser Nomi !</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plateforme API dédiée à la vidéo IA et à la génération avec références multi-images : Seedance 2.0 / 2.5, Wan 3, MiniMax et autres modèles majeurs, compatible OpenAI et facturée à l'usage. Nomi n'a pas encore de préréglage intégré pour Gway ; cliquez sur <b>Let AI connect it for me</b> et Claude Code ou Codex le connectent avec votre clé. Merci à Gway de sponsoriser Nomi ! <i>(Les liens Gway contiennent un code de parrainage.)</i></td>
</tr>
</table>

## Ce que vous pouvez faire

### Découpez l'histoire en plans, un par ligne

<img src="docs/assets/readme/en/storyboard.webp" alt="Le tableau de storyboard : un plan par ligne avec prompt, modèle, durée et bandeau de références en haut" width="100%" />

Le tableau de storyboard place chaque plan sur une ligne : description, modèle, durée et format, puis lance la génération par lot. Le bandeau supérieur, « Keep consistent across shots », contient les fiches de référence des personnages, décors et accessoires ; verrouillez-en une et chaque plan qui l'utilise s'y réfère.

### Canevas et liste : les mêmes plans, deux façons de voir

<img src="docs/assets/readme/en/canvas.webp" alt="Le canevas de génération avec six nœuds de plans" width="100%" />

Reliez, ramifiez et regroupez librement les nœuds sur le canevas. Un nœud conserve toutes les versions précédentes lorsque vous le régénérez, afin que vous puissiez revenir en arrière et changer la version principale.

<img src="docs/assets/readme/en/list.webp" alt="La vue liste : les mêmes plans en cartes, avec Generate all" width="100%" />

L'icône à côté de « Generate » dans la barre supérieure bascule vers une liste : les mêmes plans en vue d'ensemble, ouvrez-en un en grand format et générez directement sur place.

### Demandez à l'agent et décidez quand l'argent est dépensé

<img src="docs/assets/readme/en/agent.webp" alt="Menu d'autorisation de l'agent : Ask first et Auto-run" width="100%" />

L'agent lit votre script et votre canevas, découpe les plans, organise les générations et la timeline. Deux modes :

- **Ask first** (par défaut). Les modifications annulables comme réécrire du texte ou placer des nœuds se font directement. Tout ce qui génère ou ne peut pas être annulé attend d'abord votre confirmation.
- **Auto-run**. La génération démarre aussitôt, sans confirmation à chaque fois. Si un même plan échoue de façon répétée ou qu'une génération sort du plan prévu, l'agent s'arrête et vous demande. Vous pouvez appuyer sur Arrêter à tout moment. Générer depuis un plan de storyboard dans votre document demande toujours une confirmation par lot. Dans ce mode, les actions irréversibles sont toujours confirmées à chaque fois.

Lorsque l'agent hésite, il vous interroge ou présente un plan à confirmer avant d'agir.

### Voyez l'estimation avant de générer

<img src="docs/assets/readme/en/price.webp" alt="La pastille d'estimation et l'infobulle à côté du bouton d'envoi" width="100%" />

Le bouton d'envoi affiche une estimation du coût pour le plan que vous allez générer (avec sélecteur d'unité crédits, CNY ou USD selon disponibilité). Les montants sont des estimations calculées au tarif public APIMart et sont enregistrés selon la facturation APIMart réelle une fois la tâche terminée.

### Connectez ce que vous utilisez déjà

<img src="docs/assets/readme/en/comfyui.webp" alt="Paramètres : ComfyUI local ou cloud avec Import custom workflow" width="100%" />

- **APIMart**, intégré : une clé pour les principaux modèles vidéo, image et audio.
- **Tout endpoint ou relais compatible OpenAI.** Un nouveau modèle sort aujourd'hui ? Cliquez sur **Let AI connect it for me** et Claude Code ou Codex recherchent l'endpoint, les paramètres et les ID de modèles ; vous collez la clé sur la page de Nomi (l'assistant ne la voit jamais), un test réel est lancé et le modèle apparaît dans la liste dès qu'il fonctionne.
- **ComfyUI**, local, LAN ou cloud, sans clé. Collez un `workflow.json` (ou un `workflow_api.json` exporté) ; Nomi le vérifie avec le `/object_info` de cette machine et signale sur-le-champ les nœuds ou modèles manquants. Les workflows nécessitant des nœuds personnalisés non installés ne s'exécuteront pas.

### Et plus encore

- **Mode aperçu (Sample mode) :** lancez d'abord un aperçu 480p plus économique (comme Seedance 2.5 Sample mode), puis passez en 1080p HD en un clic dès que le mouvement et le cadrage vous conviennent.
- **Séparation des calques (Layer split) :** séparez une image générée en image de fond et calques transparents pour les déplacer, redimensionner, supprimer ou peindre sur le tableau blanc.
- **@ référence et `/` préréglages :** mentionnez un média avec `@` dans un prompt (ou tapez `/` dans l'entrée de l'agent pour les compétences et préréglages de prompts) afin que la génération s'y réfère directement.
- **Timeline :** envoyez images, clips, audio et sous-titres générés vers la timeline en un clic, ajustez le format automatiquement et exportez en MP4.
- **Apportez votre propre agent :** un serveur MCP permet à Claude Code, Codex ou Cursor de piloter Nomi en réutilisant les crédits de votre abonnement d'agent. Voir [Laissez votre IA connecter Nomi](docs/integrate-with-your-agent-en.md).
- **À vous :** un projet est un simple dossier sur votre disque : canevas, storyboard, timeline, chaque fichier généré et le film exporté. Aucun compte. La télémétrie est annoncée dans l'application avant tout envoi. Selon votre région, elle démarre activée ou désactivée, et vous pouvez la couper à tout moment dans Settings → Privacy & diagnostics. Les clés API, vos fichiers, images et vidéos ne sont jamais collectés.

## Tarifs sur APIMart

Les montants ci-dessous sont des estimations lues sur la [page tarifaire d'APIMart](https://apimart.ai/pricing) le 2026-12-07 avec le « prix officiel » affiché à côté sur cette page. Les tarifs évoluent ; votre propre compte et l'estimation intégrée font foi. Consultez la page complète [Tarification transparente](https://nomiaqm.com/en/pricing) pour davantage de modèles phares et de sources.

| Modèle · spécification | Tarif APIMart | Prix officiel (indiqué sur APIMart) |
|---|---|---|
| Kling 3.0 · 720p, muet | $0.0672 / seconde | $0.084 / seconde |
| Kling 3.0 · 1080p, muet | $0.0896 / seconde | $0.112 / seconde |
| Nano Banana Pro · 1K / 2K | $0.1072 / image | $0.134 / image |
| Nano Banana Pro · 4K | $0.192 / image | $0.24 / image |
| GPT Image 2 (canal officiel) · sortie image | $24 / million de tokens | $30 / million de tokens |

## Communauté

- Questions, workflows, suite du projet : [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Bugs et demandes de fonctionnalités : [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Notes de version et courtes démos : [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Les utilisateurs de WeChat peuvent scanner pour rejoindre le groupe d'utilisateurs (à gauche). Si le code du groupe a expiré, ajoutez le mainteneur (à droite) via **TZ857886159**.

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-03.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-03.jpg" alt="QR code WeChat du groupe d'utilisateurs Nomi" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="QR code WeChat du mainteneur Nomi" width="180" /></a>
</p>

Un bug ? Le code est ouvert — envoyez l'erreur et le [prompt de correction d'issue](docs/guide/codex-issue-fix-prompt-en.md) à Claude Code ou Codex, qui pourra souvent la corriger pour vous. Si le problème touche tout le monde, dites-le-nous pour qu'il entre dans la branche principale.

## Pour les équipes

**Builds sur mesure**, **intégrations**, **déploiement conforme à l'AGPL** et **itération continue** pour les équipes qui veulent intégrer Nomi dans un vrai workflow de production. [Discuter d'un projet](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — le formulaire est public, ne partagez donc qu'un résumé non confidentiel et ne publiez jamais d'identifiants, coordonnées privées, détails budgétaires ou informations protégées par NDA.

## Développeurs

Nécessite Node.js 22+ et pnpm.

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

Vérifications utiles : `pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

Les outils de recherche (pour chercher ce que disent les créateurs sur Douyin / Xiaohongshu / Bilibili / X) lisent leur clé uniquement depuis la variable d'environnement `TIKHUB_API_KEY` — voir [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md).

## Contribuer

Rapports de bugs, propositions de fonctionnalités, documentation et contributions de code sont les bienvenus. Les contributeurs n'ont pas besoin de signer de CLA ; les contributions sont acceptées sous AGPL-3.0-only.

- [Signaler un bug](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Demander une fonctionnalité](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Poser une question ou partager une idée](https://github.com/aqm857886159/Nomi/discussions)

## Licence

Les versions actuelles sont sous licence AGPL-3.0-only ; les versions historiques publiées sous Apache-2.0 conservent leur licence d'origine.

Voir [LICENSE](LICENSE). Les services payants peuvent inclure le développement sur mesure, l'intégration, le déploiement, la formation et l'itération continue conformes à l'AGPL. Nomi ne propose pas de distribution propriétaire qui retiendrait le code source correspondant.
