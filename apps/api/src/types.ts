export type SkillGroup = {
  label: string;
  skills: string[];
};

export type Education = {
  institution: string;
  degree: string;
  dates: string;
  detail?: string;
};

export type Certification = {
  name: string;
  issuer?: string;
  credential?: string;
  link?: string;
};

export type Publication = {
  title: string;
  year?: string;
  venue?: string;
  link?: string;
};

export type Profile = {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  location?: string;
  summary?: string;

  links: Record<string, string>;

  /** Flat list of every skill; the source of truth for verification. */
  skills: string[];

  /** How the candidate grouped their skills. Used for the PDF layout only. */
  skillGroups?: SkillGroup[];

  experiences: Experience[];

  projects: Project[];

  education: Education[];

  certifications: Certification[];

  publications: Publication[];
};

export type Experience = {
  id: string;
  company: string;
  title: string;
  dates: string;
  bullets: string[];
};

export type Project = {
  id: string;
  name: string;
  technologies: string[];
  bullets: string[];
  url?: string;
};

export type JobAnalysis = {
  title: string;
  company?: string;
  summary: string;
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  keywords: string[];
};

export type Provenance = {
  claim: string;
  sourceType: "profile";
  sourceId: string;
  sourceText: string;
};

export type ResumeSections = {
  summary: string;

  skills: string[];

  experiences: Experience[];

  projects: Project[];

  education: Education[];

  certifications: Certification[];

  publications: Publication[];

  missingRequirements: string[];
};
