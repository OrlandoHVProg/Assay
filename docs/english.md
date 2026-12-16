# Assay user guide

[Español](guia.md) · [Home](../README.en.md) · [Worked example](first-case.md)

## Language

Choose **English** or **Español** in the header. Each browser remembers its preference. Links with `?lang=en` or `?lang=es` also select a language. Switching reloads the current view, so save drafts first.

Set `ASSAY_LANGUAGE=en` or `ASSAY_LANGUAGE=es` in `.env` and restart to choose an installation default. This sets the initial interface language and the language requested for scheduled reports. On a fresh database the English option includes English sample niches and queries. Manual jobs request output in the current panel language. A model may still respond in a different language.

Each niche has its own search language. Changing the interface leaves existing queries, quotes, history, reports and notes in their original language.

## Sources and evidence

Start with a small number of niches. Sources include App Store reviews, Hacker News, Stack Exchange, public GitHub issues, supported Discourse feeds, optional Reddit, web search and your own submissions. Check each service’s access, attribution, retention and reuse rules. The software license does not include third-party content.

Assay retains quotes, filters duplicates and groups signals by problem. Multiple mentions by one person do not constitute independent evidence. Classification distinguishes needs a third party could address from problems only the owner can fix. Regular classification focuses on pending problems. Use a broader review when evidence or rules have changed.

