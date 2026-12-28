// Evaluates retrieval quality (found-in-top-3 and abstention rate) against
// evals/retrieval.json using the deterministic offline embedder (no network needed).
// Fails with exit code 1 if either metric drops below target.
import { readFileSync } from "node:fs";
import {
  cosineSimilarity,
  deterministicEmbed,
} from "../src/embed.ts";
import {
  DEMO_ORG_POLICIES,
  LOWER_LIMIT_ORG_POLICIES,
} from "../src/policies.ts";

const evalSpec = JSON.parse(readFileSync("evals/retrieval.json", "utf8"));
const threshold = evalSpec.threshold ?? 0.45;

function buildCorpus(docs) {
  const rows = [];
  for (const doc of docs) {
    for (let i = 0; i < doc.rules.length; i++) {
      rows.push({
        document: doc.documentId,
        line: i + 1,
        content: doc.rules[i],
        embedding: deterministicEmbed(doc.rules[i]),
      });
    }
  }
  return rows;
}

const corpora = {
  "demo-org": buildCorpus(DEMO_ORG_POLICIES),
  "other-org": buildCorpus(LOWER_LIMIT_ORG_POLICIES),
};

let answerableTotal = 0;
let foundInTop3 = 0;
let abstainTotal = 0;
let abstainedCorrectly = 0;

for (const item of evalSpec.questions) {
  const corpus = corpora[item.company];
  const qVec = deterministicEmbed(item.question);
  const scored = corpus
    .map((p) => ({
      ...p,
      similarity: cosineSimilarity(qVec, p.embedding),
    }))
    .sort((a, b) => b.similarity - a.similarity);

  const top3 = scored.slice(0, 3).filter((r) => r.similarity >= threshold);

  if (item.expectedAction === "abstain") {
    abstainTotal++;
    const ok = top3.length === 0;
    if (ok) abstainedCorrectly++;
    console.log(
      `[${ok ? "PASS" : "FAIL"}] (${item.company}) ABSTAIN: "${item.question}" (top sim=${scored[0].similarity.toFixed(3)})`,
    );
  } else {
    answerableTotal++;
    const hit = top3.some(
      (r) =>
        r.document === item.expectedDocument && r.line === item.expectedLine,
    );
    if (hit) foundInTop3++;
    console.log(
      `[${hit ? "PASS" : "FAIL"}] (${item.company}) TOP3: "${item.question}" -> expected ${item.expectedDocument}:${item.expectedLine}, got ${scored[0].document}:${scored[0].line} (sim=${scored[0].similarity.toFixed(3)})`,
    );
  }
}

console.log(
  `\nSummary (threshold=${threshold}): top-3=${foundInTop3}/${answerableTotal}, abstentions=${abstainedCorrectly}/${abstainTotal}`,
);

if (foundInTop3 < answerableTotal || abstainedCorrectly < abstainTotal) {
  process.exit(1);
}
