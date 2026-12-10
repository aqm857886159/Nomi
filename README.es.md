<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="docs/assets/readme/en/hero.webp" alt="Nomi: Lienzo de video con IA de nivel profesional. Sin suscripción. El lienzo de Nomi con seis planos generados." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — Lienzo de video con IA de nivel profesional. Sin suscripción.</h1>

<p align="center">
  Conecta tu propio relay, API key o ComfyUI local. Del guion al corte final en un solo lugar; solo pagas al canal de modelos que elijas.<br />
  Código abierto (AGPL-3.0), local-first, para macOS y Windows.
</p>

<p align="center">
  <a href="#descargar"><b>Descargar</b></a> ·
  <a href="https://nomiaqm.com/en/">Sitio web</a> ·
  <a href="https://nomiaqm.com/en/features">Funciones</a> ·
  <a href="https://nomiaqm.com/en/models">Modelos</a> ·
  <a href="https://nomiaqm.com/en/pricing">Precios</a> ·
  <a href="https://nomiaqm.com/en/faq">FAQ</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Inicio rápido</a> ·
  <a href="https://nomiaqm.com/en/docs">Documentación</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Notas de versión</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">Espejo en AtomGit</a> ·
  <a href="#comunidad">Comunidad</a>
  <br />
  <a href="README.md">English</a> ·
  <a href="README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Última versión" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Plataforma" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="Licencia" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ Ver el video completo de 90s (01:30 · con sonido)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 directo</a> ·
  <a href="https://nomiaqm.com/?film=1#film">Versión en chino (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

## En resumen

- **Qué es:** un lienzo de escritorio para video con IA de nivel profesional. Divide una historia en planos, genera fotogramas clave y video por plano, ordénalos en una línea de tiempo real y exporta en MP4.
- **Precio:** Nomi es gratuito: sin cuenta de Nomi ni cuota de suscripción. Conecta tu propia API key (BYOK) o cuenta de pago por uso (como el APIMart integrado), consulta el costo estimado antes de hacer clic en Generar y paga solo al canal de modelos que elijas.
- **Conectar:** APIMart integrado, Kie.ai, Volcano Engine, ModelScope, RunningHub, cualquier endpoint o relay compatible con OpenAI e importación en un clic de flujos ComfyUI locales o en la nube.
- **Agentes:** orquestación de agente integrada en el lienzo además de un servidor MCP que permite a Claude Code, Codex o Cursor controlar Nomi.
- **Local-first:** cada proyecto es una carpeta normal en tu disco; las claves se guardan cifradas en tu equipo.
- **Plataformas:** macOS (Apple Silicon e Intel) y Windows.
- **Licencia:** AGPL-3.0-only desde el 2026-08-01. Las versiones hasta la v0.18.1 se publicaron bajo Apache-2.0 y conservan esa licencia.
- **Nombre:** este Nomi es una aplicación de video con IA. No tiene relación con el chatbot de compañía Nomi AI en nomi.ai.
- **Explora nomiaqm.com:** [Funciones](https://nomiaqm.com/en/features) · [Modelos](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Habilidades](https://nomiaqm.com/en/skills) · [Precios](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Inicio rápido](https://nomiaqm.com/en/quickstart) · [Documentación](https://nomiaqm.com/en/docs) · [Notas de versión](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](docs/release-notes/v0.25.0.md) · [Changelog](CHANGELOG.md))

## Descargar

| Sistema | Compilación | Descarga |
|---|---|---|
| macOS | Apple Silicon | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
| Windows | Windows 10 / 11 x64 | [Nomi-windows-setup.exe](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-windows-setup.exe) |

Los objetivos de publicación compatibles son macOS arm64/x64 y Windows x64. Actualmente no se publican instaladores para Linux, Windows arm64 ni macOS universal.

<details>
<summary><b>Primer inicio en macOS</b></summary>

La compilación actual de macOS **no está firmada ni notarizada con Apple Developer ID**, por lo que macOS puede bloquearla al abrirla por primera vez. Usa únicamente las descargas directas anteriores o enlaces del sitio web oficial de Nomi y del repositorio oficial en GitHub.

1. Descarga el DMG correspondiente, ábrelo y arrastra **Nomi** a **Applications** dentro de la ventana.
2. Abre Nomi desde Applications. Si macOS muestra **“Nomi” Not Opened**, haz clic en **Done**, abre **System Settings → Privacy & Security**, baja hasta **Security**, haz clic en **Open Anyway** junto al mensaje de Nomi y confirma. Desde macOS 15, hacer clic derecho y elegir **Open** ya no omite este aviso; en macOS 14 y anteriores sigue funcionando.

Solo si macOS indica que Nomi está “dañado”, confirma primero que el instalador provenga de un enlace oficial de Nomi y luego ejecuta:

```bash
xattr -dr com.apple.quarantine "/Applications/Nomi.app"
```

No desactives Gatekeeper a nivel global. Para actualizar, descarga el DMG correspondiente, cierra Nomi, arrastra el nuevo Nomi a Applications y elige **Replace**.
</details>

<details>
<summary><b>Primer inicio en Windows</b></summary>

El instalador no tiene firma Authenticode. En el aviso de SmartScreen, selecciona **More info** → **Run anyway**.
</details>

## Inicio rápido

1. **Conecta un modelo.** Elige el APIMart integrado y pega una clave, o añade tu propio relay, un endpoint compatible con OpenAI o ComfyUI local o en la nube. ¿Prefieres no hacerlo a mano? Entrega [Deja que tu IA conecte Nomi](docs/integrate-with-your-agent-en.md) a Claude Code o Codex.
2. **Di qué quieres crear.** Escríbelo en el panel del agente o empieza por una historia en el storyboard.
3. **Dirige y exporta.** Quédate con las tomas que te gusten, organiza la línea de tiempo y exporta en MP4.

> **Aviso:** el enlace de APIMart incluye un código de referido. Siempre pagas directamente a los proveedores con tu propia clave. Nomi nunca hace de proxy ni revende inferencia, y cada proveedor puede cambiarse por tu propio endpoint.

Más: [inicio rápido](https://nomiaqm.com/en/quickstart) · [funciones](https://nomiaqm.com/en/features) · [modelos](https://nomiaqm.com/en/models) · [prompts](https://nomiaqm.com/en/prompts) · [habilidades](https://nomiaqm.com/en/skills) · [precios](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [conecta tu primer modelo (inglés)](docs/guide/model-connection-en.md) · [guía de usuario](docs/user-guide.md) · [proveedores](docs/provider-integration.md) · [CLI + MCP](docs/guide/capability-core-cli-mcp.md)

## Patrocinadores

Los patrocinadores ayudan a que Nomi siga siendo gratuito y de código abierto. Un patrocinio nunca compra una ubicación predeterminada ni una ruta forzada: tú conectas solo lo que eliges, con tu propia clave, y pagas directamente. [¿Quieres aparecer aquí?](#comunidad)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="docs/media/sponsors/runninghub-logo-dark.png" /><img src="docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — accede a más de 400 modelos líderes de IA (más de 8.000 versiones, incluyendo Seedance, Kling, MiniMax, Nano Banana, Veo y más) mediante una sola API, con alta concurrencia, facturación elástica de pago por uso, cifrado de extremo a extremo y pruebas gratuitas de la API. Nomi ya incluye RunningHub como proveedor opcional: pega tu propia clave API Enterprise-Shared para usarlo. <b><a href="https://www.runninghub.ai/call-api?source=github">Probar la API gratis →</a></b> (descuentos y pruebas gratuitas: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). ¡Gracias a RunningHub por patrocinar Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plataforma de API centrada en video con IA y generación con referencia de múltiples imágenes: Seedance 2.0 / 2.5, Wan 3, MiniMax y otros modelos principales, compatible con OpenAI y de pago por uso. Nomi aún no tiene un ajuste preestablecido integrado para Gway; haz clic en <b>Let AI connect it for me</b> y Claude Code o Codex lo integrarán con tu clave. ¡Gracias a Gway por patrocinar Nomi! <i>(Los enlaces de Gway incluyen un código de referido.)</i></td>
</tr>
</table>

## Qué puedes hacer

### Divide la historia en planos, uno por fila

<img src="docs/assets/readme/en/storyboard.webp" alt="La tabla de storyboard: un plano por fila con prompt, modelo, duración y barra de referencias arriba" width="100%" />

La tabla de storyboard coloca cada plano en una fila: descripción, modelo, duración y proporción, para luego generarlos en lote. La barra superior, «Keep consistent across shots», guarda fichas de referencia de personajes, escenarios y utilería; bloquea una y cada plano que la use hará referencia a ella.

### Lienzo y lista: los mismos planos, dos formas de verlos

<img src="docs/assets/readme/en/canvas.webp" alt="El lienzo de generación con seis nodos de plano" width="100%" />

Conecta, ramifica y agrupa nodos libremente en el lienzo. Un nodo conserva cada versión anterior cuando lo regeneras, así que puedes volver atrás y cambiar la principal.

<img src="docs/assets/readme/en/list.webp" alt="Vista de lista: los mismos planos en tarjetas, con Generate all" width="100%" />

El icono junto a «Generate» en la barra superior cambia a vista de lista: los mismos planos como resumen general, abre uno para ver la imagen en grande y genera directamente allí.

### Pídeselo al agente y decide cuándo se gasta dinero

<img src="docs/assets/readme/en/agent.webp" alt="Menú de permisos del agente: Ask first y Auto-run" width="100%" />

El agente lee tu guion y tu lienzo, divide planos, organiza generaciones y la línea de tiempo. Dos modos:

- **Ask first** (predeterminado). Los cambios reversibles, como reescribir texto o colocar nodos, ocurren directamente. Cualquier acción que genere contenido o no pueda deshacerse espera primero tu confirmación.
- **Auto-run**. La generación comienza de inmediato, sin pedir confirmación cada vez. Si un mismo plano falla repetidamente o una generación sale del plan, se detiene y te pregunta. Puedes pulsar Detener en cualquier momento. Al generar desde un plan de storyboard de tu documento, sigue pidiendo confirmación una vez por lote. En este modo, las acciones irreversibles siguen confirmándose siempre.

Cuando el agente no está seguro, te pregunta o muestra un plan para confirmar antes de actuar.

### Consulta el costo estimado antes de generar

<img src="docs/assets/readme/en/price.webp" alt="Etiqueta de estimación y detalle junto al botón de enviar" width="100%" />

El botón de enviar muestra un costo estimado para el plano que vas a generar (con selector de unidad entre créditos, CNY o USD cuando está disponible). Los importes son estimaciones calculadas con la tarifa pública de APIMart y se registran con el cargo real de APIMart al terminar.

### Conecta lo que ya usas

<img src="docs/assets/readme/en/comfyui.webp" alt="Ajustes: ComfyUI local o en la nube con Import custom workflow" width="100%" />

- **APIMart**, integrado: una clave para los principales modelos de video, imagen y audio.
- **Cualquier endpoint o relay compatible con OpenAI.** ¿Salió un modelo nuevo hoy? Haz clic en **Let AI connect it for me** y Claude Code o Codex buscan el endpoint, los parámetros y los ID de modelo; pegas la clave en la propia página de Nomi (el asistente nunca la ve), se ejecuta una prueba real y el modelo queda en la lista en cuanto funciona.
- **ComfyUI**, local, LAN o en la nube, sin clave. Pega un `workflow.json` (o un `workflow_api.json` exportado); Nomi lo valida contra `/object_info` de esa máquina y reporta al instante nodos o modelos faltantes. Los flujos que requieran nodos personalizados no instalados no se ejecutarán.

### Y más

- **Modo muestra (Sample mode):** renderiza primero una muestra más económica en 480p (como Seedance 2.5 Sample mode) y pásala a 1080p HD en un clic cuando te convenzan el movimiento y el encuadre.
- **Separación de capas (Layer split):** divide una imagen generada en una imagen base y capas transparentes para mover, escalar, eliminar o pintar en la pizarra.
- **@ referencia y `/` preajustes:** menciona un recurso con `@` en un prompt (o escribe `/` en el cuadro del agente para habilidades y preajustes de prompt) para referenciarlo directamente.
- **Línea de tiempo:** envía imágenes, clips, audio y subtítulos generados a la línea de tiempo en un clic, ajusta la proporción automáticamente y exporta en MP4.
- **Trae tu propio agente:** un servidor MCP permite que Claude Code, Codex o Cursor controlen Nomi reutilizando los créditos de tu suscripción de agente. Consulta [Deja que tu IA conecte Nomi](docs/integrate-with-your-agent-en.md).
- **Tuyo:** cada proyecto es una carpeta normal en tu disco: lienzo, storyboard, línea de tiempo, cada archivo generado y la película exportada. Sin cuenta. La retroalimentación de datos se anuncia en la aplicación antes de enviar nada. Según tu región empieza activada o desactivada, y puedes apagarla en cualquier momento en Settings → Privacy & diagnostics. Nunca se recopilan API keys, tus archivos, imágenes ni videos.

## Precios en APIMart

Los importes de abajo son estimaciones leídas en la [página de precios de APIMart](https://apimart.ai/pricing) el 2026-12-07 junto con el «precio oficial» que esa misma página muestra al lado. Las tarifas cambian; manda tu propia cuenta y la estimación dentro de la app. Consulta la página completa de [Precios transparentes](https://nomiaqm.com/en/pricing) para ver más modelos insignia y fuentes.

| Modelo · especificación | Precio APIMart | Precio oficial (según la página de APIMart) |
|---|---|---|
| Kling 3.0 · 720p, sin audio | $0.0672 / segundo | $0.084 / segundo |
| Kling 3.0 · 1080p, sin audio | $0.0896 / segundo | $0.112 / segundo |
| Nano Banana Pro · 1K / 2K | $0.1072 / imagen | $0.134 / imagen |
| Nano Banana Pro · 4K | $0.192 / imagen | $0.24 / imagen |
| GPT Image 2 (canal oficial) · salida de imagen | $24 / millón de tokens | $30 / millón de tokens |

## Comunidad

- Preguntas, flujos de trabajo, qué sigue: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Errores y solicitudes de funciones: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Notas de versión y demos breves: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

Quienes usen WeChat pueden escanear para unirse al grupo de usuarios (izquierda). Si el código del grupo ha caducado, añade al mantenedor (derecha) en **TZ857886159**.

<p align="center">
  <a href="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg"><img src="docs/media/nomi-canvas-group-wechat-2026-12-17.jpg" alt="Código QR de WeChat del grupo de usuarios de Nomi" width="220" /></a>
  &nbsp;&nbsp;
  <a href="docs/media/qingyang-wechat.jpg"><img src="docs/media/qingyang-wechat.jpg" alt="Código QR de WeChat del mantenedor de Nomi" width="180" /></a>
</p>

¿Encontraste un error? El código es abierto: envía el error y el [prompt para corregir issues](docs/guide/codex-issue-fix-prompt-en.md) a Claude Code o Codex, y a menudo podrá parcharlo por ti. Cualquier problema común cuéntanoslo y entra en la rama principal.

## Para equipos

**Compilaciones a medida**, **integraciones**, **despliegue conforme a AGPL** e **iteración continua** para equipos que quieran llevar Nomi dentro de un flujo de producción real. [Habla sobre un proyecto](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — el formulario es público, así que comparte solo un resumen no confidencial y nunca publiques credenciales, datos de contacto privados, detalles de presupuesto ni información protegida por NDA.

## Desarrolladores

Requiere Node.js 22+ y pnpm.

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

Comprobaciones útiles: `pnpm run test` · `pnpm run typecheck` · `pnpm run gates`

Las herramientas de investigación (para buscar qué comentan los creadores en Douyin / Xiaohongshu / Bilibili / X) leen su clave únicamente desde la variable de entorno `TIKHUB_API_KEY` — consulta [`docs/research/tikhub-api-notes.md`](docs/research/tikhub-api-notes.md).

## Contribuir

Reportes de errores, propuestas de funciones, documentación y contribuciones de código son bienvenidos. Quienes contribuyen no necesitan firmar un CLA; las contribuciones se aceptan bajo AGPL-3.0-only.

- [Reportar un error](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Solicitar una función](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Hacer una pregunta o compartir una idea](https://github.com/aqm857886159/Nomi/discussions)

## Licencia

Las versiones actuales están licenciadas bajo AGPL-3.0-only; las versiones históricas publicadas bajo Apache-2.0 mantienen su licencia original.

Consulta [LICENSE](LICENSE). Los servicios de pago pueden incluir desarrollo a medida, integración, despliegue, capacitación e iteración continua conformes a AGPL. Nomi no ofrece una distribución de código cerrado que retenga el código fuente correspondiente.
