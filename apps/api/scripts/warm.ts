/*
 * Compile one sample resume so Tectonic downloads its LaTeX packages now.
 * Run while building the Docker image: otherwise the first user's PDF waits
 * minutes for the download. Also proves the PDF toolchain works.
 * Usage: npm run warm
 */
import { resumeLatex } from "../src/latex.js";
import { compileLatex, removeRender } from "../src/render.js";
import { normalizeProfile, profileSchema } from "../src/profile.js";
import type { ResumeSections } from "../src/types.js";

const profile = profileSchema.parse(normalizeProfile({
  fullName: "Sample Person",
  email: "sample@example.com",
  phone: "555-010-0100",
  location: "Austin, TX",
  links: { github: "https://github.com/example", linkedin: "https://linkedin.com/in/example" },
  summary: "Engineer who builds APIs & data tools (100% test coverage, $0 downtime).",
  skillGroups: [{ label: "Languages", skills: ["Python", "C#", "SQL"] }],
  experiences: [{
    id: "exp-1", title: "Engineer", company: "Example Corp", dates: "2024 - Present",
    bullets: ["Built REST APIs with Python_3 used by 40 analysts", "Cut costs by 30% & load time #1"],
  }],
  projects: [{ id: "proj-1", name: "Search", technologies: ["Python"], url: "https://example.com", bullets: ["Indexed 50k documents"] }],
  education: [{ institution: "State University", degree: "B.S. Computer Science", dates: "2019 - 2023" }],
  certifications: [{ name: "Example Certificate", issuer: "Example Org", link: "https://example.com/cert" }],
  publications: [{ title: "Example Paper", year: "2023", venue: "Example Journal", link: "https://example.com/paper" }],
}, "00000000-0000-4000-8000-000000000002", ""));

const sections: ResumeSections = {
  summary: profile.summary || "",
  skills: profile.skills,
  experiences: profile.experiences,
  projects: profile.projects,
  education: profile.education || [],
  certifications: profile.certifications || [],
  publications: profile.publications || [],
  missingRequirements: [],
};

const started = Date.now();
const { pdfPath, dir } = await compileLatex(resumeLatex(profile, sections));
console.log(`Tectonic is ready: compiled ${pdfPath} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
await removeRender(dir);
