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
 * the file does not exist.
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
  requiredJobs: [],
});

const ALLOWED_NON_REQUIRED_JOB_CONCLUSIONS = new Set(['success', 'skipped']);

/**
 * Pick the most recent pull_request workflow run for a workflow path and SHA.
 */
export function selectLatestWorkflowRun(runs, workflowPath, headSha) {
  const matching = runs.filter(
    (run) =>
      run.path === workflowPath &&
      run.head_sha === headSha &&
      run.event === 'pull_request'
  );

  if (matching.length === 0) {
    return null;
  }

  matching.sort((a, b) => {
    const timeDiff = Date.parse(b.created_at || 0) - Date.parse(a.created_at || 0);
    if (timeDiff !== 0) {
      return timeDiff;
    }
    return (b.id || 0) - (a.id || 0);
  });

  return matching[0];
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

  const badJobs = jobs.filter(
    (job) => !ALLOWED_NON_REQUIRED_JOB_CONCLUSIONS.has(job.conclusion)
  );
  if (badJobs.length > 0) {
    const summary = badJobs
      .map((job) => `${job.name} (${job.conclusion ?? 'null'})`)
      .join(', ');
    return {
      state: 'failed',
      reason: `Non-passing job(s) in ${workflowSpec.path}: ${summary}`,
    };
  }

  for (const requiredJobName of workflowSpec.requiredJobs) {
    const job = jobs.find((candidate) => candidate.name === requiredJobName);
    if (!job) {
      return {
        state: 'failed',
        reason: `Required job "${requiredJobName}" is missing from ${workflowSpec.path}`,
      };
    }
    if (job.conclusion !== 'success') {
      return {
        state: 'failed',
        reason: `Required job "${requiredJobName}" in ${workflowSpec.path} concluded with "${job.conclusion ?? 'null'}"`,
      };
    }
  }

  const successfulJobs = jobs.filter((job) => job.conclusion === 'success');
  if (successfulJobs.length === 0) {
    return {
      state: 'failed',
      reason: `Workflow ${workflowSpec.path} had no successful jobs (all jobs skipped)`,
    };
  }

  return {
    state: 'passed',
    reason: `Workflow ${workflowSpec.path} passed (${successfulJobs.length} succeeded, ${jobs.length - successfulJobs.length} skipped)`,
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

  const jobEval = evaluateWorkflowJobs(workflowSpec, jobs);
  return {
    ...jobEval,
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
  if (pr.state !== 'open') {
    return { ok: false, reason: `Pull request is not open (state: ${pr.state})` };
  }
  if (pr.merged) {
    return { ok: false, reason: 'Pull request is already merged' };
  }
  if (pr.draft) {
    return { ok: false, reason: 'Pull request is a draft' };
  }
  if (pr.head?.sha !== headSha) {
    return {
      ok: false,
      reason: `Pull request head SHA changed (expected ${headSha}, actual ${pr.head?.sha ?? 'unknown'})`,
    };
  }
  if (requireDependabot && pr.user?.login !== 'dependabot[bot]') {
    return {
      ok: false,
      reason: `Pull request author is "${pr.user?.login ?? 'unknown'}", expected "dependabot[bot]"`,
    };
  }
  return { ok: true };
}

/**
 * Poll GitHub Actions until all required checks succeed or the gate fails.
 */
export async function waitForMergeGate(
  client,
  {
    owner,
    repo,
    prNumber,
    headSha,
    baseRef = 'main',
    requireDependabot = true,
    pollIntervalMs = 15_000,
    missingGraceMs = 120_000,
    maxWaitMs = 1_200_000,
    maxConsecutiveErrors = 3,
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now = () => Date.now(),
    log = (msg) => console.log(msg),
  }
) {
  const startTime = now();
  const requiredWorkflows = await resolveRequiredWorkflows(client, {
    owner,
    repo,
    headSha,
    baseRef,
  });

  log(
    `Required workflows for ${owner}/${repo}#${prNumber} (${headSha.slice(0, 12)}): ` +
      requiredWorkflows.map((w) => w.path).join(', ')
  );

  let consecutiveErrors = 0;

  while (true) {
    const elapsedMs = now() - startTime;

    try {
      const pr = await client.getPullRequest(owner, repo, prNumber);
      const prCheck = validatePullRequest(pr, { headSha, requireDependabot });
      if (!prCheck.ok) {
        log(`Merge gate aborted: ${prCheck.reason}`);
        return { ok: false, reason: prCheck.reason, results: [] };
      }

      const runs = await client.listWorkflowRuns(owner, repo, headSha);
      const results = [];

      for (const workflowSpec of requiredWorkflows) {
        const latestRun = selectLatestWorkflowRun(runs, workflowSpec.path, headSha);
        let jobs = [];
        if (latestRun && latestRun.status === 'completed' && latestRun.conclusion === 'success') {
          jobs = await client.listRunJobs(owner, repo, latestRun.id);
        }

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

      consecutiveErrors = 0;

      const failed = results.filter((r) => r.state === 'failed');
      if (failed.length > 0) {
        const reason = failed.map((r) => r.reason).join('; ');
        log(`Merge gate failed: ${reason}`);
        return { ok: false, reason, results };
      }

      const pending = results.filter((r) => r.state === 'pending');
      if (pending.length === 0) {
        for (const result of results) {
          log(`PASS: ${result.reason}`);
        }
        return { ok: true, reason: 'All required checks passed', results };
      }

      if (elapsedMs >= maxWaitMs) {
        const summary = pending.map((r) => r.reason).join('; ');
        const reason = `Timed out after ${Math.round(maxWaitMs / 1000)}s waiting for checks: ${summary}`;
        log(`Merge gate failed: ${reason}`);
        return { ok: false, reason, results };
      }

      log(
        `[${Math.round(elapsedMs / 1000)}s] Waiting: ` +
          pending.map((r) => r.reason).join(' | ')
      );
    } catch (error) {
      consecutiveErrors += 1;
      const message = error instanceof Error ? error.message : String(error);
      log(`API error (${consecutiveErrors}/${maxConsecutiveErrors}): ${message}`);

      if (consecutiveErrors >= maxConsecutiveErrors || elapsedMs >= maxWaitMs) {
        return {
          ok: false,
          reason: `GitHub API error prevented check verification: ${message}`,
          results: [],
        };
      }
    }

    await sleep(pollIntervalMs);
  }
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
      const encodedPath = filePath.split('/').map(encodeURIComponent).join('/');
      const encodedRef = encodeURIComponent(ref);
      const data = await requestJson(
        `/repos/${owner}/${repo}/contents/${encodedPath}?ref=${encodedRef}`,
        { allow404: true }
      );
      return data !== null;
    },

    async getPullRequest(owner, repo, prNumber) {
      return requestJson(`/repos/${owner}/${repo}/pulls/${prNumber}`);
    },

    async listWorkflowRuns(owner, repo, headSha) {
      const allRuns = [];
      let page = 1;
      while (true) {
        const data = await requestJson(
          `/repos/${owner}/${repo}/actions/runs?head_sha=${encodeURIComponent(headSha)}&event=pull_request&per_page=100&page=${page}`
        );
        const batch = data.workflow_runs || [];
        allRuns.push(...batch);
        if (batch.length < 100 || allRuns.length >= (data.total_count || 0)) {
          break;
        }
        page += 1;
      }
      return allRuns;
    },

    async listRunJobs(owner, repo, runId) {
      const allJobs = [];
      let page = 1;
      while (true) {
        const data = await requestJson(
          `/repos/${owner}/${repo}/actions/runs/${runId}/jobs?per_page=100&page=${page}`
        );
        const batch = data.jobs || [];
        allJobs.push(...batch);
        if (batch.length < 100 || allJobs.length >= (data.total_count || 0)) {
          break;
        }
        page += 1;
      }
      return allJobs;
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

async function main() {
  const repository = process.env.GITHUB_REPOSITORY || '';
  const [owner, repo] = repository.split('/');
  const prNumber = Number(process.env.PR_NUMBER);
  const headSha = process.env.HEAD_SHA || '';
  const baseRef = process.env.BASE_REF || 'main';
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '';

  if (!owner || !repo || !Number.isInteger(prNumber) || prNumber <= 0 || !headSha) {
    console.error(
      'Required environment variables: GITHUB_REPOSITORY (owner/repo), PR_NUMBER, HEAD_SHA, GH_TOKEN'
    );
    process.exit(1);
  }

  const pollIntervalMs = parsePositiveNumber(process.env.POLL_INTERVAL_SECONDS, 15) * 1000;
  const missingGraceMs = parsePositiveNumber(process.env.MISSING_GRACE_SECONDS, 120) * 1000;
  const maxWaitMs = parsePositiveNumber(process.env.MAX_WAIT_SECONDS, 1200) * 1000;
  const requireDependabot = process.env.REQUIRE_DEPENDABOT !== 'false';

  const client = createGitHubClient({ token });
  const outcome = await waitForMergeGate(client, {
    owner,
    repo,
    prNumber,
    headSha,
    baseRef,
    requireDependabot,
    pollIntervalMs,
    missingGraceMs,
    maxWaitMs,
  });

  if (!outcome.ok) {
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
