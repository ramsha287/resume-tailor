import express from "express";
import { z } from "zod";
import { requireUser, userClient } from "./auth.js";
import { analyzeJob, parseProfile, tailor } from "./ai.js";
import { resumeLatex, TEMPLATE_KEY } from "./latex.js";
import { verifyResume } from "./guardrails.js";
import { compileLatex, removeRender, sweepOldRenders } from "./render.js";
import { checkLlm, LlmError, llmFromHeaders, PROVIDERS, serverUsesLocalModel } from "./llm.js";
import {
  assertTailorable,
  jobSchema,
  normalizeProfile,
  profileSchema,
  provenanceSchema,
  sectionsSchema,
} from "./profile.js";
import type { Profile } from "./types.js";

const app = express();
app.use(express.json({ limit: "2mb" }));

/*
 * CORS: only the extension may call the API from a browser.
 * Set ALLOWED_ORIGINS to a comma-separated list, for example
 * chrome-extension://abcdefghijklmnopabcdefghijklmnop
 * When it is unset, any chrome-extension:// origin is accepted (local development).
 */
const allowedOrigins = (process.env.ALLOWED_ORIGINS || "")
  .split(",")
  .map(origin => origin.trim())
  .filter(Boolean);

const originAllowed = (origin: string) =>
  allowedOrigins.length > 0 ? allowedOrigins.includes(origin) : origin.startsWith("chrome-extension://");

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    if (!originAllowed(origin)) return res.status(403).json({ error: `Origin not allowed: ${origin}` });
    res.header("Access-Control-Allow-Origin", origin);
    res.header("Vary", "Origin");
    res.header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-LLM-Provider, X-LLM-Key, X-LLM-Model");
    res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,OPTIONS");
  }
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

const fail = (e: unknown) => {
  if (e instanceof z.ZodError) {
    return e.issues
      .map(issue => `${issue.path.length ? issue.path.join(".") : "request"}: ${issue.message}`)
      .join("; ");
  }
  if (e instanceof Error) return e.message;
  if (e && typeof e === "object" && "message" in e) return String((e as { message: unknown }).message);
  return "Request failed.";
};

/* Provider errors carry their own status and a code the extension acts on. */
function sendError(res: express.Response, e: unknown) {
  if (res.headersSent) return;
  if (e instanceof LlmError) return res.status(e.status).json({ error: e.message, code: e.code });
  res.status(400).json({ error: fail(e) });
}

const llmOf = (req: express.Request) => llmFromHeaders(name => req.header(name));

const bearer = (req: express.Request) => {
  const header = req.header("authorization");
  if (!header) throw new Error("Missing authorization token.");
  return header.replace(/^Bearer\s+/i, "");
};

type Db = ReturnType<typeof userClient>;

async function saveProfile(db: Db, profile: Profile) {
  const { error } = await db.from("profiles").upsert({
    id: profile.id,
    content: profile,
    updated_at: new Date().toISOString(),
  }, { onConflict: "id" });
  if (error) throw error;
}

async function loadProfile(db: Db, id: string, email: string): Promise<Profile | undefined> {
  const { data, error } = await db.from("profiles").select("content").eq("id", id).maybeSingle();
  if (error) throw error;
  // normalizeProfile also upgrades profiles saved in older formats.
  return data ? profileSchema.parse(normalizeProfile(data.content, id, email)) : undefined;
}

app.get("/health", (_req, res) => res.json({ ok: true }));

/* What the Settings screen offers: the providers, and whether a key is optional here. */
app.get("/llm/providers", (_req, res) => {
  res.json({
    serverModel: serverUsesLocalModel(),
    providers: Object.entries(PROVIDERS).map(([id, p]) => ({ id, label: p.label, defaultModel: p.defaultModel })),
  });
});

/* Settings → Test key: one tiny request with the user's key, plus the models it can use. */
app.post("/llm/test", requireUser, async (req, res) => {
  try {
    res.json(await checkLlm(llmOf(req)));
  } catch (e) {
    sendError(res, e);
  }
});

/* Resume ids are UUIDs; anything else is a 404, not a database error. */
app.param("id", (_req, res, next, id) => {
  if (!z.string().uuid().safeParse(id).success) return res.status(404).json({ error: "Resume not found." });
  next();
});

app.get("/profiles/me", requireUser, async (req, res) => {
  try {
    const profile = await loadProfile(userClient(bearer(req)), req.userId!, req.userEmail || "");
    if (!profile) return res.status(404).json({ error: "No saved profile." });
    res.json(profile);
  } catch (e) {
    res.status(400).json({ error: fail(e) });
  }
});

app.put("/profiles/me", requireUser, async (req, res) => {
  try {
    const profile = profileSchema.parse(normalizeProfile(req.body, req.userId!, req.userEmail || ""));
    await saveProfile(userClient(bearer(req)), profile);
    res.status(204).end();
  } catch (e) {
    res.status(400).json({ error: fail(e) });
  }
});

