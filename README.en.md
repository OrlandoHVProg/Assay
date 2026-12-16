# Assay · Find unmet needs for your next app

<p align="center">
  <img src="docs/media/assay-banner-en.webp" alt="Assay. Signals, Opportunities and Business viability screens from the shift swap example." width="100%">
</p>

**[Español](README.md) · [Self-host Assay](#installation) · [Try the demo](#try-the-demo) · [User guide](docs/english.md) · [Interactive example](https://whisperdev.es/en#assay)**

What app should you build next? **Assay groups recurring complaints from reviews and forums** and keeps each person's original words. Check what existing tools cover, find the gaps and decide what to build.

Assay is an **open-source, self-hosted** app by [WhisperDev](https://whisperdev.es/en). It runs in English or Spanish.

> “Every Friday I spend an hour on the phone confirming shift swaps.”

When several people describe the same problem, what are they missing? In this example, the team already has a schedule. The hard part is knowing if the other person accepted a swap. Before building another scheduling app, test whether a confirmation link would do the job.

![Signals from three people describing the same problem, with a direct quote, frequency and workaround](docs/media/signals-en.webp)

## Installation

You need Git and one of the two options in the table. For a new installation, download the source and open the project directory.

```sh
git clone https://github.com/OrlandoHVProg/Assay.git
cd Assay
```

The persistent installation is for one person. New installations start with no budget and no scheduled searches. Keep the port on loopback. The demo has its own separate database.

**For an English installation**, copy [.env.example](.env.example) to `.env` and set `ASSAY_LANGUAGE=en` before the first start. This also sets the initial sample niches and the language for scheduled reports. Leave unused keys blank. Never commit your environment file or local data.

| From the `Assay` directory | Command | Storage |
| --- | --- | --- |
| Node.js 24.11+ (24.x) | `npm start` | `data/` or `ASSAY_DATA_DIR` |
| Docker Compose 2.24 or later | `docker compose up -d --build` | Named volume `assay-data` |

Open [Assay on your machine](http://127.0.0.1:4317/?lang=en). The minimal Docker image serves the panel without Chromium or OpenCLI.

### First project

1. In **Niches**, edit a sample or create your own. Choose language, country and queries for each source.
2. Open **Settings**. Configure your provider and allocate a cycle budget if you use a paid API.
3. In **Signals**, start with your own material or a capped search. Read the quotes before researching. Sources include App Store, Hacker News, Stack Exchange and optional GitHub Issues, Discourse, Reddit and web search.
4. In **Opportunities**, narrow the task. Record a test and decide whether to interview users. Check reservations and charges in **Usage**.

### Providers and data

| Goal | Configuration |
| --- | --- |
| Claude for analysis and web research with citations | Anthropic key in the panel or `ANTHROPIC_API_KEY` |
| Text analysis with GPT-4.1 mini | `ASSAY_PROVIDER=openai` and `OPENAI_API_KEY` |
| Text analysis with Gemini 3.1 Flash-Lite | `ASSAY_PROVIDER=gemini` and `GEMINI_API_KEY` |
| Local inference with Ollama | `ASSAY_PROVIDER=ollama` and `ASSAY_OLLAMA_MODEL` set to the model installed on the Node host |

With Ollama, the model designs a one-step task. Assay renders an offline, interactive prototype using fictional data.

With OpenAI, Gemini or Ollama, set `ASSAY_WEB_PROVIDER=searxng` to research with search excerpts and the selected model. Set `ASSAY_SEARXNG_URL` to your own JSON-enabled instance. Alternatively, `anthropic` delegates research to Claude with its own API key and charges. With a non-Anthropic primary provider, leaving it blank keeps web research off. Use `off` to disable it for any provider. [Setup and data sharing](docs/english.md#independent-search).

## From a complaint to a decision

| Question | Where to look |
| --- | --- |
| Who has this problem and how often? | **Signals** keeps the quote, link, context and current workaround. Repeated mentions by the same person do not count as independent evidence. |
| Can a third party solve it? | **Classify and merge** separates addressable needs from issues only the platform owner can fix. Regular classification targets pending problems and preserves your corrections. |
| Does an existing tool cover this task? | **Research** compares alternatives and shows the citations behind the conclusion. Reports without sufficient citations stay provisional. |
| What can I test today? | **Idea** lets you explore hypotheses, record what happened when you tried another tool and compare a workflow change, a small tool and a standalone product. |
| Would anyone pay? | **Business viability** combines seven factors with supporting evidence and three scenarios. Interviews help you check purchasing assumptions. |
| Where could it fail? | **Lab** explores simulated objections. **Prototype** keeps offline browser checks separate from user tests. |

[Walk through the restaurant case](docs/first-case.md) · [When Generate idea becomes available](docs/first-case.md#when-generate-idea-becomes-available) · [Sources and limitations](docs/english.md#sources-and-evidence)

## Try the demo

Install Git and Node.js 24.11 or later in the Node 24 series. On macOS, Linux or Windows, open a terminal and run

```sh
git clone https://github.com/OrlandoHVProg/Assay.git
cd Assay
npm run demo -- --en
```

Open the [shift swap example](http://127.0.0.1:4318/?lang=en#opportunities/case/demo-turnos/idea). You can start the demo without installing packages or configuring an AI provider. All examples and source links are fictional. Ctrl+C stops the process and discards the temporary database.

1. Open **Signal**. Which step fails? How does each person work around it today?
2. In **Idea → Explore hypotheses**, select a quote and describe a test that might rule out the proposal. Saving it is free.
3. In **Business viability → Review assessment**, change the base case from 40 customers to 4. Monthly income after the listed costs drops from **345.60 USD** to **−37.44 USD**.
4. Choose **Español** in the header to change the interface language. To start with Spanish sample data, stop the demo and run `npm run demo`.

<details>
  <summary>See the opportunity on desktop and mobile</summary>
  <p><img src="docs/media/opportunity-en.webp" alt="Task hypotheses and business assessment in the opportunity view" width="100%"></p>
  <p><img src="docs/media/mobile-en.webp" alt="The same opportunity on a phone" width="320"></p>
</details>

<a id="freelance-demo"></a>

<details>
  <summary>Another optional example · Out-of-scope revisions</summary>

Run `npm run demo -- --extras --en`. Open **Signals**, read the three fictional accounts and open the opportunity. In **Idea**, expand the hypothesis and click **Review assessment** for that task. In the central monthly scenario, change paying customers from 2 to 20. At $10 per month the estimate goes from −$14.60 to $160 after the listed costs, before taxes and your salary. This is a projection.

</details>

## What would you keep after costs?

The demo assumes 40 restaurants paying 12 USD each. From 480 USD in monthly revenue, deduct 14.40 in fees, 40 for AI, 20 for infrastructure and 60 for acquisition. Break-even is **8 customers**, assuming four new customers that month. These estimates exclude taxes and your salary.

<p align="center">
  <img src="docs/media/forecast-en.webp" alt="Three scenarios with price, customers, AI costs, fees and acquisition costs" width="700">
</p>

A score of 73/100 with 30% coverage means that 70% of the weight is still unassessed. Open each factor and check the evidence before you decide. [Scoring, confidence and external data](docs/english.md#business-viability).

## Guides

| Goal | Read |
| --- | --- |
| See what changed | [Changelog](CHANGELOG.md#english) · [Latest release on GitHub](https://github.com/OrlandoHVProg/Assay/releases/latest) |
| Evaluate a proposal from start to finish | [First case](docs/first-case.md) · [Business scoring](docs/english.md#business-viability) |
| Choose a language and control costs | [Language](docs/english.md#language) · [Providers](docs/english.md#providers-and-costs) |
| Update, back up data and run Chromium | [Local operation](docs/english.md#local-operation) · [Troubleshooting](docs/english.md#troubleshooting) |
| Understand the code or contribute | [Architecture](docs/english.md#architecture) · [Contributing](CONTRIBUTING.md#contributing-to-assay) · [Security](SECURITY.md#security-and-privacy) |

## Development

```sh
npm ci --ignore-scripts
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

Tests use temporary directories, synthetic fixtures and simulated provider responses. [Continuous integration on macOS, Linux and Windows](https://github.com/OrlandoHVProg/Assay/actions/workflows/quality.yml).

## WhisperDev and license

[WhisperDev](https://whisperdev.es/en#assay) develops Assay. Self-host it today or visit [Assay Cloud](https://assay.whisperdev.es/en), the upcoming paid service with managed hosting, updates and backups. The Cloud page is informational.

Assay is licensed under [AGPL-3.0-only](LICENSE). [Third-party components](THIRD_PARTY_NOTICES.md) retain their licenses. The code license does not cover reviews, posts or other third-party source data.
