# Connect address analysis to the Census Reader

The public Census Reader displays the archived sources and the prepared Brooklyn case. The reader selects the project's hosted analysis service automatically. Visitors can choose **Use my own OpenAI key** and **Test one page** to read a single schedule using their own account. The service reports which billing modes are enabled on its [status page](https://census-image-reader.fangchx-1993-dba.workers.dev/health). Project-funded requests require a separate team access code.

## Host the analysis API for visitors

The site maintainer can publish the included analysis service in the team's Cloudflare account.

1. [Deploy the API to Cloudflare](https://deploy.workers.cloudflare.com/?url=https://github.com/ChxFang/census-image-reader). Sign in, authorize the repository and confirm deployment. The repository's `wrangler.jsonc` configures the Worker.
2. Open the deployment's HTTPS URL with `/health` appended. A working service reports `ok: true`. Personal-key mode is ready at this stage.
3. To enable project billing, add **encrypted secrets** named `OPENAI_API_KEY` and `PROJECT_ACCESS_TOKEN` in the Worker's Settings and deploy the change. Keep the provider key in the team's account, and give authorized team members the separate access code. A new health check will report `projectEnabled: true`.
4. If you host a different deployment, set `hostedAnalysis` in `investigate/analysis.js` to its HTTPS base URL, without `/health`. Tell visitors who operates the endpoint, since it forwards their personal keys when they select personal-key mode. A fork on another GitHub account needs its Pages origin in `ALLOWED_ORIGINS`.

The optional project rate limiter allows 60 requests per minute at each Cloudflare location. Review provider billing limits and the hosting account's limits before opening project-funded access. Cloudflare's limiter applies separately by location and cannot enforce a dollar budget.

## Start a private local copy

Install Node.js 22 or later and download or clone this repository. From its top-level folder run:

```sh
node server/local.mjs
```

Open **[the local Census Reader](http://127.0.0.1:8787/)**, choose a district and open **Investigate a boundary**. The browser session and local process must stay open during a run. Opening census scans, the prepared example or a previously saved result uses no AI credits.

**Personal API key.** Start the reader as above, choose the personal-key option and enter an OpenAI API key with image-capable Responses API access. The local service uses that key for requests submitted in personal mode. Request bodies and keys are never written to a server log or database by this service. The provider receives the selected original image URL or the selected boundary evidence. Requests set `store: false`. Provider data handling follows your account agreement.

**Project API key.** On the team computer, set `OPENAI_API_KEY` to the team's provider key and `PROJECT_ACCESS_TOKEN` to a separate access code chosen by your team. Restart the reader, choose project mode and enter only the team access code in the reader. Anyone who holds that access code and can reach the service can use the project account. Store the provider key in a local process environment or the team's secret manager. On Windows PowerShell, start a session from the repository and enter the two values at hidden prompts:

```powershell
$env:OPENAI_API_KEY = [Net.NetworkCredential]::new('', (Read-Host 'Project OpenAI API key' -AsSecureString)).Password
$env:PROJECT_ACCESS_TOKEN = [Net.NetworkCredential]::new('', (Read-Host 'Separate team access code' -AsSecureString)).Password
node server/local.mjs
```

Visitors can choose GPT-6.2 Astra, GPT-6.2 Sol, GPT-6.1 Terra or GPT-4.1 for each analysis action. The reader initially selects GPT-6.2 Astra. The personal or project API account must have access to the selected model. A successful response confirms the requested model. Earlier clients that omit the model use `OPENAI_MODEL`, which defaults to `gpt-4.1`. The service accepts the same four model IDs in either mode. The local project rate limit is 60 requests per minute.

To use an existing team server, run the same command on that machine. Connect using your team's normal SSH access and forward the service to your own loopback address:

```sh
ssh -N -L 127.0.0.1:8787:127.0.0.1:8787 username@team-server
```

Then open `http://127.0.0.1:8787/` on your own computer. Only the loopback interface is bound. Use of the reader on a team server also requires access to the server or an approved tunnel.

## What a request does

- `GET /health` reports which analysis modes are configured.
- `POST /analyze-page` reads one selected NARA population schedule. It returns the ED and sheet as printed when legible, transcribed addresses, their printed line numbers, reading uncertainty and page status. When the model can locate a written address on the original image, it also returns a rectangle as normalized x, y, width and height from the upper left. An empty rectangle leaves the citation at the page or line level.
- `POST /suggest` compares the linked historical description scans and schedule evidence for the selected EDs. An area must cite specific evidence for its ED. The reader can display the approximate extent of at least three distinct located addresses, an entire block that a project source documents, or a closed course named in an archival description and matched to modern streets. The service checks citations, ED membership and the order of the named streets. The map derives the coordinates from its own geographic data. A source can establish a frontage or a corner while leaving the interior division unresolved.

Each POST uses the credential for the chosen mode. Failed requests are returned to the reader without automatically trying another credential.

Run the service checks offline from the repository folder:

```sh
node --test server/worker.test.mjs
```
