import { describe, expect, it } from "vitest";
import { alignGeneratedSections, missingRequirements, verifyResume } from "../src/guardrails.js";
import { resumeLatex } from "../src/latex.js";
import { normalizeProfile } from "../src/profile.js";
import type { Profile, ResumeSections } from "../src/types.js";

const profile: Profile = {
  id: "p",
  fullName: "Ada Example",
  email: "ada@example.com",
  links: {},
  summary: "Engineer who builds React dashboards and Python services.",
  skills: ["TypeScript", "React.js", "Python", "REST APIs"],
  experiences: [
    { id: "e1", company: "Acme", title: "Engineer", dates: "2024 - Present", bullets: ["Built React dashboards for sales teams", "Developed REST APIs using FastAPI"] },
    { id: "e2", company: "Globex", title: "Intern", dates: "2023", bullets: ["Wrote Python scripts to clean billing data"] },
  ],
  projects: [
    { id: "p1", name: "Vector Search", technologies: ["FAISS", "Python"], bullets: ["Indexed documents with FAISS for semantic search"], url: "https://example.com/a_b#x" },
  ],
  education: [{ institution: "State University", degree: "B.S. Computer Science", dates: "2020 - 2024" }],
  certifications: [{ name: "AWS Certified Developer" }],
  publications: [],
};

const empty: ResumeSections = {
  summary: "", skills: [], experiences: [], projects: [], education: [], certifications: [], publications: [], missingRequirements: [],
};

describe("missing requirements", () => {
  it("reports requirements absent from the profile", () =>
    expect(missingRequirements(["React", "AWS Lambda", "Kubernetes"], profile)).toEqual(["AWS Lambda", "Kubernetes"]));

  it("matches plurals, .js suffixes and terms inside bullets", () =>
    expect(missingRequirements(["REST API", "React", "FastAPI", "billing data"], profile)).toEqual([]));
});

describe("verification", () => {
  it("rejects a fabricated experience claim", () =>
    expect(() => verifyResume(profile, { ...empty, experiences: [{ ...profile.experiences[0], bullets: ["Managed AWS infrastructure"] }] }))
      .toThrow("not in your profile"));

  it("rejects a claim moved from a project into an experience", () =>
    expect(() => verifyResume(profile, { ...empty, experiences: [{ ...profile.experiences[0], bullets: ["Indexed documents with FAISS for semantic search"] }] }))
      .toThrow("not in your profile"));

  it("rejects an unsupported summary sentence", () =>
    expect(() => verifyResume(profile, { ...empty, summary: "Managed Kubernetes clusters on GCP." })).toThrow("summary"));

  it("accepts a reworded but supported bullet", () =>
    expect(() => verifyResume(profile, { ...empty, experiences: [{ ...profile.experiences[0], bullets: ["Built FastAPI REST APIs, focused on backend service design"] }] }))
      .not.toThrow());

  it("rejects changed employer details", () =>
    expect(() => verifyResume(profile, { ...empty, experiences: [{ ...profile.experiences[0], company: "Other Corp" }] })).toThrow("exactly match"));
});

