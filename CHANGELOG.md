# Assay

## v0.2.0 · 2026-12-16

### Español

Esta primera versión etiquetada reúne las mejoras desde la apertura del repositorio. Assay te ayuda a decidir qué app construir a partir de las necesidades que se repiten en reseñas y foros.

#### De la señal a la prueba

- **Señales** agrupa quejas de App Store, Hacker News y Stack Exchange. Puedes añadir GitHub Issues, Discourse, Reddit, búsquedas web y material propio. Cada problema conserva sus citas y enlaces. Los duplicados de un mismo origen cuentan una sola vez como evidencia independiente.
- **Clasificación** permite completar los pendientes y conserva tus correcciones. Distingue lo que puede resolver una app independiente de lo que depende del propietario de la plataforma.
- **Investigación** compara alternativas con citas. Los nombres de las herramientas quedan asociados a su fuente y una sola página ya no basta para determinar la saturación del mercado.
- **Oportunidades** permite explorar hipótesis, registrar pruebas, comparar ideas y ensayar un prototipo sin conexión. La evaluación comercial reúne siete criterios y tres escenarios mensuales con costes y punto de equilibrio.

#### Idiomas, modelos e instalación

- Panel, tareas de IA, guías y demos en español e inglés. Se corrigieron el recuento de evidencias en inglés y la pérdida de foco del teclado al actualizar listas.
- Elige Anthropic, OpenAI, Gemini u Ollama para el análisis. Puedes investigar con la búsqueda nativa de Anthropic o conectar SearXNG para trabajar con fragmentos citados. Ollama admite análisis local sin presupuesto de API.
- Instalación con Node.js 24.11+ de la rama 24 o Docker Compose. Se corrigieron las rutas y el cierre de bases de prueba en Windows, así como la carga de prototipos en un entorno aislado.

#### Búsquedas y control del gasto

- **Analizar** aparece cuando hay entradas pendientes en los nichos seleccionados. **Señales** muestra el avance y el próximo intento de las búsquedas interrumpidas.
- Las búsquedas diarias y semanales pueden continuar tras 5, 15 y 60 minutos. Omiten los nichos terminados y comparten el tope de captación de 1 USD de la ejecución original.
- Si la conexión falla antes del envío al modelo, Assay reintenta una vez con la misma reserva. Si pudo haber un cobro, pausa el nicho afectado hasta que verifiques el importe en **Consumo**.

**Para probarlo**, ejecuta `npm run demo` sin claves. **Para actualizar**, haz una copia de seguridad, conserva la configuración y el directorio de datos o volumen de Docker y reinicia con el código de esta versión. [Instalación](https://github.com/OrlandoHVProg/Assay/blob/v0.2.0/README.md#instalación) · [Copias y actualización](https://github.com/OrlandoHVProg/Assay/blob/v0.2.0/docs/guia.md#operación-local)

---

### English

This first tagged release brings together the changes since the repository went public. Assay helps you decide what app to build by finding recurring needs in reviews and forum posts.

#### From signals to testing

- **Signals** groups complaints from the App Store, Hacker News and Stack Exchange. You can add GitHub Issues, Discourse, Reddit, web searches and your own material. Each problem retains its quotes and links. Repeated items from one source count once as independent evidence.
- **Classification** lets you finish pending work while preserving manual corrections. It separates problems an independent app can solve from those that require the platform owner.
- **Research** compares alternatives with citations. Tool names stay tied to their sources, and a single page can no longer determine market saturation.
- **Opportunities** lets you explore hypotheses, record test results, compare ideas and try an offline prototype. Business viability covers seven criteria and three monthly scenarios with costs and break-even estimates.

#### Languages, models and setup

- The dashboard, AI jobs, guides and demos support English and Spanish. Fixes cover English evidence counts and keyboard focus when lists refresh.
- Choose Anthropic, OpenAI, Gemini or Ollama for analysis. Use Anthropic’s native web search or connect SearXNG to research with cited snippets. Local analysis with Ollama works without an API budget.
- Self-host with Node.js 24.11+ on the 24.x line or Docker Compose. Fixes cover Windows paths, test database cleanup and loading prototypes in an isolated frame.

#### Searches and spending controls

- **Analyze** appears when selected niches have pending entries. **Signals** shows progress and the next retry time for interrupted searches.
- Daily and weekly searches can resume after 5, 15 and 60 minutes. They skip completed niches and share the original run’s USD 1 collection cap.
- If the connection fails before sending a model request, Assay retries once using the same reservation. If a charge is possible, the affected niche waits for you to verify the amount in **Usage**.

**To try it**, run `npm run demo -- --en` without API keys. **To upgrade**, back up your installation, keep your configuration and data directory or Docker volume, then restart with this release. [Installation](https://github.com/OrlandoHVProg/Assay/blob/v0.2.0/README.en.md#installation) · [Backups and updates](https://github.com/OrlandoHVProg/Assay/blob/v0.2.0/docs/english.md#local-operation)
