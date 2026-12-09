<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi: KI-Videocanvas auf Profi-Niveau. Ohne Abo. Der Nomi-Canvas mit sechs generierten Einstellungen." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — KI-Videocanvas auf Profi-Niveau. Ohne Abo.</h1>

<p align="center">
  Verbinde dein eigenes Relay, deinen API-Key oder lokales ComfyUI. Vom Skript bis zum fertigen Schnitt an einem Ort; du bezahlst nur den von dir gewählten Modellkanal.<br />
  Open Source (AGPL-3.0), Local-first, für macOS und Windows.
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="https://nomiaqm.com/en/">Website</a> ·
  <a href="https://nomiaqm.com/en/features">Funktionen</a> ·
  <a href="https://nomiaqm.com/en/models">Modelle</a> ·
  <a href="https://nomiaqm.com/en/pricing">Preise</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Schnellstart</a> ·
  <a href="https://nomiaqm.com/en/docs">Dokumentation</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Release Notes</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit-Mirror</a> ·
  <a href="#community">Community</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Neuestes Release" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Plattform" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="Lizenz" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ 90-Sekunden-Film ansehen (01:30 · mit Ton)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 direkt öffnen</a> ·
  <a href="https://nomiaqm.com/?film=1#film">Chinesische Version (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

## Auf einen Blick

- **Was es ist:** ein Desktop-KI-Videocanvas auf Profi-Niveau. Zerlege eine Geschichte in Einstellungen, generiere Keyframes und Video pro Einstellung, ordne sie auf einer echten Timeline an und exportiere als MP4.
- **Preis:** Nomi selbst ist kostenlos: kein Nomi-Konto und keine Abo-Gebühr. Verbinde deinen eigenen API-Key (BYOK) oder ein Pay-as-you-go-Konto (wie das integrierte APIMart), sieh eine Kostenschätzung vor dem Klick auf Generieren und bezahle nur den Modellkanal, den du wählst.
- **Anbindung:** integriertes APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub, beliebige OpenAI-kompatible Endpunkte oder Relays sowie Ein-Klick-Import lokaler oder Cloud-basierter ComfyUI-Workflows.
- **Agenten:** integrierte Agenten-Orchestrierung auf der Leinwand sowie ein MCP-Server, mit dem Claude Code, Codex oder Cursor Nomi steuern können.
- **Local-first:** ein Projekt ist ein normaler Ordner auf deiner Festplatte; Schlüssel werden verschlüsselt auf deinem Rechner gespeichert.
- **Plattformen:** macOS (Apple Silicon und Intel) sowie Windows.
- **Lizenz:** AGPL-3.0-only seit dem 2026-08-01. Releases bis einschließlich v0.18.1 wurden unter Apache-2.0 veröffentlicht und behalten diese Lizenz.
- **Hinweis zum Namen:** dieses Nomi ist eine KI-Video-App. Es steht in keiner Verbindung zum KI-Begleiter-Chatbot Nomi AI auf nomi.ai.
- **nomiaqm.com entdecken:** [Funktionen](https://nomiaqm.com/en/features) · [Modelle](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Preise](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Schnellstart](https://nomiaqm.com/en/quickstart) · [Dokumentation](https://nomiaqm.com/en/docs) · [Release Notes](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## Download

| System | Build | Download |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

Unterstützte Release-Ziele sind macOS arm64/x64 und Windows x64. Installer für Linux, Windows arm64 und macOS Universal werden derzeit nicht veröffentlicht.

<details>
<summary><b>Erster Start unter macOS</b></summary>

Der aktuelle macOS-Build ist **nicht mit einer Apple Developer ID signiert oder notarisiert**, sodass macOS ihn beim ersten Start blockieren kann. Verwende ausschließlich die direkten Downloads oben oder Links der offiziellen Nomi-Website und des GitHub-Repositories.

1. Lade die passende DMG herunter, öffne sie und ziehe **Nomi** im Fenster auf **Applications**.
2. Öffne Nomi aus Applications. Wenn macOS **“Nomi” Not Opened** meldet, klicke auf **Done**, öffne **System Settings → Privacy & Security**, scrolle nach unten zu **Security**, klicke neben der Nomi-Meldung auf **Open Anyway** und bestätige. Seit macOS 15 umgeht ein Rechtsklick mit **Open** diese Abfrage nicht mehr; unter macOS 14 und älter funktioniert es weiterhin.

Nur falls macOS meldet, Nomi sei „beschädigt“, prüfe zuerst, ob der Installer von einem offiziellen Nomi-Link stammt, und führe dann aus:

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

Deaktiviere Gatekeeper nicht global. Zum Aktualisieren lade die passende DMG herunter, beende Nomi, ziehe das neue Nomi auf Applications und wähle **Replace**.
</details>

<details>
<summary><b>Erster Start unter Windows</b></summary>

Der Installer hat keine Authenticode-Signatur. Wähle im SmartScreen-Hinweis **More info** → **Run anyway**.
</details>

## Schnellstart

1. **Modell verbinden.** Wähle das integrierte APIMart und füge einen Schlüssel ein, oder füge dein eigenes Relay, einen OpenAI-kompatiblen Endpunkt oder lokales bzw. Cloud-ComfyUI hinzu. Du möchtest es nicht selbst einrichten? Gib [Von deiner KI verbinden lassen](docs/integrate-with-your-agent-en.md) an Claude Code oder Codex weiter.
2. **Sag, was du erstellen möchtest.** Schreib es ins Agenten-Panel oder starte mit einer Geschichte im Storyboard.
3. **Regie führen und exportieren.** Behalte die Takes, die dir gefallen, ordne die Timeline an und exportiere als MP4.

> **Hinweis:** Der APIMart-Link enthält einen Empfehlungscode. Du bezahlst Anbieter immer direkt mit deinem eigenen Schlüssel. Nomi leitet niemals Inferenz durch einen Proxy und verkauft sie nicht weiter; jeder Anbieter lässt sich durch deinen eigenen Endpunkt ersetzen.

Mehr: [Schnellstart](https://nomiaqm.com/en/quickstart) · [Funktionen](https://nomiaqm.com/en/features) · [Modelle](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Preise](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Erstes Modell verbinden (Englisch)](docs/guide/model-connection-en.md) · [Benutzerhandbuch](docs/user-guide.md) · [Anbieter](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## Sponsoren

Sponsoren helfen dabei, Nomi kostenlos und Open Source zu halten. Ein Sponsoring kauft niemals eine Standardplatzierung oder erzwungene Route: Du verbindest nur, was du selbst auswählst, mit deinem eigenen Schlüssel, und bezahlst direkt. [Möchtest du hier erscheinen?](#community)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — greife über eine einzige API auf über 400 führende KI-Modelle (8.000+ Versionen, darunter Seedance, Kling, MiniMax, Nano Banana, Veo und mehr) zu, mit hoher Parallelität, elastischer Pay-as-you-go-Abrechnung, Ende-zu-Ende-Verschlüsselung und kostenlosem API-Test. Nomi enthält RunningHub bereits als optionalen Anbieter — füge einfach deinen eigenen Enterprise-Shared-API-Schlüssel ein. <b><a href="https://www.runninghub.ai/call-api?source=github">API kostenlos testen →</a></b> (Rabatte &amp; kostenlose Tests: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Danke an RunningHub für das Sponsoring von Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — eine API-Plattform mit Fokus auf KI-Video und Generierung mit mehreren Referenzbildern: Seedance 2.0 / 2.5, Wan 3, MiniMax und weitere führende Modelle, OpenAI-kompatibel und nutzungsbasiert. Nomi hat dafür noch kein eingebautes Preset; klicke auf <b>Let AI connect it for me</b>, und Claude Code oder Codex richten es mit deinem Schlüssel ein. Danke an Gway für das Sponsoring von Nomi! <i>(Die Gway-Links enthalten einen Empfehlungscode.)</i></td>
</tr>
</table>

## Was du damit machen kannst

### Die Geschichte in Einstellungen aufteilen, eine Zeile pro Einstellung

<img src="docs/assets/readme/en/storyboard.webp" alt="Die Storyboard-Tabelle: eine Einstellung pro Zeile mit Prompt, Modell, Dauer und Referenzleiste oben" width="100%" />

Die Storyboard-Tabelle legt jede Einstellung auf eine Zeile: Beschreibung, Modell, Dauer und Seitenverhältnis, um sie anschließend im Stapel zu generieren. Die Leiste oben, „Keep consistent across shots“, hält Referenzkarten für Figuren, Schauplätze und Requisiten; fixiere eine Karte, und jede Einstellung, die sie nutzt, referenziert sie.

### Leinwand und Liste: ein Satz Einstellungen, zwei Ansichten

<img src="docs/assets/readme/en/canvas.webp" alt="Die Generierungsleinwand mit sechs Einstellungsknoten" width="100%" />

Verbinde, verzweige und gruppiere Knoten frei auf der Leinwand. Ein Knoten behält jede frühere Version beim erneuten Generieren, sodass du zurückblättern und die Hauptversion wechseln kannst.

<img src="docs/assets/readme/en/list.webp" alt="Die Listenansicht: dieselben Einstellungen als Karten mit Generate all" width="100%" />

Das Symbol neben „Generate“ in der oberen Leiste schaltet zur Liste um: dieselben Einstellungen als Übersicht, öffne eine für das große Bild und generiere direkt dort.

### Frag den Agenten und entscheide, wann Geld ausgegeben wird

<img src="docs/assets/readme/en/agent.webp" alt="Das Berechtigungsmenü des Agenten: Ask first und Auto-run" width="100%" />

Der Agent liest dein Skript und deine Leinwand, teilt Einstellungen auf, plant Generierungen und ordnet die Timeline. Zwei Modi:

- **Ask first** (Standard). Rückgängig machbare Änderungen wie Text umschreiben oder Knoten platzieren geschehen direkt. Alles, was generiert oder nicht rückgängig gemacht werden kann, wartet zuerst auf deine Bestätigung.
- **Auto-run**. Die Generierung startet sofort, ohne jedes Mal zu fragen. Schlägt eine Einstellung wiederholt fehl oder liegt eine Generierung außerhalb des Plans, hält er an und fragt dich. Du kannst jederzeit auf Stopp drücken. Das Generieren aus einem Storyboard-Plan in deinem Dokument fragt weiterhin einmal pro Stapel. In diesem Modus werden unumkehrbare Aktionen weiterhin jedes Mal bestätigt.

Wenn der Agent unsicher ist, fragt er dich oder zeigt vor der Ausführung einen Plan zur Bestätigung.

### Die Schätzung vor dem Generieren sehen

<img src="docs/assets/readme/en/price.webp" alt="Der Schätzungs-Chip und Tooltip neben dem Senden-Button" width="100%" />

Der Senden-Button zeigt eine Kostenschätzung für die Einstellung, die du gleich generierst (mit Einheitenumschalter für Credits, CNY oder USD, sofern verfügbar). Beträge sind Schätzungen auf Basis des öffentlichen APIMart-Tarifs und werden nach Abschluss des Jobs mit der tatsächlichen APIMart-Abbuchung verbucht.

### Verbinde, was du bereits nutzt

<img src="docs/assets/readme/en/comfyui.webp" alt="Einstellungen: lokales oder Cloud-ComfyUI mit Import custom workflow" width="100%" />

- **APIMart**, integriert: ein Schlüssel für führende Video-, Bild- und Audiomodelle.
- **Jeder OpenAI-kompatible Endpunkt oder jedes Relay.** Heute ein neues Modell? Klicke auf **Let AI connect it for me**, und Claude Code oder Codex suchen Endpunkt, Parameter und Modell-IDs heraus; du fügst den Schlüssel auf Nomis eigener Seite ein (der Assistent sieht ihn nie), ein echter Test läuft, und sobald es funktioniert, steht das Modell in der Liste.
- **ComfyUI**, lokal, im LAN oder in der Cloud, ohne Schlüssel. Füge eine `workflow.json` (oder eine exportierte `workflow_api.json`) ein; Nomi gleicht sie mit `/object_info` dieser Maschine ab und meldet fehlende Knoten oder Modelle sofort. Workflows, die nicht installierte Custom Nodes verlangen, laufen nicht.

### Und mehr

- **Sample-Modus (Sample mode):** Rendere zuerst eine günstigere 480p-Vorschau (z. B. Seedance 2.5 Sample mode) und rüste mit einem Klick auf 1080p HD auf, sobald Bewegung und Bildausschnitt passen.
- **Ebenen-Trennung (Layer split):** Teile ein generiertes Bild in Basisbild und transparente Ebenen auf, um sie auf dem Whiteboard zu verschieben, zu skalieren, zu löschen oder zu bemalen.
- **@ Referenz & `/` Presets:** Erwähne ein Asset mit `@` im Prompt (oder tippe `/` im Agent-Eingabefeld für Skills und Prompt-Presets), damit sich die Generierung direkt darauf bezieht.
- **Timeline:** Sende generierte Bilder, Clips, Audio und Untertitel mit einem Klick auf die Timeline, bearbeite sie und exportiere als MP4.
- **Deinen eigenen Agenten mitbringen:** Ein MCP-Server lässt Claude Code, Codex oder Cursor Nomi steuern und nutzt dabei die Credits deines Agenten-Abos weiter. Siehe [Von deiner KI verbinden lassen](docs/integrate-with-your-agent-en.md).
- **Ganz deins:** Ein Projekt ist ein normaler Ordner auf deiner Festplatte: Leinwand, Storyboard, Timeline, jede generierte Datei und der exportierte Film. Kein Konto. Daten-Feedback wird in der App angekündigt, bevor etwas gesendet wird. Je nach Region startet es ein- oder ausgeschaltet, und du kannst es jederzeit unter Settings → Privacy & diagnostics ausschalten. API-Schlüssel, deine Dateien, Bilder und Videos werden niemals erfasst.

## Preise auf APIMart

Die Beträge unten sind Schätzungen, abgelesen am 2026-12-07 von [APIMarts Preisseite](https://apimart.ai/pricing) zusammen mit dem dort daneben aufgeführten „offiziellen Preis“. Tarife ändern sich; dein eigenes Konto und die Schätzung in der App sind maßgeblich. Siehe die vollständige Seite [Transparente Preise](https://nomiaqm.com/en/pricing) für weitere Flaggschiff-Modelle und Quellen.

| Modell · Spezifikation | APIMart-Preis | Offizieller Preis (laut APIMart-Preisseite) |
|---|---|---|
| Kling 3.0 · 720p, stumm | $0.0672 / Sekunde | $0.084 / Sekunde |
| Kling 3.0 · 1080p, stumm | $0.0896 / Sekunde | $0.112 / Sekunde |
| Nano Banana Pro · 1K / 2K | $0.1072 / Bild | $0.134 / Bild |
| Nano Banana Pro · 4K | $0.192 / Bild | $0.24 / Bild |
| GPT Image 2 (offizieller Kanal) · Bildausgabe | $24 / Million Tokens | $30 / Million Tokens |

## Community

- Fragen, Workflows, Ausblick: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Fehler und Funktionswünsche: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Release Notes und kurze Demos: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

WeChat-Nutzer können den Code scannen, um der Nutzergruppe beizutreten (links). Falls der Gruppencode abgelaufen ist, füge den Maintainer (rechts) unter **TZ857886159** hinzu.

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-03.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-03.jpg" alt="WeChat-QR-Code der Nomi-Nutzergruppe" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="WeChat-QR-Code des Nomi-Maintainers" width="180" /></a>
</p>

Einen Fehler gefunden? Der Code ist offen — sende den Fehler und den [Issue-Fix-Prompt](docs/guide/codex-issue-fix-prompt-en.md) an Claude Code oder Codex, der ihn oft direkt für dich patchen kann. Alles, worauf alle stoßen, sag uns bitte, dann kommt es in den Mainline.

## Für Teams

**Individuelle Builds**, **Integrationen**, **AGPL-konformes Deployment** und **laufende Weiterentwicklung** für Teams, die Nomi in einem echten Produktions-Workflow einsetzen wollen. [Projekt besprechen](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — das Formular ist öffentlich, teile daher nur eine nicht vertrauliche Zusammenfassung und poste niemals Zugangsdaten, private Kontaktdaten, Budgetdetails oder durch NDA geschützte Informationen.

## Entwickler

Erfordert Node.js 22+ und pnpm.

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

Nützliche Prüfungen: `pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

Research-Tools (zum Durchsuchen dessen, was Creator auf Douyin / Xiaohongshu / Bilibili / X sagen) lesen ihren Schlüssel ausschließlich aus der Umgebungsvariable `TIKHUB_API_KEY` — siehe [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md).

## Mitwirken

Fehlerberichte, Funktionsvorschläge, Dokumentation und Code-Beiträge sind willkommen. Beitragende müssen kein CLA unterschreiben; Beiträge werden unter AGPL-3.0-only angenommen.

- [Fehler melden](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Funktion anfragen](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Frage stellen oder Idee teilen](https://github.com/aqm857886159/Nomi/discussions)

## Lizenz

Aktuelle Releases sind unter AGPL-3.0-only lizenziert; frühere Releases, die unter Apache-2.0 veröffentlicht wurden, behalten ihre ursprüngliche Lizenz.

Siehe [LICENSE](LICENSE). Bezahlte Leistungen können AGPL-konforme Individualentwicklung, Integration, Deployment, Schulung und laufende Weiterentwicklung umfassen. Nomi bietet keine Closed-Source-Distribution an, die den zugehörigen Quellcode zurückhält.
