<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="../../docs/assets/readme/en/hero.webp" alt="Nomi: KI-Videocanvas auf Profi-Niveau. Ohne Abo." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — KI-Videocanvas auf Profi-Niveau. Ohne Abo.</h1>

<p align="center">
  Verbinde dein eigenes Relay, deinen API-Key oder lokales ComfyUI. Vom Skript bis zum fertigen Schnitt an einem Ort und du bezahlst nur den von dir gewählten Modellkanal.<br />
  Open Source (AGPL-3.0-only), Local-first, für macOS und Windows.
</p>

<p align="center">
  <a href="#download"><b>Download</b></a> ·
  <a href="#was-du-damit-machen-kannst">Neu in v0.25.0</a> ·
  <a href="#mcp-und-entwickler-schnellstart">MCP &amp; CLI</a> ·
  <a href="https://nomiaqm.com/en/">Website</a> ·
  <a href="https://nomiaqm.com/en/features">Funktionen</a> ·
  <a href="https://nomiaqm.com/en/models">Modelle</a> ·
  <a href="https://nomiaqm.com/en/pricing">Preise</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Schnellstart</a> ·
  <a href="https://nomiaqm.com/en/docs">Dokumentation</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Release Notes</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">AtomGit-Mirror</a> ·
  <a href="#community">Community</a>
  <br />
  <a href="../../README.md">English</a> ·
  <a href="../../README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.es.md">Español</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Neuestes Release" /></a>
  <a href="../../docs/release-notes/v0.25.0.md"><img src="https://img.shields.io/badge/highlight-v0.25.0-1a1816" alt="v0.25.0 Highlights" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Plattform" />
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="Lizenz" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ 90-Sekunden-Film ansehen (01:30 · mit Ton)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 direkt öffnen</a> ·
  <a href="https://nomiaqm.com/?film=1#film">Chinesische Version (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film">
    <img src="../../docs/assets/nomi-overview-en.gif" alt="Animierte Übersicht zu Nomi v0.25.0: Modellpreisvergleich, Kostenvorschau pro Einstellung neben Senden, Canvas-Workflow und Timeline" width="100%" />
  </a>
  <br />
  <sub><b>v0.25.0 auf einen Blick</b> — Klicken, um den <a href="https://nomiaqm.com/en/?film=1#film">90-Sekunden-Film mit Ton</a> anzusehen oder die <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 direkt zu streamen</a>.</sub>
</p>

## Auf einen Blick

- **Was es ist:** ein Desktop-KI-Videocanvas auf Profi-Niveau. Zerlege eine Geschichte in Einstellungen, plane 3D-Kamerafahrten, generiere Keyframes und Video pro Einstellung, ordne Clips auf einer Mehrspur-Timeline an und exportiere als MP4.
- **Preis:** Nomi selbst ist kostenlos — kein Nomi-Konto und keine Abo-Gebühr. Verbinde deinen eigenen API-Key (BYOK) oder ein Pay-as-you-go-Konto (wie das integrierte APIMart), sieh eine Kostenschätzung *vor* dem Ausgeben und bezahle nur den von dir gewählten Modellkanal. Jede Ausgabe braucht deine Zustimmung, und gesendet wird genau das, was du freigegeben hast.
- **120+ Modelle & eigenes Routing:** 125 integrierte Modelle darunter Seedance 2.5, Kling 3.0 / 4.0, Veo 3.1, Wan 3.0, MiniMax H3 / H3 Max, MAGI-2, HappyWan, Nano Banana 3 & 2, GPT Image 2.6, Seedream 5.0 / 5.5 und Suno V6 — über integriertes APIMart, Kie.ai, Volcano Engine, ModelScope, RunningHub, beliebige OpenAI-kompatible Relays sowie den Import lokaler oder Cloud-basierter ComfyUI-Workflows.
- **Agenten & MCP:** integrierte Canvas-Agent-Orchestrierung sowie ein lokaler MCP-Server, mit dem Claude Code, Codex, Cursor, Claude Desktop und WorkBuddy Einstellungen skripten, Projekte prüfen und Workflows mit Bestätigung pro Stapel sicher steuern können.
- **Local-first & transparente Diagnose:** Kein Nomi-Konto erforderlich; Projekte, Prompts und verschlüsselte API-Keys bleiben lokal auf deinem Datenträger. Grundlegende anonyme Absturz- und Zustandsdiagnosen werden vor dem Senden in der App angekündigt (je nach Region starten sie aktiviert oder als Opt-in) und können jederzeit unter **Settings → General → Privacy & diagnostics** deaktiviert werden. API-Keys, deine Dateien, Bilder und Videos werden niemals erfasst.
- **Plattformen & Lizenz:** macOS (Apple Silicon und Intel) sowie Windows; `AGPL-3.0-only` seit 2026-08-01 (Releases bis einschließlich v0.18.1 behalten `Apache-2.0`).
- **Hinweis zum Namen:** dieses Nomi ist eine KI-Video-App. Es steht in keiner Verbindung zum KI-Begleiter-Chatbot Nomi AI auf nomi.ai.
- **nomiaqm.com entdecken:** [Funktionen](https://nomiaqm.com/en/features) · [Modelle](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Preise](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Schnellstart](https://nomiaqm.com/en/quickstart) · [Dokumentation](https://nomiaqm.com/en/docs) · [Release Notes](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](../../docs/release-notes/v0.25.0.md) · [Changelog](../../CHANGELOG.md))

## Download

Aktuelle Builds werden unter [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest) veröffentlicht — alle Neuerungen dieses Meilensteins findest du in den [v0.25.0 Release Notes](../../docs/release-notes/v0.25.0.md).

| System | Build | Download |
|---|---|---|
| macOS | Apple Silicon (`arm64`) | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel (`x64`) | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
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

1. **Modell verbinden.** Wähle das integrierte APIMart und füge einen Schlüssel ein, oder füge dein eigenes Relay, einen OpenAI-kompatiblen Endpunkt oder lokales bzw. Cloud-ComfyUI hinzu. Du möchtest es nicht selbst einrichten? Gib [Von deiner KI verbinden lassen](../../docs/integrate-with-your-agent-en.md) an Claude Code oder Codex weiter.
2. **Sag, was du erstellen möchtest.** Schreib es ins Agenten-Panel oder starte mit einer Geschichte im Storyboard.
3. **Regie führen und exportieren.** Behalte die Takes, die dir gefallen, ordne die Timeline an und exportiere als MP4.

> **Hinweis:** Der APIMart-Link enthält einen Empfehlungscode. Du bezahlst Anbieter immer direkt mit deinem eigenen Schlüssel. Nomi leitet niemals Inferenz durch einen Proxy und verkauft sie nicht weiter; jeder Anbieter lässt sich durch deinen eigenen Endpunkt ersetzen.

Mehr: [Schnellstart](https://nomiaqm.com/en/quickstart) · [Funktionen](https://nomiaqm.com/en/features) · [Modelle](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Skills](https://nomiaqm.com/en/skills) · [Preise](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Erstes Modell verbinden (Englisch)](../../docs/guide/model-connection-en.md) · [Benutzerhandbuch](../../docs/user-guide.md) · [Anbieter](../../docs/provider-integration.md)

## Sponsoren

Sponsoren helfen dabei, Nomi kostenlos und Open Source zu halten. Ein Sponsoring kauft niemals eine Standardplatzierung oder erzwungene Route: Du verbindest nur, was du selbst auswählst, mit deinem eigenen Schlüssel, und bezahlst direkt. [Möchtest du hier erscheinen?](#community)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/runninghub-logo-dark.png" /><img src="../../docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — greife über eine einzige API auf über 400 führende KI-Modelle (8.000+ Versionen, darunter Seedance, Kling, MiniMax, Nano Banana, Veo und mehr) zu, mit hoher Parallelität, elastischer Pay-as-you-go-Abrechnung, Ende-zu-Ende-Verschlüsselung und kostenlosem API-Test. Nomi enthält RunningHub bereits als optionalen Anbieter — füge einfach deinen eigenen Enterprise-Shared-API-Schlüssel ein. <b><a href="https://www.runninghub.ai/call-api?source=github">API kostenlos testen →</a></b> (Rabatte &amp; kostenlose Tests: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Danke an RunningHub für das Sponsoring von Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://metaso.cn/minimax-h3/?s=Nomi"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/metaso-logo-dark.png" /><img src="../../docs/media/sponsors/metaso-logo-light.png" alt="Metaso" width="108" /></picture></a></td>
<td><b><a href="https://metaso.cn/minimax-h3/?s=Nomi">API zur Videogenerierung｜Metaso</a></b><br />【MiniMax H3】 Mit 8.000 GPUs bietet Metaso Videogenerierung ab ¥0.01/s (RMB) an. Die Preise beginnen bei ¥0.01/s für 768p und ¥0.016/s für 1080p. Über die OpenAI-kompatible API oder mit ComfyUI erstellst du 30 Sekunden lange Videos in einem Durchgang und zahlst weniger als beim lokalen Betrieb.<br />【HappyWan】 Nur für kurze Zeit gibt es 42 % Rabatt!<br />🎁 Registriere dich über den <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">exklusiven Nomi-Link</a></b> und sichere dir Bonusguthaben und exklusive Rabatte.<br /><i>Nomi hat noch kein integriertes Preset für Metaso. Füge Metaso als OpenAI-kompatiblen Endpunkt hinzu oder klicke auf <b>Let AI connect it for me</b>. Claude Code oder Codex richtet die Verbindung dann mit deinem Schlüssel ein. Danke an Metaso für das Sponsoring von Nomi!</i></td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="../../docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — eine API-Plattform mit Fokus auf KI-Video und Generierung mit mehreren Referenzbildern: Seedance 2.0 / 2.5, Wan 3, MiniMax und weitere führende Modelle, OpenAI-kompatibel und nutzungsbasiert. Nomi hat dafür noch kein eingebautes Preset; klicke auf <b>Let AI connect it for me</b>, und Claude Code oder Codex richten es mit deinem Schlüssel ein. Danke an Gway für das Sponsoring von Nomi! <i>(Die Gway-Links enthalten einen Empfehlungscode.)</i></td>
</tr>
</table>

## Was du damit machen kannst

### 1. Unendliches Storyboard & Generierungs-Canvas

<img src="../../docs/assets/readme/en/storyboard.webp" alt="Die Storyboard-Tabelle: eine Einstellung pro Zeile mit Prompt, Modell, Dauer und Referenzleiste oben" width="100%" />

- **Strukturierte Storyboard-Tabelle:** eine Einstellung pro Zeile mit Prompt, Modell, Dauer, Seitenverhältnis und einer oberen Konsistenzleiste („Keep consistent across shots“) zum Fixieren von Referenzkarten für Figuren, Schauplätze und Requisiten über alle Einstellungen hinweg.

<img src="../../docs/assets/readme/en/canvas.webp" alt="Die Generierungsleinwand mit sechs Einstellungsknoten" width="100%" />

- **Frame-Gruppierung & Mehrfach-Referenzverknüpfung:** verbinde, verzweige und gruppiere Einstellungsknoten frei auf der unendlichen Leinwand, erwähne Projekt-Assets inline mit `@` und behalte jeden generierten Take in der Versionshistorie des Knotens.

<img src="../../docs/assets/readme/en/list.webp" alt="Die Listenansicht: dieselben Einstellungen als Karten mit Generate all" width="100%" />

- **Canvas- und Listenansicht bleiben synchron:** wechsle mit einem Klick neben **Generate** zwischen der räumlichen Verdrahtung auf der Leinwand und einer Kartenübersicht.

<img src="../../docs/assets/readme/en/price.webp" alt="Der Schätzungs-Chip und Tooltip neben dem Senden-Button" width="100%" />

- **Kostenvorschau *vor* dem Ausgeben & Sample-Modus:** der Senden-Button zeigt eine Schätzung vorab für unterstützte APIMart-Modelle (umschaltbar zwischen Credits, CNY oder USD; jede Ausgabe braucht deine Zustimmung, und gesendet wird genau das, was du freigegeben hast), und der **Sample-Modus (Sample Mode)** (etwa `Seedance 2.5` Sample mode) lässt dich zuerst einen günstigen 480p-Entwurf testen, bevor du mit einem Klick auf 1080p HD hochstufst.

<img src="../../docs/assets/readme/en/agent.webp" alt="Das Berechtigungsmenü des Agenten: Ask first und Auto-run" width="100%" />

- **Explizite Ausgabenberechtigungen:** wähle, wie der integrierte Agent Geld ausgibt:
  - **Ask first** (Standard). Rückgängig machbare Änderungen wie Text umschreiben oder Knoten platzieren geschehen direkt. Alles, was generiert oder nicht rückgängig gemacht werden kann, wartet zuerst auf deine Bestätigung.
  - **Auto-run**. Die Generierung startet sofort, ohne jedes Mal zu fragen. Schlägt eine Einstellung wiederholt fehl oder liegt eine Generierung außerhalb des Plans, hält er an und fragt dich. Du kannst jederzeit auf Stopp drücken. Das Generieren aus einem Storyboard-Plan in deinem Dokument fragt weiterhin einmal pro Stapel. In diesem Modus werden unumkehrbare Aktionen weiterhin jedes Mal bestätigt.

### 2. Über 120 Video-, Bild- & Audiomodelle per BYOK / Pay-as-you-go

<img src="../../docs/assets/readme/en/comfyui.webp" alt="Einstellungen: lokales oder Cloud-ComfyUI mit Import custom workflow" width="100%" />

- **125 integrierte Modelle für Video, Bild & Audio:** darunter **Seedance 2.5**, **Kling 3.0 / 4.0**, **Veo 3.1**, **Wan 3.0**, **MiniMax H3 / H3 Max**, **MAGI-2**, **HappyWan**, **Nano Banana 3 & 2**, **GPT Image 2.6**, **Seedream 5.0 / 5.5** und **Suno V6**.
- **Beliebiger Kanal oder eigener Endpunkt:** integriertes APIMart, Kie.ai, Volcano Engine, ModelScope und RunningHub sowie jedes OpenAI-kompatible Relay — klicke auf **Let AI connect it for me**, und Claude Code oder Codex ermitteln Endpunkt und Parametervertrag, während du deinen Key direkt im eigenen Fenster von Nomi einfügst.
- **Import lokaler oder Cloud-ComfyUI-Workflows:** füge eine reguläre `workflow.json` oder exportierte `workflow_api.json` ohne API-Key ein; Nomi gleicht Knoten und Checkpoints vor der Ausführung gegen `/object_info` dieses Hosts ab.
- Entdecke den vollständigen [Modellkatalog](https://nomiaqm.com/en/models), [transparente Preise](https://nomiaqm.com/en/pricing) und die [Prompt-Bibliothek](https://nomiaqm.com/en/prompts).

### 3. 3D-BOX-Regie & Ebenen-Trennung

- **3D-BOX-Regie (`director`-Knoten):** inszeniere Figuren, Requisiten, Lichter und Kameras in einem 3D-Viewport mit Keyframe-/Wegpunkt-Kamerafahrten, gemessenen Einstellungsgrößen und Bewegungen sowie direkt angehängten 3D-BOX-Previz-Ausgaben als Staging- oder Bewegungsreferenz (`create_staging_reference` / `create_camera_move`).
- **Ebenen-Trennung (Layer Split):** zerlege ein fertiges Bild (`Seedream 5.5` layer split) in eine Basisebene und separate transparente Ebenen, um einzelne Ebenen auf dem integrierten Whiteboard zu verschieben, über die Ecken zu skalieren, zu löschen oder zu bemalen.

### 4. Echte Mehrspur-Timeline & MP4-Export

- **Mehrspur-Schnitt:** schicke freigegebene Frames, Videoclips, Audio und Untertitel mit einem Klick in die Timeline (`image`-, `video`-, `audio`- und Untertitelspuren).
- **Audio-Wellenform & Auto-Seitenverhältnis:** springe mit ±10 s durch die Vorschau, klicke Untertitelzeilen an, um direkt auf der Peak-Wellenform zu positionieren, lass den ersten hinzugefügten Hochformat- oder Quadrat-Clip automatisch auf `9:16` / `1:1` anpassen und exportiere lokales MP4 direkt in den Ordner `exports/` deines Projekts.

### 5. MCP- & Agent-Orchestrierung

- **Integrierter Agent + Slash-Chips:** tippe `/` in das Agent-Eingabefeld ein, um Skills und Prompt-Presets anzuhängen, und erhalte ehrliche `Not checked`-Hinweise zur Shot-Prüfung, wenn Frame-Checks nicht laufen können, statt stiller Schein-Freigaben.
- **Externer MCP-Server:** lass **Claude Code**, **Codex**, **Cursor**, **Claude Desktop** oder **WorkBuddy** Projekte anlegen, Skripte/Storyboards/Leinwände bearbeiten, Medien prüfen und Workflows ausführen, während Budgetfreigabe, Ausgabenbestätigung pro Einstellung und finaler Export in Nomi abgesichert bleiben.

## Nomi vs. Cloud-Abo-Plattformen

*Struktureller Vergleichsstand vom `2026-12-10`.*

| Dimension | Nomi (Lokaler Desktop) | Cloud-Abo-Plattformen für KI-Video |
|---|---|---|
| **Preismodell** | Kostenlose Desktop-App (`$0` Abo) + BYOK oder Pay-as-you-go direkt am Kanal; Kostenvorschau vor dem Senden | Monatliches Plattform-Abo und/oder Plattform-Aufschlag auf Credits |
| **Projektspeicherung** | Normaler lokaler Ordner auf deiner Festplatte (Skripte, Storyboard, Canvas, Medien, Exporte) | Bindung an Cloud-Konto & Plattform-Workspace |
| **Modell- & Pipeline-Auswahl** | 125+ integrierte Modelle + OpenAI-kompatible Relays + Import lokaler/Cloud-ComfyUI-Workflows | Nur von der Plattform ausgewählte Modelle |
| **Externe Agentensteuerung (MCP)** | Nativer MCP-Server für Claude Code, Codex, Cursor, Claude Desktop & WorkBuddy | Geschlossene Web-Oberfläche |
| **Timeline & MP4-Export** | Integrierte Mehrspur-Timeline (Video, Bild, Audio-Wellenform, Untertitel) & lokaler MP4-Export | Je nach Tarif begrenzt (Laufzeitlimits, Wasserzeichen oder Auflösungssperren) |
| **Quellcode & Lizenz** | Open Source (`AGPL-3.0-only`) | Proprietäres Closed-Source-SaaS |

*Cloud-Inferenz über deinen API-Key wird weiterhin über den von dir konfigurierten Anbieter abgerechnet; Nomi selbst erhebt weder Abo- noch Pro-Generierung-Gebühren.*

## MCP und Entwickler-Schnellstart

Verbinde externe KI-Programmierassistenten mit einem Klick direkt in Nomi: **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** (unterstützt **Claude Code**, **Codex**, **Cursor**, **Claude Desktop** und **WorkBuddy**, sichert vorhandene Konfigurationen automatisch in `.nomi-backup` und erhält andere MCP-Server).

```bash
# 1. In Nomi unter Settings → Automation & permissions → External AI assistants (MCP protocol) verbinden,
#    Claude Code neu starten und den Live-MCP-Handshake prüfen:
claude mcp list

# 2. Optionale reine Node-CLI aus einem Quellcode-Checkout (Lesen + Generieren):
node scripts/nomi.mjs status
node scripts/nomi.mjs models
node scripts/nomi.mjs projects
node scripts/nomi.mjs canvas read <projectId>
```

Für andere MCP-Hosts (wie Cline oder Windsurf) öffne **Generic MCP client setup** auf demselben Bildschirm, um die exakte Konfigurationsstruktur deines Rechners zu kopieren:

```json
{
  "mcpServers": {
    "nomi": {
      "command": "<Nomi Helper path>",
      "args": ["<mcpNodeLauncher.js path>"],
      "env": {
        "ELECTRON_RUN_AS_NODE": "1",
        "NOMI_MCP_STDIO": "1"
      }
    }
  }
}
```

> **Immer direkt aus Nomi kopieren statt dieses Snippet manuell abzutippen:** Nomi erzeugt maschinensignierte `NOMI_MCP_CLIENT` / `NOMI_MCP_CLIENT_PROOF`-Einträge für jeden unterstützten Host, damit vertrauenswürdige Assistenten sicher laufen können, ohne deine API-Keys preiszugeben.

Siehe [Schnellstart](https://nomiaqm.com/en/quickstart) · [Skills](https://nomiaqm.com/en/skills) · [Dokumentation](https://nomiaqm.com/en/docs) · [MCP-Clients verbinden](https://nomiaqm.com/en/docs/mcp/connect-clients) · [Modelle](https://nomiaqm.com/en/models) · [CLI + MCP-Handbuch](../../docs/guide/capability-core-cli-mcp.md) · [Von deiner KI verbinden lassen](../../docs/integrate-with-your-agent-en.md).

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

Scannen, um der WeChat-Nutzergruppe beizutreten (läuft der Gruppencode ab, zeigt das Bild stattdessen den Maintainer — füge **TZ857886159** hinzu, er zieht dich in die Gruppe).

<p align="center">
  <img src="https://nomiaqm.com/community/qr.png" alt="WeChat-QR-Code der Nomi-Nutzergruppe" width="200" />
</p>

Einen Fehler gefunden? Der Code ist offen — sende den Fehler und den [Issue-Fix-Prompt](../../docs/guide/codex-issue-fix-prompt-en.md) an Claude Code oder Codex, der ihn oft direkt für dich patchen kann. Alles, worauf alle stoßen, sag uns bitte, dann kommt es in den Mainline.

## Für Teams

**Individuelle Builds**, **Integrationen**, **AGPL-konformes Deployment** und **laufende Weiterentwicklung** für Teams, die Nomi in einem echten Produktions-Workflow einsetzen wollen. [Projekt besprechen](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — das Formular ist öffentlich, teile daher nur eine nicht vertrauliche Zusammenfassung und poste niemals Zugangsdaten, private Kontaktdaten, Budgetdetails oder durch NDA geschützte Informationen.

## Entwickler

Erfordert Node.js 24.15+ und pnpm.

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

Research-Tools (zum Durchsuchen dessen, was Creator auf Douyin / Xiaohongshu / Bilibili / X sagen) lesen ihren Schlüssel ausschließlich aus der Umgebungsvariable `TIKHUB_API_KEY` — siehe [`docs/research/tikhub-api-notes.md`](../../docs/research/tikhub-api-notes.md).

## Mitwirken

Fehlerberichte, Funktionsvorschläge, Dokumentation und Code-Beiträge sind willkommen. Beitragende müssen kein CLA unterschreiben; Beiträge werden unter AGPL-3.0-only angenommen.

- [Fehler melden](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Funktion anfragen](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Frage stellen oder Idee teilen](https://github.com/aqm857886159/Nomi/discussions)

## Lizenz

Aktuelle Releases sind unter AGPL-3.0-only lizenziert; frühere Releases, die unter Apache-2.0 veröffentlicht wurden, behalten ihre ursprüngliche Lizenz.

Siehe [LICENSE](../../LICENSE). Bezahlte Leistungen können AGPL-konforme Individualentwicklung, Integration, Deployment, Schulung und laufende Weiterentwicklung umfassen. Nomi bietet keine Closed-Source-Distribution an, die den zugehörigen Quellcode zurückhält.
