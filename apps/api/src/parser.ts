/*
 * Plain-text resume parser (Phase 2: PDF/DOCX import).
 *
 * Not used by the main form-first workflow. It returns a loose profile whose
 * education, certifications and publications are plain strings;
 * normalizeProfile in profile.ts converts them to structured entries.
 */
import type { Experience, Project } from "./types.js";

export type ParsedProfile = {
  id: string;
  fullName: string;
  email: string;
  phone?: string;
  summary?: string;
  links: Record<string, string>;
  skills: string[];
  experiences: Experience[];
  projects: Project[];
  education: string[];
  certifications: string[];
  publications: string[];
};

/* -------------------------------------------------------------------------- */
/*                               PROFILE PARSER                               */
/* -------------------------------------------------------------------------- */

export async function parseProfile(
  source: string,
): Promise<ParsedProfile> {
  /*
   * Normalize PDF text before parsing.
   *
   * Important:
   * - PDF bullets may be U+2212 (−)
   * - PDF may contain non-breaking spaces
   * - PDF extraction may leave strange icon characters
   */

  const text = source
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/\u00a0/g, " ")
    .replace(/\u2212/g, "-")
    .replace(/\u2013/g, "-")
    .replace(/\u2014/g, "-")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

  const lines = text
    .split("\n")
    .map(line => line.trim())
    .filter(Boolean);

  /*
   * ---------------------------------------------------------------
   * SECTION SPLITTING
   * ---------------------------------------------------------------
   *
   * Use the existing robust section splitter instead of the
   * previous exact-match section parser.
   */

  const sections = splitSections(lines);

  /*
   * ---------------------------------------------------------------
   * HEADER
   * ---------------------------------------------------------------
   */

  const headerLines =
    sections.general
      ?.split("\n")
      .map(line => line.trim())
      .filter(Boolean) ?? [];

  const email =
    text.match(
      /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i,
    )?.[0] ?? "";

  const phone =
    text.match(
      /(?:\+91[\s-]?)?\d{10}/,
    )?.[0] ?? "";

  /*
   * The first meaningful line in the header is the candidate name.
   */

  const fullName =
    headerLines.find(line => {
      return (
        line.length > 2 &&
        !line.includes("@") &&
        !/\d{7,}/.test(line) &&
        !/portfolio|linkedin|github/i.test(line)
      );
    }) ?? "Candidate";

  /*
   * ---------------------------------------------------------------
   * SUMMARY
   * ---------------------------------------------------------------
   */

  const summary =
    sections.summary?.trim() ?? "";

  /*
   * ---------------------------------------------------------------
   * TECHNICAL SKILLS
   * ---------------------------------------------------------------
   */

  const skills =
    extractSkills(
      sections.skills ?? "",
    );

  /*
   * ---------------------------------------------------------------
   * EXPERIENCE
   * ---------------------------------------------------------------
   */

  const experiences =
    parseExperience(
      sections.experience ?? "",
    );

  /*
   * ---------------------------------------------------------------
   * PROJECTS
   * ---------------------------------------------------------------
   */

  const projects =
    parseProjects(
      sections.projects ?? "",
    );

  /*
   * ---------------------------------------------------------------
   * EDUCATION
   * ---------------------------------------------------------------
   */

  const education =
    parseEducationSection(
      sections.education,
    );

  /*
   * ---------------------------------------------------------------
   * CERTIFICATIONS
   * ---------------------------------------------------------------
   */

  const certifications =
    extractSectionLines(
      sections.certifications,
    );

  /*
   * ---------------------------------------------------------------
   * PUBLICATIONS
   * ---------------------------------------------------------------
   */

  const publications =
    parsePublicationSection(
      sections.publications,
    );

  /*
   * ---------------------------------------------------------------
   * LINKS
   * ---------------------------------------------------------------
   */

  const links: Record<string, string> = {};

  for (
    const match of text.matchAll(
      /https?:\/\/[^\s]+/g,
    )
  ) {
    const url =
      match[0]
        .replace(/[),.;]+$/, "")
        .trim();

    if (!url) {
      continue;
    }

    if (/github\.com/i.test(url)) {
      links.github = url;
    } else if (/linkedin\.com/i.test(url)) {
      links.linkedin = url;
    } else if (/leetcode\.com/i.test(url)) {
      links.leetcode = url;
    } else if (/netlify\.app|vercel\.app|portfolio/i.test(url)) {
      links.portfolio = url;
    } else {
      links[`link${Object.keys(links).length + 1}`] = url;
    }
  }
  return {
    id: "parsed-profile",
    fullName,
    email,
    phone,
    summary,
    skills,
    experiences,
    projects,
    education,
    certifications,
    publications,
    links,
  };
}


