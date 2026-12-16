# Guía de Assay

[English](english.md) · [Inicio](../README.md) · [Caso práctico](primer-caso.md)

## Idioma

Pulsa **English** o **Español** en la cabecera. La preferencia queda en ese navegador. Los enlaces con `?lang=es` o `?lang=en` también seleccionan el idioma. Al cambiarlo se recarga la sección actual. Guarda los borradores antes de cambiar.

Para cambiar el idioma de la instalación, configura `ASSAY_LANGUAGE=es` o `ASSAY_LANGUAGE=en` en `.env` y reinicia. Determina el idioma inicial del panel y el que se pide a los modelos para informes programados. Al crear una base vacía, la opción inglesa incluye ejemplos y búsquedas en inglés. Los trabajos manuales piden respuestas en el idioma del panel. Un modelo puede responder en otro idioma.

El idioma de búsqueda se elige por nicho. Cambiar el idioma de la interfaz conserva las consultas, las citas, el historial, los informes y las notas en su idioma original.

## Del problema a la prueba

Selecciona unos pocos nichos y fuentes al empezar. Las opciones incluyen reseñas de App Store, Hacker News, Stack Exchange, incidencias de GitHub, foros Discourse compatibles, Reddit opcional, búsqueda web y aportes manuales. Las consultas automáticas están sujetas a las condiciones de cada servicio. Respeta las restricciones de acceso, atribución, conservación y reutilización de cada origen. La licencia del código no incluye los datos que descargues.

Assay conserva citas, filtra duplicados y agrupa señales por problema. Varias menciones de la misma persona no equivalen a evidencia independiente. La clasificación distingue necesidades abordables por terceros de fallos que dependen del propietario. La revisión normal se concentra en pendientes. Usa la revisión amplia cuando tengas un motivo para reconsiderar las clasificaciones automáticas.

Una investigación con cita decisiva permite comparar una tarea concreta con una alternativa existente. Las URL inventadas o escritas por el modelo no cuentan como citas. Un informe provisional indica qué evidencia falta. **Registrar prueba** documenta lo que ocurrió al intentar la misma tarea, si estaba cubierta y cómo lo comprobaste. **Generar idea** necesita cumplir las condiciones mostradas en la ficha. Guardar una nota o conseguir una nota comercial alta nunca sustituye la evidencia. La pestaña Idea permite explorar hipótesis sin pagar antes de investigar. Mantén separadas las objeciones simuladas del laboratorio y las entrevistas a personas.

En los informes nuevos sobre señales reales, la saturación queda sin determinar si hay menos de dos páginas citadas. Dos fragmentos de una misma página cuentan una vez. Aunque haya más páginas, revisa si son independientes y si realmente comparan el mercado. La estimación de la IA no demuestra demanda.

## Búsquedas interrumpidas

En **Señales** puedes ver cuántos nichos ha procesado cada búsqueda programada y a qué hora puede continuar. **Analizar** aparece cuando hay entradas pendientes en los nichos seleccionados. Una búsqueda puede quedar incompleta aunque la cola de entradas esté vacía.

Si la conexión falla antes del envío al modelo, Assay lo intenta una vez más con la misma reserva. Si se corta después de un posible envío, el nicho queda en pausa. En **Consumo**, contrasta la petición con el proveedor y registra el importe verificado, incluido un cero si confirma que no hubo cargo. Liberar el saldo por sí solo deja el cargo sin confirmar.

La diaria y la semanal guardan el avance en este equipo. Tras una interrupción recuperable esperan 5, 15 y 60 minutos entre intentos sucesivos. El servidor debe estar activo y libre. Las continuaciones comparten el tope de captación de 1 USD y respetan la reserva de investigación. Omiten los nichos terminados y aquellos cuyo trabajo podría cobrarse dos veces. Si cambias las fuentes, se cancela la continuación anterior. **Repetir diaria** inicia una búsqueda nueva con su propio tope.

## Viabilidad comercial