A decisive citation lets you compare a specific task with an existing product. A URL written by a model does not itself qualify. Provisional reports indicate what is missing. **Record manual test** saves what happened when you tried the task, including the conditions and result. See the [requirements for Generate idea](first-case.md#when-generate-idea-becomes-available). **Idea** lets you explore hypotheses for free. Keep simulated objections separate from real interviews.

New reports on real signals leave market saturation undetermined when fewer than two pages are cited. Two excerpts from one page count once. Even with more pages, check whether the sources are independent and actually compare the market. The AI estimate cannot establish demand.

## Interrupted searches

**Signals** shows how many niches each scheduled search processed and when it can continue. **Analyze** appears when the selected niches have entries waiting for analysis. A search can be incomplete even when that queue is empty.

If a connection fails before the model request is sent, Assay tries once more using the same reservation. If the provider might have received the request, Assay pauses that niche. In **Usage**, check the request against the provider's records and enter the verified amount, including zero if the provider confirms there was no charge. Releasing the funds alone leaves the charge unconfirmed.

Daily and weekly searches save progress locally. After a recoverable interruption, Assay waits 5, 15 and 60 minutes between successive attempts. The server must be running and available. Continuations share the same USD 1 capture limit and preserve the research reserve. They skip completed niches and work that could be billed twice. Changing sources cancels the previous continuation. **Repeat daily search** starts a new search with its own limit.

## Business viability

Evaluate the whole opportunity or a single task in **Idea**. Rate each factor from 0 to 5. Higher is more favorable. Supply reasoning, evidence and confidence. The initial weights are 20 for severity, 20 for willingness to pay, 15 for advantage, 15 for distribution, 15 for profitability, 10 for solo feasibility and 5 for risk control. Set a weight to zero to exclude it.

The score out of 100 is the weighted mean of known scores multiplied by 20. Coverage is the share of total weight you assessed. Confidence is the sum of each assessed weight multiplied by 1, 2 or 3, divided by total weight. The threshold is 1.5 for medium and 2.5 for high. An empty assessment has no score. Reasons and scenarios stay in your local opportunity and are excluded from model prompts.

Each monthly scenario subtracts subscription fees, AI per customer, fixed infrastructure and acquisition cost per new customer from revenue. Include new customers in the total. Break-even holds monthly acquisitions and fixed costs constant. A non-positive contribution per customer displays a warning. Figures exclude taxes and your own time.

[TrustMRR](https://trustmrr.com/) is an external link without tracking parameters or a referrer. Assay does not call its API, import its data or scrape the site. Review [its terms](https://trustmrr.com/terms) before any reuse. Only use information you have permission to use.

## Providers and costs

Panel credentials live in `data/settings.json`. Environment variables let you keep credentials outside that file. A saved Anthropic key takes precedence. Other providers read their own environment variables. Restart after changing provider and check the connection before starting a search. The panel model picker is for Anthropic.

- **Claude** supports native web research with citations. A report can require additional calls. Check the first reservation and the individual charges in Usage.
- **OpenAI and Gemini** receive the text required for analysis. Assay estimates costs from prompt size and output limits, then values reported usage at standard rates without cache discounts. Check [OpenAI](https://developers.openai.com/api/docs/models/gpt-4.1-mini) and [Gemini](https://ai.google.dev/gemini-api/docs/pricing) for current rates.
- **Ollama** uses `http://127.0.0.1:11434/api/chat`. Install a model that supports JSON output and set `ASSAY_OLLAMA_MODEL` to its exact name. Run Ollama on the Node host. Disable Ollama cloud features to keep inference local. The standard Docker container cannot use the host’s loopback. Fetching signals still needs a connection.
- With Ollama, the model designs a one-step task. Assay renders an offline, interactive prototype using fictional data. The optional Chromium check compares the state before and after the click. It cannot verify an external integration or prove demand. Check that the scenario reflects the selected proposal before showing it to someone.
- For paid APIs, allocate a cycle budget for research, simulation and prototypes. Daily and weekly searches are optional. Pilot mode limits simulation and blocks research. Uncertain charges keep a reservation pending reconciliation. Check the actual charge before retrying.
- To send research to Anthropic explicitly, set `ASSAY_WEB_PROVIDER=anthropic` and supply its API key. Anthropic receives the task, question and selected evidence even when estimating the cost. Use `off` to disable web research.

### Independent search

With OpenAI, Gemini or Ollama, set `ASSAY_WEB_PROVIDER=searxng` and `ASSAY_SEARXNG_URL=http://127.0.0.1:8080` in your local environment. Use the actual base URL of your trusted instance. Loopback refers to the Node process’s host. For a separate host use HTTPS. Enable `json` in [search.formats](https://docs.searxng.org/admin/settings/settings_search.html) in SearXNG and restart the services after configuring them. Check **Settings** for the selected model and search provider. The status shows configuration, not a network probe.

The estimate is local. On execution SearXNG receives the task title and an alternative search, or the configured scout query. Its engines may receive those terms. The model receives the research context, selected evidence and up to eight search excerpts. Ollama runs locally. Remote model charges are recorded separately from any search hosting fees. No fallback to Claude occurs. This applies to scheduled work as well.

The [search API](https://docs.searxng.org/dev/search_api.html) supplies the excerpts. Assay does not visit the result pages. A source must come from this search. A decisive quote must match its excerpt and pass the same evidence checks. Open the original page to verify context. A missing match leaves a real-signal report provisional. If no usable results arrive, Assay stops before calling the model.

## Local operation

This is a single-user application without authentication. Keep the port private and the data directory accessible only to your system account. Compose publishes the loopback port and uses a persistent volume. Avoid `docker compose down -v` because it removes the volume. The minimal image excludes Chromium and OpenCLI.

For the optional prototype check, use Node, install development dependencies and download Chromium as described in the [README](../README.en.md#development). If Linux restricts the browser, point `ASSAY_CHROME` at an installed Chrome executable that supports sandboxing. The check tests a button with networking disabled. Validate the task separately with a person. On macOS, `npm run background:install` and `npm run background:uninstall` manage startup for your account.

Before an update, `npm run backup -- before-update` makes a consistent SQLite copy and keeps the five most recent copies. If you selected a custom directory, also export `ASSAY_DATA_DIR` for the backup command. For a full backup stop the service and copy the data directory, including prototypes and settings, to protected private storage. Save `.env` separately. To restore, stop the service, restore the complete directory and verify startup. Never start two writers against the same data.

## Troubleshooting

| Symptom | Check |
| --- | --- |
| Port already in use | The demo uses 4318. Persistent installations use 4317. Set `PORT` in `.env` to use a different Node port. |
| No opportunities | Review priority, independent sources, stage and filters. Check whether entries were downloaded and analysis completed. |
| Generate idea is unavailable | [Check eligibility](first-case.md#when-generate-idea-becomes-available). AI requests are disabled in demo mode. |
| Unconfirmed charge | Review the request in Usage and match it with your provider before trying again. |
| Updating | Back up data, stop the process and run `git pull --ff-only` in a clean checkout. Start Node or rebuild with `docker compose up -d --build`. Check opportunities and schedules. |

## Architecture

Node runs TypeScript directly. `src/server.ts` coordinates HTTP, simulation and jobs. `src/signals/` fetches, groups and classifies. `src/claude.ts` and `src/providers.ts` connect providers. `src/budget.ts` records reservations and charges. Research, ideas and lab tests live in `src/research.ts`, `src/idea.ts` and `src/lab.ts`. The browser modules live in `public/`. The server and browser share the calculations in `public/economics.js`. The server validates the values and the opportunity version before saving.
