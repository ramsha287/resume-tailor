import { z } from "zod";
import type {
  Certification,
  Education,
  Profile,
  Publication,
  SkillGroup,
} from "./types.js";

/* -------------------------------------------------------------------------- */
/*                                 SCHEMAS                                    */
/* -------------------------------------------------------------------------- */

export const experienceSchema = z.object({
  id: z.string().min(1),
  company: z.string(),
  title: z.string(),
  dates: z.string(),
  bullets: z.array(z.string()),
});

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  technologies: z.array(z.string()),
  bullets: z.array(z.string()),
  url: z.string().optional(),
});

export const educationSchema = z.object({
  institution: z.string(),
  degree: z.string(),
  dates: z.string(),
  detail: z.string().optional(),
});

export const certificationSchema = z.object({
  name: z.string().min(1),
  issuer: z.string().optional(),
  credential: z.string().optional(),
  link: z.string().optional(),
});

export const publicationSchema = z.object({
  title: z.string().min(1),
  year: z.string().optional(),
  venue: z.string().optional(),
  link: z.string().optional(),
});

export const profileSchema = z.object({
  id: z.string().uuid(),
  fullName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  location: z.string().optional(),
  summary: z.string().optional(),
  links: z.record(z.string()).default({}),
  skills: z.array(z.string()).default([]),
  skillGroups: z.array(z.object({ label: z.string(), skills: z.array(z.string()) })).optional(),
  experiences: z.array(experienceSchema).default([]),
  projects: z.array(projectSchema).default([]),
  education: z.array(educationSchema).default([]),
  certifications: z.array(certificationSchema).default([]),
  publications: z.array(publicationSchema).default([]),
});

export const jobSchema = z.object({
  id: z.string().uuid(),
  title: z.string().min(1),
  company: z.string().optional(),
  summary: z.string(),
  responsibilities: z.array(z.string()),
  requiredSkills: z.array(z.string()),
  preferredSkills: z.array(z.string()),
  keywords: z.array(z.string()),
});

export const sectionsSchema = z.object({
  summary: z.string(),
  skills: z.array(z.string()),
  experiences: z.array(experienceSchema),
  projects: z.array(projectSchema),
  education: z.array(educationSchema).default([]),
  certifications: z.array(certificationSchema).default([]),
  publications: z.array(publicationSchema).default([]),
  missingRequirements: z.array(z.string()).default([]),
});

export const provenanceSchema = z.array(z.object({
  claim: z.string(),
  sourceType: z.literal("profile"),
  sourceId: z.string(),
  sourceText: z.string(),
}));

/* -------------------------------------------------------------------------- */
/*                               NORMALIZATION                                */
/* -------------------------------------------------------------------------- */

type Loose = Record<string, unknown>;

function asObject(value: unknown): Loose {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Loose : {};
}

export function optionalString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const result = value.trim();
  return result || undefined;
}

export function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").map(item => item.trim()).filter(Boolean)
    : [];
}

function normalizeLinks(value: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(asObject(value))) {
    const url = optionalString(rawValue) || optionalString(asObject(rawValue).url);
    if (url) result[key] = url;
  }
  return result;
}

/* Older profiles stored these sections as "a | b | c" strings. */
const pipeParts = (value: string) => value.split("|").map(part => part.trim());

function normalizeEducation(value: unknown): Education | undefined {
  if (typeof value === "string") {
    const [institution = "", dates = "", degree = "", ...rest] = pipeParts(value);
    return institution ? { institution, dates, degree, detail: rest.filter(Boolean).join(" | ") || undefined } : undefined;
  }
  const item = asObject(value);
  const institution = optionalString(item.institution) || "";
  const degree = optionalString(item.degree) || "";
  if (!institution && !degree) return undefined;
  return { institution, degree, dates: optionalString(item.dates) || "", detail: optionalString(item.detail) };
}

