const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");

const config = fs.readFileSync(path.join(__dirname, "..", "cloudbuild.yaml"), "utf8");

test("automatic build verifies before publishing the commit image", () => {
  const steps = [...config.matchAll(/^  - id: (.+)$/gm)].map((match) => match[1]);
  assert.deepEqual(steps, ["verify-contract-and-app", "build-commit-image"]);
  assert.match(config, /set -euo pipefail/);
  assert.match(config, /npm test/);
  assert.match(config, /set -euo pipefail\n        npm ci --ignore-scripts --engine-strict\n        npm test\n/);
  assert.match(config, /node --check/);
  assert.doesNotMatch(config, /\bwaitFor\b/);
});

test("automatic build publishes only the exact commit-tagged FMR image", () => {
  assert.match(config, /cloud-run-source-deploy\/fmr-route-optimizer:\$COMMIT_SHA/);
  assert.match(config, /^      - --publish$/m);
  assert.match(config, /^    entrypoint: pack$/m);
});

test("automatic build cannot deploy or promote Cloud Run traffic", () => {
  assert.doesNotMatch(config, /\bgcloud\b|google-cloud-cli|update-traffic|--no-traffic|--to-revisions|run\.googleapis\.com|\bdeploy-and-verify\b/i);
  assert.doesNotMatch(config, /--(?:set-env-vars|update-env-vars|allow-unauthenticated|service-account)(?:\b|=)/);
  assert.equal([...config.matchAll(/^    entrypoint: (.+)$/gm)].map((match) => match[1]).join(","), "bash,pack");
});
