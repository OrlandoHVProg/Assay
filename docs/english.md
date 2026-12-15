# Assay

Assay is a self-hosted research tool for exploring product ideas. Group complaints from public sources, inspect the original quotes, compare alternatives and test a business case. The user interface is in Spanish.

## Local demo

Install Git and Node.js 24.11 or later in the Node 24 series. On Windows, macOS or Linux, run

```sh
git clone https://github.com/OrlandoHVProg/Assay.git
cd Assay
npm run demo
```

Open the [sample case](http://127.0.0.1:4318/#opportunities/case/demo-turnos/idea). Under **Idea → Viabilidad comercial**, compare three monthly scenarios. Data is fictional and temporary. No keys or paid calls are required.

## Self-hosting

Start with `npm start` or `docker compose up -d --build` and open [the local panel](http://127.0.0.1:4317). New installations have a zero budget. Keep this single-user application on loopback. Node saves state in `data/` and Compose uses a named volume. Stop the process before backing up the whole directory and keep it private.

Use **Configuración** for Anthropic and spending limits. Copy [.env.example](../.env.example) to `.env` to select `openai`, `gemini` or `ollama`. These providers handle text analysis. Native web citations require Anthropic, with explicit opt-in via `ASSAY_WEB_PROVIDER=anthropic` and a separate key when using an alternative provider. An installation using local Ollama alone can process text without a paid cycle. Online sources still access the network. The optional sandboxed prototype check requires Playwright on the host.

See the [Spanish guide](guia.md) for workflow, privacy, costs and backups. Assay is available under [AGPL-3.0-only](../LICENSE). [Managed hosting](https://assay.whisperdev.es/en) is coming soon.
