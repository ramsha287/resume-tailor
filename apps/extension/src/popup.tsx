import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { createClient } from "@supabase/supabase-js";
import "./style.css";

/* -------------------------------------------------------------------------- */
/*                                  CONFIG                                    */
/* -------------------------------------------------------------------------- */

const API = import.meta.env.VITE_API_URL || "http://localhost:8787";
const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = supabaseUrl && supabaseKey ? createClient(supabaseUrl, supabaseKey) : null;

const DRAFT_KEY = "draft";
const LLM_KEY = "llm";

/* -------------------------------------------------------------------------- */
/*                                   TYPES                                    */
/* -------------------------------------------------------------------------- */

type Experience = { id: string; company: string; title: string; dates: string; bullets: string[] };
type Project = { id: string; name: string; technologies: string[]; bullets: string[]; url?: string };
type Education = { institution: string; degree: string; dates: string; detail?: string };
type Certification = { name: string; issuer?: string; credential?: string; link?: string };
type Publication = { title: string; year?: string; venue?: string; link?: string };

type Sections = {
  summary: string;
  skills: string[];
  experiences: Experience[];
  projects: Project[];
  education: Education[];
  certifications: Certification[];
  publications: Publication[];
  missingRequirements: string[];
};

type Job = {
  id: string;
  title: string;
  company?: string;
  requiredSkills: string[];
  preferredSkills: string[];
};

type Result = { id: string; versionId: string; sections: Sections };

type Captured = { title: string; url: string; description: string };

/* Form entries carry a local id so React keys stay stable while editing. */
type WithId<T> = T & { id: string };
type SkillGroupForm = { id: string; label: string; skills: string[] };

type ProfileForm = {
  fullName: string;
  email: string;
  phone: string;
  location: string;
  summary: string;
  links: { linkedin: string; github: string; portfolio: string; leetcode: string };
  skillGroups: SkillGroupForm[];
  experiences: Experience[];
  projects: Project[];
  education: WithId<Required<Education>>[];
  certifications: WithId<Required<Certification>>[];
  publications: WithId<Required<Publication>>[];
};

type Stage = "profile" | "capture" | "job" | "review";

type Draft = {
  stage: Stage;
  form: ProfileForm;
  dirty: boolean;
  capture?: Captured;
  job?: Job;
  result?: Result;
  edited?: Sections;
};

type Notice = { kind: "error" | "success" | "info"; text: string };

/* The user's own AI provider. Stored only in this browser; sent to the API with each request. */
type LlmSettings = { provider: string; apiKey: string; model: string };
type ProviderInfo = { id: string; label: string; defaultModel: string };
type ProviderList = { serverModel: boolean; providers: ProviderInfo[] };

const PROVIDER_HELP: Record<string, { keyUrl: string; note: string }> = {
  gemini: {
    keyUrl: "https://aistudio.google.com/apikey",
    note: "Free tier available: sign in with a Google account and create a key. On the free tier Google may use your requests to improve its products.",
  },
  groq: {
    keyUrl: "https://console.groq.com/keys",
    note: "Free tier with daily limits. Fast.",
  },
  openrouter: {
    keyUrl: "https://openrouter.ai/keys",
    note: "Choose a model ending in \":free\" to pay nothing. Free models have daily limits, and some providers may log requests.",
  },
  openai: {
    keyUrl: "https://platform.openai.com/api-keys",
    note: "Paid per use, usually a few cents per resume. Add billing in your OpenAI account.",
  },
  anthropic: {
    keyUrl: "https://console.anthropic.com/settings/keys",
    note: "Paid per use, a few cents per resume; Claude Haiku and Sonnet models cost less than Opus. This is separate from a Claude Pro subscription.",
  },
};

/* Error codes from the API that mean "fix your AI settings". */
const SETTINGS_ERRORS = new Set(["LLM_KEY_REQUIRED", "LLM_KEY_INVALID", "LLM_MODEL", "LLM_BAD_CONFIG"]);

/* -------------------------------------------------------------------------- */
/*                                   AUTH                                     */
/* -------------------------------------------------------------------------- */

function jwtExpiry(accessToken: string): number {
  try {
    const payload = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    return (JSON.parse(atob(payload.padEnd(payload.length + ((4 - (payload.length % 4)) % 4), "="))).exp || 0) * 1000;
  } catch {
    return 0;
  }
}

async function storeSession(session: { access_token: string; refresh_token: string; user?: { email?: string } }) {
  await chrome.storage.local.set({
    accessToken: session.access_token,
    refreshToken: session.refresh_token,
    email: session.user?.email || "",
  });
}

/** A valid access token, refreshed when it is about to expire. */
async function token(forceRefresh = false): Promise<string | undefined> {
  const stored = await chrome.storage.local.get(["accessToken", "refreshToken"]);
  const accessToken = stored.accessToken as string | undefined;
  const refreshToken = stored.refreshToken as string | undefined;
  if (!accessToken) return undefined;
  if (!forceRefresh && jwtExpiry(accessToken) > Date.now() + 60_000) return accessToken;
  if (!refreshToken || !supabase) return undefined;

  const { data, error } = await supabase.auth.refreshSession({ refresh_token: refreshToken });
  if (error || !data.session) {
    await chrome.storage.local.remove(["accessToken", "refreshToken"]);
    return undefined;
  }
  await storeSession(data.session);
  return data.session.access_token;
}

class SessionExpired extends Error {
  constructor() {
    super("Your session has expired. Please sign in again.");
  }
}

class ApiError extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function loadLlm(): Promise<LlmSettings | undefined> {
  const stored = await chrome.storage.local.get(LLM_KEY);
  const value = stored[LLM_KEY] as LlmSettings | undefined;
  return value?.provider ? value : undefined;
}

function llmHeaders(llm?: LlmSettings): Record<string, string> {
  if (!llm || llm.provider === "server") return {};
  return { "X-LLM-Provider": llm.provider, "X-LLM-Key": llm.apiKey, "X-LLM-Model": llm.model };
}

