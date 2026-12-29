#!/usr/bin/env node

/**
 * Merge gate for Dependabot pull requests.
 *
 * Waits until all required GitHub Actions workflows and jobs for the exact PR
 * head commit complete with conclusion "success". Fails closed if any required
 * workflow/job fails, is skipped/cancelled/timed out, or never starts within
 * the missing-check grace window.
 *
 * Automatically includes `.github/workflows/e2e.yml` once that workflow file
 * exists on the base branch or PR head commit, and does not wait for it while
 * the file does not exist. Once it exists, each of its jobs (one per browser plus
 * the Go embed job) is required by name.
 */

import { pathToFileURL } from 'node:url';

export const ALWAYS_REQUIRED_WORKFLOWS = Object.freeze([
  {
    path: '.github/workflows/ci.yml',
    requiredJobs: ['build', 'Go Verification'],
  },
  {
    path: '.github/workflows/security.yml',
    requiredJobs: ['CodeQL Analysis', 'NPM Audit'],
  },
]);

export const OPTIONAL_E2E_WORKFLOW = Object.freeze({
  path: '.github/workflows/e2e.yml',
  // Names must match the job names in e2e.yml (the matrix job name includes the
  // browser). Removing or renaming one makes the gate fail.
  requiredJobs: [
    'Real transfer.sh server (chromium)',
    'Real transfer.sh server (firefox)',
    'Real transfer.sh server (webkit)',
    'Go embed (transfer.sh built with the theme compiled in)',
  ],
});

const ALLOWED_NON_REQUIRED_JOB_CONCLUSIONS = new Set(['success', 'skipped']);

function defaultLog(message) {
  process.stdout.write(`${message}\n`);
}

function isMatchingPullRequestRun(run, workflowPath, headSha) {
  return (
    run.path === workflowPath &&
    run.head_sha === headSha &&
    run.event === 'pull_request'
  );
}

function compareRunsNewestFirst(a, b) {
  const timeA = a.created_at ? Date.parse(a.created_at) : 0;
  const timeB = b.created_at ? Date.parse(b.created_at) : 0;
  if (timeB !== timeA) {
    return timeB - timeA;
  }
  return (b.id ?? 0) - (a.id ?? 0);
}

/**
 * Pick the most recent pull_request workflow run for a workflow path and SHA.
 */
export function selectLatestWorkflowRun(runs, workflowPath, headSha) {
  const matching = runs.filter((run) =>
    isMatchingPullRequestRun(run, workflowPath, headSha)
  );
  if (matching.length === 0) {
    return null;
  }
  matching.sort(compareRunsNewestFirst);
  return matching[0];
}

function verifyRequiredJobs(workflowSpec, jobs) {
  for (const requiredJobName of workflowSpec.requiredJobs) {
    const job = jobs.find((candidate) => candidate.name === requiredJobName);
    if (!job) {
      return `Required job "${requiredJobName}" is missing from ${workflowSpec.path}`;
    }
    if (job.conclusion !== 'success') {
      return `Required job "${requiredJobName}" in ${workflowSpec.path} concluded with "${job.conclusion ?? 'null'}"`;
    }
  }
  return null;
}

function findJobFailureReason(workflowSpec, jobs) {
  const badJobs = jobs.filter(
    (job) => !ALLOWED_NON_REQUIRED_JOB_CONCLUSIONS.has(job.conclusion)
  );
  if (badJobs.length > 0) {
    const summary = badJobs
      .map((job) => `${job.name} (${job.conclusion ?? 'null'})`)
      .join(', ');
    return `Non-passing job(s) in ${workflowSpec.path}: ${summary}`;
  }

  const requiredError = verifyRequiredJobs(workflowSpec, jobs);
  if (requiredError) {
    return requiredError;
  }

  const hasSuccess = jobs.some((job) => job.conclusion === 'success');
  if (!hasSuccess) {
    return `Workflow ${workflowSpec.path} had no successful jobs (all jobs skipped)`;
  }

  return null;
}

/**
 * Evaluate the jobs of a completed workflow run whose run conclusion is "success".
 */
