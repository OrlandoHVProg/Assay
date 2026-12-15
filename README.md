# Assay

Encuentra problemas reales en reseñas y foros, comprueba qué alternativas existen y decide si merece la pena probar una idea. Assay se ejecuta en tu equipo y conserva las citas junto a cada oportunidad.

[English](docs/english.md) · [Guía de uso](docs/guia.md) · [Alojamiento gestionado, próximamente](https://assay.whisperdev.es/)

![Ejemplo de una oportunidad ficticia en la demo de Assay](docs/demo.png)

## Prueba sin claves

Necesitas Git y Node.js 24.11 o posterior de la rama 24. En Windows, macOS y Linux puedes ejecutar las mismas órdenes.

```sh
git clone https://github.com/OrlandoHVProg/Assay.git
cd Assay
npm run demo
```

Abre [el ejemplo de cambios de turno](http://127.0.0.1:4318/#opportunities/case/demo-turnos/idea). En **Idea → Viabilidad comercial**, cambia el número de clientes, ajusta las notas o registra una hipótesis. Los ejemplos son ficticios. El proceso de demo no carga tu archivo de configuración ni utiliza proveedores. Al salir con Ctrl+C borra sus datos temporales.

## Instala tu propia instancia

Desde la carpeta del proyecto, elige una opción.

| Opción | Orden | Almacenamiento |
|---|---|---|
| Node.js 24 | `npm start` | `data/` o `ASSAY_DATA_DIR` |
| Docker Compose 2.24 o superior | `docker compose up -d --build` | Volumen `assay-data` |

El [panel](http://127.0.0.1:4317) es para una persona. Déjalo en la interfaz local. La instalación nueva arranca sin presupuesto y con las búsquedas programadas desactivadas. No necesita instalar paquetes para abrir la aplicación.

1. En **Nichos**, edita o crea un ámbito y comprueba qué consultas usará cada fuente.
2. En **Configuración**, elige las credenciales y los límites. Puedes usar Claude desde el panel. Para otros proveedores copia [.env.example](.env.example) en `.env`, configura solo los valores que utilices y reinicia. Nunca compartas ese archivo.
3. En **Señales**, prueba una búsqueda acotada o añade material propio. Revisa las citas antes de investigar.
4. En **Oportunidades**, acota una tarea, registra pruebas, compara alternativas y evalúa las cuentas. La idea, el laboratorio y el prototipo tienen requisitos independientes.

| Proveedor principal | Configuración | Alcance |
|---|---|---|
| Anthropic | `ANTHROPIC_API_KEY` o panel | Análisis y búsqueda web con citas |
| OpenAI | `ASSAY_PROVIDER=openai` y `OPENAI_API_KEY` | GPT-4.1 mini para tareas de texto |
| Gemini | `ASSAY_PROVIDER=gemini` y `GEMINI_API_KEY` | Gemini 3.1 Flash-Lite para tareas de texto |
| Ollama | `ASSAY_PROVIDER=ollama` y `ASSAY_OLLAMA_MODEL` | Modelo instalado localmente, sin coste de API |

Con otro proveedor, la investigación con citas exige habilitar explícitamente `ASSAY_WEB_PROVIDER=anthropic` y aportar su clave. Estas consultas se envían a Anthropic y se cobran aparte. Usa `off` para desactivar la búsqueda web del modelo. Las fuentes externas y los modelos remotos requieren red y pueden tener costes y condiciones propias. La [guía](docs/guia.md) detalla estos límites, la comprobación opcional con Chromium, los criterios de negocio y las copias.

## Desarrollo

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

Las pruebas usan directorios temporales, datos sintéticos y respuestas simuladas. El proyecto se publica bajo [AGPL-3.0-only](LICENSE). Consulta [componentes de terceros](THIRD_PARTY_NOTICES.md), [contribuciones](CONTRIBUTING.md) y [seguridad](SECURITY.md).
