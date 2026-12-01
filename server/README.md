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

The default model is `gpt-4.1`. Set `OPENAI_MODEL` before starting the server to select an account-enabled model that supports image input and structured JSON via the Responses API. An internet connection is required to retrieve scans and contact the model provider. Project mode allows up to 60 requests per minute per running local service; this is a rate limit, not a financial cap.

To use an existing team server, run the same command on that machine. Connect using your team's normal SSH access and forward the service to your own loopback address:

```sh
ssh -N -L 127.0.0.1:8787:127.0.0.1:8787 username@team-server
```

Then open `http://127.0.0.1:8787/` on your own computer. Only the loopback interface is bound. Use of the reader on a team server also requires access to the server or an approved tunnel.

## What a request does

- `GET /health` reports which analysis modes are configured.
- `POST /analyze-page` reads a single selected NARA population schedule. The result includes the sheet number, ED seen in the header when legible, handwritten address entries, printed line references, reading uncertainty and page status. Blank sheets, supplemental pages and illegible entries stay distinguishable. A failed request does not mark a page as read.
- `POST /suggest` reviews the evidence supplied for a disputed area. Each suggested course includes supporting evidence IDs. When a cited original description identifies a bounded street segment, the service checks that the street and both cross streets appear in that description. The reader can then look for a corresponding modern centerline. That line approximates the historical course. An uncertain segment can retain a written assessment and empty street fields. The model supplies no geographic coordinates.

Each POST uses the credential for the chosen mode. Failed requests are returned to the reader without automatically trying another credential.

Run the service checks offline from the repository folder:

```sh
node --test server/worker.test.mjs
```