export function evaluateWorkflowJobs(workflowSpec, jobs) {
  if (!Array.isArray(jobs) || jobs.length === 0) {
    return {
      state: 'failed',
      reason: `Workflow ${workflowSpec.path} completed with no jobs`,
    };
  }

  const incompleteJobs = jobs.filter((job) => job.status !== 'completed');
  if (incompleteJobs.length > 0) {
    const names = incompleteJobs.map((job) => job.name).join(', ');
    return {
      state: 'pending',
      reason: `Waiting for jobs in ${workflowSpec.path} to complete: ${names}`,
    };
  }

  const failureReason = findJobFailureReason(workflowSpec, jobs);
  if (failureReason) {
    return { state: 'failed', reason: failureReason };
  }

  const successfulCount = jobs.filter((job) => job.conclusion === 'success').length;
  return {
    state: 'passed',
    reason: `Workflow ${workflowSpec.path} passed (${successfulCount} succeeded, ${jobs.length - successfulCount} skipped)`,
  };
}

/**
 * Evaluate a single required workflow against current runs and jobs.
 */
export function evaluateWorkflowStatus({
  workflowSpec,
  runs,
  jobs,
  headSha,
  elapsedMs,
  missingGraceMs,
}) {
  const run = selectLatestWorkflowRun(runs, workflowSpec.path, headSha);

  if (!run) {
    if (elapsedMs >= missingGraceMs) {
      return {
        state: 'failed',
        reason: `Required workflow ${workflowSpec.path} did not start within ${Math.round(missingGraceMs / 1000)}s`,
        runId: null,
      };
    }
    return {
      state: 'pending',
      reason: `Waiting for required workflow ${workflowSpec.path} to appear`,
      runId: null,
    };
  }

  if (run.status !== 'completed') {
    return {
      state: 'pending',
      reason: `Workflow ${workflowSpec.path} (run ${run.id}) is ${run.status}`,
      runId: run.id,
    };
  }

  if (run.conclusion !== 'success') {
    return {
      state: 'failed',
      reason: `Workflow ${workflowSpec.path} (run ${run.id}) concluded with "${run.conclusion ?? 'null'}"`,
      runId: run.id,
    };
  }

  return {
    ...evaluateWorkflowJobs(workflowSpec, jobs),
    runId: run.id,
  };
}

/**
 * Resolve which workflows are required for this PR commit.
 * Includes `.github/workflows/e2e.yml` if it exists on baseRef or headSha.
 */
export async function resolveRequiredWorkflows(client, { owner, repo, headSha, baseRef }) {
  const required = [...ALWAYS_REQUIRED_WORKFLOWS];
  const refsToCheck = Array.from(new Set([baseRef, headSha].filter(Boolean)));

  for (const ref of refsToCheck) {
    const exists = await client.fileExists(owner, repo, OPTIONAL_E2E_WORKFLOW.path, ref);
    if (exists) {
      required.push(OPTIONAL_E2E_WORKFLOW);
      break;
    }
  }

  return required;
}

/**
 * Validate that the PR is still open, non-draft, on the expected head SHA,
 * and authored by Dependabot (unless disabled for testing).
 */
export function validatePullRequest(pr, { headSha, requireDependabot = true }) {
  if (!pr) {
    return { ok: false, reason: 'Pull request not found' };
  }

  const checks = [
    [pr.state !== 'open', `Pull request is not open (state: ${pr.state})`],
    [Boolean(pr.merged), 'Pull request is already merged'],
    [Boolean(pr.draft), 'Pull request is a draft'],
    [
      pr.head?.sha !== headSha,
      `Pull request head SHA changed (expected ${headSha}, actual ${pr.head?.sha ?? 'unknown'})`,
    ],
    [
      requireDependabot && pr.user?.login !== 'dependabot[bot]',
      `Pull request author is "${pr.user?.login ?? 'unknown'}", expected "dependabot[bot]"`,
    ],
  ];

  const failed = checks.find(([isInvalid]) => isInvalid);
  return failed ? { ok: false, reason: failed[1] } : { ok: true };
}

async function evaluateAllRequiredWorkflows(
  client,
  { owner, repo, headSha, requiredWorkflows, elapsedMs, missingGraceMs }
) {
  const runs = await client.listWorkflowRuns(owner, repo, headSha);
  const results = [];

  for (const workflowSpec of requiredWorkflows) {
    const latestRun = selectLatestWorkflowRun(runs, workflowSpec.path, headSha);
    const shouldLoadJobs =
      latestRun !== null &&
      latestRun.status === 'completed' &&
      latestRun.conclusion === 'success';
    const jobs = shouldLoadJobs ? await client.listRunJobs(owner, repo, latestRun.id) : [];

    const evaluation = evaluateWorkflowStatus({
      workflowSpec,
      runs,
      jobs,
      headSha,
      elapsedMs,
      missingGraceMs,
    });
    results.push({ path: workflowSpec.path, ...evaluation });
  }

  return results;
}

