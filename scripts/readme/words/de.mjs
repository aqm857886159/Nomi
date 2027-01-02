export default {
  file: 'docs/readme/README.de.md',
  language: 'Deutsch',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: 'Ein&nbsp;Produktfoto, ein&nbsp;fertiger&nbsp;Spot',
  lede: 'Einstellungen auf einem Canvas erstellen und auf der Timeline schneiden, in&nbsp;einer&nbsp;App.<br>Kein Abo. Du&nbsp;zahlst&nbsp;nur die&nbsp;Modelle,&nbsp;die&nbsp;du&nbsp;nutzt.<br>Kostenlos und Open Source. Deine Filme liegen auf&nbsp;deinem&nbsp;eigenen&nbsp;Rechner.',
  download: { mac: 'Download für Mac', windows: 'Download für Windows' },
  links: { film: 'Nomi-Film&nbsp;ansehen', intel: 'Intel-Mac', guide: 'Installationshilfe' },
  coverAlt: 'Der Kunde will eine Änderung? Nur diese Einstellung neu machen. Ein Parfümspot über seiner Timeline: In Einstellung 3 wechselt derselbe Flakon vom Gletscher zum Vulkan.',
  films: { tempo: 'Uhr', apex: 'Sportwagen', roast: 'Kaffee', ember: 'Parfüm' },
  adAlt: 'Ein Produktfoto einer Handcreme, drei daraus erstellte Einstellungen und der fertige vertikale Spot mit Untertiteln.',
  adPrice: ({ roughUsd, tier }) => `Das Produktfoto und alle drei Einstellungen zu erzeugen kostete rund&nbsp;${roughUsd}&nbsp;in&nbsp;${tier}.`,
  nav: { made: 'So&nbsp;entstanden&nbsp;sie', can: 'Was&nbsp;noch&nbsp;geht', cost: 'Kosten', download: 'Download', questions: 'Fragen', sponsors: 'Sponsoren', community: 'Community' },
  headings: {
    made: 'So sind diese Filme entstanden', can: 'Was du noch machen kannst', cost: 'Was es kostet', download: 'Herunterladen und installieren', guide: 'Installationshilfe', after: 'Nach der Installation',
    questions: 'Häufige Fragen', sponsors: 'Sponsoren', community: 'Community', teams: 'Für Teams', developers: 'Entwickler', license: 'Mitwirken und Lizenz',
  },
  made: {
    note: ({ roughUsd }) => `**Der Handcreme-Spot** (der unter den Download-Knöpfen) ist wirklich in Nomi entstanden. Fünf Nachrichten haben gereicht; das Produktfoto und alle drei Einstellungen sind KI-generiert, und dieser erste Durchgang kostete rund ${roughUsd} ([die Rechnung steht weiter unten](#was-es-kostet)). Seitdem haben wir zwei Dinge geändert: Die letzte Einstellung wurde aus demselben Produktfoto neu gemacht und an den Rändern beschnitten, und die Musik wurde gegen ein Stück getauscht, das auch kommerziell frei nutzbar ist. Das Projekt liegt der App bei, du kannst es also öffnen und selbst nachsehen.

**Die Filme mit Uhr, Sportwagen, Kaffee und Parfüm** sind 90 Sekunden lange Demos, die zeigen, wie die App funktioniert. Projekte, Material, einige Antworten des Assistenten und die Kostenangaben wurden vorab vorbereitet. Die Spots darin verbinden 3D-Rendering, Compositing und KI-Generierung und sind nicht von Anfang bis Ende in Nomi entstanden. Nimm also nicht den Preis der Handcreme als Maßstab.

Die Oberfläche ist überall echt, Wartezeiten sind herausgeschnitten. Tatsächliche Funktionen und Preise hängen von deiner Version und den genutzten&nbsp;Modellen&nbsp;ab.`,
    said: `Das sind die ersten zwei der fünf Nachrichten hinter dem Handcreme-Spot:`,
    opening: () => [
      'Ich verkaufe eine Handcreme namens Donghe, weiße Metalltube, dunkelgrüner Deckel. Ich habe noch kein Produktfoto, also mach mir zuerst eins auf Weiß…',
      'Mach mit dem Foto einen 15-sekündigen vertikalen Spot für TikTok. Am Anfang trockene, rissige Winterhände, dann das Eincremen, am Ende das Produkt und ein Satz…',
    ],
    canvas: '**Auf dem Canvas** speist das Produktfoto alle drei Einstellungen. Wo die Tube auftaucht, ist es deshalb immer dieselbe.',
    canvasAlt: 'Der Nomi-Canvas: ein Produktfoto einer Handcremetube, verbunden mit drei Einstellungen: trockene Hände, die herausgedrückte Creme und die Tube am Fenster.',
    edit: ({ filmSeconds }) => `**Auf der Timeline** sind die drei Einstellungen, die Untertitel und die Musik auf ${filmSeconds} Sekunden geschnitten und bereit zum Export.`,
    editAlt: 'Der Nomi-Editor: oben der fertige vertikale Spot in der Vorschau, darunter Untertitel, Einstellungen und Musik auf der Timeline.',
    yours: (site) => `Wenn du Nomi installiert hast, ist dieses Projekt das Erste, was du siehst. Einen Untertitel ändern oder eigene Fotos einsetzen kostet nichts. Eine Einstellung gefällt dir nicht? [Mach nur diese neu](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: ['Du willst', 'In Nomi'],
    rows: (site) => [
      ['Produkt und Personen in jeder Einstellung gleich halten', `Gib jedem ein Referenzbild. Jede Einstellung, in der es vorkommt, nutzt es automatisch. [So geht es (Englisch)](${site}/docs/guides/consistent-product-character)`],
      ['Erst günstig ausprobieren', 'Einige Videomodelle haben einen Sample-Modus: Bewegung und Bildausschnitt in 480p prüfen, dann die Version in voller Qualität mit einem Klick erstellen.'],
      [`Selbst bestimmen, wo die Kamera steht`, `Stelle Personen, Requisiten, Licht und eine Kamera in einer 3D-Szene auf und gib dem Modell dieses Bild oder diese Kamerafahrt als Referenz. In der App heißt das 3D-BOX.`],
      ['Nur einen Teil eines Bildes ändern', 'Zerlege das Bild in Ebenen und verschiebe, skaliere, lösche oder übermale nur eine. Das Ergebnis wird als neue Version gespeichert.'],
      ['Die Fleißarbeit dem Assistenten überlassen', 'Er liest dein Skript, teilt es in Einstellungen auf, erstellt die Bilder und baut die Timeline. Standardmäßig fragt er, bevor etwas Geld kostet.'],
      ['Den Film am selben Ort fertigstellen', 'Video, Bilder, Musik und Untertitel haben je eine eigene Spur. Hochformat, Quadrat oder Querformat, exportiert als MP4.'],
      [`Modelle nutzen, die du schon hast`, `Zu den integrierten Anbietern gehören APIMart, Kie.ai, Volcano Engine, ModelScope und RunningHub. ComfyUI geht auch, auf deinem Rechner oder in der Cloud, ebenso [die meisten anderen Anbieter](#häufige-fragen).`],
    ],
    models: (site) => `Eingebaute Video-, Bild- und Audiomodelle, darunter Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream und Suno. [Alle Modelle ansehen](${site}/models)`,
    more: (site) => `Auf Englisch: [alle Funktionen](${site}/features) · [Prompts](${site}/prompts) · [Skills](${site}/skills) · [Anleitungen](${site}/docs)`,
  },
  cost: {
    free: `Nomi ist kostenlos. Kein Konto, kein Abo. Die Kosten für die KI-Modelle berechnet der Dienst, den du auswählst. Nutzt du bereits einen von Nomi unterstützten Dienst? Dann verbinde ihn direkt. Falls er einen API-Schlüssel braucht, gib deinen eigenen Schlüssel in Nomi ein. [So bekommst du ihn](#nach-der-installation)`,
    example: `So viel haben die Bilder im Handcreme-Spot gekostet, einmal von Anfang bis Ende gemacht:`,
    head: ['Was', 'Rechnung', 'Kosten'],
    photo: ['Produktfoto', '1 Bild'],
    shots: ({ shots, seconds, tier, rate }) => [`Drei Einstellungen, Seedance 2.0 mini, ${tier}`, `${shots} Einstellungen × ${seconds} Sekunden ×&nbsp;${rate}`],
    total: 'Summe',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `Wiederholungen kommen dazu, Gespräche mit dem Assistenten auch: Die fünf Nachrichten, mit ${chatModel}, kosteten nach Listenpreis rund ${chat}.`,
    after: ({ asOf }) => `Der Videopreis entspricht dem öffentlichen Preis von APIMart vom ${asOf('de-DE')}. Beim Foto steht der Betrag, der uns tatsächlich berechnet wurde. Preise ändern sich. Maßgeblich ist die tatsächliche Abrechnung des Anbieters.`,
    consent: 'Wenn für ein Modell eine Kostenschätzung verfügbar ist, steht sie neben dem Senden-Knopf. Standardmäßig wird nichts ausgegeben, bevor du zustimmst, und gesendet wird genau das, was du freigibst.',
    disclosure: `**Hinweis:** Falls ein Dienst einen Schlüssel erfordert, nutze deinen eigenen und bezahle den Anbieter direkt. Nomi schaltet sich nicht dazwischen und verkauft nichts weiter. Du kannst jeden Anbieter durch deinen eigenen Endpunkt ersetzen. Der APIMart-Link auf dieser Seite enthält einen Empfehlungscode.`,
    more: (site) => `Auf Englisch: [Preisliste](${site}/pricing)`,
  },
  install: {
    latest: (site) => `Ein Klick auf den Dateinamen lädt die neueste Version. Was sich in jeder Version geändert hat, steht im [Änderungsprotokoll](${site}/changelog) (auf Englisch).`,
    head: ['System', 'Build', 'Download'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Installer für Linux, Windows arm64 und macOS Universal werden derzeit nicht veröffentlicht. Die Oberfläche der App gibt es auf Englisch und Chinesisch.',
    unsigned: 'Die Installer sind noch nicht signiert, deshalb hält dein System Nomi beim ersten Öffnen auf. Klappe die Schritte für dein System auf und folge ihnen, um es zuzulassen.',
    mac: { title: `Erster Start unter macOS`, before: `Der aktuelle macOS-Build ist **nicht mit einer Apple Developer ID signiert oder notarisiert**, sodass macOS ihn beim ersten Start blockieren kann. Verwende ausschließlich die direkten Downloads oben oder Links der offiziellen Nomi-Website und des GitHub-Repositories.

1. Lade die passende DMG herunter, öffne sie und ziehe **Nomi** im Fenster auf **Applications**.
2. Öffne Nomi aus Applications. Wenn macOS **“Nomi” Not Opened** meldet, klicke auf **Done**, öffne **System Settings → Privacy & Security**, scrolle nach unten zu **Security**, klicke neben der Nomi-Meldung auf **Open Anyway** und bestätige. Seit macOS 15 umgeht ein Rechtsklick mit **Open** diese Abfrage nicht mehr; unter macOS 14 und älter funktioniert es weiterhin.

Nur falls macOS meldet, Nomi sei „beschädigt“, prüfe zuerst, ob der Installer von einem offiziellen Nomi-Link stammt, und führe dann aus:`, after: `Deaktiviere Gatekeeper nicht global. Zum Aktualisieren lade die passende DMG herunter, beende Nomi, ziehe das neue Nomi auf Applications und wähle **Replace**.` },
    windows: { title: `Erster Start unter Windows`, body: `Der Installer hat keine Authenticode-Signatur. Wähle im SmartScreen-Hinweis **More info** → **Run anyway**.` },
    slow: '**Download zu langsam?** Die Knöpfe und die Tabelle oben laden von nomiaqm.com. Bricht ein Download ab, setze ihn in der Download-Liste deines Browsers fort, statt neu zu beginnen. Klappt es trotzdem nicht, sag uns in den [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions) Bescheid.',
    after: ({ signup }) => [
      '**Öffne den mitgelieferten Handcreme-Film,** ändere einen Untertitel und spiele ihn ab. Ohne Konto, ohne zu bezahlen.',
      [
        `**Verbinde ein Modell, um neue Einstellungen zu machen.** Öffne in Nomi **Settings → Models**. Nutzt du bereits einen von Nomi unterstützten Dienst, kannst du ihn direkt verbinden. Sonst wähle einen Anbieter mit den Modellen, die du brauchst. So geht es am Beispiel von APIMart.`,
        `**Registrieren.** Leg ein Konto bei [APIMart](${signup}) an, oder melde dich an, wenn du schon eins hast.`,
        `**Aufladen.** Die Website nennt Visa, Mastercard, Alipay und PayPal; welche du siehst, hängt davon ab, wo du bist. Es gibt keine Monatsgebühr, abgerechnet wird nach Verbrauch, und nicht genutztes Guthaben kannst du innerhalb von 7 Tagen nach dem Aufladen zurückfordern.`,
        `**Schlüssel holen.** Erstelle ihn auf der Seite **API Keys** von APIMart und kopiere ihn; er beginnt mit \`sk-\`. Zurück in Nomi fügst du ihn auf der Seite **Connect APIMart** in das Feld **After step 3, paste your key here** ein. Er bleibt auf deinem Rechner.`,
      ],
      `**Sag Nomi, was du machen willst.** Schreib es dem Assistenten oder beginne mit einer Geschichte in der Storyboard-Tabelle. Behalte die Takes, die dir gefallen, bring sie in die richtige Reihenfolge und exportiere&nbsp;das&nbsp;MP4.`,
    ],
    more: (site) => `Auf Englisch: [Schnellstart](${site}/quickstart) · [Anleitungen](${site}/docs)`,
  },
  questions: [
    [`Kann ich einen Modellanbieter nutzen, der nicht eingebaut ist?`, `Sehr wahrscheinlich. Alles mit einer OpenAI-kompatiblen API lässt sich direkt verbinden, ComfyUI auch. Für den Rest klicke auf **Connect with my AI assistant**: Claude Code oder Codex liest die Doku des Anbieters, und du fügst den Schlüssel selbst in Nomi ein, wo sie ihn nicht sehen. [Schritt für Schritt (Englisch)](docs/guide/model-connection-en.md). Klappt es nicht? Poste den Fehler in den [Issues](https://github.com/aqm857886159/Nomi/issues), ohne deinen Schlüssel.`],
    ['Wo liegen meine Dateien?', 'Projektordner, Prompts und verschlüsselte API-Schlüssel bleiben auf deinem eigenen Datenträger. Grundlegende anonyme Absturz- und Zustandsdiagnosen werden vor dem Senden in der App angekündigt (je nach Region starten sie aktiviert oder als Opt-in) und können jederzeit unter **Settings → General → Privacy & diagnostics** deaktiviert werden. API-Schlüssel, deine Dateien, Bilder und Videos werden niemals erfasst.'],
    ['Was ist anders als bei einem Webtool im Monatsabo?', 'Die App ist kostenlos und Open Source, deine Projekte sind normale Ordner auf deinem Datenträger, und du wählst die Modelle selbst und zahlst, was du nutzt, statt monatlich.'],
    ['Ist das nomi.ai?', 'Nein. Das ist ein KI-Begleiter zum Chatten; dieses Nomi ist eine KI-Video-App.'],
  ],
  sponsors: {
    lede: `Sponsoren helfen, Nomi kostenlos und Open Source zu halten. Ein Sponsoring macht niemanden zur Voreinstellung in Nomi: Du entscheidest, wen du verbindest, nutzt deinen eigenen Schlüssel und bezahlst direkt. Die Preise unten stammen von den Sponsoren selbst. [Möchtest du hier erscheinen?](#community)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — greife über eine einzige API auf über 400 führende KI-Modelle (8.000+ Versionen, darunter Seedance, Kling, MiniMax, Nano Banana, Veo und mehr) zu, mit hoher Parallelität, elastischer Pay-as-you-go-Abrechnung, Ende-zu-Ende-Verschlüsselung und kostenlosem API-Test. Nomi enthält RunningHub bereits als optionalen Anbieter — füge einfach deinen eigenen Enterprise-Shared-API-Schlüssel ein. <b><a href="https://www.runninghub.ai/call-api?source=github">API kostenlos testen →</a></b> (Rabatte &amp; kostenlose Tests: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). Danke an RunningHub für das Sponsoring von Nomi!`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">API zur Videogenerierung｜Metaso</a></b><br />【MiniMax H3】 Mit 8.000 GPUs bietet Metaso Videogenerierung ab ¥0.01/s (RMB) an. Die Preise beginnen bei ¥0.01/s für 768p und ¥0.016/s für 1080p. Über die OpenAI-kompatible API oder mit ComfyUI erstellst du 30 Sekunden lange Videos in einem Durchgang und zahlst weniger als beim lokalen Betrieb.<br />【HappyWan】 Nur für kurze Zeit gibt es 42 % Rabatt!<br />🎁 Registriere dich über den <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">exklusiven Nomi-Link</a></b> und sichere dir Bonusguthaben und exklusive Rabatte.<br /><i>Nomi hat noch kein integriertes Preset für Metaso. Füge Metaso als OpenAI-kompatiblen Endpunkt hinzu oder klicke auf <b>Let AI connect it for me</b>. Claude Code oder Codex richtet die Verbindung dann mit deinem Schlüssel ein. Danke an Metaso für das Sponsoring von Nomi!</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — eine API-Plattform mit Fokus auf KI-Video und Generierung mit mehreren Referenzbildern: Seedance 2.0 / 2.5, Wan 3, MiniMax und weitere führende Modelle, OpenAI-kompatibel und nutzungsbasiert. Nomi hat dafür noch kein eingebautes Preset; klicke auf <b>Let AI connect it for me</b>, und Claude Code oder Codex richten es mit deinem Schlüssel ein. Danke an Gway für das Sponsoring von Nomi! <i>(Die Gway-Links enthalten einen Empfehlungscode.)</i>`],
    ],
  },
  community: {
    before: `- Fragen, Workflows, Ausblick: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Fehler und Funktionswünsche: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Release Notes und kurze Demos: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Wir haben auch eine Nutzergruppe auf WeChat. Scanne den Code, um uns hinzuzufügen (**TZ857886159**), dann laden wir dich ein.`,
    qrAlt: `WeChat-QR-Code: Füge uns hinzu, um in die Nomi-Nutzergruppe zu kommen`,
    after: `Wenn du Claude Code oder Codex nutzt, gib ihm die Fehlermeldung zusammen mit [diesem Prompt (Englisch)](docs/guide/codex-issue-fix-prompt-en.md), oft kann er das Problem für dich beheben. Wenn es auch andere treffen dürfte, sag uns Bescheid, dann beheben wir es in Nomi selbst.`,
  },
  teams: `Für Teams, die Nomi in ihrer echten Produktion einsetzen wollen: eigene Funktionen, Anbindung an eure Systeme, Bereitstellung und laufende Betreuung, alles unter der AGPL. [Erzähl uns von eurem Projekt](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). Das Formular ist öffentlich, also bitte nur eine kurze Zusammenfassung: keine Passwörter oder Schlüssel, privaten Kontaktdaten, Budgets oder Inhalte unter NDA.`,
  developers: {
    needs: 'Benötigt Node.js 24.15+ und pnpm. Kein Docker, keine Datenbank.',
    checks: 'Nützliche Prüfungen: `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `KI-Assistenten wie Claude Code und Codex können über MCP in Nomi arbeiten: Projekte anlegen, Skripte, Storyboards und den Canvas bearbeiten. Ausgaben und Export warten weiter auf dein Ja in Nomi. Öffne **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** und verbinde Claude Code, Codex, Cursor, Claude Desktop oder WorkBuddy mit einem Klick. Kopiere die Konfiguration von dort, statt sie abzutippen: Sie enthält eine Signatur, die nur auf deinem Rechner gilt. Oder gib deinem Assistenten [diese Anleitung (Englisch)](docs/integrate-with-your-agent-en.md) und lass ihn sich selbst verbinden. [MCP-Clients verbinden (Englisch)](${site}/docs/mcp/connect-clients)`,
  },
  license: `Fehlerberichte, Funktionsvorschläge, Dokumentation und Code-Beiträge sind willkommen. Beitragende müssen kein CLA unterschreiben; Beiträge werden unter AGPL-3.0-only angenommen.

- [Fehler melden](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Funktion anfragen](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Frage stellen oder Idee teilen](https://github.com/aqm857886159/Nomi/discussions)

Lizenzen und Quellcode der mitgelieferten Programme FFmpeg und ffprobe stehen in den [Hinweisen zu Drittanbietern (Englisch)](THIRD_PARTY_NOTICES.md).

Seit dem 2026-08-01 unter AGPL-3.0-only; Versionen bis v0.18.1 bleiben unter Apache-2.0.

Siehe [LICENSE](LICENSE). Wir bieten keine Closed-Source-Version von Nomi an, die ihren Quellcode zurückhält.`,
}
