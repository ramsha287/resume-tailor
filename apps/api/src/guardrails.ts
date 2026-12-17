import type {
  Certification,
  Education,
  Experience,
  Profile,
  Project,
  Provenance,
  Publication,
  ResumeSections,
} from "./types.js";

/*
 * The truthfulness guardrail.
 *
 * Every rewritten bullet is compared with the profile entry it came from:
 * at least SUPPORT_THRESHOLD of its factual words must already appear in that
 * entry. Unsupported rewrites are discarded and the original bullet is used,
 * so no fact the candidate entered is ever lost and none is ever added.
 */

const SUPPORT_THRESHOLD = 0.7;

/* -------------------------------------------------------------------------- */
/*                               NORMALIZATION                                */
/* -------------------------------------------------------------------------- */

function normalize(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[–—−]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Canonical form of one word: "APIs" → "api", "React.js" → "react". */
function canonWord(word: string): string {
  let result = word.replace(/^[.]+|[.]+$/g, "");
  if (result.length > 3 && result.endsWith(".js")) result = result.slice(0, -3);
  else if (result.length > 4 && result.endsWith("js")) result = result.slice(0, -2);
  if (result.length > 3 && result.endsWith("s") && !result.endsWith("ss")) result = result.slice(0, -1);
  return result;
}

function tokens(value: string): string[] {
  return normalize(value)
    .split(/[^a-z0-9+#.]+/)
    .map(canonWord)
    .filter(Boolean);
}

/*
 * Words that carry no factual claim: function words, neutral action verbs and
 * generic resume vocabulary. Leadership verbs ("led", "managed", "mentored")
 * are deliberately NOT here, because they assert a responsibility.
 */
const IGNORED_WORDS = [
  // function words
  "a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "by", "at", "as", "from", "into",
  "via", "per", "over", "under", "across", "about", "onto", "using", "use", "used", "that", "this",
  "these", "those", "which", "who", "while", "within", "through", "than", "then", "also", "such", "plus",
  "both", "each", "all", "more", "most", "new", "key", "its", "it", "is", "are", "was", "were", "be",
  "been", "being", "ha", "has", "have", "had", "our", "their", "my", "your", "they", "we", "i", "end",
  "up", "out", "other", "well", "including", "include", "like", "various", "multiple", "several",
  // neutral action verbs (stems after canonWord)
  "work", "worked", "working", "build", "built", "building", "develop", "developed", "developing",
  "development", "design", "designed", "designing", "implement", "implemented", "implementing",
  "create", "created", "creating", "engineer", "engineered", "engineering", "deliver", "delivered",
  "delivering", "make", "made", "contribute", "contributed", "contributing", "provide", "provided",
  "support", "supported", "supporting", "enable", "enabled", "enabling", "ensure", "ensured",
  "ensuring", "improve", "improved", "improving", "maintain", "maintained", "maintaining", "utilize",
  "utilized", "utilizing", "leverage", "leveraged", "leveraging", "apply", "applied", "applying",
  "focu", "focused", "focusing", "power", "powered", "powering", "help", "helped", "helping",
  "write", "wrote", "written", "writing", "produce", "produced", "drive", "drove", "driving",
  // generic resume vocabulary
  "system", "application", "solution", "service", "platform", "software", "technology", "environment",
  "workflow", "process", "project", "product", "data", "information", "technical", "backend",
  "frontend", "fullstack", "full", "stack", "reliable", "reliability", "scalable", "scale", "scaling",
  "efficient", "efficiency", "production", "productionready", "real", "time", "low", "high",
  "latency", "performance", "experience", "experienced", "hand", "hands-on", "strong", "proven",
  "skill", "skilled", "ability", "passionate", "practical", "quickly", "effective", "effectively",
  "robust", "modern", "complex", "team", "based", "related",
];

const IGNORED = new Set(IGNORED_WORDS.map(canonWord));

function contentWords(value: string): string[] {
  return tokens(value).filter(word => !IGNORED.has(word) && word.length >= 2);
}

function sameTerm(a: string, b: string): boolean {
  const left = tokens(a).join("");
  return left !== "" && left === tokens(b).join("");
}

/* -------------------------------------------------------------------------- */
/*                               SUPPORT CHECK                                */
/* -------------------------------------------------------------------------- */

/**
 * Is every factual part of `claim` found in `sources`?
 * `borrowed` holds words from the job posting that the profile does not
 * contain; a claim using any of them is rejected outright, since copying the
 * job's wording is the most common way a false claim gets in.
 */
function claimSupported(claim: string, sources: string[], borrowed: Set<string> = new Set()): boolean {
  const normalizedClaim = normalize(claim);
  if (!normalizedClaim) return false;
  if (sources.some(source => normalize(source) === normalizedClaim)) return true;

  const words = contentWords(claim);
  if (words.length === 0) return true;

  const vocabulary = new Set(sources.flatMap(contentWords));
  if (words.some(word => borrowed.has(word) && !vocabulary.has(word))) return false;
  const matched = words.filter(word => vocabulary.has(word)).length;

  if (words.length <= 2) return matched === words.length;
  return matched / words.length >= SUPPORT_THRESHOLD;
}

function experienceSources(experience: Experience): string[] {
  return [experience.title, experience.company, ...experience.bullets];
}

function projectSources(project: Project): string[] {
  return [project.name, ...project.technologies, ...project.bullets];
}

function profileSources(profile: Profile): string[] {
  return [
    profile.summary || "",
    ...profile.skills,
    ...profile.experiences.flatMap(experienceSources),
    ...profile.projects.flatMap(projectSources),
    ...profile.education.flatMap(e => [e.institution, e.degree, e.detail || ""]),
    ...profile.certifications.flatMap(c => [c.name, c.issuer || ""]),
    ...profile.publications.flatMap(p => [p.title, p.venue || ""]),
  ].filter(Boolean);
}

function sentences(value: string): string[] {
  return value.split(/(?<=[.!?])\s+/).map(sentence => sentence.trim()).filter(Boolean);
}

/* -------------------------------------------------------------------------- */
/*                                  MATCHING                                  */
/* -------------------------------------------------------------------------- */

function overlaps(a: string | undefined, b: string | undefined): boolean {
  const left = tokens(a || "").join("");
  const right = tokens(b || "").join("");
  if (!left || !right) return false;
  if (left === right) return true;
  const [shorter, longer] = left.length <= right.length ? [left, right] : [right, left];
  return shorter.length >= 4 && longer.includes(shorter);
}

function matchExperience(profile: Profile, generated: Partial<Experience>): Experience | undefined {
  const byId = profile.experiences.find(item => item.id === generated.id);
  if (byId) return byId;

  const byTitleCompany = profile.experiences.filter(
    item => overlaps(item.title, generated.title) && overlaps(item.company, generated.company),
  );
  if (byTitleCompany.length === 1) return byTitleCompany[0];

  const byTitle = profile.experiences.filter(item => overlaps(item.title, generated.title));
  return byTitle.length === 1 ? byTitle[0] : undefined;
}

function matchProject(profile: Profile, generated: Partial<Project>): Project | undefined {
  const byId = profile.projects.find(item => item.id === generated.id);
  if (byId) return byId;
  const byName = profile.projects.filter(item => overlaps(item.name, generated.name));
  return byName.length === 1 ? byName[0] : undefined;
}

/**
 * Keep the supported rewrites, then add back every original bullet that no
 * kept rewrite covers. A rejected rewrite therefore falls back to its original
 * instead of silently deleting that fact from the resume.
 */
const numbers = (value: string): string[] => value.match(/\d+(?:\.\d+)?/g) || [];

function mergeBullets(generated: unknown, original: string[], sources: string[], borrowed: Set<string>): string[] {
  const candidates = (Array.isArray(generated) ? generated : [])
    .filter((bullet): bullet is string => typeof bullet === "string" && bullet.trim() !== "")
    .map(bullet => bullet.trim())
    .filter(bullet => claimSupported(bullet, sources, borrowed));

  const kept: string[] = [];
  const covered = new Set<number>();
  for (const bullet of candidates) {
    const words = new Set(contentWords(bullet));
    let best = -1;
    let bestShared = 0;
    original.forEach((candidate, index) => {
      if (covered.has(index)) return;
      const shared = contentWords(candidate).filter(word => words.has(word)).length;
      if (shared > bestShared) {
        best = index;
        bestShared = shared;
      }
    });
    // A rewrite that drops a number (a metric, a count) loses a fact: keep the original instead.
    if (best >= 0 && !numbers(original[best]).every(n => numbers(bullet).includes(n))) continue;
    if (best >= 0) covered.add(best);
    kept.push(bullet);
  }

  return [...kept, ...original.filter((_, index) => !covered.has(index))];
}

/** Keep only summary sentences the profile supports. */
function supportedSummary(profile: Profile, summary: string | undefined, borrowed: Set<string>): string {
  const sources = profileSources(profile);
  const kept = sentences(summary || "").filter(sentence => claimSupported(sentence, sources, borrowed));
  return kept.length > 0 ? kept.join(" ") : profile.summary || "";
}

/* -------------------------------------------------------------------------- */
/*                         ALIGN GENERATED SECTIONS                           */
/* -------------------------------------------------------------------------- */

/**
 * Rebuild the model's output on top of the profile: exact titles, companies,
 * dates, names and every factual section come from the profile; only
 * supported rewrites and reorderings come from the model.
 */
export function alignGeneratedSections(profile: Profile, sections: ResumeSections, jobText: string[] = []): ResumeSections {
  const profileVocabulary = new Set(profileSources(profile).flatMap(contentWords));
  const borrowed = new Set(jobText.flatMap(contentWords).filter(word => !profileVocabulary.has(word)));
  const generatedExperiences = Array.isArray(sections.experiences) ? sections.experiences : [];
  const generatedProjects = Array.isArray(sections.projects) ? sections.projects : [];

  const experiences: Experience[] = profile.experiences.map(original => {
    const generated = generatedExperiences.find(candidate => matchExperience(profile, candidate)?.id === original.id);
    return {
      ...original,
      bullets: mergeBullets(generated?.bullets, original.bullets, experienceSources(original), borrowed),
    };
  });

  const projects: Project[] = profile.projects.map(original => {
    const generated = generatedProjects.find(candidate => matchProject(profile, candidate)?.id === original.id);
    const reordered = (Array.isArray(generated?.technologies) ? generated.technologies : [])
      .map(technology => original.technologies.find(item => sameTerm(item, technology)))
      .filter((item): item is string => Boolean(item));
    const technologies = [...new Set([...reordered, ...original.technologies])];

    return {
      ...original,
      technologies,
      bullets: mergeBullets(generated?.bullets, original.bullets, projectSources(original), borrowed),
    };
  });

  // Model order first (most relevant), then any skill the model left out.
  const reorderedSkills = (Array.isArray(sections.skills) ? sections.skills : [])
    .map(skill => profile.skills.find(item => sameTerm(item, skill)))
    .filter((item): item is string => Boolean(item));
  const skills = [...new Set([...reorderedSkills, ...profile.skills])];

  return {
    summary: supportedSummary(profile, sections.summary, borrowed),
    skills,
    experiences,
    projects,
    education: [...profile.education],
    certifications: [...profile.certifications],
    publications: [...profile.publications],
    missingRequirements: sections.missingRequirements || [],
  };
}

/* -------------------------------------------------------------------------- */
/*                            RESUME VERIFICATION                             */
/* -------------------------------------------------------------------------- */

const sameRecord = (a: object, b: object) =>
  JSON.stringify(Object.entries(a).filter(([, v]) => v).sort()) ===
  JSON.stringify(Object.entries(b).filter(([, v]) => v).sort());

const unsupported = (where: string, claim: string) =>
  new Error(
    `"${claim}" (${where}) contains details that are not in your profile. ` +
    "Reword it, or add the fact to your profile first.",
  );

/**
 * Throw if any part of `sections` is not backed by `profile`.
 * Used on model output and on the candidate's own edits before saving.
 */
export function verifyResume(profile: Profile, sections: ResumeSections): Provenance[] {
  const provenance: Provenance[] = [];

  for (const experience of sections.experiences) {
    const original = profile.experiences.find(item => item.id === experience.id);
    if (!original) throw new Error(`Unsupported experience: ${experience.title}`);

    if (
      original.company !== experience.company ||
      original.title !== experience.title ||
      normalize(original.dates) !== normalize(experience.dates)
    ) {
      throw new Error(`Experience details must exactly match the profile: ${experience.company}`);
    }

    for (const bullet of experience.bullets) {
      if (!claimSupported(bullet, experienceSources(original))) {
        throw unsupported(`${original.title}, ${original.company}`, bullet);
      }
      provenance.push({
        claim: bullet,
        sourceType: "profile",
        sourceId: `experience:${experience.id}`,
        sourceText: original.bullets.join(" "),
      });
    }
  }

  for (const project of sections.projects) {
    const original = profile.projects.find(item => item.id === project.id);
    if (!original) throw new Error(`Unsupported project: ${project.name}`);
    if (original.name !== project.name) throw new Error(`Project name must exactly match the profile: ${project.name}`);

    for (const technology of project.technologies) {
      if (!original.technologies.some(item => sameTerm(item, technology))) {
        throw new Error(`Unsupported project technology: ${technology}`);
      }
    }

    for (const bullet of project.bullets) {
      if (!claimSupported(bullet, projectSources(original))) {
        throw unsupported(original.name, bullet);
      }
      provenance.push({
        claim: bullet,
        sourceType: "profile",
        sourceId: `project:${project.id}`,
        sourceText: original.bullets.join(" "),
      });
    }
  }

  for (const skill of sections.skills) {
    if (!profile.skills.some(item => sameTerm(item, skill))) throw new Error(`Unsupported skill: ${skill}`);
    provenance.push({ claim: skill, sourceType: "profile", sourceId: "skills", sourceText: profile.skills.join(", ") });
  }

  const checkRecords = <T extends object>(
    label: string,
    generated: T[],
    original: T[],
    describe: (item: T) => string,
  ) => {
    for (const item of generated) {
      if (!original.some(candidate => sameRecord(candidate, item))) {
        throw new Error(`Unsupported ${label}: ${describe(item)}`);
      }
      provenance.push({ claim: describe(item), sourceType: "profile", sourceId: label, sourceText: describe(item) });
    }
  };

  checkRecords<Education>("education", sections.education, profile.education, e => `${e.degree}, ${e.institution}`);
  checkRecords<Certification>("certifications", sections.certifications, profile.certifications, c => c.name);
  checkRecords<Publication>("publications", sections.publications, profile.publications, p => p.title);

  if (sections.summary?.trim()) {
    const sources = profileSources(profile);
    for (const sentence of sentences(sections.summary)) {
      if (!claimSupported(sentence, sources)) throw unsupported("summary", sentence);
    }
    provenance.push({ claim: sections.summary, sourceType: "profile", sourceId: "summary", sourceText: profile.summary || "" });
  }

  return provenance;
}

/* -------------------------------------------------------------------------- */
/*                          MISSING REQUIREMENTS                              */
/* -------------------------------------------------------------------------- */

/**
 * Job requirements that appear nowhere in the profile. Matching ignores case,
 * plurals and ".js" suffixes, and also finds a requirement inside a bullet
 * ("Python" in "Built Python services").
 */
export function missingRequirements(required: string[], profile: Profile): string[] {
  const terms = [...profile.skills, ...profile.projects.flatMap(project => project.technologies)];
  const text = ` ${profileSources(profile).map(source => tokens(source).join(" ")).join(" | ")} `;

  return required.filter(requirement => {
    const requirementTokens = tokens(requirement);
    if (requirementTokens.length === 0) return false;
    if (terms.some(term => sameTerm(term, requirement))) return false;
    return !text.includes(` ${requirementTokens.join(" ")} `);
  });
}
