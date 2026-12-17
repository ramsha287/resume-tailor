# Running your own Resume Tailor server

Most people don't need this: `npm run build:extension` uses the public server (see the README). Follow this guide to host your own copy, for example for privacy, or to run it for a group. Users then build the extension against your server, or install it from the Chrome Web Store if you publish it there (step 4, optional).

| Part | Where it runs | Cost |
|---|---|---|
| Database and sign-in | Supabase | Free tier |
| API and PDF builder | Any Docker host. This guide uses Render. | Free (sleeps when idle), or about $7/month always on |
| Extension | Users build it themselves, or the Chrome Web Store | $0, or $5 once for a Store developer account |
| AI | Each user's own key | $0 to you |

Follow the steps in order. Steps 4 and 5 apply only if you publish to the Chrome Web Store.

## 1. Supabase (database and sign-in)

1. Create a project at [supabase.com](https://supabase.com).
2. Apply the database tables from the project folder:

   ```sh
   npx supabase login
   npx supabase link --project-ref <your-project-ref>   # the ref is in the project URL
   npx supabase db push --remote   # without --remote, newer CLIs target a local database
   ```

3. Under **Authentication → Sign In / Providers → Email**, decide whether new accounts must confirm their email. If you require it, set **Authentication → URL Configuration → Site URL** to a page you own, because the confirmation link sends people there.
4. From **Project Settings → API**, copy the **Project URL** and the **anon public key**. Both are safe to put in the extension. Row-level security keeps each user's data private.

On the free plan, Supabase pauses a project after a week with no activity. Upgrade, or keep it in use, once you have real clients.

## 2. API (Render)

The repository has a `Dockerfile` that installs Node and Tectonic and downloads the LaTeX packages while the image is built, so the first PDF is fast.

1. Put the project on GitHub. A private repository is fine. `.gitignore` already keeps out `.env`, `ref.txt` and `tectonic.exe`; check that none of them were uploaded.
2. On [render.com](https://render.com), choose **New → Web Service**, select the repository, and choose **Docker** as the runtime.
3. Add these environment variables:

   | Name | Value |
   |---|---|
   | `SUPABASE_URL` | the Project URL from step 1 |
   | `SUPABASE_ANON_KEY` | the anon public key from step 1 |
   | `ALLOWED_ORIGINS` | leave empty for now; set it in step 5 |

   The image already sets `REQUIRE_USER_KEY=true`, so requests without a client's own AI key are refused.
4. Set **Health Check Path** to `/health` and deploy. The first build takes about 5–10 minutes.
5. Open `https://<your-service>.onrender.com/health`. It should show `{"ok":true}`.

On the free plan, the service sleeps after 15 minutes without requests, and the next request waits about a minute while it wakes up. The Starter plan stays awake.

**Other hosts.** Any host that runs a Docker image works, such as Railway, Fly.io or a VPS:

```sh
docker build -t resume-tailor-api .
docker run -p 8787:8787 -e SUPABASE_URL=... -e SUPABASE_ANON_KEY=... -e ALLOWED_ORIGINS=... resume-tailor-api
```

Serve it over HTTPS.

## 3. Build the extension for production

1. In `apps/extension/.env`:

   ```
   VITE_API_URL=https://<your-service>.onrender.com
   VITE_SUPABASE_URL=<Project URL>
   VITE_SUPABASE_ANON_KEY=<anon public key>
   ```

2. Build it and zip the `dist` folder:

   ```sh
   npm run build:extension:custom
   ```

   On Windows PowerShell:

   ```powershell
   Compress-Archive -Path apps/extension/dist/* -DestinationPath resume-tailor.zip -Force
   ```

3. Load `apps/extension/dist` unpacked in Chrome once and run through the whole flow against the live API before you submit it.

## 4. Chrome Web Store (optional)

Skip this if your users build the extension themselves (`npm run build:extension:custom` with your values in `apps/extension/.env`).


1. Register at the [Chrome Web Store developer dashboard](https://chrome.google.com/webstore/devconsole). There's a one-time $5 fee.
2. Click **New item** and upload `resume-tailor.zip`. **The item ID shown now is your extension ID**; you need it in step 5.
3. **Store listing:** a description, the 128px icon (`apps/extension/public/icons/icon-128.png`), and at least one 1280×800 screenshot of the popup.
4. **Privacy tab:**
   - **Single purpose:** "Tailors the user's resume to a job posting and downloads it as a PDF."
   - **Permission justifications:**
     - `activeTab`: "Reads the job posting on the current tab, only when the user clicks Capture."
     - `scripting`: "Runs a one-time function on that tab to extract the job text."
     - `storage`: "Keeps the user's sign-in, unsaved profile draft, and AI provider settings."
     - `downloads`: "Saves the generated resume PDF."
     - **Remote code:** No.
   - **Data use:** tick *personally identifiable information* (name, email, resume details) and *website content* (the captured job text). Then certify that you don't sell the data or use it for anything unrelated to the extension.
   - **Privacy policy URL:** fill in the placeholders in `PRIVACY.md` and publish it somewhere public, such as a GitHub Pages site or a public gist. Paste that link here.
5. Submit for review. It usually takes a few days.

## 5. Allow the extension to call your API

Only do this if you publish to the Chrome Web Store. If users build the extension themselves, every copy gets a different ID, so leave `ALLOWED_ORIGINS` empty. Any Chrome extension may then call the API, which is safe because every request still needs a signed-in user.

Back in Render, set:

```
ALLOWED_ORIGINS=chrome-extension://<item ID from step 4>
```

To keep testing your unpacked copy, add its ID as well, separated by a comma. Its ID is on `chrome://extensions`. Save the change; Render then redeploys.

## 6. Final check

Install the extension from the store, then:
1. Create an account.
2. Add a free Gemini key under **AI:**.
3. Fill in your profile.
4. Capture a job posting.
5. Generate the resume and download the PDF.

## Releasing updates

- **API:** push to GitHub and Render redeploys.
- **Extension:** raise `version` in `apps/extension/public/manifest.json`, rebuild, zip, and upload the new zip as a new version in the developer dashboard. Each version is reviewed again.
- **Database changes:** add a new file to `supabase/migrations/` and run `npx supabase db push --remote`.
