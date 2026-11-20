import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const [generatedPath, outputPath, tag, previousTag = ""] = process.argv.slice(2);
if (!generatedPath || !outputPath || !/^v\d+\.\d+\.\d+$/.test(tag)) {
  throw new Error("Usage: node build-notes.mjs GENERATED_JSON OUTPUT_MD vX.Y.Z [PREVIOUS_TAG]");
}

const range = previousTag ? `${previousTag}..${tag}` : tag;
const subjects = execFileSync("git", ["log", "--reverse", "--format=%s", range], { encoding: "utf8" })
  .split("\n").map((subject) => subject.trim()).filter(Boolean);
const generated = generatedPath === "-"
  ? { body: `## Changes\n\n${subjects.map((subject) => `- ${subject}`).join("\n")}` }
  : JSON.parse(readFileSync(generatedPath, "utf8"));
const authors = [...new Set(execFileSync("git", ["log", "--format=%an", range], { encoding: "utf8" })
  .split("\n").map((name) => name.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b));
let migration = "";
try {
  const changelog = execFileSync("git", ["show", `${tag}:CHANGELOG.md`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  if (changelog.includes("### Upgrade an existing installation") && process.env.GITHUB_REPOSITORY) {
    migration = `## Migration\n\nFollow the [upgrade instructions](https://github.com/${process.env.GITHUB_REPOSITORY}/blob/${tag}/CHANGELOG.md#upgrade-an-existing-installation) before loading sessions created by an earlier SDK.`;
  }
} catch {
  // Legacy tags may not contain a changelog.
}

const packages = [
  `- JavaScript: \`gma-api-sdk-${tag}-javascript.tar.gz\``,
  `- TypeScript: \`gma-api-sdk-${tag}-typescript.tar.gz\``,
  `- Go: \`gma-api-sdk-${tag}-go.tar.gz\``,
  "- Integrity: `SHA256SUMS.txt`",
].join("\n");
const authorList = (authors.length ? authors.map((name) => `- ${name}`) : ["- No commit authors found in this range."]).join("\n");
const body = [
  String(generated.body || "").trim(),
  migration,
  `## Source packages\n\n${packages}`,
  `## Authors\n\n${authorList}`,
].filter(Boolean).join("\n\n");

writeFileSync(outputPath, `${body}\n`);
