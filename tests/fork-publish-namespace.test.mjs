import { strict as assert } from 'node:assert';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { load as loadYaml } from 'js-yaml';

// This fork must never publish into the upstream koala73 namespace. Docker
// images go to the current repository owner; every other upstream package,
// registry, or mirror publish stays gated to koala73/worldmonitor.

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const workflowsDir = resolve(root, '.github/workflows');
const readText = (path) => readFileSync(resolve(root, path), 'utf8');
const loadWorkflow = (name) => loadYaml(readText(`.github/workflows/${name}`));

const UPSTREAM_REPO = 'koala73/worldmonitor';

function workflowFiles() {
  return readdirSync(workflowsDir).filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'));
}

function runRefuse(env) {
  return spawnSync('bash', [resolve(root, 'scripts/refuse-foreign-ghcr-publish.sh')], {
    encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('Docker publish workflows derive the GHCR namespace from the repository owner', () => {
  const docker = loadWorkflow('docker-publish.yml');
  const selfHosted = loadWorkflow('docker-publish-self-hosted.yml');

  const dockerMeta = docker.jobs.docker.steps.find((step) => step.id === 'meta');
  const selfHostedMeta = selfHosted.jobs.docker.steps.find((step) => step.id === 'meta');
  assert.equal(dockerMeta.with.images, 'ghcr.io/${{ github.repository_owner }}/worldmonitor');
  assert.equal(selfHostedMeta.with.images, 'ghcr.io/${{ github.repository_owner }}/${{ matrix.image }}');

  for (const [name, job] of [
    ['docker-publish.yml', docker.jobs.docker],
    ['docker-publish-self-hosted.yml', selfHosted.jobs.docker],
  ]) {
    const refuse = job.steps.find((step) => step.name === 'Refuse to publish into a foreign GHCR namespace');
    const push = job.steps.findIndex((step) => step.with?.push === true);
    assert.ok(refuse, `${name} must refuse a foreign GHCR namespace`);
    assert.equal(refuse.run, 'bash scripts/refuse-foreign-ghcr-publish.sh');
    assert.equal(refuse.env?.IMAGE_TAGS, '${{ steps.meta.outputs.tags }}');
    assert.ok(job.steps.indexOf(refuse) < push, `${name}: the namespace guard must run before the push`);
    assert.doesNotMatch(readText(`.github/workflows/${name}`), /images:\s*ghcr\.io\/koala73\//);
  }
});

test('the GHCR namespace guard accepts the owner and rejects koala73 from a fork', () => {
  const forkOk = runRefuse({
    GITHUB_REPOSITORY: 'fjrtdk/rebelarmy-worldmonitor',
    GITHUB_REPOSITORY_OWNER: 'fjrtdk',
    IMAGE_TAGS: 'ghcr.io/fjrtdk/worldmonitor:sha-abc1234\nghcr.io/fjrtdk/worldmonitor:latest',
  });
  assert.equal(forkOk.status, 0, forkOk.stderr || forkOk.stdout);

  const mixedCaseOwner = runRefuse({
    GITHUB_REPOSITORY: 'Fjrtdk/rebelarmy-worldmonitor',
    GITHUB_REPOSITORY_OWNER: 'Fjrtdk',
    IMAGE_TAGS: 'ghcr.io/fjrtdk/worldmonitor:sha-abc1234',
  });
  assert.equal(mixedCaseOwner.status, 0, mixedCaseOwner.stderr || mixedCaseOwner.stdout);

  const upstreamOk = runRefuse({
    GITHUB_REPOSITORY: UPSTREAM_REPO,
    GITHUB_REPOSITORY_OWNER: 'koala73',
    IMAGE_TAGS: 'ghcr.io/koala73/worldmonitor:sha-abc1234',
  });
  assert.equal(upstreamOk.status, 0, upstreamOk.stderr || upstreamOk.stdout);

  const forkToUpstream = runRefuse({
    GITHUB_REPOSITORY: 'fjrtdk/rebelarmy-worldmonitor',
    GITHUB_REPOSITORY_OWNER: 'fjrtdk',
    IMAGE_TAGS: 'ghcr.io/koala73/worldmonitor:sha-73a4925',
  });
  assert.notEqual(forkToUpstream.status, 0);
  assert.match(`${forkToUpstream.stdout}\n${forkToUpstream.stderr}`, /ghcr\.io\/koala73\/worldmonitor:sha-73a4925/);

  const forkWrongOwner = runRefuse({
    GITHUB_REPOSITORY: 'fjrtdk/rebelarmy-worldmonitor',
    GITHUB_REPOSITORY_OWNER: 'fjrtdk',
    IMAGE_TAGS: 'ghcr.io/someone-else/worldmonitor:main',
  });
  assert.notEqual(forkWrongOwner.status, 0);
});

test('no workflow hard-codes a koala73 registry as a publish target', () => {
  const offenders = [];
  for (const name of workflowFiles()) {
    const source = readText(`.github/workflows/${name}`);
    if (/ghcr\.io\/koala73\//.test(source) || /docker\.io\/koala73\//.test(source)) {
      offenders.push(name);
    }
  }
  assert.deepEqual(offenders, [], `these workflows still name a koala73 registry: ${offenders.join(', ')}`);
});

test('upstream package, registry, and mirror publishes stay gated to koala73/worldmonitor', () => {
  const gated = [
    'publish-cli.yml',
    'publish-python.yml',
    'publish-ruby.yml',
    'publish-go.yml',
    'publish-rust.yml',
    'publish-mcp-registry.yml',
    'mirror-claude-plugin.yml',
    'mirror-antigravity-plugin.yml',
    'sentry-autofix.yml',
  ];

  for (const name of gated) {
    const workflow = loadWorkflow(name);
    const jobs = Object.entries(workflow.jobs);
    const starters = jobs.filter(([, job]) => job.needs == null);
    assert.ok(starters.length > 0, `${name} must have a starter job`);
    for (const [jobId, job] of starters) {
      assert.match(
        String(job.if ?? ''),
        /github\.repository == 'koala73\/worldmonitor'/,
        `${name}#${jobId} must not run outside ${UPSTREAM_REPO}`,
      );
    }
  }

  assert.match(readText('.github/workflows/publish-mcp-registry.yml'), /--domain worldmonitor\.app/);
});