/** Call the API with the session token, retrying once after a refresh. */
async function request(
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  body?: unknown,
  llmOverride?: LlmSettings,
): Promise<Response> {
  let accessToken = await token();
  if (!accessToken) throw new SessionExpired();
  const aiHeaders = llmHeaders(llmOverride || (await loadLlm()));

  for (let attempt = 0; ; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          ...aiHeaders,
          ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new Error(`Cannot reach the API at ${API}. Start it with "npm run dev:api" and try again.`);
    }

    if (res.status !== 401) {
      if (res.ok) return res;
      const text = await res.text();
      let message = `Request failed (${res.status}).`;
      let code: string | undefined;
      try {
        const parsed = JSON.parse(text);
        message = parsed.error || message;
        code = parsed.code;
      } catch {
        if (text.trim()) message = text.trim();
      }
      throw new ApiError(message, code);
    }

    if (attempt === 1) throw new SessionExpired();
    accessToken = await token(true);
    if (!accessToken) throw new SessionExpired();
  }
}

async function api<T = any>(
  method: "GET" | "POST" | "PUT" | "PATCH",
  path: string,
  body?: unknown,
  llmOverride?: LlmSettings,
): Promise<T> {
  const text = await (await request(method, path, body, llmOverride)).text();
  return (text ? JSON.parse(text) : undefined) as T;
}

/* -------------------------------------------------------------------------- */
/*                               PAGE CAPTURE                                 */
/* -------------------------------------------------------------------------- */

/* Runs inside the job page, only when the user clicks Capture. Must be self-contained. */
function extractJobFromPage() {
  const visibleText = (root: Element) =>
    (root as HTMLElement).innerText.replace(/\n{3,}/g, "\n\n").replace(/[ \t]{2,}/g, " ").trim();
  const selectors = [
    "[class*=job-description i]", "[id*=job-description i]", "[class*=jobdescription i]",
    "[data-testid*=description i]", "[class*=description i]", "main", "article",
  ];
  const candidates = selectors
    .flatMap(selector => [...document.querySelectorAll(selector)])
    .map(visibleText)
    .filter(text => text.length > 300);
  return {
    title: document.title,
    url: location.href,
    description: candidates.sort((a, b) => b.length - a.length)[0] || visibleText(document.body),
  };
}

async function captureActiveTab(): Promise<Captured> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error("No active tab to capture.");
  if (!tab.url || /^(chrome|edge|about|chrome-extension):/i.test(tab.url) || tab.url.startsWith("https://chromewebstore.google.com")) {
    throw new Error("Chrome does not allow reading this page. Open the job posting in a normal tab, or paste the description instead.");
  }
  const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: extractJobFromPage });
  const data = result?.result as Captured | undefined;
  if (!data?.description || data.description.length < 30) {
    throw new Error("Could not find a job description on this page. Paste it instead.");
  }
  return data;
}

/* -------------------------------------------------------------------------- */
/*                              FORM <-> PROFILE                              */
/* -------------------------------------------------------------------------- */

const uid = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;

const DEFAULT_SKILL_GROUPS = ["Languages", "Frameworks & Libraries", "Databases", "Cloud & Tools"];

/* Only used to group skills from profiles saved before groups existed. */
const LEGACY_GROUP_HINTS: Array<[string, string[]]> = [
  ["Languages", ["python", "c++", "c#", "java", "javascript", "typescript", "go", "rust", "sql", "kotlin", "swift"]],
  ["Frameworks & Libraries", ["fastapi", "django", "flask", "node", "express", "react", "next", "tensorflow", "keras", "pytorch", "scikit", "pandas", "numpy", "tailwind"]],
  ["Databases", ["mysql", "mongodb", "postgres", "redis", "faiss", "sqlite", "dynamo"]],
  ["Cloud & Tools", ["aws", "docker", "kubernetes", "linux", "git", "ec2", "s3", "azure", "gcp", "nginx", "ci/cd"]],
];

function emptyForm(): ProfileForm {
  return {
    fullName: "",
    email: "",
    phone: "",
    location: "",
    summary: "",
    links: { linkedin: "", github: "", portfolio: "", leetcode: "" },
    skillGroups: DEFAULT_SKILL_GROUPS.map(label => ({ id: uid("group"), label, skills: [] })),
    experiences: [],
    projects: [],
    education: [],
    certifications: [],
    publications: [],
  };
}

const trimmed = (value: string | undefined) => value?.trim() || undefined;
const cleanList = (values: string[]) => values.map(value => value.trim()).filter(Boolean);

function formToProfile(form: ProfileForm) {
  const skillGroups = form.skillGroups
    .map(group => ({ label: group.label.trim(), skills: cleanList(group.skills) }))
    .filter(group => group.label && group.skills.length);

  return {
    fullName: form.fullName.trim(),
    email: form.email.trim(),
    phone: trimmed(form.phone),
    location: trimmed(form.location),
    summary: trimmed(form.summary),
    links: Object.fromEntries(Object.entries(form.links).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)),
    skills: [...new Set(skillGroups.flatMap(group => group.skills))],
    skillGroups,
    experiences: form.experiences.map(e => ({
      id: e.id, title: e.title.trim(), company: e.company.trim(), dates: e.dates.trim(), bullets: cleanList(e.bullets),
    })),
    projects: form.projects.map(p => ({
      id: p.id, name: p.name.trim(), technologies: cleanList(p.technologies), bullets: cleanList(p.bullets), url: trimmed(p.url),
    })),
    education: form.education.map(e => ({
      institution: e.institution.trim(), degree: e.degree.trim(), dates: e.dates.trim(), detail: trimmed(e.detail),
    })),
    certifications: form.certifications.map(c => ({
      name: c.name.trim(), issuer: trimmed(c.issuer), credential: trimmed(c.credential), link: trimmed(c.link),
    })),
    publications: form.publications.map(p => ({
      title: p.title.trim(), year: trimmed(p.year), venue: trimmed(p.venue), link: trimmed(p.link),
    })),
  };
}

const pipe = (value: unknown) => (typeof value === "string" ? value.split("|").map(part => part.trim()) : null);
const str = (value: unknown) => (typeof value === "string" ? value : "");
const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);

