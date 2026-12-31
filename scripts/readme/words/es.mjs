export default {
  file: 'docs/readme/README.es.md',
  language: 'Español',
  site: 'https://nomiaqm.com/en',
  pictures: 'en',
  title: 'Una foto de producto, un&nbsp;anuncio&nbsp;listo',
  lede: 'Crea los planos en un lienzo y móntalos en una línea de tiempo, en&nbsp;una&nbsp;sola&nbsp;app.<br>Sin suscripción. Pagas&nbsp;solo&nbsp;los&nbsp;modelos&nbsp;que&nbsp;usas.<br>Gratis y de código abierto. Tus videos se guardan en&nbsp;tu&nbsp;propio&nbsp;equipo.',
  download: { mac: 'Descargar para Mac', windows: 'Descargar para Windows' },
  links: { film: 'Ver&nbsp;el&nbsp;video&nbsp;de&nbsp;Nomi', intel: 'Mac&nbsp;con&nbsp;Intel', guide: 'Guía&nbsp;de&nbsp;instalación' },
  coverAlt: '¿El cliente pide un cambio? Rehaz solo ese plano. Un anuncio de perfume sobre su línea de tiempo: en el plano 3, el mismo frasco pasa de un glaciar a un volcán.',
  films: { tempo: 'Reloj', apex: 'Deportivo', roast: 'Café', ember: 'Perfume' },
  adAlt: 'Una foto de producto de una crema de manos, los tres planos hechos a partir de ella y el anuncio vertical terminado con subtítulos.',
  adPrice: ({ roughUsd, tier }) => `Generar la foto del producto y los tres planos costó&nbsp;unos&nbsp;${roughUsd}&nbsp;a&nbsp;${tier}.`,
  nav: { made: 'Cómo&nbsp;se&nbsp;hicieron', can: 'Qué&nbsp;más', cost: 'Precio', download: 'Descargar', questions: 'Preguntas', sponsors: 'Patrocinadores', community: 'Comunidad' },
  headings: {
    made: 'Cómo se hicieron estos videos', can: 'Qué más puedes hacer', cost: 'Cuánto cuesta', download: 'Descargar e instalar', guide: 'Guía de instalación', after: 'Una vez instalado',
    questions: 'Preguntas frecuentes', sponsors: 'Patrocinadores', community: 'Comunidad', teams: 'Para equipos', developers: 'Desarrolladores', license: 'Contribuir y licencia',
  },
  made: {
    note: ({ roughUsd }) => `**El anuncio de crema de manos** (el que está debajo de los botones de descarga) se hizo de verdad en Nomi. Bastaron cinco mensajes; la foto del producto y los tres planos están generados con IA, y esa primera pasada de imágenes costó unos ${roughUsd} ([las cuentas están más abajo](#cuánto-cuesta)). Desde entonces hemos cambiado dos cosas: el último plano se rehízo a partir de la misma foto y se recortaron los bordes, y la música se sustituyó por una pista de uso comercial gratuito. El proyecto viene con la app, así que puedes abrirlo y comprobarlo.

**Los videos del reloj, el deportivo, el café y el perfume** son demos de 90 segundos, hechas para enseñar cómo funciona la app. Los proyectos, los recursos, algunas respuestas del asistente y las cifras de coste se prepararon de antemano. Los anuncios que aparecen dentro combinan render 3D, composición y generación con IA y no se hicieron de principio a fin en Nomi, así que no te guíes por el precio de la crema de manos.

La interfaz es real en todo momento y los tiempos de espera están cortados. Las funciones y los precios reales dependen de tu versión y de los modelos&nbsp;que&nbsp;uses.`,
    said: `Estos son los dos primeros de los cinco mensajes con los que se hizo el anuncio de crema de manos:`,
    opening: () => [
      'Vendo una crema de manos que se llama Donghe, tubo metálico blanco y tapón verde oscuro. Todavía no tengo foto del producto, así que hazme primero una sobre fondo blanco…',
      'Con esa foto, haz un anuncio vertical de 15 segundos para TikTok. Empieza con manos secas y agrietadas en invierno, luego la crema extendiéndose, y termina con el producto y una frase…',
    ],
    canvas: '**En el lienzo,** la foto del producto alimenta los tres planos, así que siempre que aparece es el mismo tubo.',
    canvasAlt: 'El lienzo de Nomi: una foto de un tubo de crema de manos conectada a tres planos, manos secas, la crema saliendo del tubo y el tubo junto a una ventana.',
    edit: ({ filmSeconds }) => `**En la línea de tiempo,** los tres planos, los subtítulos y la música están montados en ${filmSeconds} segundos y listos para exportar.`,
    editAlt: 'El editor de Nomi: el anuncio vertical terminado en la vista previa y, debajo, subtítulos, planos y música en la línea de tiempo.',
    yours: (site) => `Cuando abras Nomi por primera vez, este proyecto es lo primero que verás. Cambiar un subtítulo o poner tus propias fotos no cuesta nada. ¿Un plano no te convence? [Rehaz solo ese](${site}/docs/guides/redo-one-shot).`,
  },
  can: {
    head: ['Quieres', 'En Nomi'],
    rows: (site) => [
      ['Mantener iguales el producto y las personas en cada plano', `Asigna a cada uno una imagen de referencia. Todos los planos donde aparece la usan automáticamente. [Cómo funciona (inglés)](${site}/docs/guides/consistent-product-character)`],
      ['Probar primero por poco dinero', 'Algunos modelos de video tienen un modo de muestra: comprueba el movimiento y el encuadre a 480p y luego genera la versión en alta calidad con un clic.'],
      [`Decidir dónde va la cámara`, `Coloca personas, objetos, luces y una cámara en una escena 3D, y dale al modelo ese fotograma o ese movimiento como referencia. En la app se llama 3D-BOX.`],
      ['Cambiar solo una parte de una imagen', 'Separa la imagen en capas y mueve, escala, borra o pinta solo una. El resultado se guarda como una versión nueva.'],
      ['Dejar el trabajo pesado al asistente', 'Lee tu guion, lo divide en planos, genera las imágenes y monta la línea de tiempo. Por defecto pregunta antes de gastar dinero.'],
      ['Terminar el video en el mismo sitio', 'Video, imágenes, música y subtítulos tienen cada uno su pista. Vertical, cuadrado u horizontal, exportado en MP4.'],
      [`Usar los modelos que ya tienes`, `APIMart, Kie.ai, Volcano Engine, ModelScope y RunningHub vienen integrados. ComfyUI también funciona, en tu equipo o en la nube, y [casi todos los demás proveedores](#preguntas-frecuentes) también.`],
    ],
    models: (site) => `Modelos de video, imagen y audio integrados, entre ellos Seedance, Kling, Veo, Wan, MiniMax, Nano Banana, GPT Image, Seedream y Suno. [Ver todos los modelos](${site}/models)`,
    more: (site) => `En inglés: [todas las funciones](${site}/features) · [prompts](${site}/prompts) · [habilidades](${site}/skills) · [guías](${site}/docs)`,
  },
  cost: {
    free: `Nomi es gratis: sin crear cuenta y sin suscripción. Lo único que pagas son los modelos de IA. Abres una cuenta en la web de un proveedor de modelos y le pagas directamente. El proveedor te da una clave, una cadena de letras y números que pegas en Nomi para que pueda usar tu cuenta. [Cómo conseguirla](#una-vez-instalado)`,
    example: `Esto es lo que costaron las imágenes del anuncio de crema de manos, hechas una vez de principio a fin:`,
    head: ['Qué', 'Cómo se calcula', 'Coste'],
    photo: ['Foto del producto', '1 imagen'],
    shots: ({ shots, seconds, tier, rate }) => [`Tres planos, Seedance 2.0 mini, ${tier}`, `${shots} planos × ${seconds} segundos ×&nbsp;${rate}`],
    total: 'Total',
    sum: ({ roughUsd }) => roughUsd,
    chat: ({ chatModel, chat }) => `Las repeticiones van aparte, y también las conversaciones con el asistente: aquellos cinco mensajes, con ${chatModel}, salieron por unos ${chat} a precio de tarifa.`,
    after: ({ higherTier, higherUsd, asOf }) => `A ${higherTier}, las mismas imágenes costarían unos ${higherUsd}. La tarifa de video es el precio público de APIMart del ${asOf('es')}; la foto es lo que se nos cobró de verdad. Los precios cambian, así que guíate por la estimación&nbsp;de&nbsp;la&nbsp;app.`,
    consent: 'Con el APIMart integrado, la estimación aparece junto al botón de enviar. Por defecto no se gasta nada hasta que lo apruebas, y se envía exactamente lo que aprobaste.',
    disclosure: `**Aviso:** siempre usas tu propia clave y pagas directamente al proveedor. Nomi no hace de intermediario ni revende nada, y puedes cambiar cualquier proveedor por el tuyo. El enlace de APIMart de esta página lleva un código de referido.`,
    more: (site) => `En inglés: [lista de precios](${site}/pricing) · [calculadora de costes](${site}/tools/ai-video-cost-calculator)`,
  },
  install: {
    latest: (site) => `Haz clic en el nombre de un archivo para descargar la última versión. Los cambios de cada versión están en el [historial de cambios](${site}/changelog) (en inglés).`,
    head: ['Sistema', 'Compilación', 'Descarga'],
    rows: { macArm64: ['macOS', 'Apple Silicon (`arm64`)'], macX64: ['macOS', 'Intel (`x64`)'], windowsX64: ['Windows', 'Windows 10 / 11 x64'] },
    platforms: 'Actualmente no se publican instaladores para Linux, Windows arm64 ni macOS universal. La interfaz de la app está en inglés y en chino.',
    unsigned: 'Los instaladores todavía no están firmados, así que tu sistema detendrá Nomi la primera vez que lo abras. Despliega los pasos de tu sistema y síguelos para permitirlo.',
    mac: { title: `Primer inicio en macOS`, before: `La compilación actual de macOS **no está firmada ni notarizada con Apple Developer ID**, por lo que macOS puede bloquearla al abrirla por primera vez. Usa únicamente las descargas directas anteriores o enlaces del sitio web oficial de Nomi y del repositorio oficial en GitHub.

1. Descarga el DMG correspondiente, ábrelo y arrastra **Nomi** a **Applications** dentro de la ventana.
2. Abre Nomi desde Applications. Si macOS muestra **“Nomi” Not Opened**, haz clic en **Done**, abre **System Settings → Privacy & Security**, baja hasta **Security**, haz clic en **Open Anyway** junto al mensaje de Nomi y confirma. Desde macOS 15, hacer clic derecho y elegir **Open** ya no omite este aviso; en macOS 14 y anteriores sigue funcionando.

Solo si macOS indica que Nomi está “dañado”, confirma primero que el instalador provenga de un enlace oficial de Nomi y luego ejecuta:`, after: `No desactives Gatekeeper a nivel global. Para actualizar, descarga el DMG correspondiente, cierra Nomi, arrastra el nuevo Nomi a Applications y elige **Replace**.` },
    windows: { title: `Primer inicio en Windows`, body: `El instalador no tiene firma Authenticode. En el aviso de SmartScreen, selecciona **More info** → **Run anyway**.` },
    slow: '**¿La descarga va lenta?** Los botones y la tabla de arriba descargan desde nomiaqm.com. Si se corta a la mitad, reanúdala desde la lista de descargas del navegador en vez de empezar de cero. Si aun así no termina, cuéntanoslo en [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions).',
    after: ({ signup }) => [
      '**Abre el video de crema de manos** que viene incluido, cambia un subtítulo y reprodúcelo. Sin cuenta y sin pagar nada.',
      [
        `**Conecta un modelo para crear planos nuevos.** Haz clic en **Connect** en Nomi. El APIMart integrado basta por sí solo: una cuenta sirve para imágenes, video y música. Son tres pasos:`,
        `**Regístrate.** Abre una cuenta en [APIMart](${signup}) o inicia sesión si ya tienes una.`,
        `**Recarga saldo.** Su web muestra Visa, Mastercard, Alipay y PayPal; cuáles ves depende de dónde estés. No hay cuota mensual, se te cobra según lo que uses, y puedes pedir la devolución del saldo sin usar en los 7 días siguientes a la recarga.`,
        `**Consigue tu clave.** Créala en la página **API Keys** de APIMart y cópiala; empieza por \`sk-\`. Vuelve a Nomi y, en la página **Connect APIMart**, pégala en la casilla **After step 3, paste your key here**. Se queda en tu ordenador.`,
      ],
      `**Dile a Nomi qué quieres hacer.** Escríbeselo al asistente o empieza por una historia en la tabla del storyboard. Quédate con las tomas que te gusten, ordénalas y exporta el MP4.`,
    ],
    more: (site) => `En inglés: [inicio rápido](${site}/quickstart) · [guías](${site}/docs)`,
  },
  questions: [
    [`¿Puedo usar un proveedor de modelos que no viene integrado?`, `Casi seguro. Todo lo que tenga una API compatible con OpenAI se conecta directamente, y ComfyUI también. Para lo demás, haz clic en **Let AI connect it for me**: Claude Code o Codex lee la documentación del proveedor, y tú mismo pegas la clave en Nomi, donde no pueden verla. [Paso a paso (inglés)](docs/guide/model-connection-en.md). ¿Sigue sin funcionar? Publica el error en [Issues](https://github.com/aqm857886159/Nomi/issues), sin&nbsp;tu&nbsp;clave.`],
    ['¿Dónde están mis archivos?', 'Las carpetas de proyecto, los prompts y las claves API cifradas se quedan en tu propio disco. Los diagnósticos básicos y anónimos de fallos y estado se anuncian dentro de la aplicación antes de enviar nada (según tu región comienzan activados o mediante opt-in) y pueden desactivarse en cualquier momento en **Settings → General → Privacy & diagnostics**. Nunca se recopilan claves API, archivos, imágenes ni videos.'],
    ['¿En qué se diferencia de una herramienta web de pago mensual?', 'La app es gratis y de código abierto, tus proyectos son carpetas normales en tu disco, y eliges los modelos y pagas lo que usas en lugar de una&nbsp;cuota&nbsp;mensual.'],
    ['¿Es lo mismo que nomi.ai?', 'No. Aquello es un chatbot de compañía con IA; este Nomi es una app de video&nbsp;con&nbsp;IA.'],
  ],
  sponsors: {
    lede: `Los patrocinadores ayudan a que Nomi siga siendo gratuito y de código abierto. Patrocinar no convierte a nadie en la opción predeterminada de Nomi: tú eliges a quién conectar, usas tu propia clave y le pagas directamente. Los precios de abajo los han escrito los propios patrocinadores. [¿Quieres aparecer aquí?](#comunidad)`,
    cells: [
      ['RunningHub API', `<b><a href="https://www.runninghub.ai/call-api?source=github">RunningHub API</a></b> — accede a más de 400 modelos líderes de IA (más de 8.000 versiones, incluyendo Seedance, Kling, MiniMax, Nano Banana, Veo y más) mediante una sola API, con alta concurrencia, facturación elástica de pago por uso, cifrado de extremo a extremo y pruebas gratuitas de la API. Nomi ya incluye RunningHub como proveedor opcional: pega tu propia clave API Enterprise-Shared para usarlo. <b><a href="https://www.runninghub.ai/call-api?source=github">Probar la API gratis →</a></b> (descuentos y pruebas gratuitas: <a href="mailto:zhenyuedong@haima.me">zhenyuedong@haima.me</a>). ¡Gracias a RunningHub por patrocinar Nomi!`],
      ['Metaso', `<b><a href="https://metaso.cn/minimax-h3/?s=Nomi">API de generación de video｜Metaso</a></b><br />【MiniMax H3】 Metaso cuenta con 8.000 GPU para generar videos desde ¥0.01/s (RMB). Los precios parten de ¥0.01/s en 768p y de ¥0.016/s en 1080p. Puedes generar videos de 30 segundos en una sola pasada con la API compatible con OpenAI o con ComfyUI por menos de lo que cuesta ejecutar el modelo en local.<br />【HappyWan】 ¡42 % de descuento por tiempo limitado!<br />🎁 Regístrate a través del <b><a href="https://metaso.cn/minimax-h3/?s=Nomi">enlace exclusivo de Nomi</a></b> para recibir créditos adicionales y descuentos exclusivos.<br /><i>Nomi aún no incluye un ajuste preestablecido para Metaso. Añade Metaso como endpoint compatible con OpenAI o haz clic en <b>Let AI connect it for me</b> y Claude Code o Codex configurará la conexión con tu clave. ¡Gracias a Metaso por patrocinar Nomi!</i>`],
      ['Gway', `<b><a href="https://gway.dev/sign-up?aff=8j8f">Gway</a></b> — plataforma de API centrada en video con IA y generación con referencia de múltiples imágenes: Seedance 2.0 / 2.5, Wan 3, MiniMax y otros modelos principales, compatible con OpenAI y de pago por uso. Nomi aún no tiene un ajuste preestablecido integrado para Gway; haz clic en <b>Let AI connect it for me</b> y Claude Code o Codex lo integrarán con tu clave. ¡Gracias a Gway por patrocinar Nomi! <i>(Los enlaces de Gway incluyen un código de referido.)</i>`],
    ],
  },
  community: {
    before: `- Preguntas, flujos de trabajo, qué sigue: [GitHub Discussions](https://github.com/aqm857886159/Nomi/discussions)
- Errores y solicitudes de funciones: [GitHub Issues](https://github.com/aqm857886159/Nomi/issues)
- Notas de versión y demos breves: [Release Notes](https://github.com/aqm857886159/Nomi/releases) · [X / Twitter](https://x.com/sdf297417627618) · [Bilibili](https://www.bilibili.com/video/BV1Lf8b6nEjf/)

También tenemos un grupo de usuarios en WeChat. Escanea el código para entrar; si ha caducado, añade a **TZ857886159** en WeChat y te invitamos.`,
    qrAlt: `Código QR de WeChat del grupo de usuarios de Nomi`,
    after: `Si usas Claude Code o Codex, dale el error junto con [este prompt (inglés)](docs/guide/codex-issue-fix-prompt-en.md) y muchas veces podrá arreglarlo por ti. Si es probable que les pase a otros, cuéntanoslo y lo arreglamos en Nomi.`,
  },
  teams: `Para equipos que quieren usar Nomi en su producción real: funciones a medida, conexión con vuestros sistemas, despliegue y soporte continuo, todo bajo la AGPL. [Cuéntanos tu proyecto](https://github.com/aqm857886159/Nomi/issues/new?template=business_inquiry.yml). El formulario es público, así que escribe solo un resumen breve: nada de contraseñas ni claves, datos de contacto privados, presupuestos ni nada protegido por un NDA.`,
  developers: {
    needs: 'Requiere Node.js 24.15+ y pnpm. Sin Docker ni base de datos.',
    checks: 'Comprobaciones útiles: `pnpm run test` · `pnpm run typecheck`',
    mcp: (site) => `Los asistentes de IA como Claude Code y Codex pueden trabajar en Nomi por MCP: crear proyectos y editar guiones, storyboards y el lienzo. Gastar dinero y exportar siguen esperando tu visto bueno en Nomi. Abre **Settings → Automation & permissions → External AI assistants (MCP protocol) → Manage connections** y conecta Claude Code, Codex, Cursor, Claude Desktop o WorkBuddy con un clic. Copia la configuración desde ahí en lugar de escribirla: incluye una firma que solo sirve en tu equipo. O dale a tu asistente [esta guía (inglés)](docs/integrate-with-your-agent-en.md) y deja que se conecte solo. [Conectar clientes MCP (inglés)](${site}/docs/mcp/connect-clients)`,
  },
  license: `Reportes de errores, propuestas de funciones, documentación y contribuciones de código son bienvenidos. Quienes contribuyen no necesitan firmar un CLA; las contribuciones se aceptan bajo AGPL-3.0-only.

- [Reportar un error](https://github.com/aqm857886159/Nomi/issues/new?template=bug_report.yml)
- [Solicitar una función](https://github.com/aqm857886159/Nomi/issues/new?template=feature_request.yml)
- [Hacer una pregunta o compartir una idea](https://github.com/aqm857886159/Nomi/discussions)

Las licencias y el código fuente de FFmpeg y ffprobe, incluidos con la app, están en los [avisos de terceros (inglés)](THIRD_PARTY_NOTICES.md).

Licencia AGPL-3.0-only desde el 2026-08-01; las versiones hasta la v0.18.1 mantienen Apache-2.0.

Consulta [LICENSE](LICENSE). No ofrecemos una versión de Nomi de código cerrado que oculte su código fuente.`,
}