/* Phase 2 import: plain resume text → profile for the candidate to review. */
app.post("/profiles/parse", requireUser, async (req, res) => {
  try {
    const { text } = z.object({ text: z.string().min(30).max(100000) }).parse(req.body);
    const parsed = await parseProfile(text);
    res.json(profileSchema.parse(normalizeProfile(parsed, req.userId!, req.userEmail || "")));
  } catch (e) {
    res.status(400).json({ error: fail(e) });
  }
});

app.post("/jobs/extract", requireUser, async (req, res) => {
  try {
    const { description, sourceUrl } = z.object({
      description: z.string().min(20).max(100000),
      sourceUrl: z.string().url().optional().or(z.literal("")),
    }).parse(req.body);

    const analysis = await analyzeJob(description, llmOf(req));
    const { data, error } = await userClient(bearer(req)).from("job_captures").insert({
      user_id: req.userId,
      raw_description: description,
      source_url: sourceUrl || null,
      analysis,
    }).select("id").single();
    if (error) throw error;

    res.json({ id: data.id, ...analysis });
  } catch (e) {
    sendError(res, e);
  }
});

app.post("/resumes/generate", requireUser, async (req, res) => {
  try {
    const body = z.object({ profile: z.unknown(), jobId: z.string().uuid() }).parse(req.body);
    const llm = llmOf(req);
    const profile = profileSchema.parse(normalizeProfile(body.profile, req.userId!, req.userEmail || ""));
    assertTailorable(profile);

    const db = userClient(bearer(req));

    // Use the stored analysis, not a copy sent by the client.
    const { data: capture, error: jobError } = await db
      .from("job_captures")
      .select("id, analysis")
      .eq("id", body.jobId)
      .eq("user_id", req.userId!)
      .maybeSingle();
    if (jobError) throw jobError;
    if (!capture) return res.status(404).json({ error: "Job capture was not found for this user." });
    const job = jobSchema.parse({ id: capture.id, ...(capture.analysis as object) });

    const sections = sectionsSchema.parse(await tailor(profile, job, llm));
    const provenance = provenanceSchema.parse(verifyResume(profile, sections));
    const latex = resumeLatex(profile, sections);

    // The resumes.profile_id foreign key requires the profile row to exist first.
    await saveProfile(db, profile);

    const { data: resume, error: resumeError } = await db.from("resumes").insert({
      user_id: req.userId,
      profile_id: profile.id,
      job_id: job.id,
      template_key: TEMPLATE_KEY,
    }).select("id").single();
    if (resumeError) throw resumeError;

    const { data: version, error: versionError } = await db.from("resume_versions").insert({
      resume_id: resume.id,
      user_id: req.userId,
      sections,
      latex,
      provenance,
    }).select("id").single();
    if (versionError) throw versionError;

    res.json({ id: resume.id, versionId: version.id, job, sections, provenance });
  } catch (e) {
    sendError(res, e);
  }
});

/* Save the candidate's edits as a new version. Edits are verified like model output. */
app.patch("/resumes/:id", requireUser, async (req, res) => {
  try {
    const body = z.object({ sections: sectionsSchema }).parse(req.body);
    const db = userClient(bearer(req));

    const { data: resume, error: resumeError } = await db
      .from("resumes")
      .select("id, profile_id")
      .eq("id", req.params.id)
      .eq("user_id", req.userId!)
      .maybeSingle();
    if (resumeError) throw resumeError;
    if (!resume) return res.status(404).json({ error: "Resume not found." });

    const profile = await loadProfile(db, resume.profile_id, req.userEmail || "");
    if (!profile) return res.status(409).json({ error: "The resume profile no longer exists." });

    const provenance = provenanceSchema.parse(verifyResume(profile, body.sections));
    const latex = resumeLatex(profile, body.sections);

    const { data, error } = await db.from("resume_versions").insert({
      resume_id: resume.id,
      user_id: req.userId,
      sections: body.sections,
      latex,
      provenance,
    }).select("id").single();
    if (error) throw error;

    res.json({ versionId: data.id, sections: body.sections, provenance });
  } catch (e) {
    res.status(400).json({ error: fail(e) });
  }
});

/*
 * Render a saved version to PDF. The LaTeX always comes from the database,
 * where only resumeLatex() writes it, never from the request.
 */
app.post("/resumes/:id/render", requireUser, async (req, res) => {
  try {
    const { versionId } = z.object({ versionId: z.string().uuid().optional() }).parse(req.body ?? {});
    let query = userClient(bearer(req))
      .from("resume_versions")
      .select("id, latex")
      .eq("resume_id", req.params.id)
      .eq("user_id", req.userId!);
    if (versionId) query = query.eq("id", versionId);

    const { data: version, error } = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw error;
    if (!version) return res.status(404).json({ error: "Resume version not found." });

    const { pdfPath, dir } = await compileLatex(version.latex);
    res.download(pdfPath, "tailored-resume.pdf", () => void removeRender(dir));
  } catch (e) {
    if (!res.headersSent) res.status(400).json({ error: fail(e) });
  }
});

void sweepOldRenders();
setInterval(() => void sweepOldRenders(), 60 * 60 * 1000).unref();

app.listen(Number(process.env.PORT || 8787), () => console.log("Resume Tailor API listening"));