/** Accepts the current profile shape and the older pipe-string shape. */
function profileToForm(raw: any): ProfileForm {
  const form = emptyForm();
  form.fullName = str(raw?.fullName);
  form.email = str(raw?.email);
  form.phone = str(raw?.phone);
  form.location = str(raw?.location);
  form.summary = str(raw?.summary);
  for (const key of Object.keys(form.links) as Array<keyof ProfileForm["links"]>) form.links[key] = str(raw?.links?.[key]);

  const groups = list(raw?.skillGroups).filter(group => group?.label && Array.isArray(group.skills));
  if (groups.length) {
    form.skillGroups = groups.map(group => ({ id: uid("group"), label: String(group.label), skills: list(group.skills).map(String) }));
  } else {
    for (const skill of list(raw?.skills).filter((s): s is string => typeof s === "string" && Boolean(s.trim()))) {
      const lower = skill.toLowerCase();
      const label = LEGACY_GROUP_HINTS.find(([, hints]) => hints.some(hint => lower === hint || lower.includes(hint)))?.[0] || "Other";
      let group = form.skillGroups.find(g => g.label === label);
      if (!group) form.skillGroups.push((group = { id: uid("group"), label, skills: [] }));
      group.skills.push(skill);
    }
  }

  form.experiences = list(raw?.experiences).map((e, i) => ({
    id: str(e?.id) || uid(`exp${i}`), title: str(e?.title), company: str(e?.company), dates: str(e?.dates), bullets: list(e?.bullets).map(String),
  }));
  form.projects = list(raw?.projects).map((p, i) => ({
    id: str(p?.id) || uid(`project${i}`), name: str(p?.name), technologies: list(p?.technologies).map(String), bullets: list(p?.bullets).map(String), url: str(p?.url),
  }));
  form.education = list(raw?.education).map(e => {
    const parts = pipe(e);
    return parts
      ? { id: uid("edu"), institution: parts[0] || "", dates: parts[1] || "", degree: parts[2] || "", detail: parts.slice(3).join(" | ") }
      : { id: uid("edu"), institution: str(e?.institution), degree: str(e?.degree), dates: str(e?.dates), detail: str(e?.detail) };
  });
  form.certifications = list(raw?.certifications).map(c => {
    const parts = pipe(c);
    return parts
      ? { id: uid("cert"), name: parts[0] || "", issuer: parts[1] || "", credential: parts[2] || "", link: parts.slice(3).join(" ") }
      : { id: uid("cert"), name: str(c?.name), issuer: str(c?.issuer), credential: str(c?.credential), link: str(c?.link) };
  });
  form.publications = list(raw?.publications).map(p => {
    const parts = pipe(p);
    if (!parts) return { id: uid("pub"), title: str(p?.title), year: str(p?.year), venue: str(p?.venue), link: str(p?.link) };
    const year = parts[0].match(/\b(?:19|20)\d{2}\b/)?.[0] || "";
    return { id: uid("pub"), title: parts[0].replace(year, "").trim(), year, venue: parts[1] || "", link: parts.slice(2).join(" ") };
  });
  return form;
}

function validate(form: ProfileForm): string {
  if (!form.fullName.trim()) return "Add your full name.";
  if (!/^\S+@\S+\.\S+$/.test(form.email.trim())) return "Add a valid email address.";
  if (!form.experiences.length && !form.projects.length) return "Add at least one experience or project.";

  for (const [i, e] of form.experiences.entries()) {
    if (!e.title.trim() || !e.company.trim() || !e.dates.trim()) return `Experience ${i + 1}: add the job title, company and dates.`;
    if (!e.bullets.some(b => b.trim())) return `Experience ${i + 1}: add at least one bullet.`;
  }
  for (const [i, p] of form.projects.entries()) {
    if (!p.name.trim()) return `Project ${i + 1}: add a name.`;
    if (!p.bullets.some(b => b.trim())) return `Project ${i + 1}: add at least one bullet.`;
  }
  for (const [i, e] of form.education.entries()) {
    if (!e.institution.trim() && !e.degree.trim()) return `Education ${i + 1}: add the institution or degree, or remove the entry.`;
  }
  for (const [i, c] of form.certifications.entries()) {
    if (!c.name.trim()) return `Certification ${i + 1}: add a name, or remove the entry.`;
  }
  for (const [i, p] of form.publications.entries()) {
    if (!p.title.trim()) return `Publication ${i + 1}: add a title, or remove the entry.`;
  }
  return "";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  chrome.downloads.download({ url, filename, saveAs: true, conflictAction: "uniquify" }).finally(() =>
    window.setTimeout(() => URL.revokeObjectURL(url), 10_000),
  );
}

/* -------------------------------------------------------------------------- */
/*                              SMALL COMPONENTS                              */
/* -------------------------------------------------------------------------- */

function Field(props: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  type?: string;
  optional?: boolean;
}) {
  return (
    <label className="field">
      <span>
        {props.label}
        {props.optional && <em> (optional)</em>}
      </span>
      {props.multiline ? (
        <textarea value={props.value} placeholder={props.placeholder} onChange={e => props.onChange(e.target.value)} />
      ) : (
        <input type={props.type || "text"} value={props.value} placeholder={props.placeholder} onChange={e => props.onChange(e.target.value)} />
      )}
    </label>
  );
}

