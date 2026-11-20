import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const args = process.argv.slice(2);
if (args.length === 0 || args.length % 2 !== 0) {
  throw new Error("Usage: node prepare-changelog.mjs vX.Y.Z GIT_RANGE [vX.Y.Z GIT_RANGE ...]");
}

const file = "CHANGELOG.md";
const releaseHeading = "## Releases";
const original = readFileSync(file, "utf8");
const start = original.indexOf(releaseHeading);
if (start < 0 || original.indexOf(releaseHeading, start + 1) >= 0 || (start > 0 && original[start - 1] !== "\n")) {
  throw new Error("CHANGELOG.md must contain exactly one Releases heading");
}
const bodyStart = original.indexOf("\n", start) + 1;
const followingHeading = /^## /m.exec(original.slice(bodyStart));
const end = followingHeading ? bodyStart + followingHeading.index : original.length;

const existing = original.slice(bodyStart, end).trim();
const sections = new Map();
for (const section of existing ? existing.split(/(?=^### v\d+\.\d+\.\d+$)/m) : []) {
  const trimmed = section.trim();
  if (!trimmed) continue;
  const match = /^### (v\d+\.\d+\.\d+)\n/.exec(trimmed);
  if (!match) throw new Error("Generated changelog contains an unrecognized section");
  sections.set(match[1], trimmed);
}

for (let index = 0; index < args.length; index += 2) {
  const [tag, range] = args.slice(index, index + 2);
  if (!/^v\d+\.\d+\.\d+$/.test(tag) || !range) {
    throw new Error(`Invalid version or Git range: ${tag} ${range}`);
  }
  const records = execFileSync("git", ["log", "--reverse", "--format=%s%x00%an", range], { encoding: "utf8" })
    .split("\n").filter(Boolean).map((line) => line.split("\0"));
  if (records.length === 0 || records.some(([subject, author]) => !subject || !author)) {
    throw new Error(`No commit subjects and authors found for ${tag} in ${range}`);
  }
  const changes = records.map(([subject]) => `- ${subject}`).join("\n");
  const authors = [...new Set(records.map(([, author]) => author))].sort((a, b) => a.localeCompare(b))
    .map((author) => `- ${author}`).join("\n");
  sections.set(tag, `### ${tag}\n\n#### Changes\n\n${changes}\n\n#### Authors\n\n${authors}`);
}

const versions = [...sections.keys()].sort((left, right) => {
  const a = left.slice(1).split(".").map(Number);
  const b = right.slice(1).split(".").map(Number);
  for (let index = 0; index < 3; index++) if (a[index] !== b[index]) return b[index] - a[index];
  return 0;
});
const generated = `\n${versions.map((tag) => sections.get(tag)).join("\n\n")}\n${followingHeading ? "\n" : ""}`;
const updated = original.slice(0, bodyStart) + generated + original.slice(end);
if (updated !== original) writeFileSync(file, updated);