function normalizeCertification(value: unknown): Certification | undefined {
  if (typeof value === "string") {
    const [name = "", issuer, credential, ...rest] = pipeParts(value);
    return name
      ? { name, issuer: issuer || undefined, credential: credential || undefined, link: rest.filter(Boolean).join(" ") || undefined }
      : undefined;
  }
  const item = asObject(value);
  const name = optionalString(item.name);
  if (!name) return undefined;
  return {
    name,
    issuer: optionalString(item.issuer),
    credential: optionalString(item.credential),
    link: optionalString(item.link),
  };
}

function normalizePublication(value: unknown): Publication | undefined {
  if (typeof value === "string") {
    const [titleYear = "", venue, ...rest] = pipeParts(value);
    const year = titleYear.match(/\b(?:19|20)\d{2}\b/)?.[0];
    const title = (year ? titleYear.replace(year, "") : titleYear).trim();
    return title
      ? { title, year, venue: venue || undefined, link: rest.filter(Boolean).join(" ") || undefined }
      : undefined;
  }
  const item = asObject(value);
  const title = optionalString(item.title);
  if (!title) return undefined;
  return {
    title,
    year: optionalString(item.year),
    venue: optionalString(item.venue),
    link: optionalString(item.link),
  };
}

function normalizeSkillGroups(value: unknown): SkillGroup[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const groups = value
    .map(raw => {
      const item = asObject(raw);
      return { label: optionalString(item.label) || "", skills: strings(item.skills) };
    })
    .filter(group => group.label && group.skills.length > 0);
  return groups.length ? groups : undefined;
}

const defined = <T>(value: T | undefined): value is T => value !== undefined;

/**
 * Turn any stored or submitted profile shape into the current Profile shape.
 * The result still needs profileSchema.parse for validation.
 */
export function normalizeProfile(raw: unknown, userId: string, fallbackEmail: string): Profile {
  const source = asObject(raw);
  const skillGroups = normalizeSkillGroups(source.skillGroups);

  // The flat list always contains every grouped skill.
  const skills = [...strings(source.skills), ...(skillGroups ?? []).flatMap(group => group.skills)];
  const uniqueSkills = skills.filter(
    (skill, index) => skills.findIndex(other => other.toLowerCase() === skill.toLowerCase()) === index,
  );

  return {
    id: userId,
    fullName: optionalString(source.fullName) || "Candidate",
    email: optionalString(source.email) || optionalString(fallbackEmail) || "",
    phone: optionalString(source.phone),
    location: optionalString(source.location),
    summary: optionalString(source.summary),
    links: normalizeLinks(source.links),
    skills: uniqueSkills,
    skillGroups,
    experiences: (Array.isArray(source.experiences) ? source.experiences : []).map((rawExperience, i) => {
      const e = asObject(rawExperience);
      return {
        id: optionalString(e.id) || `exp-${i}`,
        company: optionalString(e.company) || "",
        title: optionalString(e.title) || "",
        dates: optionalString(e.dates) || "",
        bullets: strings(e.bullets),
      };
    }),
    projects: (Array.isArray(source.projects) ? source.projects : []).map((rawProject, i) => {
      const p = asObject(rawProject);
      return {
        id: optionalString(p.id) || `proj-${i}`,
        name: optionalString(p.name) || "",
        technologies: strings(p.technologies),
        bullets: strings(p.bullets),
        url: optionalString(p.url),
      };
    }),
    education: (Array.isArray(source.education) ? source.education : []).map(normalizeEducation).filter(defined),
    certifications: (Array.isArray(source.certifications) ? source.certifications : []).map(normalizeCertification).filter(defined),
    publications: (Array.isArray(source.publications) ? source.publications : []).map(normalizePublication).filter(defined),
  };
}

/** The only hard requirement: there must be something to tailor. */
export function assertTailorable(profile: Profile) {
  if (profile.experiences.length === 0 && profile.projects.length === 0) {
    throw new Error("Add at least one experience or project to your profile before generating a resume.");
  }
}