function TagEditor(props: { values: string[]; placeholder: string; onChange: (values: string[]) => void }) {
  const [draft, setDraft] = useState("");

  // Typing "Python, Go, SQL" and pressing Enter adds three tags.
  const add = () => {
    const additions = draft.split(",").map(v => v.trim()).filter(Boolean)
      .filter(v => !props.values.some(existing => existing.toLowerCase() === v.toLowerCase()));
    if (additions.length) props.onChange([...props.values, ...additions]);
    setDraft("");
  };

  return (
    <div className="tag-editor">
      {props.values.length > 0 && (
        <div className="tags">
          {props.values.map((value, index) => (
            <span className="tag" key={`${value}-${index}`}>
              {value}
              <button type="button" className="tag-remove" aria-label={`Remove ${value}`} onClick={() => props.onChange(props.values.filter((_, i) => i !== index))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="tag-add">
        <input
          value={draft}
          placeholder={props.placeholder}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === "Enter" || e.key === ",") {
              e.preventDefault();
              add();
            }
          }}
          onBlur={add}
        />
      </div>
    </div>
  );
}

function BulletEditor(props: { bullets: string[]; onChange: (bullets: string[]) => void; placeholder?: string }) {
  const set = (index: number, value: string) => props.onChange(props.bullets.map((b, i) => (i === index ? value : b)));
  return (
    <div className="bullet-editor">
      {props.bullets.map((bullet, index) => (
        <div className="bullet-row" key={index}>
          <span>•</span>
          <textarea
            rows={2}
            value={bullet}
            placeholder={props.placeholder || "What you did and the result"}
            onChange={e => set(index, e.target.value)}
          />
          <button type="button" className="icon-button" aria-label="Remove bullet" onClick={() => props.onChange(props.bullets.filter((_, i) => i !== index))}>
            ×
          </button>
        </div>
      ))}
      <button type="button" className="link-button" onClick={() => props.onChange([...props.bullets, ""])}>
        + Add bullet
      </button>
    </div>
  );
}

/** A titled list of repeatable entries with add/remove. */
function Repeater<T extends { id: string }>(props: {
  title: string;
  hint?: string;
  items: T[];
  itemLabel: (item: T, index: number) => string;
  create: () => T;
  onChange: (items: T[]) => void;
  render: (item: T, update: (patch: Partial<T>) => void) => React.ReactNode;
}) {
  const update = (id: string, patch: Partial<T>) => props.onChange(props.items.map(item => (item.id === id ? { ...item, ...patch } : item)));
  return (
    <details className="card" open={props.items.length > 0}>
      <summary>
        <h3>{props.title}</h3>
        <span className="count">{props.items.length || ""}</span>
      </summary>
      {props.hint && <p className="helper">{props.hint}</p>}
      {props.items.map((item, index) => (
        <div className="repeat-card" key={item.id}>
          <div className="repeat-card-header">
            <strong>{props.itemLabel(item, index)}</strong>
            <button type="button" className="danger" onClick={() => props.onChange(props.items.filter(i => i.id !== item.id))}>
              Remove
            </button>
          </div>
          {props.render(item, patch => update(item.id, patch))}
        </div>
      ))}
      <button type="button" className="secondary full" onClick={() => props.onChange([...props.items, props.create()])}>
        + Add {props.title.toLowerCase().replace(/s$/, "")}
      </button>
    </details>
  );
}

function Steps({ stage }: { stage: Stage }) {
  const steps: Array<[Stage, string]> = [["profile", "Profile"], ["capture", "Job"], ["job", "Review job"], ["review", "Resume"]];
  const current = steps.findIndex(([key]) => key === stage);
  return (
    <ol className="steps">
      {steps.map(([key, label], index) => (
        <li key={key} className={index === current ? "current" : index < current ? "done" : ""}>
          {label}
        </li>
      ))}
    </ol>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   SIGN IN                                  */
/* -------------------------------------------------------------------------- */

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    chrome.storage.local.get("email").then(value => value.email && setEmail(String(value.email)));
  }, []);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setNotice(undefined);
    if (!supabase) {
      setNotice({ kind: "error", text: "Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY to apps/extension/.env, then rebuild." });
      return;
    }
    setBusy(true);
    try {
      const credentials = { email: email.trim(), password };
      const { data, error } = mode === "signin"
        ? await supabase.auth.signInWithPassword(credentials)
        : await supabase.auth.signUp(credentials);
      if (error) throw error;
      if (!data.session) {
        setMode("signin");
        setNotice({ kind: "success", text: "Account created. Confirm the link in your email, then sign in." });
        return;
      }
      await storeSession(data.session);
      onSignedIn();
    } catch (e: any) {
      setNotice({ kind: "error", text: e?.message || "Sign in failed." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main>
      <h1>Resume Tailor</h1>
      <p className="helper">Tailor your resume to any job posting, using only facts you entered yourself.</p>
      {notice && <p className={notice.kind}>{notice.text}</p>}
      <form onSubmit={submit}>
        <Field label="Email" type="email" value={email} onChange={setEmail} placeholder="you@example.com" />
        <Field label="Password" type="password" value={password} onChange={setPassword} />
        <button type="submit" className="full" disabled={busy || !email || password.length < 6}>
          {busy ? "Please wait..." : mode === "signin" ? "Sign in" : "Create account"}
        </button>
      </form>
      <button type="button" className="link-button" onClick={() => setMode(mode === "signin" ? "signup" : "signin")}>
        {mode === "signin" ? "New here? Create an account" : "Have an account? Sign in"}
      </button>
    </main>
  );
}

/* -------------------------------------------------------------------------- */
/*                               AI SETTINGS                                  */
/* -------------------------------------------------------------------------- */

function AiSettings(props: { onClose: (saved?: LlmSettings) => void; intro?: string }) {
  const [list, setList] = useState<ProviderList>();
  const [form, setForm] = useState<LlmSettings>({ provider: "", apiKey: "", model: "" });
  const [models, setModels] = useState<string[]>([]);
  const [showKey, setShowKey] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch(API + "/llm/providers");
        const providers = (await res.json()) as ProviderList;
        setList(providers);
        const stored = await loadLlm();
        // A saved "server" choice is not valid once the server requires a key.
        const saved = stored && (stored.provider !== "server" || providers.serverModel) ? stored : undefined;
        const first = providers.serverModel ? "server" : providers.providers[0]?.id || "";
        setForm(saved || { provider: first, apiKey: "", model: providers.providers.find(p => p.id === first)?.defaultModel || "" });
      } catch {
        setNotice({ kind: "error", text: `Cannot reach the API at ${API}.` });
      }
    })();
  }, []);

  const provider = list?.providers.find(p => p.id === form.provider);
  const help = PROVIDER_HELP[form.provider];

  const choose = (id: string) => {
    setModels([]);
    setNotice(undefined);
    setForm(current => ({
      provider: id,
      apiKey: id === current.provider ? current.apiKey : "",
      model: list?.providers.find(p => p.id === id)?.defaultModel || "",
    }));
  };

  const testAndSave = async () => {
    setNotice(undefined);
    setBusy(true);
    const settings: LlmSettings = {
      provider: form.provider,
      apiKey: form.apiKey.trim(),
      model: form.model.trim() || provider?.defaultModel || "",
    };
    try {
      const result = await api<{ model: string; models: string[] }>("POST", "/llm/test", undefined, settings);
      setModels(result.models || []);
      await chrome.storage.local.set({ [LLM_KEY]: settings });
      setNotice({ kind: "success", text: `Connected. ${provider?.label || "The server model"} is ready.` });
      window.setTimeout(() => props.onClose(settings), 700);
    } catch (e: any) {
      setNotice({ kind: "error", text: e?.message || "That key did not work." });
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async () => {
    await chrome.storage.local.remove(LLM_KEY);
    setForm(current => ({ ...current, apiKey: "" }));
    setNotice({ kind: "info", text: "Key removed from this browser." });
  };

  const isServer = form.provider === "server";

  return (
    <section className="card settings">
      <h2>AI provider</h2>
      {props.intro && <p className="info">{props.intro}</p>}
      <p className="helper">
        Resume Tailor uses your own AI account. Your key is stored only in this browser and sent with each request;
        the server never saves it.
      </p>
      {notice && <p className={notice.kind}>{notice.text}</p>}

      {!list ? (
        <p className="status">Loading...</p>
      ) : (
        <>
          <label className="field">
            <span>Provider</span>
            <select value={form.provider} onChange={e => choose(e.target.value)}>
              {list.serverModel && <option value="server">This server's model (no key)</option>}
              {list.providers.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
            </select>
          </label>

          {!isServer && (
            <>
              {help && (
                <p className="helper">
                  {help.note}{" "}
                  <a href={help.keyUrl} target="_blank" rel="noreferrer">Get a key →</a>
                </p>
              )}
              <label className="field">
                <span>API key</span>
                <div className="key-row">
                  <input
                    type={showKey ? "text" : "password"}
                    value={form.apiKey}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="Paste your key"
                    onChange={e => setForm({ ...form, apiKey: e.target.value })}
                  />
                  <button type="button" className="secondary" onClick={() => setShowKey(!showKey)}>{showKey ? "Hide" : "Show"}</button>
                </div>
              </label>
              <label className="field">
                <span>Model</span>
                <input
                  list="llm-models"
                  value={form.model}
                  placeholder={provider?.defaultModel}
                  onChange={e => setForm({ ...form, model: e.target.value })}
                />
                <datalist id="llm-models">{models.map(m => <option key={m} value={m} />)}</datalist>
              </label>
              <p className="helper">Leave the model as it is unless you have a reason to change it. After a successful test, this box suggests the models your key can use.</p>
            </>
          )}

          <button type="button" className="full" onClick={testAndSave} disabled={busy || (!isServer && !form.apiKey.trim())}>
            {busy ? "Testing..." : "Test and save"}
          </button>
          <div className="row">
            <button type="button" className="secondary" onClick={() => props.onClose()} disabled={busy}>Close</button>
            {!isServer && <button type="button" className="secondary" onClick={removeKey} disabled={busy}>Remove key</button>}
          </div>
        </>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                    APP                                     */
/* -------------------------------------------------------------------------- */

function App() {
  const [signedIn, setSignedIn] = useState<boolean>();
  const [draft, setDraft] = useState<Draft>({ stage: "profile", form: emptyForm(), dirty: false });
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<Notice>();
  const [busy, setBusy] = useState("");
  const [showJson, setShowJson] = useState(false);
  const [llm, setLlm] = useState<LlmSettings>();
  const [settings, setSettings] = useState<{ open: boolean; intro?: string }>({ open: false });
  const saveTimer = useRef<number | undefined>(undefined);

  const { stage, form, capture, job, result, edited } = draft;
  const patch = (next: Partial<Draft>) => setDraft(current => ({ ...current, ...next }));
  const setForm = (update: (form: ProfileForm) => ProfileForm) =>
    setDraft(current => ({ ...current, form: update(current.form), dirty: true }));
  const go = (next: Stage) => {
    setNotice(undefined);
    patch({ stage: next });
  };

  const run = async (label: string, task: () => Promise<void>) => {
    setNotice(undefined);
    setBusy(label);
    try {
      await task();
    } catch (e: any) {
      if (e instanceof SessionExpired) setSignedIn(false);
      if (e instanceof ApiError && e.code && SETTINGS_ERRORS.has(e.code)) {
        setSettings({ open: true, intro: e.message });
        return;
      }
      setNotice({ kind: "error", text: e?.message || "Something went wrong." });
    } finally {
      setBusy("");
    }
  };

  /* Restore the local draft, or load the saved profile, on every popup open. */
  const startSession = async () => {
    const stored = await chrome.storage.local.get(["accessToken", DRAFT_KEY]);
    setSignedIn(Boolean(stored.accessToken));
    if (!stored.accessToken) return;

    const savedLlm = await loadLlm();
    setLlm(savedLlm);
    if (!savedLlm) {
      // First run: if this server has no model of its own, ask for a key straight away.
      fetch(API + "/llm/providers")
        .then(res => res.json())
        .then((list: ProviderList) => {
          if (!list.serverModel) {
            setSettings({ open: true, intro: "One-time setup: connect an AI provider. Google Gemini and Groq have free tiers." });
          }
        })
        .catch(() => undefined);
    }

    const saved = stored[DRAFT_KEY] as Draft | undefined;
    if (saved?.form) {
      setDraft(saved);
      setReady(true);
      if (saved.dirty) return;
    }
    try {
      const profile = await api("GET", "/profiles/me");
      setDraft(current => ({ ...current, form: profileToForm(profile), dirty: false }));
    } catch (e: any) {
      if (e instanceof SessionExpired) setSignedIn(false);
      else if (!/No saved profile/i.test(e?.message || "")) setNotice({ kind: "error", text: e.message });
      else setNotice({ kind: "info", text: "Welcome! Fill in your profile once; every tailored resume is built from it." });
    } finally {
      setReady(true);
    }
  };

  useEffect(() => {
    void startSession();
  }, []);

  /* Persist the draft so closing the popup never loses work. */
  useEffect(() => {
    if (!ready) return;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => void chrome.storage.local.set({ [DRAFT_KEY]: draft }), 300);
  }, [draft, ready]);

  const signOut = async () => {
    // The AI key goes too: the browser may be shared.
    await chrome.storage.local.remove(["accessToken", "refreshToken", DRAFT_KEY, LLM_KEY]);
    setLlm(undefined);
    setDraft({ stage: "profile", form: emptyForm(), dirty: false });
    setReady(false);
    setSignedIn(false);
  };

  /* ---------------------------- profile actions --------------------------- */

  const saveProfile = () =>
    run("Saving profile...", async () => {
      const problem = validate(form);
      if (problem) throw new Error(problem);
      await api("PUT", "/profiles/me", formToProfile(form));
      patch({ dirty: false });
      setNotice({ kind: "success", text: "Profile saved." });
    });

  const discardChanges = () =>
    run("Loading saved profile...", async () => {
      if (!window.confirm("Discard your unsaved changes and reload the saved profile?")) return;
      const profile = await api("GET", "/profiles/me");
      patch({ form: profileToForm(profile), dirty: false });
    });

  const continueToJob = () =>
    run("Saving profile...", async () => {
      const problem = validate(form);
      if (problem) throw new Error(problem);
      if (draft.dirty) await api("PUT", "/profiles/me", formToProfile(form));
      patch({ dirty: false, stage: "capture" });
    });

  const importJson = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text());
      patch({ form: profileToForm(parsed?.profile || parsed), dirty: true });
      setNotice({ kind: "success", text: "Profile imported. Review it, then save." });
    } catch {
      setNotice({ kind: "error", text: "That file is not a valid resume profile JSON." });
    }
  };

  /* ------------------------------ job actions ----------------------------- */

  const capturePage = () =>
    run("Reading the job page...", async () => {
      patch({ capture: await captureActiveTab(), stage: "job" });
    });

  const generate = () =>
    run("Analyzing the job description...", async () => {
      if (!capture || capture.description.trim().length < 30) throw new Error("The job description is too short.");
      const problem = validate(form);
      if (problem) throw new Error(problem);

      const profile = formToProfile(form);
      const analysis = await api<Job>("POST", "/jobs/extract", {
        description: capture.description.trim(),
        sourceUrl: capture.url || undefined,
      });

      setBusy(
        !llm || llm.provider === "server"
          ? "Tailoring your resume... this can take a few minutes with a local model."
          : "Tailoring your resume... this usually takes under a minute.",
      );
      const generated = await api<Result & { job: Job }>("POST", "/resumes/generate", { profile, jobId: analysis.id });
      patch({
        job: generated.job,
        result: { id: generated.id, versionId: generated.versionId, sections: generated.sections },
        edited: generated.sections,
        dirty: false,
        stage: "review",
      });
    });

  /* ----------------------------- review actions --------------------------- */

  const editSections = (update: (sections: Sections) => Sections) =>
    setDraft(current => (current.edited ? { ...current, edited: update(current.edited) } : current));

  const downloadPdf = () =>
    run("Saving your edits...", async () => {
      if (!result || !edited) throw new Error("Generate a resume first.");
      let current = result;

      const cleaned: Sections = {
        ...edited,
        summary: edited.summary.trim(),
        experiences: edited.experiences.map(e => ({ ...e, bullets: cleanList(e.bullets) })),
        projects: edited.projects.map(p => ({ ...p, bullets: cleanList(p.bullets) })),
      };

      if (JSON.stringify(cleaned) !== JSON.stringify(result.sections)) {
        const saved = await api<{ versionId: string; sections: Sections }>("PATCH", `/resumes/${result.id}`, { sections: cleaned });
        current = { ...result, versionId: saved.versionId, sections: saved.sections };
        patch({ result: current, edited: saved.sections });
      }

      setBusy("Building the PDF... the first one can take a few minutes while LaTeX downloads.");
      const res = await request("POST", `/resumes/${current.id}/render`, { versionId: current.versionId });
      const blob = await res.blob();
      if (!blob.size) throw new Error("The API returned an empty PDF.");
      const company = (job?.company || job?.title || "tailored").replace(/[^\w-]+/g, "-").replace(/^-|-$/g, "");
      downloadBlob(blob, `resume-${company || "tailored"}.pdf`);
      setNotice({ kind: "success", text: "PDF ready. Choose where to save it." });
    });

  /* -------------------------------- render -------------------------------- */

  if (signedIn === undefined) return <main><p className="status">Loading...</p></main>;
  if (!signedIn) return <SignIn onSignedIn={() => void startSession()} />;

  const originals = {
    experience: (id: string) => form.experiences.find(e => e.id === id)?.bullets.filter(b => b.trim()) || [],
    project: (id: string) => form.projects.find(p => p.id === id)?.bullets.filter(b => b.trim()) || [],
  };
  const missing = new Set((edited?.missingRequirements || []).map(s => s.toLowerCase()));
  const matched = (job?.requiredSkills || []).filter(skill => !missing.has(skill.toLowerCase()));

  return (
    <main>
      <header className="app-header">
        <h1>Resume Tailor</h1>
        <div className="header-actions">
          {draft.dirty && stage === "profile" && <span className="badge warn">Unsaved</span>}
          <button type="button" className="link-button" onClick={() => setSettings({ open: !settings.open })} title="AI provider settings">
            AI: {llm && llm.provider !== "server" ? llm.provider : "server"}
          </button>
          <button type="button" className="link-button" onClick={signOut}>Sign out</button>
        </div>
      </header>

      {settings.open && (
        <AiSettings
          intro={settings.intro}
          onClose={saved => {
            if (saved) setLlm(saved);
            setSettings({ open: false });
          }}
        />
      )}

      <Steps stage={stage} />

      {notice && <p className={notice.kind}>{notice.text}</p>}
      {busy && <p className="status">{busy}</p>}

      {stage === "profile" && (
        <section>
          <p className="helper">Enter your facts once. The tailored resume can reword and reorder them, but never adds new ones.</p>

          <details className="card">
            <summary><h3>Import / export</h3></summary>
            <div className="json-toolbar">
              <button type="button" className="secondary" onClick={() => setShowJson(v => !v)}>{showJson ? "Hide JSON" : "View JSON"}</button>
              <button type="button" className="secondary" onClick={() => downloadBlob(new Blob([JSON.stringify({ version: 2, profile: formToProfile(form) }, null, 2)], { type: "application/json" }), "resume-profile.json")}>
                Export JSON
              </button>
              <label className="json-import-button">
                Import JSON
                <input type="file" accept=".json,application/json" onChange={event => {
                  const file = event.target.files?.[0];
                  if (file) void importJson(file);
                  event.currentTarget.value = "";
                }} />
              </label>
            </div>
            {showJson && <pre className="json-preview">{JSON.stringify({ version: 2, profile: formToProfile(form) }, null, 2)}</pre>}
          </details>

          <details className="card" open>
            <summary><h3>Contact details</h3></summary>
            <Field label="Full name" value={form.fullName} onChange={v => setForm(f => ({ ...f, fullName: v }))} />
            <Field label="Email" type="email" value={form.email} onChange={v => setForm(f => ({ ...f, email: v }))} placeholder="you@example.com" />
            <div className="row">
              <Field label="Phone" optional value={form.phone} onChange={v => setForm(f => ({ ...f, phone: v }))} />
              <Field label="Location" optional value={form.location} onChange={v => setForm(f => ({ ...f, location: v }))} placeholder="City, Country" />
            </div>
            {(["linkedin", "github", "portfolio", "leetcode"] as const).map(key => (
              <Field key={key} label={{ linkedin: "LinkedIn", github: "GitHub", portfolio: "Portfolio", leetcode: "LeetCode" }[key]} optional
                value={form.links[key]} placeholder="https://..." onChange={v => setForm(f => ({ ...f, links: { ...f.links, [key]: v } }))} />
            ))}
          </details>

          <details className="card" open>
            <summary><h3>Summary</h3></summary>
            <Field label="Professional summary" optional multiline value={form.summary} onChange={v => setForm(f => ({ ...f, summary: v }))}
              placeholder="2-4 sentences about your experience and strengths." />
          </details>

          <details className="card" open>
            <summary><h3>Skills</h3></summary>
            <p className="helper">Groups appear on the resume as you name them. Type a skill and press Enter, or paste a comma-separated list.</p>
            {form.skillGroups.map(group => (
              <div className="skill-group" key={group.id}>
                <div className="skill-group-header">
                  <input className="group-label" value={group.label} aria-label="Group name"
                    onChange={e => setForm(f => ({ ...f, skillGroups: f.skillGroups.map(g => g.id === group.id ? { ...g, label: e.target.value } : g) }))} />
                  <button type="button" className="icon-button" aria-label={`Remove ${group.label}`}
                    onClick={() => setForm(f => ({ ...f, skillGroups: f.skillGroups.filter(g => g.id !== group.id) }))}>×</button>
                </div>
                <TagEditor values={group.skills} placeholder="Add a skill"
                  onChange={skills => setForm(f => ({ ...f, skillGroups: f.skillGroups.map(g => g.id === group.id ? { ...g, skills } : g) }))} />
              </div>
            ))}
            <button type="button" className="secondary full" onClick={() => setForm(f => ({ ...f, skillGroups: [...f.skillGroups, { id: uid("group"), label: "New group", skills: [] }] }))}>
              + Add skill group
            </button>
          </details>

          <Repeater title="Experience" items={form.experiences} hint="Most recent first."
            itemLabel={(e, i) => e.title || `Experience ${i + 1}`}
            create={() => ({ id: uid("exp"), title: "", company: "", dates: "", bullets: [""] })}
            onChange={experiences => setForm(f => ({ ...f, experiences }))}
            render={(e, update) => (
              <>
                <Field label="Job title" value={e.title} onChange={title => update({ title })} />
                <Field label="Company" value={e.company} onChange={company => update({ company })} placeholder="Company, City" />
                <Field label="Dates" value={e.dates} onChange={dates => update({ dates })} placeholder="Jan 2024 - Present" />
                <span className="field-label">Bullets</span>
                <BulletEditor bullets={e.bullets} onChange={bullets => update({ bullets })} />
              </>
            )} />

          <Repeater title="Projects" items={form.projects}
            itemLabel={(p, i) => p.name || `Project ${i + 1}`}
            create={() => ({ id: uid("project"), name: "", technologies: [], bullets: [""], url: "" })}
            onChange={projects => setForm(f => ({ ...f, projects }))}
            render={(p, update) => (
              <>
                <Field label="Project name" value={p.name} onChange={name => update({ name })} />
                <span className="field-label">Technologies</span>
                <TagEditor values={p.technologies} placeholder="Add a technology" onChange={technologies => update({ technologies })} />
                <span className="field-label">Bullets</span>
                <BulletEditor bullets={p.bullets} onChange={bullets => update({ bullets })} />
                <Field label="Project link" optional value={p.url || ""} onChange={url => update({ url })} placeholder="https://..." />
              </>
            )} />

          <Repeater title="Education" items={form.education}
            itemLabel={(e, i) => e.institution || `Education ${i + 1}`}
            create={() => ({ id: uid("edu"), institution: "", degree: "", dates: "", detail: "" })}
            onChange={education => setForm(f => ({ ...f, education }))}
            render={(e, update) => (
              <>
                <Field label="Institution" value={e.institution} onChange={institution => update({ institution })} />
                <Field label="Degree" value={e.degree} onChange={degree => update({ degree })} placeholder="B.S. Computer Science" />
                <div className="row">
                  <Field label="Dates" value={e.dates} onChange={dates => update({ dates })} placeholder="2020 - 2024" />
                  <Field label="Grade / detail" optional value={e.detail} onChange={detail => update({ detail })} placeholder="GPA: 3.8" />
                </div>
              </>
            )} />

          <Repeater title="Certifications" items={form.certifications}
            itemLabel={(c, i) => c.name || `Certification ${i + 1}`}
            create={() => ({ id: uid("cert"), name: "", issuer: "", credential: "", link: "" })}
            onChange={certifications => setForm(f => ({ ...f, certifications }))}
            render={(c, update) => (
              <>
                <Field label="Name" value={c.name} onChange={name => update({ name })} />
                <div className="row">
                  <Field label="Issuer" optional value={c.issuer} onChange={issuer => update({ issuer })} />
                  <Field label="Credential ID" optional value={c.credential} onChange={credential => update({ credential })} />
                </div>
                <Field label="Badge link" optional value={c.link} onChange={link => update({ link })} placeholder="https://..." />
              </>
            )} />

          <Repeater title="Publications" items={form.publications}
            itemLabel={(p, i) => p.title || `Publication ${i + 1}`}
            create={() => ({ id: uid("pub"), title: "", year: "", venue: "", link: "" })}
            onChange={publications => setForm(f => ({ ...f, publications }))}
            render={(p, update) => (
              <>
                <Field label="Title" value={p.title} onChange={title => update({ title })} />
                <div className="row">
                  <Field label="Venue" optional value={p.venue} onChange={venue => update({ venue })} />
                  <Field label="Year" optional value={p.year} onChange={year => update({ year })} />
                </div>
                <Field label="Link" optional value={p.link} onChange={link => update({ link })} placeholder="https://..." />
              </>
            )} />

          <div className="sticky-actions">
            {draft.dirty && <button type="button" className="secondary" onClick={discardChanges} disabled={Boolean(busy)}>Discard changes</button>}
            <button type="button" className="secondary" onClick={saveProfile} disabled={Boolean(busy)}>Save</button>
            <button type="button" onClick={continueToJob} disabled={Boolean(busy)}>Next: job →</button>
          </div>
        </section>
      )}

      {stage === "capture" && (
        <section className="card">
          <h2>Add the job posting</h2>
          <p className="helper">Open the job posting in this tab, then capture it. Nothing is read from a page until you click.</p>
          <button type="button" className="full" onClick={capturePage} disabled={Boolean(busy)}>Capture this page</button>
          <button type="button" className="secondary full" onClick={() => patch({ capture: { title: "", url: "", description: "" }, stage: "job" })} disabled={Boolean(busy)}>
            Paste the description instead
          </button>
          <button type="button" className="link-button" onClick={() => go("profile")}>← Edit profile</button>
        </section>
      )}

      {stage === "job" && capture && (
        <section>
          <div className="card">
            <h2>Check the job description</h2>
            <p className="helper">{capture.title || "Paste the full job description below."} Remove anything that is not part of the job (menus, other listings).</p>
            <textarea className="job-text" value={capture.description} placeholder="Paste the job description here"
              onChange={e => patch({ capture: { ...capture, description: e.target.value } })} />
            <p className="helper">{capture.description.trim().split(/\s+/).filter(Boolean).length} words</p>
          </div>
          <div className="sticky-actions">
            <button type="button" className="secondary" onClick={() => go("capture")} disabled={Boolean(busy)}>← Back</button>
            <button type="button" onClick={generate} disabled={Boolean(busy) || capture.description.trim().length < 30}>Tailor my resume</button>
          </div>
        </section>
      )}

      {stage === "review" && edited && (
        <section>
          <div className="card">
            <h2>{job?.title || "Tailored resume"}{job?.company ? ` at ${job.company}` : ""}</h2>
            {matched.length > 0 && (
              <>
                <span className="field-label">Required skills you have</span>
                <div className="tags">{matched.map(s => <span className="tag ok" key={s}>{s}</span>)}</div>
              </>
            )}
            {edited.missingRequirements.length > 0 && (
              <>
                <span className="field-label">Not in your profile (left out, never invented)</span>
                <div className="tags">{edited.missingRequirements.map(s => <span className="tag warn" key={s}>{s}</span>)}</div>
                <p className="helper">If you do have one of these, add it to your profile and tailor again.</p>
              </>
            )}
          </div>

          <div className="card">
            <h3>Summary</h3>
            <textarea value={edited.summary} onChange={e => editSections(s => ({ ...s, summary: e.target.value }))} />
          </div>

          {[
            ...edited.experiences.map(e => ({ kind: "experience" as const, id: e.id, title: e.title, subtitle: `${e.company} · ${e.dates}`, bullets: e.bullets })),
            ...edited.projects.map(p => ({ kind: "project" as const, id: p.id, title: p.name, subtitle: p.technologies.join(", "), bullets: p.bullets })),
          ].map(entry => {
            const original = originals[entry.kind](entry.id);
            const setBullets = (bullets: string[]) =>
              editSections(s => entry.kind === "experience"
                ? { ...s, experiences: s.experiences.map(e => (e.id === entry.id ? { ...e, bullets } : e)) }
                : { ...s, projects: s.projects.map(p => (p.id === entry.id ? { ...p, bullets } : p)) });
            const changed = JSON.stringify(original) !== JSON.stringify(entry.bullets);
            return (
              <div className="card" key={`${entry.kind}-${entry.id}`}>
                <div className="card-heading">
                  <div>
                    <h3>{entry.title}</h3>
                    <p className="helper">{entry.subtitle}</p>
                  </div>
                  {changed && <button type="button" className="secondary" onClick={() => setBullets(original)}>Use original</button>}
                </div>
                <BulletEditor bullets={entry.bullets} onChange={setBullets} />
                {changed && (
                  <details className="original">
                    <summary>Your original bullets</summary>
                    <ul>{original.map((b, i) => <li key={i}>{b}</li>)}</ul>
                  </details>
                )}
              </div>
            );
          })}

          <p className="helper">Edits are checked against your profile when you download. To add a new fact, add it to your profile first.</p>

          <div className="sticky-actions">
            <button type="button" className="secondary" onClick={() => go("job")} disabled={Boolean(busy)}>← Job</button>
            <button type="button" className="secondary" onClick={() => go("profile")} disabled={Boolean(busy)}>Profile</button>
            <button type="button" onClick={downloadPdf} disabled={Boolean(busy)}>Download PDF</button>
          </div>
        </section>
      )}
    </main>
  );
}

const root = document.getElementById("root");
if (!root) throw new Error("Extension root element was not found.");
createRoot(root).render(<App />);