function summarizePollResults(results, { elapsedMs, maxWaitMs, log }) {
  const failed = results.filter((r) => r.state === 'failed');
  if (failed.length > 0) {
    const reason = failed.map((r) => r.reason).join('; ');
    log(`Merge gate failed: ${reason}`);
    return { done: true, outcome: { ok: false, reason, results } };
  }

  const pending = results.filter((r) => r.state === 'pending');
  if (elapsedMs >= maxWaitMs) {
    const detail =
      pending.length > 0
        ? pending.map((r) => r.reason).join('; ')
        : 'deadline elapsed before gate completion';
    const reason = `Timed out after ${Math.round(maxWaitMs / 1000)}s waiting for checks: ${detail}`;
    log(`Merge gate failed: ${reason}`);
    return { done: true, outcome: { ok: false, reason, results } };
  }

  if (pending.length === 0) {
    for (const result of results) {
      log(`PASS: ${result.reason}`);
    }
    return { done: true, outcome: { ok: true, reason: 'All required checks passed', results } };
  }

  log(`[${Math.round(elapsedMs / 1000)}s] Waiting: ${pending.map((r) => r.reason).join(' | ')}`);
  return { done: false, outcome: null };
}

async function runSinglePoll(client, state) {
  const pr = await client.getPullRequest(state.owner, state.repo, state.prNumber);
  const prCheck = validatePullRequest(pr, {
    headSha: state.headSha,
    requireDependabot: state.requireDependabot,
  });
  if (!prCheck.ok) {
    state.log(`Merge gate aborted: ${prCheck.reason}`);
    return { done: true, outcome: { ok: false, reason: prCheck.reason, results: [] } };
  }

  const results = await evaluateAllRequiredWorkflows(client, {
    owner: state.owner,
    repo: state.repo,
    headSha: state.headSha,
    requiredWorkflows: state.requiredWorkflows,
    elapsedMs: state.now() - state.startTime,
    missingGraceMs: state.missingGraceMs,
  });

  return summarizePollResults(results, {
    elapsedMs: state.now() - state.startTime,
    maxWaitMs: state.maxWaitMs,
    log: state.log,
  });
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function defaultNow() {
  return Date.now();
}

function resolveGateOptions(options) {
  return {
    baseRef: 'main',
    requireDependabot: true,
    pollIntervalMs: 15_000,
    missingGraceMs: 120_000,
    maxWaitMs: 1_200_000,
    maxConsecutiveErrors: 3,
    sleep: defaultSleep,
    now: defaultNow,
    log: defaultLog,
    ...options,
  };
}

function buildErrorOutcome(error, consecutiveErrors, maxConsecutiveErrors, elapsedMs, maxWaitMs, log) {
  const message = error instanceof Error ? error.message : String(error);
  log(`API error (${consecutiveErrors}/${maxConsecutiveErrors}): ${message}`);
  if (consecutiveErrors >= maxConsecutiveErrors || elapsedMs >= maxWaitMs) {
    return {
      ok: false,
      reason: `GitHub API error prevented check verification: ${message}`,
      results: [],
    };
  }
  return null;
}

/**
 * Poll GitHub Actions until all required checks succeed or the gate fails.
 */
export async function waitForMergeGate(client, rawOptions) {
  const cfg = resolveGateOptions(rawOptions);
  const startTime = cfg.now();

  const requiredWorkflows = await resolveRequiredWorkflows(client, {
    owner: cfg.owner,
    repo: cfg.repo,
    headSha: cfg.headSha,
    baseRef: cfg.baseRef,
  });

  cfg.log(
    `Required workflows for ${cfg.owner}/${cfg.repo}#${cfg.prNumber} (${cfg.headSha.slice(0, 12)}): ` +
      requiredWorkflows.map((w) => w.path).join(', ')
  );

  const state = { ...cfg, requiredWorkflows, startTime };
  let consecutiveErrors = 0;
  let finalOutcome = null;

  while (finalOutcome === null) {
    try {
      const step = await runSinglePoll(client, state);
      consecutiveErrors = 0;
      finalOutcome = step.done ? step.outcome : null;
    } catch (error) {
      consecutiveErrors += 1;
      finalOutcome = buildErrorOutcome(
        error,
        consecutiveErrors,
        cfg.maxConsecutiveErrors,
        cfg.now() - startTime,
        cfg.maxWaitMs,
        cfg.log
      );
    }

    if (finalOutcome === null) {
      await cfg.sleep(cfg.pollIntervalMs);
    }
  }

  return finalOutcome;
}

async function fetchAllPages(fetchPage) {
  const items = [];
  let page = 1;
  let hasMore = true;

  while (hasMore) {
    const { batch, totalCount } = await fetchPage(page);
    items.push(...batch);
    hasMore = batch.length >= 100 && items.length < totalCount;
    page += 1;
  }

  return items;
}

/**
 * GitHub REST API client using Node's built-in fetch.
 */
export function createGitHubClient({
  token,
  apiBase = 'https://api.github.com',
  fetchImpl = globalThis.fetch,
}) {
  if (!token) {
    throw new Error('GH_TOKEN or GITHUB_TOKEN is required');
  }

  async function requestJson(path, { allow404 = false } = {}) {
    const response = await fetchImpl(`${apiBase}${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'flow-theme-merge-gate',
      },
    });

    if (allow404 && response.status === 404) {
      return null;
    }

    if (!response.ok) {
      const body = await response.text().catch(() => '');
      throw new Error(`GitHub API ${response.status} for ${path}: ${body.slice(0, 200)}`);
    }

    return response.json();
  }

  return {
    async fileExists(owner, repo, filePath, ref) {
      const encodedOwner = encodeURIComponent(owner);
      const encodedRepo = encodeURIComponent(repo);
      const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
      const encodedRef = encodeURIComponent(ref);
      const data = await requestJson(
        `/repos/${encodedOwner}/${encodedRepo}/contents/${encodedPath}?ref=${encodedRef}`,
        { allow404: true }
      );
      return data !== null;
    },

    async getPullRequest(owner, repo, prNumber) {
      const encodedOwner = encodeURIComponent(owner);
      const encodedRepo = encodeURIComponent(repo);
      return requestJson(`/repos/${encodedOwner}/${encodedRepo}/pulls/${encodeURIComponent(prNumber)}`);
    },

    async listWorkflowRuns(owner, repo, headSha) {
      const encodedOwner = encodeURIComponent(owner);
      const encodedRepo = encodeURIComponent(repo);
      const encodedSha = encodeURIComponent(headSha);
      return fetchAllPages(async (page) => {
        const data = await requestJson(
          `/repos/${encodedOwner}/${encodedRepo}/actions/runs?head_sha=${encodedSha}&event=pull_request&per_page=100&page=${page}`
        );
        return { batch: data.workflow_runs || [], totalCount: data.total_count || 0 };
      });
    },

    async listRunJobs(owner, repo, runId) {
      const encodedOwner = encodeURIComponent(owner);
      const encodedRepo = encodeURIComponent(repo);
      const encodedRunId = encodeURIComponent(runId);
      return fetchAllPages(async (page) => {
        const data = await requestJson(
          `/repos/${encodedOwner}/${encodedRepo}/actions/runs/${encodedRunId}/jobs?filter=latest&per_page=100&page=${page}`
        );
        return { batch: data.jobs || [], totalCount: data.total_count || 0 };
      });
    },
  };
}

function parsePositiveNumber(raw, fallback) {
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid numeric setting: ${raw}`);
  }
  return value;
}

function assertRequiredCliFields(fields) {
  const missing = [fields.owner, fields.repo, fields.headSha, fields.token].some((val) => !val);
  const validPr = Number.isInteger(fields.prNumber) && fields.prNumber > 0;
  if (missing || !validPr) {
    throw new Error(
      'Required environment variables: GITHUB_REPOSITORY (owner/repo), PR_NUMBER, HEAD_SHA, GH_TOKEN'
    );
  }
}

export function parseCliConfig(env) {
  const [owner, repo] = (env.GITHUB_REPOSITORY || '').split('/');
  const prNumber = Number(env.PR_NUMBER);
  const headSha = env.HEAD_SHA || '';
  const token = env.GH_TOKEN || env.GITHUB_TOKEN || '';

  assertRequiredCliFields({ owner, repo, prNumber, headSha, token });

  return {
    owner,
    repo,
    prNumber,
    headSha,
    baseRef: env.BASE_REF || 'main',
    token,
    pollIntervalMs: parsePositiveNumber(env.POLL_INTERVAL_SECONDS, 15) * 1000,
    missingGraceMs: parsePositiveNumber(env.MISSING_GRACE_SECONDS, 120) * 1000,
    maxWaitMs: parsePositiveNumber(env.MAX_WAIT_SECONDS, 1200) * 1000,
    requireDependabot: env.REQUIRE_DEPENDABOT !== 'false',
  };
}

async function main() {
  const config = parseCliConfig(process.env);
  const client = createGitHubClient({ token: config.token });
  const outcome = await waitForMergeGate(client, config);
  if (!outcome.ok) {
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exit(1);
  });
}
