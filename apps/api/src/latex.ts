import type {
  Certification,
  Education,
  Profile,
  Publication,
  ResumeSections,
  SkillGroup,
} from "./types.js";

export const TEMPLATE_KEY = "classic-a4";

/* -------------------------------------------------------------------------- */
/*                              ESCAPING                                      */
/* -------------------------------------------------------------------------- */

function cleanText(value: unknown): string {
  return String(value ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim();
}

/** Plain text that is safe anywhere in the document. */
function tex(value: unknown): string {
  return escapeTex(cleanText(value));
}

/** Escape without trimming, so spaces around bolded terms survive. */
function escapeTex(value: string): string {
  return value
    .replace(/\\/g, "\u0000")
    .replace(/([{}%$&#_])/g, "\\$1")
    .replace(/~/g, "\\textasciitilde{}")
    .replace(/\^/g, "\\textasciicircum{}")
    .replace(/\u0000/g, "\\textbackslash{}");
}

/**
 * A URL that is safe inside \href, including inside another macro's argument.
 * Only web, mail and phone links are allowed; anything else is dropped.
 */
function safeUrl(value: unknown): string {
  let url = cleanText(value).replace(/\s+/g, "");
  if (!url) return "";
  if (!/^(https?:|mailto:|tel:)/i.test(url)) {
    if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(url)) url = `https://${url}`;
    else return "";
  }
  return url.replace(/[{}\\^~]/g, "").replace(/([%#&_$])/g, "\\$1");
}

function link(url: unknown, label: string): string {
  const safe = safeUrl(url);
  return safe ? `\\href{${safe}}{${label}}` : "";
}

/** Escaped text with the given terms in bold (used to highlight skills). */
function richText(value: unknown, terms: string[] = []): string {
  const source = cleanText(value);
  const ordered = [...new Set(terms.map(term => term.trim()).filter(term => term.length > 1))]
    .sort((a, b) => b.length - a.length);
  if (ordered.length === 0) return tex(source);

  const pattern = new RegExp(
    `(?<![\\w+#])(${ordered.map(term => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})(?![\\w+#])`,
    "gi",
  );

  return source
    .split(pattern)
    .map(part => (ordered.some(term => term.toLowerCase() === part.toLowerCase()) ? `\\textbf{${escapeTex(part)}}` : escapeTex(part)))
    .join("");
}

/* -------------------------------------------------------------------------- */
/*                              SKILL GROUPS                                  */
/* -------------------------------------------------------------------------- */

/* Used only when the candidate has not grouped their own skills. */
const DEFAULT_GROUPS: SkillGroup[] = [
  { label: "Programming", skills: ["Python", "C", "C++", "C#", "Java", "JavaScript", "TypeScript", "Go", "Rust", "SQL", "Kotlin", "Swift", "Ruby", "PHP"] },
  { label: "Backend", skills: ["FastAPI", "Django", "Flask", "Node.js", "Express", "Express.js", "Spring Boot", "REST APIs", "GraphQL", "Microservices", "API Integration", "JWT Authentication"] },
  { label: "AI & ML", skills: ["LLMs", "LLM", "AI Agents", "Prompt Engineering", "RAG", "Semantic Search", "Vector Embeddings", "Vector Databases", "Hugging Face", "HuggingFace Hub", "LangChain", "LangGraph", "TensorFlow", "TFLite", "Keras", "PyTorch", "Scikit-learn", "NLP", "Machine Learning", "Deep Learning", "Model Evaluation", "Pandas", "NumPy", "OpenCV"] },
  { label: "Databases", skills: ["PostgreSQL", "MySQL", "MongoDB", "Redis", "FAISS", "SQLite", "Supabase", "Firebase", "DynamoDB"] },
  { label: "Cloud & Tools", skills: ["AWS", "Azure", "GCP", "Docker", "Kubernetes", "Linux", "Nginx", "EC2", "S3", "CloudFront", "ALB", "Git", "GitHub", "CI/CD", "Terraform"] },
  { label: "Frontend", skills: ["HTML", "CSS", "React", "React.js", "Next.js", "Tailwind CSS", "Vue", "Angular"] },
  { label: "Engineering", skills: ["Data Structures", "Algorithms", "Async Processing", "API Design", "Debugging", "Testing", "System Design"] },
];

/**
 * Group the tailored skill list for display. Skills keep the tailored order
 * (most relevant first) inside each group; ungrouped skills go under "Other".
 */
function groupSkills(skills: string[], groups: SkillGroup[] | undefined): SkillGroup[] {
  const source = groups && groups.length > 0 ? groups : DEFAULT_GROUPS;
  const lower = (value: string) => value.toLowerCase();
  const used = new Set<string>();

  const result = source
    .map(group => {
      const members = new Set(group.skills.map(lower));
      const values = skills.filter(skill => members.has(lower(skill)) && !used.has(lower(skill)));
      values.forEach(skill => used.add(lower(skill)));
      return { label: group.label, skills: values };
    })
    .filter(group => group.skills.length > 0);

  const other = skills.filter(skill => !used.has(lower(skill)));
  if (other.length > 0) result.push({ label: result.length ? "Other" : "Skills", skills: other });
  return result;
}

/* -------------------------------------------------------------------------- */
/*                              BLOCKS                                        */
/* -------------------------------------------------------------------------- */

function bulletList(values: string[], boldTerms: string[]): string {
  const items = values.map(value => value.trim()).filter(Boolean);
  if (items.length === 0) return "";
  return ["\\resumeItemListStart", ...items.map(item => `\\resumeItem{${richText(item, boldTerms)}}`), "\\resumeItemListEnd"].join("\n");
}

/** Arguments are already-escaped LaTeX. */
function subheading(title: string, right: string, subtitle: string, secondRight: string): string {
  return `\\resumeSubheading\n    {${title}}\n    {${right}}\n    {${subtitle}}\n    {${secondRight}}`;
}

function educationBlock(entry: Education): string {
  return subheading(tex(entry.institution), tex(entry.dates), tex(entry.degree), tex(entry.detail || ""));
}

function certificationBlock(entry: Certification): string {
  const details = [entry.issuer, entry.credential].filter(Boolean).map(tex).join(" -- ");
  const view = link(entry.link, "\\textit{View}");
  return `\\resumeItem{${tex(entry.name)}${details ? ` -- ${details}` : ""}${view ? ` \\hfill ${view}` : ""}}`;
}

function publicationBlock(entry: Publication): string {
  return `\\resumePublication\n    {${tex(entry.title)}}\n    {${tex(entry.year || "")}}\n    {${tex(entry.venue || "")}}\n    {${link(entry.link, "\\small Link")}}`;
}

function section(title: string, content: string): string {
  return content.trim() ? `\n\\section{${title}}\n${content}\n` : "";
}

/* -------------------------------------------------------------------------- */
/*                            MAIN RENDERER                                   */
/* -------------------------------------------------------------------------- */

/**
 * Build the resume document. Every value is escaped here, so the output never
 * contains LaTeX the candidate or the model wrote directly.
 */
export function resumeLatex(profile: Profile, sections: ResumeSections): string {
  const links = profile.links || {};
  const phoneDigits = cleanText(profile.phone).replace(/[^\d+]/g, "");

  const header = [
    profile.phone ? (phoneDigits ? `\\href{tel:${phoneDigits}}{\\faPhone~${tex(profile.phone)}}` : tex(profile.phone)) : "",
    profile.email ? link(`mailto:${profile.email}`, `\\faEnvelope~${tex(profile.email)}`) : "",
    profile.location ? `\\faMapMarker*~${tex(profile.location)}` : "",
    link(links.linkedin, "\\faLinkedin~LinkedIn"),
    link(links.github, "\\faGithub~GitHub"),
    link(links.portfolio, "\\faGlobe~Portfolio"),
    link(links.leetcode, "\\faCode~LeetCode"),
  ].filter(Boolean).join(" $|$ ");

  const skills = sections.skills.map(skill => skill.trim()).filter(Boolean);
  const skillLines = groupSkills(skills, profile.skillGroups)
    .map(group => `\\textbf{${tex(group.label)}:} ${group.skills.map(tex).join(", ")}`)
    .join(" \\\\\n");

  const experienceBlocks = sections.experiences.map(experience =>
    [
      subheading(tex(experience.title), tex(experience.dates), tex(experience.company), ""),
      bulletList(experience.bullets, skills),
    ].filter(Boolean).join("\n\n"),
  );

  const projectBlocks = sections.projects.map(project =>
    [
      subheading(
        tex(project.name),
        link(project.url, "\\textit{[Project Link]}"),
        `\\textit{${tex(project.technologies.join(", "))}}`,
        "",
      ),
      bulletList(project.bullets, [...skills, ...project.technologies]),
    ].filter(Boolean).join("\n\n"),
  );

  const listed = (blocks: string[], separator = "\n") =>
    blocks.length ? `\\resumeSubHeadingListStart\n${blocks.join(separator)}\n\\resumeSubHeadingListEnd\n\\vspace{5pt}` : "";

  const body = [
    section("Summary", sections.summary.trim() ? `\\small{\n${richText(sections.summary, skills)}\n}\n\\vspace{-6pt}` : ""),
    section(
      "Technical Skills",
      skillLines ? `\\begin{itemize}[leftmargin=0.15in, label={}]\n\\small{\n\\item{\n${skillLines}\n}\n}\n\\end{itemize}\n\\vspace{-8pt}` : "",
    ),
    section("Experience", listed(experienceBlocks, "\n\n\\vspace{5pt}\n\n")),
    section("Projects", listed(projectBlocks, "\n\n\\vspace{5pt}\n\n")),
    section("Education", listed(sections.education.map(educationBlock))),
    section(
      "Certifications",
      sections.certifications.length
        ? `\\resumeItemListStart\n${sections.certifications.map(certificationBlock).join("\n")}\n\\resumeItemListEnd\n\\vspace{-4pt}`
        : "",
    ),
    section("Publications", listed(sections.publications.map(publicationBlock))),
  ].join("");

  return String.raw`\documentclass[a4paper,10pt]{article}

\usepackage[T1]{fontenc}
\usepackage{lmodern}
\usepackage{latexsym}
\usepackage[empty]{fullpage}
\usepackage{titlesec}
\usepackage[usenames,dvipsnames]{color}
\usepackage{enumitem}
\usepackage[hidelinks]{hyperref}
\usepackage{fancyhdr}
\usepackage[english]{babel}
\usepackage{tabularx}
\usepackage{fontawesome5}
\usepackage{geometry}
\usepackage{microtype}

\geometry{margin=0.2in}
\urlstyle{same}
\raggedbottom
\raggedright
\setlength{\tabcolsep}{0in}

\titleformat{\section}
  {\vspace{-7pt}\scshape\raggedright\large}
  {}{0em}{}
  [\color{black}\titlerule \vspace{-4pt}]

\pagestyle{fancy}
\fancyhf{}
\fancyfoot{}
\renewcommand{\headrulewidth}{0pt}
\renewcommand{\footrulewidth}{0pt}

\newcommand{\resumeItem}[1]{
  \item\footnotesize{#1 \vspace{-2pt}}
}

\newcommand{\resumeSubheading}[4]{
  \vspace{-2pt}
  \item
  \begin{tabular*}{0.97\textwidth}[t]
    {l@{\extracolsep{\fill}}r}
    \textbf{#1} & \small #2 \\
    \textit{\small #3} & \textit{\small #4}
  \end{tabular*}
  \vspace{-8pt}
}

\newcommand{\resumePublication}[4]{
  \vspace{-2pt}
  \item
  \begin{tabular*}{0.97\textwidth}[t]
    {l@{\extracolsep{\fill}}r}
    \textbf{#1} & \small #2 \\
    \textit{\small #3} & #4
  \end{tabular*}
  \vspace{-8pt}
}

\newcommand{\resumeSubHeadingListStart}{
  \begin{itemize}[leftmargin=0.15in, label={}]
}

\newcommand{\resumeSubHeadingListEnd}{
  \end{itemize}
  \vspace{-12pt}
}

\newcommand{\resumeItemListStart}{
  \begin{itemize}[label=$-$]
}

\newcommand{\resumeItemListEnd}{
  \end{itemize}
  \vspace{-5pt}
}

\begin{document}

\begin{center}
  \textbf{\Huge \scshape ${tex(profile.fullName)}} \\[5pt]
  ${header || " "}
\end{center}

\vspace{4pt}
${body}
\end{document}
`;
}