Evalúa la oportunidad completa o una tarea en **Idea**. Las notas van de 0 a 5 y son más favorables cuanto mayores sean. Asigna razón, fuente y confianza a cada nota. Los pesos iniciales son 20 para gravedad, 20 para pago, 15 para ventaja, 15 para distribución, 15 para rentabilidad, 10 para viabilidad en solitario y 5 para control del riesgo. Puedes cambiarlos. Cero de peso excluye un criterio.

El resultado sobre 100 multiplica la media ponderada de las notas conocidas por 20. La cobertura muestra qué proporción del peso has evaluado. La confianza global suma el peso de cada observación multiplicado por 1, 2 o 3 y divide por el peso total. A partir de 1,5 es media y a partir de 2,5 es alta. Sin evidencia el resultado queda pendiente. Una nota alta con poca cobertura exige comprobar lo que falta. Las razones y los escenarios se guardan en la ficha local y no se usan como material de los modelos.

Cada escenario calcula ingresos mensuales y resta comisión por suscripción, IA por cliente, infraestructura fija y coste de captación por alta. Las altas están incluidas en el total. El umbral de equilibrio mantiene fijos el número de altas y los gastos fijos. Con margen unitario no positivo se muestra una advertencia. Son supuestos, antes de impuestos y sin valorar tu tiempo.

