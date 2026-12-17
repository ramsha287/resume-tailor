import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { access, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { constants } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const exec = promisify(execFile);

const BINARY = process.platform === "win32" ? "tectonic.exe" : "tectonic";

/* apps/api, whichever folder the API was started from. */
const API_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/**
 * Find the Tectonic executable. Files that exist win; the bare command
 * (resolved through PATH) is the last resort.
 *
 * Priority:
 * 1. TECTONIC_BIN from .env
 * 2. tectonic(.exe) in the project root
 * 3. tectonic(.exe) in apps/api or apps/api/bin
 * 4. tectonic(.exe) on PATH
 */
function compilerCandidates(): string[] {
  const candidates = [
    process.env.TECTONIC_BIN?.trim(),
    path.join(API_DIR, "..", "..", BINARY),
    path.join(API_DIR, BINARY),
    path.join(API_DIR, "bin", BINARY),
    path.join(process.cwd(), BINARY),
  ];

  return candidates.filter(
    (value, index, values): value is string =>
      Boolean(value) && values.indexOf(value) === index,
  );
}

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Find the executable.
 *
 * Bare commands are allowed because Windows/Linux can resolve them through
 * PATH. Explicit paths are checked before use.
 */
async function findTectonic(): Promise<string> {
  const configured = process.env.TECTONIC_BIN?.trim();

  for (const candidate of compilerCandidates()) {
    if (await fileExists(candidate)) return candidate;
  }

  if (configured) {
    console.warn(`TECTONIC_BIN points to a missing file (${configured}); trying "${BINARY}" on PATH.`);
  }

  // ENOENT from execFile is turned into a clear message by cleanCompilerError.
  return BINARY;
}

/**
 * Extract the useful part of Tectonic's output.
 *
 * Tectonic writes many informational messages while downloading its bundle.
 * Those messages are not useful to the user when compilation fails.
 */
function cleanCompilerError(error: any): string {
  const stderr =
    typeof error?.stderr === "string"
      ? error.stderr.trim()
      : "";

  const stdout =
    typeof error?.stdout === "string"
      ? error.stdout.trim()
      : "";

  const message =
    typeof error?.message === "string"
      ? error.message.trim()
      : "";

  const output = [stderr, stdout]
    .filter(Boolean)
    .join("\n");

  if (error?.code === "ETIMEDOUT") {
    return (
      "Tectonic took too long to compile the resume. " +
      "The first compilation may need to download the LaTeX bundle. " +
      "Run the PDF generation again after the download has progressed."
    );
  }

  if (error?.code === "ENOENT") {
    return (
      "Tectonic executable was not found. " +
      "Put tectonic.exe in the project root, add it to PATH, or set TECTONIC_BIN in apps/api/.env, then restart the API."
    );
  }

  /**
   * Remove noisy informational download lines.
   */
  const usefulLines = output
    .split(/\r?\n/)
    .filter(line => {
      const normalized = line.trim().toLowerCase();

      if (!normalized) return false;

      if (normalized.startsWith("note: downloading")) {
        return false;
      }

      if (normalized.startsWith("note: generating format")) {
        return false;
      }

      if (normalized.startsWith("note: rerunning")) {
        return false;
      }

      return true;
    });

  if (usefulLines.length > 0) {
    return usefulLines.slice(-20).join("\n");
  }

  return message || "Tectonic failed to compile the PDF.";
}

const RENDER_ROOT = path.join(process.cwd(), "tmp", "renders");

/** Delete one render folder. Safe to call more than once. */
export async function removeRender(dir: string): Promise<void> {
  if (!path.resolve(dir).startsWith(path.resolve(RENDER_ROOT))) return;
  await rm(dir, { recursive: true, force: true });
}

/** Delete render folders left behind by crashes or aborted downloads. */
export async function sweepOldRenders(maxAgeMs = 60 * 60 * 1000): Promise<void> {
  let entries: string[] = [];
  try {
    entries = await readdir(RENDER_ROOT);
  } catch {
    return;
  }
  const cutoff = Date.now() - maxAgeMs;
  await Promise.all(entries.map(async name => {
    const dir = path.join(RENDER_ROOT, name);
    try {
      if ((await stat(dir)).mtimeMs < cutoff) await removeRender(dir);
    } catch {
      // already gone
    }
  }));
}

/**
 * Compile server-generated LaTeX into a PDF.
 * The caller must call removeRender(dir) once the PDF has been sent.
 */
export async function compileLatex(latex: string): Promise<{ pdfPath: string; dir: string }> {
  const id = randomUUID();

  const dir = path.join(RENDER_ROOT, id);

  const source = path.join(dir, "resume.tex");
  const output = path.join(dir, "resume.pdf");

  await mkdir(dir, {
    recursive: true,
  });

  await writeFile(
    source,
    latex,
    "utf8",
  );

  const compiler = await findTectonic();

  try {
    await exec(
      compiler,
      [
        // Disables shell escape and other features unsafe for untrusted input.
        "--untrusted",
        "--keep-logs",
        "--outdir",
        dir,
        source,
      ],
      {
        cwd: dir,

        /**
         * First-time Tectonic compilation can take considerably longer
         * because the LaTeX bundle has to be downloaded.
         *
         * Five minutes is intentionally used here instead of 60 seconds.
         */
        timeout: 5 * 60 * 1000,

        windowsHide: true,

        /**
         * Tectonic can produce substantial diagnostic output.
         */
        maxBuffer: 10 * 1024 * 1024,
      },
    );
  } catch (error: any) {
    await removeRender(dir);
    throw new Error(
      `PDF compilation failed: ${cleanCompilerError(error)}`,
    );
  }

  /**
   * Tectonic can occasionally exit without producing the expected file.
   * Never tell the extension that a PDF exists unless it actually does.
   */
  if (!(await fileExists(output))) {
    await removeRender(dir);
    throw new Error(
      "PDF compilation completed but no PDF file was produced. " +
      "Check the LaTeX source and Tectonic logs.",
    );
  }

  return { pdfPath: output, dir };
}
