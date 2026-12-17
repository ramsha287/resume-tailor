/*
 * Manual check for the plain-text resume parser (Phase 2 import).
 * Usage: npx tsx check.ts [path-to-resume.txt]
 */
import fs from "node:fs";
import { parseProfile } from "./src/parser.js";
import { normalizeProfile } from "./src/profile.js";

const file = process.argv[2] || "../../samples/sample-resume.txt";
const parsed = await parseProfile(fs.readFileSync(file, "utf8"));
console.log(JSON.stringify(normalizeProfile(parsed, "check", ""), null, 2));
