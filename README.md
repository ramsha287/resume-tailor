# Resume Tailor

A free, open-source Chrome extension that tailors your resume to a job posting. The resume only uses facts you entered: the AI rewords and reorders, and a guardrail removes anything it adds. You bring your own AI key, and Google Gemini and Groq have free tiers.

## Install (about 5 minutes)

You need [Git](https://git-scm.com) and [Node.js](https://nodejs.org) 20 or newer.

```sh
git clone https://github.com/ramsha287/resume-tailor.git
cd resume-tailor
npm install
npm run build:extension
```

Then load it in Chrome:

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `apps/extension/dist` folder.
3. Pin **Resume Tailor** from the puzzle-piece menu and open it.
4. Create an account, then click **AI:** in the header and add a key. A free Gemini key from [aistudio.google.com/apikey](https://aistudio.google.com/apikey) works well.

This build uses the public Resume Tailor server, so your account and resumes are stored there; see [PRIVACY.md](PRIVACY.md). The server runs on a free plan, so the first request after a quiet period can take about a minute while it wakes up. To keep everything on your own infrastructure instead, see [Run your own server](#run-your-own-server).

**Updating:** run `git pull`, then `npm install` and `npm run build:extension` again, and click the reload icon on the extension in `chrome://extensions`.

## How it works

1. **Profile.** Fill in your resume once in the extension: contact details, summary, grouped skills, experience, projects, and optionally education, certifications and publications. Your edits are kept locally as you type, so closing the popup loses nothing.
2. **Job.** Open a job posting and click **Capture this page**, or paste the description yourself. Nothing is read from a page until you click.
3. **Tailor.** The API pulls out the job's requirements, then an AI model rewrites your bullets, summary and skill order for that job.
4. **Check.** Each rewritten bullet is compared with the profile entry it came from. If it adds a tool, metric or claim that isn't there, it is replaced with your original bullet. Job requirements you don't have are listed, not invented.
5. **Review and download.** Edit any bullet, put back your original, and download the PDF. Your edits go through the same check, and the PDF is always built on the server from the checked content.

## Which AI does the work

Each user brings their own AI key, so whoever runs the API never pays for anyone's resumes. In the extension, click **AI:** in the header, pick a provider, paste a key and click **Test and save**.

| Provider | Cost to the user | Get a key |
|---|---|---|
| Google Gemini | Free tier (Google may use free-tier requests to improve its products) | [aistudio.google.com/apikey](https://aistudio.google.com/apikey) |
| Groq | Free tier with daily limits | [console.groq.com/keys](https://console.groq.com/keys) |
| OpenRouter | Free with models ending in `:free` | [openrouter.ai/keys](https://openrouter.ai/keys) |
| OpenAI | Paid, a few cents per resume | [platform.openai.com/api-keys](https://platform.openai.com/api-keys) |
| Anthropic (Claude) | Paid, a few cents per resume (separate from a Claude Pro subscription) | [console.anthropic.com/settings/keys](https://console.anthropic.com/settings/keys) |

The key is stored only in the user's browser (`chrome.storage.local`, removed on sign-out) and sent with each request in `X-LLM-*` headers. The API uses it for that request and never stores or logs it. Only these preset providers are accepted, so a request can't point the server at another address.

Without a key, the API uses its own model (`LLM_BASE_URL`, Ollama by default), which is handy for development. **For a public deployment set `REQUIRE_USER_KEY=true`**, so a request without a key is refused instead of running on your server.

## Run your own server

You need your own Supabase project, the API, and an extension built to use them. To put the API online, follow [DEPLOY.md](DEPLOY.md). To run everything on your computer, follow the steps below, then build the extension with `npm run build:extension:custom`. That build reads `apps/extension/.env` instead of the public server settings in `apps/extension/.env.hosted`.

Requirements: Node 20+, a [Supabase](https://supabase.com) project, and [Tectonic](https://tectonic-typesetting.github.io) for PDFs.

1. **Model (optional).** Skip this if you'll use a provider key. For a local model, run `ollama pull llama3.2`, then start Ollama with a bigger context window:

   ```sh
   OLLAMA_CONTEXT_LENGTH=8192 ollama serve
   ```

   On Windows PowerShell: `$env:OLLAMA_CONTEXT_LENGTH=8192; ollama serve`. With Ollama's default window (2–4k tokens), long profiles are cut off without any error.

2. **Database.** Link your Supabase project and run `npx supabase db push --remote` to apply `supabase/migrations/`.

3. **API.**

   ```sh
   cp apps/api/.env.example apps/api/.env   # add your Supabase URL and anon key
   npm install
   npm run dev:api
   ```

   Put `tectonic.exe` in the project root, add it to PATH, or set `TECTONIC_BIN`. The first PDF takes a few minutes while Tectonic downloads its LaTeX packages.

4. **Extension.**

   ```sh
   cp apps/extension/.env.example apps/extension/.env   # same Supabase values
   npm run build:extension:custom
   ```

   Open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and choose `apps/extension/dist`. Then copy the extension ID into `ALLOWED_ORIGINS=chrome-extension://<id>` in `apps/api/.env` and restart the API.

## Profile JSON

**Export JSON** and **Import JSON** in the extension move your profile between machines. The format:

```json
{
  "version": 2,
  "profile": {
    "fullName": "Jordan Sample",
    "email": "jordan.sample@example.com",
    "phone": "555-010-0199",
    "location": "Austin, TX",
    "summary": "Backend engineer who builds Python APIs.",
    "links": { "github": "https://github.com/jordan-sample" },
    "skills": ["Python", "FastAPI", "AWS"],
    "skillGroups": [
      { "label": "Languages", "skills": ["Python"] },
      { "label": "Backend & Cloud", "skills": ["FastAPI", "AWS"] }
    ],
    "experiences": [
      { "id": "exp-1", "title": "Software Engineer", "company": "Example Corp", "dates": "Jan 2024 - Present",
        "bullets": ["Built REST APIs with FastAPI for internal reporting tools."] }
    ],
    "projects": [
      { "id": "proj-1", "name": "Document Search", "technologies": ["Python", "FAISS"],
        "bullets": ["Indexed documents with FAISS for semantic search."], "url": "https://example.com" }
    ],
    "education": [{ "institution": "State University", "degree": "B.S. Computer Science", "dates": "2019 - 2023", "detail": "GPA: 3.7" }],
    "certifications": [{ "name": "AWS Certified Developer", "issuer": "Amazon", "link": "https://example.com/badge" }],
    "publications": [{ "title": "Faster Document Retrieval", "year": "2024", "venue": "Example Workshop", "link": "https://example.com/paper" }]
  }
}
```

Version 1 files, which stored education, certifications and publications as `"a | b | c"` strings, still import. They are converted automatically.

## Development

- `npm test`: guardrail, LaTeX and profile tests.
- `npm run build`: typechecks the API and builds the extension.
- `cd apps/api && npm run smoke`: runs job analysis, tailoring, the guardrails and PDF output against the server model, without Supabase. To test a provider key instead: `SMOKE_PROVIDER=gemini SMOKE_KEY=... npm run smoke` (optionally `SMOKE_MODEL=...`). Add `DEBUG_LLM=1` to see the raw model output.
- `cd apps/api && npx tsx check.ts [resume.txt]`: runs the plain-text resume parser (for the planned PDF/DOCX import) on `samples/sample-resume.txt` or your own file.

### Layout

| Path | What it does |
| --- | --- |
| `apps/api/src/ai.ts` | Prompts for job analysis and tailoring |
| `apps/api/src/llm.ts` | AI providers: the user's own key, or the server model |
| `apps/api/src/guardrails.ts` | Truthfulness check, alignment and missing-requirement detection |
| `apps/api/src/latex.ts` | Resume template; escapes every value |
| `apps/api/src/render.ts` | Tectonic compilation (`--untrusted`) and cleanup |
| `apps/api/src/profile.ts` | Profile schemas and upgrades from older formats |
| `apps/api/src/parser.ts` | Plain-text resume parser (not yet used by the extension) |
| `apps/extension/src/popup.tsx` | The extension UI |

## Contributing

Issues and pull requests are welcome. Run `npm test` before you open a pull request, and never commit a `.env` file or a real person's resume.

## License

[MIT](LICENSE)
