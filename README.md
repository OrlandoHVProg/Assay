# Assay · Encuentra necesidades sin cubrir para tu próxima app

<p align="center">
  <img src="docs/media/assay-banner-es.webp" alt="Assay. Vistas de Señales, Oportunidades y Viabilidad comercial con el ejemplo de los cambios de turno." width="100%">
</p>

**[English](README.en.md) · [Instalar en tu equipo](#instalación) · [Probar sin claves](#prueba-sin-claves) · [Guía de uso](docs/guia.md) · [Ejemplo interactivo](https://whisperdev.es/#assay)**

¿Qué app hace falta? **Assay agrupa las quejas que se repiten en reseñas y foros** y conserva las palabras de cada persona. Contrasta esas necesidades con las soluciones que ya existen y decide qué merece la pena desarrollar.

Assay es una aplicación de [WhisperDev](https://whisperdev.es/) de **código abierto** que instalas en tu equipo. Funciona en español e inglés.

> «Cada viernes pierdo una hora llamando para confirmar los cambios de turno.»

Cuando varias personas describen lo mismo, ¿qué les falta? En el ejemplo, el horario ya existe. Lo difícil es saber si la otra persona aceptó el cambio. Antes de crear otra agenda, puedes probar si basta con un enlace de confirmación.

![Señales de tres personas sobre el mismo problema. El panel conserva la cita, la frecuencia y el apaño actual.](docs/media/signals-es.webp)

## Instalación

Necesitas Git y una de las dos opciones de la tabla. Para una instalación nueva, descarga el código y entra en la carpeta del proyecto.

```sh
git clone https://github.com/OrlandoHVProg/Assay.git
cd Assay
```

La instalación permanente es para una persona. Arranca sin presupuesto y sin búsquedas programadas. Mantén el puerto en la interfaz local. La demo y la instalación permanente tienen bases separadas.

| Desde la carpeta `Assay` | Orden | Datos |
| --- | --- | --- |
| Node.js 24.11+ (24.x) | `npm start` | `data/` o `ASSAY_DATA_DIR` |
| Docker Compose 2.24 o posterior | `docker compose up -d --build` | Volumen `assay-data` |

Abre [Assay en tu equipo](http://127.0.0.1:4317/). Para elegir proveedor, copia [.env.example](.env.example) en `.env` y configura solo las variables necesarias antes de arrancar. **Nunca subas el archivo ni tus datos a GitHub.** La imagen mínima de Docker sirve el panel sin Chromium ni OpenCLI.

### Primer proyecto

1. En **Nichos**, edita un ejemplo o crea uno. Elige idioma, país y consultas por fuente.
2. En **Configuración**, prepara tu proveedor y, si usas una API de pago, asigna límites por ciclo.
3. En **Señales**, empieza con material propio o una búsqueda con tope. Revisa las citas antes de investigar. Puedes usar App Store, Hacker News, Stack Exchange y, bajo configuración, GitHub Issues, Discourse, Reddit o exploración web.
4. En **Oportunidades**, acota una tarea. Guarda el resultado de una prueba y decide si merece entrevistas. Comprueba las reservas y los cargos en **Consumo**.

### Modelos y datos

| Si quieres… | Configuración |
| --- | --- |
| Usar Claude para análisis e investigación con citas | Clave de Anthropic en el panel o `ANTHROPIC_API_KEY` |
| Analizar texto con GPT-4.1 mini | `ASSAY_PROVIDER=openai` y `OPENAI_API_KEY` |
| Analizar texto con Gemini 3.1 Flash-Lite | `ASSAY_PROVIDER=gemini` y `GEMINI_API_KEY` |
| Ejecutar un modelo local con Ollama | `ASSAY_PROVIDER=ollama` y `ASSAY_OLLAMA_MODEL` con el nombre instalado en el mismo equipo que Node |

Con Ollama, el modelo diseña una tarea de un paso. Assay la convierte en un prototipo interactivo sin conexión y con datos ficticios.

Con OpenAI, Gemini u Ollama, activa `ASSAY_WEB_PROVIDER=searxng` para investigar con fragmentos del buscador y el modelo elegido. Indica tu instancia con JSON habilitado en `ASSAY_SEARXNG_URL`. También puedes delegar la investigación en Claude con `anthropic`, su propia clave y sus cargos. Con un proveedor principal distinto de Anthropic la búsqueda queda desactivada por defecto. Usa `off` para desactivarla con cualquiera. [Configuración y datos compartidos](docs/guia.md#buscador-independiente).

## De una queja a una decisión

| Pregunta | Dónde comprobarla |
| --- | --- |
| ¿A quién le pasa y con qué frecuencia? | **Señales** conserva la cita, el enlace, el contexto y la solución actual. Las repeticiones de un mismo origen no suman evidencia independiente. |
| ¿Lo puede resolver alguien ajeno a la plataforma? | **Clasificar y unir** separa necesidades abordables de fallos que dependen del propietario. La revisión habitual toma pendientes y protege tus correcciones. |
| ¿Una herramienta existente ya lo hace? | **Investigación** compara la tarea con alternativas y muestra qué citas respaldan cada conclusión. Una búsqueda sin citas suficientes queda provisional. |
| ¿Qué puedo probar hoy? | **Idea** permite explorar hipótesis, registrar lo ocurrido al usar otra herramienta y comparar un cambio de proceso, una herramienta pequeña y un producto independiente. |
| ¿Pagaría alguien por ello? | **Viabilidad comercial** combina siete criterios, evidencia y tres escenarios. Las entrevistas sirven para contrastar supuestos de compra. |
| ¿Qué podría fallar al usarlo? | **Laboratorio** ensaya objeciones ficticias. **Prototipo** distingue el recorrido técnico sin red de una prueba con una persona. |

[Recorrido con el caso de turnos](docs/primer-caso.md) · [Cómo desbloquear Generar idea](docs/primer-caso.md#cuándo-se-activa-generar-idea) · [Fuentes y límites](docs/guia.md#del-problema-a-la-prueba)

## Prueba sin claves

Necesitas Git y Node.js 24.11 o posterior de la rama 24. En macOS, Linux o Windows, ejecuta desde una terminal.

```sh
git clone https://github.com/OrlandoHVProg/Assay.git
cd Assay
npm run demo
```

Abre [el caso de los turnos](http://127.0.0.1:4318/?lang=es#opportunities/case/demo-turnos/idea). La demo arranca sin instalar paquetes, usa una base temporal y funciona sin proveedores de IA. Los enlaces de las citas son ficticios. Al detenerla con Ctrl+C se borran los cambios de la demo.

1. Abre **Señal**. Comprueba qué paso falla y cómo lo resuelve hoy cada persona.
2. En **Idea → Explorar hipótesis**, elige una cita y escribe una prueba que podría hacerte abandonar la propuesta. Puedes guardarla sin gastar.
3. En **Viabilidad comercial → Revisar evaluación**, baja de 40 a 4 clientes en el escenario central. El resultado pasa de **345,60 USD** a **−37,44 USD** al mes.
4. Pulsa **English** en la cabecera para cambiar el idioma de la interfaz. Para probar también el caso ficticio en inglés, detén la demo y ejecuta `npm run demo -- --en`.

<details>
  <summary>Ver la ficha en escritorio y móvil</summary>
  <p><img src="docs/media/opportunity-es.webp" alt="Tarea, hipótesis y evaluación del negocio en la ficha de oportunidad" width="100%"></p>
  <p><img src="docs/media/mobile-es.webp" alt="La misma ficha en un teléfono" width="320"></p>
</details>

<a id="demo-freelance"></a>

<details>
  <summary>Otro ejemplo opcional · Cambios fuera de presupuesto</summary>

Ejecuta `npm run demo -- --extras`. Abre **Señales**, lee las tres citas ficticias y abre la oportunidad. En **Idea**, despliega la hipótesis y pulsa **Revisar evaluación** en esa tarea. En el escenario central cambia los clientes de pago de 2 a 20. A 10 USD al mes el resultado estimado pasa de −14,60 a 160 USD tras los gastos indicados, antes de impuestos y de tu sueldo. Es una proyección.

</details>

## ¿Cuánto quedaría después de gastos?

En la demo, 40 restaurantes pagan 12 USD cada uno. De los 480 USD mensuales se descuentan 14,40 de comisión, 40 de IA, 20 de infraestructura y 60 de captación. El punto de equilibrio son **8 clientes** si conservas las cuatro altas mensuales del ejemplo. Las cifras son supuestos antes de impuestos y de tu sueldo.

<p align="center">
  <img src="docs/media/forecast-es.webp" alt="Tres escenarios con precios, clientes, costes de IA, comisiones y captación" width="700">
</p>

Una puntuación de 73/100 con un 30 % de cobertura deja un 70 % del peso sin evaluar. Abre cada criterio y comprueba su evidencia antes de tomar una decisión. [Cálculo, confianza y datos externos](docs/guia.md#viabilidad-comercial).

## Guías

| Quiero… | Leer |
| --- | --- |
| Ver qué ha cambiado | [Novedades](CHANGELOG.md#español) · [Última versión en GitHub](https://github.com/OrlandoHVProg/Assay/releases/latest) |
| Evaluar una propuesta de principio a fin | [Primer caso](docs/primer-caso.md) · [Puntuación comercial](docs/guia.md#viabilidad-comercial) |
| Elegir idioma y controlar el gasto | [Idioma y consultas](docs/guia.md#idioma) · [Proveedores](docs/guia.md#proveedores-y-gastos) |
| Actualizar, guardar mis datos y probar Chromium | [Operación local](docs/guia.md#operación-local) · [Resolución de problemas](docs/guia.md#problemas-frecuentes) |
| Entender el código o aportar un cambio | [Arquitectura](docs/guia.md#arquitectura) · [Contribuir](CONTRIBUTING.md) · [Seguridad](SECURITY.md) |

## Desarrollo

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

Las pruebas usan directorios temporales, datos sintéticos y respuestas simuladas. [Resultados de integración continua en macOS, Linux y Windows](https://github.com/OrlandoHVProg/Assay/actions/workflows/quality.yml).

## WhisperDev y licencia

[WhisperDev](https://whisperdev.es/#assay) desarrolla Assay. Puedes instalarlo hoy o consultar el avance de [Assay Cloud](https://assay.whisperdev.es/), el futuro servicio de pago con alojamiento, actualizaciones y copias gestionadas. La página de Cloud solo ofrece información.

El código se distribuye bajo [AGPL-3.0-only](LICENSE). Los [componentes de terceros](THIRD_PARTY_NOTICES.md) conservan sus licencias. La licencia del código no incluye las reseñas, publicaciones ni otros datos de las fuentes.