[TrustMRR](https://trustmrr.com/) aparece como enlace externo sin parámetros ni referencia de origen. No hay integración de API, importación de datos ni extracción automática. Consulta [sus condiciones](https://trustmrr.com/terms) antes de cualquier reutilización. No copies sus datos al sistema sin autorización.

## Proveedores y gastos

Las credenciales del panel se guardan en `data/settings.json`. Para mantenerlas fuera de ese archivo, configura las variables del entorno. Una clave del panel ya guardada tiene prioridad para Anthropic. Los demás proveedores leen sus propias variables. Si cambias de proveedor, reinicia y verifica el estado antes de activar búsquedas. El selector de modelos del panel pertenece a Anthropic.

- **Claude** admite búsqueda web nativa con citas. Los límites de una investigación pueden incluir continuaciones. Revisa la primera reserva y los cargos en Consumo.
- **OpenAI y Google** reciben los textos necesarios para el análisis. Se presupuesta una estimación conservadora por tamaño y límite de salida. El consumo comunicado se valora a tarifa estándar, sin descuentos por caché. Los importes estimados pueden diferir de tu factura. Comprueba [OpenAI](https://developers.openai.com/api/docs/models/gpt-4.1-mini) y [Gemini](https://ai.google.dev/gemini-api/docs/pricing) antes de usar los modelos.
- **Ollama** usa exclusivamente `http://127.0.0.1:11434/api/chat`. Instala un modelo local capaz de devolver JSON, indica su nombre exacto y arranca Ollama en el mismo equipo que Node. Desactiva las funciones de nube de Ollama si quieres mantener la inferencia local. El contenedor estándar no accede al Ollama del anfitrión. La descarga de señales sigue necesitando red.
- Con Ollama, el modelo diseña una tarea de un paso. Assay la convierte en un prototipo interactivo sin conexión y con datos ficticios. La comprobación opcional en Chromium compara el estado antes y después del clic. No verifica integraciones externas ni demuestra demanda. Revisa que la tarea represente la propuesta elegida antes de enseñársela a alguien.
- Con servicios de pago asigna presupuesto por ciclo a investigación, simulación y prototipos. La programación diaria y semanal es opcional. El piloto limita la simulación y bloquea la investigación. Un coste incierto deja una reserva pendiente de conciliación. Contrasta los cargos con el proveedor antes de repetir una operación.
- Para delegar la investigación en Anthropic, configura `ASSAY_WEB_PROVIDER=anthropic` y su clave. Anthropic recibe la tarea, la pregunta y las citas seleccionadas ya al estimar el coste. Usa `off` para desactivar la investigación web.

### Buscador independiente

Con OpenAI, Gemini u Ollama configura `ASSAY_WEB_PROVIDER=searxng` y `ASSAY_SEARXNG_URL=http://127.0.0.1:8080` en el entorno local. Indica la URL base de tu instancia de confianza. La dirección local corresponde al equipo o contenedor donde corre Node. Para otro equipo usa HTTPS. Habilita `json` en [search.formats](https://docs.searxng.org/admin/settings/settings_search.html) en SearXNG y reinicia los servicios tras configurarlos. Comprueba en **Configuración** el modelo y buscador seleccionados. Ese estado refleja la configuración y no ejecuta una búsqueda de prueba.

La estimación es local. Al ejecutar, SearXNG recibe el título de la tarea y una variante de la consulta o, en el explorador, la búsqueda del nicho. Sus motores pueden recibir esos términos. El modelo recibe el contexto de investigación, la evidencia elegida y hasta ocho fragmentos. Ollama se ejecuta en tu equipo. El consumo de modelos remotos se registra aparte de los costes de alojar el buscador. No hay cambio automático a Claude. Estas reglas también se aplican a las búsquedas programadas.

La [API de búsqueda](https://docs.searxng.org/dev/search_api.html) aporta los fragmentos. Assay no visita las páginas de resultados. La fuente debe proceder de esta búsqueda. Una cita decisiva debe coincidir con su fragmento y superar los mismos controles de evidencia. Abre el original para verificar el contexto. Si falta la coincidencia, el informe sobre una señal real queda provisional. Si no llegan fragmentos utilizables, Assay se detiene antes de consultar al modelo.

## Operación local

La aplicación no incluye autenticación multiusuario. Usa un perfil privado del sistema operativo y mantén la carpeta de datos fuera del alcance de otros usuarios. No publiques el puerto en Internet. El Compose está diseñado para enlazar solo la interfaz local. El servidor comprueba Host y Origin, por lo que ambos puertos deben coincidir. Mantén los datos en un volumen persistente, sin usar `docker compose down -v`. La imagen mínima sirve el panel sin Chromium ni OpenCLI.

Para revisar automáticamente un prototipo usa la instalación de Node, instala las dependencias de desarrollo y descarga Chromium como indica el README. Si Linux restringe el navegador, configura `ASSAY_CHROME` con la ruta absoluta de un Chrome instalado que admita ejecución aislada. El recorrido comprueba un botón con la red desactivada. No sustituye una prueba con usuarios. En macOS, `npm run background:install` y `npm run background:uninstall` gestionan el arranque en tu sesión.

Antes de actualizar, `npm run backup -- antes-de-actualizar` crea una copia consistente de SQLite y conserva las cinco últimas. Si elegiste otro directorio, exporta también `ASSAY_DATA_DIR` al ejecutar el comando. Para una copia completa detén el proceso y guarda el directorio de datos, prototipos y configuración en almacenamiento privado protegido. Conserva `.env` por separado. Para restaurar, con el proceso detenido, repón la carpeta completa y verifica el arranque. No ejecutes dos instancias sobre los mismos datos.

## Problemas frecuentes

| Síntoma | Qué revisar |
| --- | --- |
| El puerto está ocupado | La demo usa 4318. La instalación permanente usa 4317. Para ejecutar Node en otro puerto, configura `PORT` en `.env`. |
| No aparece una oportunidad | Comprueba prioridad, independencia de orígenes, fase y filtros. Verifica que la búsqueda descargó entradas y que terminó el análisis. |
| No puedo generar una idea | [Revisa las condiciones](primer-caso.md#cuándo-se-activa-generar-idea). La demo funciona sin IA. |
| Queda un cargo sin confirmar | Revisa la petición en Consumo y contrástala con el proveedor antes de repetirla. |
| Quiero actualizar | Guarda tus datos, detén el proceso y ejecuta `git pull --ff-only` en una copia limpia. Arranca Node o reconstruye el contenedor con `docker compose up -d --build`. Comprueba las fichas y los horarios. |

## Arquitectura

Node ejecuta TypeScript directamente. `src/server.ts` coordina HTTP, la simulación y las operaciones. `src/signals/` lee, agrupa y clasifica. `src/claude.ts` y `src/providers.ts` conectan los modelos y `src/budget.ts` registra reservas y liquidaciones. `src/research.ts`, `src/idea.ts` y `src/lab.ts` preparan cada etapa. `public/` contiene el panel con módulos de navegador. El cálculo de negocio de `public/economics.js` se comparte con el servidor, que valida los datos y la versión de la ficha antes de guardar.