/* -------------------------------------------------------------------------- */
/*                              SECTION SPLITTER                              */
/* -------------------------------------------------------------------------- */

function splitSections(
  lines: string[],
): Record<string, string> {
  const result:
    Record<string, string[]> = {};

  let current =
    "general";

  result[current] = [];


  const headingMap:
    Record<string, string> = {

      /* Summary */

      summary:
        "summary",

      objective:
        "summary",

      profile:
        "summary",

      "professional summary":
        "summary",


      /* Experience */

      experience:
        "experience",

      "work experience":
        "experience",

      employment:
        "experience",

      "professional experience":
        "experience",

      "work history":
        "experience",


      /* Projects */

      projects:
        "projects",

      "personal projects":
        "projects",

      "academic projects":
        "projects",

      "selected projects":
        "projects",


      /* Education */

      education:
        "education",

      academics:
        "education",


      /* Skills */

      skills:
        "skills",

      "technical skills":
        "skills",

      "core skills":
        "skills",

      "technical skill":
        "skills",


      /* Certifications */

      certifications:
        "certifications",

      "certification":
        "certifications",

      "certifications & achievements":
        "certifications",

      "certification & achievements":
        "certifications",

      achievements:
        "certifications",

      certificates:
        "certifications",

      "certificates & achievements":
        "certifications",


      /* Publications */

      publications:
        "publications",

      publication:
        "publications",

      "research publications":
        "publications",

      "research publication":
        "publications",
    };


  for (const line of lines) {
    const normalized =
      line
        .replace(
          /^[^\p{L}\p{N}&]+/u,
          "",
        )
        .toLowerCase()
        .replace(/[:#]/g, "")
        .replace(/\s+/g, " ")
        .trim();


    const mapped =
      headingMap[normalized];


    if (mapped) {
      current = mapped;

      if (!result[current]) {
        result[current] = [];
      }

      continue;
    }


    result[current].push(
      line,
    );
  }


  return Object.fromEntries(
    Object.entries(result).map(
      ([key, value]) => [
        key,
        value.join("\n"),
      ],
    ),
  );
}


/* -------------------------------------------------------------------------- */
/*                              SKILLS PARSER                                 */
/* -------------------------------------------------------------------------- */

function extractSkills(
  text: string,
): string[] {
  if (!text.trim()) {
    return [];
  }

  const values: string[] = [];


  for (
    const rawLine
    of text.split("\n")
  ) {
    const line =
      rawLine.trim();

    if (!line) {
      continue;
    }


    const colon =
      line.indexOf(":");


    const content =
      colon >= 0
        ? line.slice(
            colon + 1,
          )
        : line;


    for (
      const value
      of content.split(
        /[,|]/,
      )
    ) {
      const skill =
        value
          .trim()
          .replace(
            BULLET_PREFIX,
            "",
          )
          .trim();


      if (
        skill &&
        !values.some(
          existing =>
            existing.toLowerCase() ===
            skill.toLowerCase(),
        )
      ) {
        values.push(skill);
      }
    }
  }


  return values;
}


/* -------------------------------------------------------------------------- */
/*                              BULLET HELPERS                                */
/* -------------------------------------------------------------------------- */

/*
 * IMPORTANT:
 *
 * Your PDF text extraction uses U+2212:
 *
 * −
 *
 * not the normal ASCII "-".
 *
 * It can also contain:
 *
 * • * ▪ ◦
 *
 * Therefore every parser must recognize all of them.
 */

const BULLET_PREFIX =
  /^(?:[-−–—•*▪◦·]\s*|\d+[.)]\s+)/;


function isBullet(
  line: string,
): boolean {
  return BULLET_PREFIX.test(
    line.trim(),
  );
}


function stripBullet(
  line: string,
): string {
  return line
    .trim()
    .replace(
      BULLET_PREFIX,
      "",
    )
    .trim();
}


/* -------------------------------------------------------------------------- */
/*                              DATE PARSER                                   */
/* -------------------------------------------------------------------------- */

function isDateRange(
  line: string,
): RegExpMatchArray | null {
  return line.match(
    /\b(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+)?(?:19|20)\d{2}\s*[-–—]\s*(?:(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:tember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(?:19|20)\d{2}|(?:19|20)\d{2}|present)\b/i,
  );
}


/* -------------------------------------------------------------------------- */
/*                         TECHNOLOGY LINE DETECTION                          */
/* -------------------------------------------------------------------------- */

function looksLikeTechnologyLine(
  line: string,
): boolean {
  const known = [
    "Python",
    "C++",
    "C#",
    "Java",
    "JavaScript",
    "TypeScript",
    "Go",
    "Rust",
    "SQL",
    "HTML",
    "CSS",
    "React",
    "React.js",
    "Next.js",
    "Node.js",
    "Express",
    "Express.js",
    "FastAPI",
    "Django",
    "Flask",
    "REST APIs",
    "GraphQL",
    "Microservices",
    "API Integration",
    "JWT Authentication",
    "Docker",
    "Kubernetes",
    "AWS",
    "Azure",
    "GCP",
    "EC2",
    "S3",
    "CloudFront",
    "ALB",
    "Git",
    "GitHub",
    "PostgreSQL",
    "MySQL",
    "MongoDB",
    "Redis",
    "Supabase",
    "Firebase",
    "OpenAI",
    "Ollama",
    "LLM",
    "LLMs",
    "LangChain",
    "LangGraph",
    "RAG",
    "Vector Databases",
    "Vector Embeddings",
    "Semantic Search",
    "SentenceTransformers",
    "Streamlit",
    "TensorFlow",
    "TFLite",
    "Hugging Face",
    "HuggingFace Hub",
    "PyTorch",
    "Pandas",
    "NumPy",
    "OpenCV",
    "Google Sheets API",
    "Scikit-learn",
    "Keras",
    "Nginx",
    "Tailwind CSS",
  ];


  const parts =
    line
      .split(/[,|]/)
      .map(x => x.trim())
      .filter(Boolean);


  if (
    parts.length < 2
  ) {
    return false;
  }


  const hits =
    parts.filter(
      part =>
        known.some(
          skill =>
            skill.toLowerCase() ===
            part.toLowerCase(),
        ),
    ).length;


  return (
    hits >=
    Math.max(
      2,
      Math.ceil(
        parts.length * 0.4,
      ),
    )
  );
}


/* -------------------------------------------------------------------------- */
/*                            EXPERIENCE PARSER                               */
/* -------------------------------------------------------------------------- */

function parseExperience(
  text: string,
): Experience[] {
  if (!text.trim()) {
    return [];
  }


  const lines =
    text
      .split("\n")
      .map(line =>
        line.trim(),
      )
      .filter(Boolean);


  const experiences:
    Experience[] = [];


  let i = 0;


  while (
    i < lines.length
  ) {
    const line =
      lines[i];


    const dateMatch =
      isDateRange(line);


    /*
     * Format:
     *
     * AI Engineer        July 2026 – Present
     * Example Corp, Austin, TX
     * − bullet
     */

    if (
      !isBullet(line) &&
      dateMatch
    ) {
      const dates =
        dateMatch[0].trim();


      const title =
        line
          .replace(
            dateMatch[0],
            "",
          )
          .replace(
            /\s*[|,:]+\s*$/,
            "",
          )
          .trim();


      let resolvedTitle =
        title;


      let company =
        "";


      /*
       * If date is alone:
       *
       * AI Engineer
       * July 2026 – Present
       */

      if (
        !resolvedTitle &&
        i > 0 &&
        !isBullet(
          lines[i - 1],
        )
      ) {
        resolvedTitle =
          lines[i - 1];
      }


      /*
       * Company normally follows
       * the date line.
       */

      let nextIndex =
        i + 1;


      if (
        nextIndex <
          lines.length &&
        !isBullet(
          lines[nextIndex],
        ) &&
        !isDateRange(
          lines[nextIndex],
        )
      ) {
        company =
          lines[nextIndex];

        nextIndex++;
      }


      const bullets:
        string[] = [];


      /*
       * Read bullets until
       * next experience.
       */

      while (
        nextIndex <
        lines.length
      ) {
        const next =
          lines[nextIndex];


        if (
          !isBullet(next) &&
          isDateRange(next)
        ) {
          break;
        }


        if (
          isBullet(next)
        ) {
          bullets.push(
            stripBullet(next),
          );
        } else if (
          bullets.length > 0
        ) {
          /*
           * Wrapped PDF bullet.
           */

          bullets[
            bullets.length - 1
          ] =
            `${bullets[bullets.length - 1]} ${next}`
              .replace(
                /\s+/g,
                " ",
              )
              .trim();
        }


        nextIndex++;
      }


      if (
        resolvedTitle ||
        company ||
        bullets.length
      ) {
        experiences.push({
          id:
            `exp-${experiences.length}`,

          company,

          title:
            resolvedTitle,

          dates,

          bullets,
        });
      }


      i =
        nextIndex;

      continue;
    }


    /*
     * Defensive format:
     *
     * Software Engineer | Acme | 2025 - Present
     */

    if (
      !isBullet(line)
    ) {
      const pipeParts =
        line
          .split("|")
          .map(x => x.trim())
          .filter(Boolean);


      const inlineDate =
        pipeParts
          .map(part =>
            isDateRange(part),
          )
          .find(Boolean);


      if (
        pipeParts.length >= 3 &&
        inlineDate
      ) {
        const dates =
          inlineDate[0].trim();


        const title =
          pipeParts[0];


        const company =
          pipeParts[1];


        const bullets:
          string[] = [];


        let nextIndex =
          i + 1;


        while (
          nextIndex <
          lines.length
        ) {
          const next =
            lines[nextIndex];


          if (
            !isBullet(next)
          ) {
            break;
          }


          bullets.push(
            stripBullet(next),
          );


          nextIndex++;
        }


        experiences.push({
          id:
            `exp-${experiences.length}`,

          title,

          company,

          dates,

          bullets,
        });


        i =
          nextIndex;

        continue;
      }
    }


    i++;
  }


  return experiences;
}


/* -------------------------------------------------------------------------- */
/*                              PROJECT PARSER                                */
/* -------------------------------------------------------------------------- */

function parseProjects(
  text: string,
): Project[] {
  if (!text.trim()) {
    return [];
  }


  const lines =
    text
      .split("\n")
      .map(line =>
        line.trim(),
      )
      .filter(Boolean);


  const projects:
    Project[] = [];


  let current:
    Project | null = null;


  for (
    const line
    of lines
  ) {
    /*
     * Bullet
     */

    if (
      isBullet(line)
    ) {
      if (current) {
        current.bullets.push(
          stripBullet(line),
        );
      }

      continue;
    }


    /*
     * Technologies:
     * Python, FastAPI...
     */

    if (
      current &&
      current.technologies.length === 0 &&
      (
        /^technologies?\s*:/i.test(
          line,
        ) ||
        /^tech stack\s*:/i.test(
          line,
        )
      )
    ) {
      current.technologies =
        line
          .replace(
            /^technologies?\s*:/i,
            "",
          )
          .replace(
            /^tech stack\s*:/i,
            "",
          )
          .split(/[,|]/)
          .map(
            value =>
              value.trim(),
          )
          .filter(Boolean);

      continue;
    }


    /*
     * Plain technology line
     */

    if (
      current &&
      current.technologies.length === 0 &&
      looksLikeTechnologyLine(
        line,
      )
    ) {
      current.technologies =
        line
          .split(/[,|]/)
          .map(
            value =>
              value.trim(),
          )
          .filter(Boolean);

      continue;
    }


    /*
     * New project after
     * previous project has bullets.
     */

    if (
      current &&
      current.bullets.length > 0
    ) {
      projects.push(
        current,
      );


      current = {
        id:
          `proj-${projects.length}`,

        name:
          cleanProjectName(
            line,
          ),

        technologies: [],

        bullets: [],
      };


      continue;
    }


    /*
     * First project.
     */

    if (!current) {
      current = {
        id:
          `proj-${projects.length}`,

        name:
          cleanProjectName(
            line,
          ),

        technologies: [],

        bullets: [],
      };


      continue;
    }


    /*
     * If we reach here,
     * treat text as a bullet
     * even if PDF lost the
     * bullet marker.
     */

    current.bullets.push(
      line,
    );
  }


  if (current) {
    projects.push(
      current,
    );
  }


  return projects.filter(
    project =>
      Boolean(
        project.name ||
        project.bullets.length,
      ),
  );
}


function cleanProjectName(
  line: string,
): string {
  return line
    .replace(
      /\s+§.*$/,
      "",
    )
    .replace(
      /\s+\x12.*$/,
      "",
    )
    .trim();
}


/* -------------------------------------------------------------------------- */
/*                             EDUCATION PARSER                               */
/* -------------------------------------------------------------------------- */

function parseEducationSection(
  section?: string,
): string[] {
  const lines =
    (section || "")
      .split("\n")
      .map(line =>
        line.trim(),
      )
      .filter(Boolean);


  if (
    lines.length === 0
  ) {
    return [];
  }


  const result:
    string[] = [];


  let i = 0;


  while (
    i < lines.length
  ) {
    const line =
      lines[i];


    const date =
      isDateRange(line);


    /*
     * Example:
     *
     * Jamia Millia Islamia       2022 – 2026
     */

    if (date) {
      const institution =
        line
          .replace(
            date[0],
            "",
          )
          .trim();


      const dates =
        date[0].trim();


      const degree =
        lines[i + 1] &&
        !isDateRange(
          lines[i + 1],
        )
          ? lines[i + 1]
          : "";


      const detail =
        lines[i + 2] &&
        /^(?:CPI|CGPA|GPA)\s*:/i.test(
          lines[i + 2],
        )
          ? lines[i + 2]
          : "";


      if (institution) {
        result.push(
          [
            institution,
            dates,
            degree,
            detail,
          ]
            .filter(Boolean)
            .join(" | "),
        );
      }


      i += 1;


      if (degree) {
        i++;
      }


      if (detail) {
        i++;
      }


      continue;
    }


    result.push(
      stripBullet(line),
    );


    i++;
  }


  return result;
}


/* -------------------------------------------------------------------------- */
/*                           PUBLICATION PARSER                               */
/* -------------------------------------------------------------------------- */

function parsePublicationSection(
  section?: string,
): string[] {
  const lines =
    (section || "")
      .split("\n")
      .map(line =>
        line.trim(),
      )
      .filter(Boolean);


  if (
    lines.length === 0
  ) {
    return [];
  }


  const result:
    string[] = [];


  let i = 0;


  while (
    i < lines.length
  ) {
    const line =
      stripBullet(
        lines[i],
      );


    /*
     * Publication title + year
     */

    const yearMatch =
      line.match(
        /\b(?:19|20)\d{2}\b\s*$/,
      );


    if (
      yearMatch &&
      i + 1 <
        lines.length
    ) {
      const next =
        stripBullet(
          lines[i + 1],
        );


      result.push(
        `${line} | ${next}`,
      );


      i += 2;

      continue;
    }


    result.push(
      line,
    );


    i++;
  }


  return result;
}


/* -------------------------------------------------------------------------- */
/*                         SIMPLE SECTION PARSER                              */
/* -------------------------------------------------------------------------- */

function extractSectionLines(
  section?: string,
): string[] {
  if (
    !section?.trim()
  ) {
    return [];
  }


  return section
    .split("\n")
    .map(line =>
      stripBullet(line),
    )
    .filter(Boolean);
}