describe("alignment", () => {
  it("keeps every factual section and every profile entry in profile order", () => {
    const aligned = alignGeneratedSections(profile, { ...empty, summary: "Engineer who builds React dashboards." });
    expect(aligned.education).toEqual(profile.education);
    expect(aligned.certifications).toEqual(profile.certifications);
    expect(aligned.experiences.map(e => e.id)).toEqual(["e1", "e2"]);
    expect(() => verifyResume(profile, aligned)).not.toThrow();
  });

  it("restores exact titles and dates when the model changes them", () => {
    const aligned = alignGeneratedSections(profile, {
      ...empty,
      experiences: [{ id: "x", company: "Acme Inc", title: "Engineer", dates: "2024 – Present", bullets: ["Built React dashboards for sales teams"] }],
    });
    expect(aligned.experiences[0]).toMatchObject({ id: "e1", company: "Acme", title: "Engineer", dates: "2024 - Present" });
  });

  it("falls back to the original bullet when a rewrite is rejected", () => {
    const aligned = alignGeneratedSections(profile, {
      ...empty,
      experiences: [{ ...profile.experiences[0], bullets: ["Built React dashboards for sales teams", "Scaled Kubernetes to 10M users"] }],
    });
    expect(aligned.experiences[0].bullets).toEqual(["Built React dashboards for sales teams", "Developed REST APIs using FastAPI"]);
  });

  it("drops invented summary sentences and keeps supported ones", () => {
    const aligned = alignGeneratedSections(profile, { ...empty, summary: "Engineer who builds React dashboards. Led a team of 12 at Google." });
    expect(aligned.summary).toBe("Engineer who builds React dashboards.");
  });

  it("puts job-relevant skills first without dropping any", () => {
    const aligned = alignGeneratedSections(profile, { ...empty, skills: ["Python", "Go"] });
    expect(aligned.skills).toEqual(["Python", "TypeScript", "React.js", "REST APIs"]);
  });
});

describe("profile normalization", () => {
  it("upgrades pipe-separated entries from older profiles", () => {
    const upgraded = normalizeProfile({
      education: ["State University | 2020 - 2024 | B.S. Computer Science | GPA: 3.8"],
      certifications: ["AWS Certified Developer | Amazon"],
      publications: ["Fast Search 2025 | IEEE Conf | https://example.com"],
    }, "id", "a@b.co");
    expect(upgraded.education[0]).toEqual({ institution: "State University", dates: "2020 - 2024", degree: "B.S. Computer Science", detail: "GPA: 3.8" });
    expect(upgraded.certifications[0]).toMatchObject({ name: "AWS Certified Developer", issuer: "Amazon" });
    expect(upgraded.publications[0]).toMatchObject({ title: "Fast Search", year: "2025", venue: "IEEE Conf", link: "https://example.com" });
  });
});

describe("latex", () => {
  it("renders a working project link and escapes URLs", () => {
    const latex = resumeLatex(profile, alignGeneratedSections(profile, empty));
    expect(latex).toContain("{\\href{https://example.com/a\\_b\\#x}{\\textit{[Project Link]}}}");
    expect(latex).not.toContain("\\\\href");
  });

  it("escapes LaTeX commands typed into the profile", () => {
    const latex = resumeLatex({ ...profile, fullName: "\\input{/etc/passwd}" }, alignGeneratedSections(profile, empty));
    expect(latex).not.toContain("\\input{");
  });

  it("omits empty optional sections", () => {
    const latex = resumeLatex(profile, alignGeneratedSections(profile, empty));
    expect(latex).not.toContain("\\section{Publications}");
  });
});

describe("latex spacing", () => {
  it("keeps spaces around bolded skills", () => {
    const latex = resumeLatex(profile, { ...alignGeneratedSections(profile, empty), summary: "Builds Python services daily." });
    expect(latex).toContain("Builds \\textbf{Python} services daily.");
  });
});

describe("job-aware guardrail", () => {
  it("rejects summary wording borrowed from the job posting", () => {
    const aligned = alignGeneratedSections(profile, { ...empty, summary: "Engineer who builds high-throughput React dashboards." }, ["Build high-throughput payment APIs"]);
    expect(aligned.summary).toBe(profile.summary);
  });

  it("keeps the original when a rewrite drops a number", () => {
    const withMetric: Profile = { ...profile, experiences: [{ ...profile.experiences[0], bullets: ["Built React dashboards for 40 sales teams"] }] };
    const aligned = alignGeneratedSections(withMetric, { ...empty, experiences: [{ ...withMetric.experiences[0], bullets: ["Built React dashboards for sales teams"] }] });
    expect(aligned.experiences[0].bullets).toEqual(["Built React dashboards for 40 sales teams"]);
  });
});
