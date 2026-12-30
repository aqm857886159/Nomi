<p align="center">
  <a href="https://nomiaqm.com/en/">
    <img src="../../docs/assets/readme/en/hero.webp" alt="Nomi: Lienzo de video con IA de nivel profesional. Sin suscripción." width="100%" />
  </a>
</p>

<h1 align="center">Nomi — Lienzo de video con IA de nivel profesional. Sin suscripción.</h1>

<p align="center">
  Conecta tu propio relay, API key o ComfyUI local. Del guion al corte final en un solo lugar y paga solo al canal de modelos que elijas.<br />
  Código abierto (AGPL-3.0-only), local-first, para macOS y Windows.
</p>

<p align="center">
  <a href="#descargar"><b>Descargar</b></a> ·
  <a href="#qué-puedes-hacer">Novedades en v0.25.0</a> ·
  <a href="#inicio-rápido-de-mcp-y-para-desarrolladores">MCP y CLI</a> ·
  <a href="https://nomiaqm.com/en/">Sitio web</a> ·
  <a href="https://nomiaqm.com/en/features">Funciones</a> ·
  <a href="https://nomiaqm.com/en/models">Modelos</a> ·
  <a href="https://nomiaqm.com/en/pricing">Precios</a> ·
  <a href="https://nomiaqm.com/en/quickstart">Inicio rápido</a> ·
  <a href="https://nomiaqm.com/en/docs">Documentación</a> ·
  <a href="https://github.com/aqm857886159/Nomi/releases">Notas de versión</a> ·
  <a href="https://atomgit.com/aqm857886159/Nomi">Espejo en AtomGit</a> ·
  <a href="#comunidad">Comunidad</a>
  <br />
  <a href="../../README.md">English</a> ·
  <a href="../../README.zh-CN.md">简体中文</a> ·
  <a href="README.ja.md">日本語</a> ·
  <a href="README.ko.md">한국어</a> ·
  <a href="README.fr.md">Français</a> ·
  <a href="README.de.md">Deutsch</a> ·
  <a href="README.pt-BR.md">Português</a> ·
  <a href="README.tr.md">Türkçe</a>
</p>

<p align="center">
  <a href="https://github.com/aqm857886159/Nomi/releases/latest"><img src="https://img.shields.io/github/v/release/aqm857886159/Nomi?label=release&color=1a1816" alt="Última versión" /></a>
  <a href="../../docs/release-notes/v0.25.0.md"><img src="https://img.shields.io/badge/highlight-v0.25.0-1a1816" alt="Novedades de v0.25.0" /></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%7C%20Windows-1a1816" alt="Plataforma" />
  <a href="../../LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-1a1816" alt="Licencia" /></a>
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film"><b>▶ Ver el video completo de 90s (01:30 · con sonido)</b></a> ·
  <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 directo</a> ·
  <a href="https://nomiaqm.com/?film=1#film">Versión en chino (中文版)</a> (<a href="https://nomiaqm.com/assets/video/nomi-promo-zh.mp4">MP4</a>)
</p>

<p align="center">
  <a href="https://nomiaqm.com/en/?film=1#film">
    <img src="../../docs/assets/nomi-overview-en.gif" alt="Resumen animado de Nomi v0.25.0: comparación de precios por modelo, vista previa de costo por plano junto a Enviar, flujo de trabajo en el lienzo y línea de tiempo" width="100%" />
  </a>
  <br />
  <sub><b>v0.25.0 de un vistazo</b> — Haz clic para ver la <a href="https://nomiaqm.com/en/?film=1#film">película completa de 90s con sonido</a> o reproducir el <a href="https://nomiaqm.com/assets/video/nomi-promo-en.mp4">MP4 directo</a>.</sub>
</p>

## En resumen

- **Qué es:** un lienzo de escritorio para video con IA de nivel profesional. Divide una historia en planos, planifica movimientos de cámara 3D, genera fotogramas clave y video por plano, organiza clips en una línea de tiempo multipista y exporta en MP4.
- **Precio:** Nomi es gratuito: sin cuenta de Nomi ni cuota de suscripción. Conecta tu propia API key (BYOK) o cuenta de pago por uso (como el APIMart integrado), consulta una estimación del costo *antes* de gastar y paga solo al canal de modelos que elijas. Cada gasto necesita tu visto bueno, y lo que apruebas es exactamente lo que se envía.
- **Más de 120 modelos y enrutamiento personalizado:** 125 modelos integrados, incluidos Seedance 2.5, Kling 3.0 / 4.0, Veo 3.1, Wan 3.0, MiniMax H3 / H3 Max, MAGI-2, HappyWan, Nano Banana 3 & 2, GPT Image 2.6, Seedream 5.0 / 5.5 y Suno V6 — mediante APIMart integrado, Kie.ai, Volcano Engine, ModelScope, RunningHub, cualquier relay compatible con OpenAI e importación de flujos ComfyUI locales o en la nube.
- **Agentes y MCP:** orquestación de agente integrada en el lienzo además de un servidor MCP local para que Claude Code, Codex, Cursor, Claude Desktop y WorkBuddy puedan guionizar planos, inspeccionar proyectos y ejecutar flujos de trabajo de forma segura con aprobación por lote.
- **Local-first y diagnóstico transparente:** No se requiere cuenta de Nomi; los proyectos, prompts y API keys cifradas permanecen localmente en tu disco. Los diagnósticos básicos y anónimos de fallos y estado se anuncian dentro de la aplicación antes de enviar nada (según tu región comienzan activados o mediante opt-in) y pueden desactivarse en cualquier momento en **Settings → General → Privacy & diagnostics**. Nunca se recopilan API keys, archivos, imágenes ni videos.
- **Plataformas y licencia:** macOS (Apple Silicon e Intel) y Windows; `AGPL-3.0-only` desde el 2026-08-01 (las versiones hasta la v0.18.1 mantienen `Apache-2.0`).
- **Nombre:** este Nomi es una aplicación de video con IA. No tiene relación con el chatbot de compañía Nomi AI en nomi.ai.
- **Explora nomiaqm.com:** [Funciones](https://nomiaqm.com/en/features) · [Modelos](https://nomiaqm.com/en/models) · [Prompts](https://nomiaqm.com/en/prompts) · [Habilidades](https://nomiaqm.com/en/skills) · [Precios](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [Inicio rápido](https://nomiaqm.com/en/quickstart) · [Documentación](https://nomiaqm.com/en/docs) · [Notas de versión](https://github.com/aqm857886159/Nomi/releases) ([v0.25.0](../../docs/release-notes/v0.25.0.md) · [Changelog](../../CHANGELOG.md))

## Descargar

Las compilaciones más recientes se publican en [GitHub Releases](https://github.com/aqm857886159/Nomi/releases/latest) — consulta las [notas de versión de v0.25.0](../../docs/release-notes/v0.25.0.md) para ver todo lo incluido en este hito.

| Sistema | Compilación | Descarga |
|---|---|---|
| macOS | Apple Silicon (`arm64`) | [Nomi-mac-arm64.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-arm64.dmg) |
| macOS | Intel (`x64`) | [Nomi-mac-intel.dmg](https://github.com/aqm857886159/Nomi/releases/latest/download/Nomi-mac-intel.dmg) |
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

1. **Conecta un modelo.** Elige el APIMart integrado y pega una clave, o añade tu propio relay, un endpoint compatible con OpenAI o ComfyUI local o en la nube. ¿Prefieres no hacerlo a mano? Entrega [Deja que tu IA conecte Nomi](../../docs/integrate-with-your-agent-en.md) a Claude Code o Codex.
2. **Di qué quieres crear.** Escríbelo en el panel del agente o empieza por una historia en el storyboard.
3. **Dirige y exporta.** Quédate con las tomas que te gusten, organiza la línea de tiempo y exporta en MP4.

> **Aviso:** el enlace de APIMart incluye un código de referido. Siempre pagas directamente a los proveedores con tu propia clave. Nomi nunca hace de proxy ni revende inferencia, y cada proveedor puede cambiarse por tu propio endpoint.

Más: [inicio rápido](https://nomiaqm.com/en/quickstart) · [funciones](https://nomiaqm.com/en/features) · [modelos](https://nomiaqm.com/en/models) · [prompts](https://nomiaqm.com/en/prompts) · [habilidades](https://nomiaqm.com/en/skills) · [precios](https://nomiaqm.com/en/pricing) · [FAQ](https://nomiaqm.com/en/faq) · [conecta tu primer modelo (inglés)](../../docs/guide/model-connection-en.md) · [guía de usuario](../../docs/user-guide.md) · [proveedores](../../docs/provider-integration.md)

## Patrocinadores

Los patrocinadores ayudan a que Nomi siga siendo gratuito y de código abierto. Un patrocinio nunca compra una ubicación predeterminada ni una ruta forzada: tú conectas solo lo que eliges, con tu propia clave, y pagas directamente. [¿Quieres aparecer aquí?](#comunidad)

<table>
<tr>
<td width="128" align="center"><a href="https://www.runninghub.ai/call-api?source=github"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/runninghub-logo-dark.png" /><img src="../../docs/media/sponsors/runninghub-logo-light.png" alt="RunningHub API" width="96" /></picture></a></td>
<td><b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — accede a más de 400 modelos líderes de IA (más de 8.000 versiones, incluyendo Seedance, Kling, MiniMax, Nano Banana, Veo y más) mediante una sola API, con alta concurrencia, facturación elástica de pago por uso, cifrado de extremo a extremo y pruebas gratuitas de la API. Nomi ya incluye RunningHub como proveedor opcional: pega tu propia clave API Enterprise-Shared para usarlo. <b><a href="https://www.runninghub.ai/call-api?source=github">Probar la API gratis →</a></b> (descuentos y pruebas gratuitas: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). ¡Gracias a RunningHub por patrocinar Nomi!</td>
</tr>
<tr>
<td width="128" align="center"><a href="https://metaso.cn/minimax-h3/?s=Nomi"><picture><source media="(prefers-color-scheme: dark)" srcset="../../docs/media/sponsors/metaso-logo-dark.png" /><img src="../../docs/media/sponsors/metaso-logo-light.png" alt="Metaso" width="108" /></picture></a></td>
<td><b><a href="https://metaso.cn/minimax-h3/?s=Nomi">API de generación de video｜Metaso</a></b><br />【MiniMax H3】 Metaso cuenta con 8.000 GPU para generar videos desde ¥0.01/s (RMB). Los precios parten de ¥0.01/s en 768p y de ¥0.016/s en 1080p. Puedes generar videos de 30 segundos en una sola pasada con la API compatible con OpenAI o con ComfyUI por menos de lo que cuesta ejecutar el modelo en local.<br />【HappyWan】 ¡42 % de descuento por tiempo limitado!<br />🎁 Regístrate a través del <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">enlace exclusivo de Nomi</a></b> para recibir créditos adicionales y descuentos exclusivos.<br /><i>Nomi aún no incluye un ajuste preestablecido para Metaso. Añade Metaso como endpoint compatible con OpenAI o haz clic en <b>Let AI connect it for me</b> y Claude Code o Codex configurará la conexión con tu clave. ¡Gracias a Metaso por patrocinar Nomi!</i></td>
</tr>
<tr>
<td width="128" align="center"><a href="https://gway.dev/sign-up?aff=8j8f"><img src="../../docs/media/sponsors/gway-logo.png" alt="Gway" width="96" /></a></td>
<td><b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plataforma de API centrada en video con IA y generación con referencia de múltiples imágenes: Seedance 2.0 / 2.5, Wan 3, MiniMax y otros modelos principales, compatible con OpenAI y de pago por uso. Nomi aún no tiene un ajuste preestablecido integrado para Gway; haz clic en <b>Let AI connect it for me</b> y Claude Code o Codex lo integrarán con tu clave. ¡Gracias a Gway por patrocinar Nomi! <i>(Los enlaces de Gway incluyen un código de referido.)</i></td>
</tr>
</table>

## Qué puedes hacer

### 1. Storyboard infinito y lienzo de generación

<img src="../../docs/assets/readme/en/storyboard.webp" alt="La tabla de storyboard: un plano por fila con prompt, modelo, duración y barra de referencias arriba" width="100%" />

- **Tabla de storyboard estructurada:** un plano por fila con prompt, modelo, duración, proporción y una barra superior de coherencia («Keep consistent across shots») para bloquear fichas de referencia de personajes, escenarios y utilería en todos los planos.

<img src="../../docs/assets/readme/en/canvas.webp" alt="El lienzo de generación con seis nodos de plano" width="100%" />

- **Agrupación de fotogramas y enlace de múltiples referencias:** conecta, ramifica y agrupa nodos de plano libremente en el lienzo infinito, menciona recursos del proyecto en línea con `@` y conserva cada toma generada en el historial de versiones de cada nodo.

<img src="../../docs/assets/readme/en/list.webp" alt="Vista de lista: los mismos planos en tarjetas, con Generate all" width="100%" />

- **Las vistas de lienzo y lista permanecen sincronizadas:** cambia entre la conexión espacial en el lienzo y una vista general en tarjetas con un solo clic junto a **Generate**.

<img src="../../docs/assets/readme/en/price.webp" alt="Etiqueta de estimación y detalle junto al botón de enviar" width="100%" />

- **Vista previa del costo *antes* de gastar y Modo Muestra:** el botón de enviar muestra una estimación previa a la ejecución para los modelos compatibles de APIMart (cambia entre créditos, CNY o USD; cada gasto necesita tu visto bueno, y lo que apruebas es exactamente lo que se envía), y el **Modo Muestra (Sample Mode)** (como `Seedance 2.5` Sample mode) te permite probar un borrador económico en 480p antes de pasar a 1080p HD en un clic.

<img src="../../docs/assets/readme/en/agent.webp" alt="Menú de permisos del agente: Ask first y Auto-run" width="100%" />

- **Permisos explícitos de gasto:** elige cómo gasta dinero el agente integrado:
  - **Ask first** (predeterminado). Los cambios reversibles, como reescribir texto o colocar nodos, ocurren directamente. Cualquier acción que genere contenido o no pueda deshacerse espera primero tu confirmación.
  - **Auto-run**. La generación comienza de inmediato, sin pedir confirmación cada vez. Si un mismo plano falla repetidamente o una generación sale del plan, se detiene y te pregunta. Puedes pulsar Detener en cualquier momento. Al generar desde un plan de storyboard de tu documento, sigue pidiendo confirmación una vez por lote. En este modo, las acciones irreversibles siguen confirmándose siempre.

### 2. Más de 120 modelos de video, imagen y audio vía BYOK / Pago por uso

<img src="../../docs/assets/readme/en/comfyui.webp" alt="Ajustes: ComfyUI local o en la nube con Import custom workflow" width="100%" />

- **125 modelos integrados en video, imagen y audio:** incluidos **Seedance 2.5**, **Kling 3.0 / 4.0**, **Veo 3.1**, **Wan 3.0**, **MiniMax H3 / H3 Max**, **MAGI-2**, **HappyWan**, **Nano Banana 3 & 2**, **GPT Image 2.6**, **Seedream 5.0 / 5.5** y **Suno V6**.
- **Cualquier canal o endpoint personalizado:** APIMart integrado, Kie.ai, Volcano Engine, ModelScope y RunningHub, además de cualquier relay compatible con OpenAI — haz clic en **Let AI connect it for me** y Claude Code o Codex buscan el endpoint y el contrato de parámetros mientras tú pegas tu clave dentro de la propia ventana de Nomi.
- **Importación de flujos ComfyUI locales o en la nube:** pega un `workflow.json` estándar o un `workflow_api.json` exportado sin necesidad de clave; Nomi comprueba nodos y checkpoints contra `/object_info` de ese equipo antes de ejecutar.
- Explora el [catálogo completo de modelos](https://nomiaqm.com/en/models), los [precios transparentes](https://nomiaqm.com/en/pricing) y la [biblioteca de prompts](https://nomiaqm.com/en/prompts).

### 3. Director 3D-BOX y separación de capas

- **Director 3D-BOX (nodo `director`):** coloca personajes, utilería, luces y cámaras dentro de un visor 3D con trayectorias de movimiento de cámara por fotogramas clave o puntos de ruta, tamaños de plano y movimientos medidos, y salidas de previsualización 3D-BOX adjuntas directamente como referencias de puesta en escena o movimiento (`create_staging_reference` / `create_camera_move`).
- **Separación de capas (Layer Split):** descompón una imagen terminada (`Seedream 5.5` layer split) en una capa base y capas transparentes independientes, y luego mueve, escala desde las esquinas, elimina o pinta cada capa en la pizarra integrada.

### 4. Línea de tiempo multipista real y exportación a MP4

- **Edición multipista:** envía fotogramas aprobados, clips de video, audio y subtítulos a la línea de tiempo en un clic (pistas `image`, `video`, `audio` y subtítulos).
- **Forma de onda de audio y proporción automática:** navega con saltos de ±10 s, haz clic en líneas de subtítulos para ir al punto exacto en la forma de onda de picos, deja que el primer clip vertical o cuadrado añadido ajuste automáticamente el encuadre a `9:16` / `1:1` y exporta MP4 local directamente al directorio `exports/` de tu proyecto.

### 5. Orquestación MCP y de agentes

- **Agente integrado + chips con barra `/`:** escribe `/` en el cuadro del agente para adjuntar habilidades y preajustes de prompt, y recibe avisos honestos de verificación `Not checked` cuando no puedan ejecutarse comprobaciones de fotogramas en lugar de falsos aprobados silenciosos.
- **Servidor MCP externo:** permite que **Claude Code**, **Codex**, **Cursor**, **Claude Desktop** o **WorkBuddy** creen proyectos, editen guiones/storyboards/lienzos, inspeccionen medios y ejecuten flujos de trabajo mientras la aprobación del presupuesto, la confirmación de gasto por plano y la exportación final siguen protegidas dentro de Nomi.

## Nomi vs. plataformas de suscripción en la nube

*Comparativa estructural actualizada a `2026-12-10`.*

| Dimensión | Nomi (Escritorio local) | Plataformas de video IA por suscripción en la nube |
|---|---|---|
| **Modelo de precios** | App de escritorio gratuita (suscripción `$0`) + BYOK o pago por uso directo por canal; vista previa de costo antes de enviar | Suscripción mensual de plataforma y/o recargo sobre créditos de la plataforma |
| **Almacenamiento de proyectos** | Carpeta local común en tu disco (guiones, storyboard, lienzo, medios, exportaciones) | Cuenta en la nube y dependencia del espacio de trabajo de la plataforma |
| **Elección de modelos y pipelines** | Más de 125 modelos integrados + relays compatibles con OpenAI + importación de flujos ComfyUI locales/en la nube | Solo los modelos seleccionados por la plataforma |
| **Control por agentes externos (MCP)** | Servidor MCP nativo para Claude Code, Codex, Cursor, Claude Desktop y WorkBuddy | Interfaz web cerrada |
| **Línea de tiempo y exportación MP4** | Línea de tiempo multipista integrada (video, imagen, forma de onda de audio, subtítulos) y exportación local MP4 | Varía según el plan (límites de duración, marcas de agua o restricciones de resolución) |
| **Código fuente y licencia** | Código abierto (`AGPL-3.0-only`) | SaaS comercial de código cerrado |

*La inferencia en la nube invocada mediante tu API key sigue facturándose a través del proveedor que configures; Nomi no cobra suscripción ni tarifa por generación.*

## Inicio rápido de MCP y para desarrolladores

Conecta asistentes de programación con IA externos en un clic dentro de Nomi: **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** (compatible con **Claude Code**, **Codex**, **Cursor**, **Claude Desktop** y **WorkBuddy**, respaldando automáticamente la configuración existente en `.nomi-backup` y conservando otros servidores MCP).

```bash
# 1. Conecta en Nomi Settings → Automation & permissions → External AI assistants (MCP protocol),
#    reinicia Claude Code y verifica el handshake MCP en vivo:
claude mcp list

# 2. CLI opcional solo con Node desde el código fuente (leer + generar):
node scripts/nomi.mjs status
node scripts/nomi.mjs models
node scripts/nomi.mjs projects
node scripts/nomi.mjs canvas read <projectId>
```

Para otros clientes MCP (como Cline o Windsurf), abre **Generic MCP client setup** en la misma pantalla para copiar la estructura exacta de configuración de tu equipo:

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

> **Copia siempre desde Nomi en lugar de escribir este fragmento manualmente:** Nomi genera entradas firmadas por máquina `NOMI_MCP_CLIENT` / `NOMI_MCP_CLIENT_PROOF` para cada cliente compatible, de modo que los asistentes de confianza puedan ejecutarse de forma segura sin exponer tus API keys.

Consulta [Inicio rápido](https://nomiaqm.com/en/quickstart) · [Habilidades](https://nomiaqm.com/en/skills) · [Documentación](https://nomiaqm.com/en/docs) · [Conectar clientes MCP](https://nomiaqm.com/en/docs/mcp/connect-clients) · [Modelos](https://nomiaqm.com/en/models) · [Guía CLI + MCP](../../docs/guide/capability-core-cli-mcp.md) · [Deja que tu IA conecte Nomi](../../docs/integrate-with-your-agent-en.md).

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

Escanea para unirte al grupo de usuarios de WeChat (cuando el código del grupo caduca, la imagen muestra al mantenedor: añade **TZ857886159** y te meterá en el grupo).

<p align="center">
  <img src="https://nomiaqm.com/community/qr.png" alt="Código QR de WeChat del grupo de usuarios de Nomi" width="200" />
</p>

¿Encontraste un error? El código es abierto: envía el error y el [prompt para corregir issues](../../docs/guide/codex-issue-fix-prompt-en.md) a Claude Code o Codex, y a menudo podrá parcharlo por ti. Cualquier problema común cuéntanoslo y entra en la rama principal.

## Para equipos

**Compilaciones a medida**, **integraciones**, **despliegue conforme a AGPL** e **iteración continua** para equipos que quieran llevar Nomi dentro de un flujo de producción real. [Habla sobre un proyecto](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml) — el formulario es público, así que comparte solo un resumen no confidencial y nunca publiques credenciales, datos de contacto privados, detalles de presupuesto ni información protegida por NDA.

## Desarrolladores

Requiere Node.js 24.15+ y pnpm.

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

Las herramientas de investigación (para buscar qué comentan los creadores en Douyin / Xiaohongshu / Bilibili / X) leen su clave únicamente desde la variable de entorno `TIKHUB_API_KEY` — consulta [`docs/research/tikhub-api-notes.md`](../../docs/research/tikhub-api-notes.md).

## Contribuir

Reportes de errores, propuestas de funciones, documentación y contribuciones de código son bienvenidos. Quienes contribuyen no necesitan firmar un CLA; las contribuciones se aceptan bajo AGPL-3.0-only.

- [Reportar un error](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Solicitar una función](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Hacer una pregunta o compartir una idea](https://github.com/aqm857886159/Nomi/discussions)

## Licencia

Las versiones actuales están licenciadas bajo AGPL-3.0-only; las versiones históricas publicadas bajo Apache-2.0 mantienen su licencia original.

Consulta [LICENSE](../../LICENSE). Los servicios de pago pueden incluir desarrollo a medida, integración, despliegue, capacitación e iteración continua conformes a AGPL. Nomi no ofrece una distribución de código cerrado que retenga el código fuente correspondiente.
