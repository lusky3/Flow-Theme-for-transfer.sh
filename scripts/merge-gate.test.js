import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALWAYS_REQUIRED_WORKFLOWS,
  OPTIONAL_E2E_WORKFLOW,
  createGitHubClient,
  evaluateWorkflowJobs,
  evaluateWorkflowStatus,
  resolveRequiredWorkflows,
  selectLatestWorkflowRun,
  validatePullRequest,
  waitForMergeGate,
} from './merge-gate.js';

const HEAD_SHA = 'abcdef1234567890abcdef1234567890abcdef12';

function makePr(overrides = {}) {
  return {
    number: 371,
    state: 'open',
    merged: false,
    draft: false,
    head: { sha: HEAD_SHA },
    user: { login: 'dependabot[bot]' },
    ...overrides,
  };
}

function makeRun(path, overrides = {}) {
  return {
    id: 100,
    path,
    head_sha: HEAD_SHA,
    event: 'pull_request',
    status: 'completed',
    conclusion: 'success',
    created_at: '2026-12-27T12:00:00Z',
    ...overrides,
  };
}

function makeFakeClock(stepMs = 15_000) {
  let current = 0;
  return {
    now: () => current,
    sleep: async (ms) => {
      current += ms || stepMs;
    },
  };
}

const silentLog = (message) => Boolean(message);

describe('merge-gate', () => {
  describe('resolveRequiredWorkflows', () => {
    it('requires CI and Security only when e2e.yml does not exist', async () => {
      const client = {
        fileExists: async () => false,
      };
      const workflows = await resolveRequiredWorkflows(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        headSha: HEAD_SHA,
        baseRef: 'main',
      });
      assert.deepEqual(workflows, ALWAYS_REQUIRED_WORKFLOWS);
    });

    it('includes e2e.yml when it exists on baseRef or headSha', async () => {
      const client = {
        fileExists: async (_owner, _repo, path, ref) =>
          path === '.github/workflows/e2e.yml' && ref === 'main',
      };
      const workflows = await resolveRequiredWorkflows(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        headSha: HEAD_SHA,
        baseRef: 'main',
      });
      assert.deepEqual(workflows, [...ALWAYS_REQUIRED_WORKFLOWS, OPTIONAL_E2E_WORKFLOW]);
    });
  });

  describe('selectLatestWorkflowRun', () => {
    it('ignores non-pull_request runs and picks the latest matching run', () => {
      const runs = [
        makeRun('.github/workflows/ci.yml', { id: 1, created_at: '2026-12-27T12:00:00Z' }),
        makeRun('.github/workflows/ci.yml', {
          id: 3,
          event: 'push',
          created_at: '2026-12-27T12:05:00Z',
        }),
        makeRun('.github/workflows/ci.yml', { id: 2, created_at: '2026-12-27T12:02:00Z' }),
      ];
      const latest = selectLatestWorkflowRun(runs, '.github/workflows/ci.yml', HEAD_SHA);
      assert.equal(latest?.id, 2);
    });
  });

  describe('evaluateWorkflowJobs', () => {
    it('allows Snyk Security Scan to be skipped while required Security jobs succeed', () => {
      const securitySpec = ALWAYS_REQUIRED_WORKFLOWS[1];
      const result = evaluateWorkflowJobs(securitySpec, [
        { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
        { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
        { name: 'Snyk Security Scan', status: 'completed', conclusion: 'skipped' },
      ]);
      assert.equal(result.state, 'passed');
    });

    it('fails if a required job is skipped or missing', () => {
      const securitySpec = ALWAYS_REQUIRED_WORKFLOWS[1];
      const skippedResult = evaluateWorkflowJobs(securitySpec, [
        { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
        { name: 'NPM Audit', status: 'completed', conclusion: 'skipped' },
      ]);
      assert.equal(skippedResult.state, 'failed');
      assert.match(skippedResult.reason, /NPM Audit/);

      const missingResult = evaluateWorkflowJobs(securitySpec, [
        { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
      ]);
      assert.equal(missingResult.state, 'failed');
      assert.match(missingResult.reason, /missing/);
    });

    it('fails if all jobs in e2e.yml are skipped', () => {
      const result = evaluateWorkflowJobs(OPTIONAL_E2E_WORKFLOW, [
        { name: 'e2e', status: 'completed', conclusion: 'skipped' },
      ]);
      assert.equal(result.state, 'failed');
      assert.match(result.reason, /no successful jobs/);
    });
  });

  describe('waitForMergeGate - success cases', () => {
    it('waits while CI and Security run and passes once both succeed (without e2e.yml)', async () => {
      let poll = 0;
      const clock = makeFakeClock(15_000);
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => {
          poll += 1;
          if (poll === 1) {
            return [
              makeRun('.github/workflows/ci.yml', { id: 10, status: 'in_progress', conclusion: null }),
            ];
          }
          if (poll === 2) {
            return [
              makeRun('.github/workflows/ci.yml', { id: 10, status: 'completed', conclusion: 'success' }),
              makeRun('.github/workflows/security.yml', {
                id: 20,
                status: 'in_progress',
                conclusion: null,
              }),
            ];
          }
          return [
            makeRun('.github/workflows/ci.yml', { id: 10, status: 'completed', conclusion: 'success' }),
            makeRun('.github/workflows/security.yml', {
              id: 20,
              status: 'completed',
              conclusion: 'success',
            }),
          ];
        },
        listRunJobs: async (_o, _r, runId) => {
          if (runId === 10) {
            return [
              { name: 'build', status: 'completed', conclusion: 'success' },
              { name: 'Go Verification', status: 'completed', conclusion: 'success' },
            ];
          }
          return [
            { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
            { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
            { name: 'Snyk Security Scan', status: 'completed', conclusion: 'skipped' },
          ];
        },
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        pollIntervalMs: 15_000,
        missingGraceMs: 120_000,
        maxWaitMs: 600_000,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, true);
      assert.equal(poll, 3);
      assert.equal(outcome.results.length, 2);
    });

    it('waits for and requires e2e.yml once the workflow file exists', async () => {
      let poll = 0;
      const clock = makeFakeClock(15_000);
      const client = {
        fileExists: async (_o, _r, path) => path === '.github/workflows/e2e.yml',
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => {
          poll += 1;
          return [
            makeRun('.github/workflows/ci.yml', { id: 10 }),
            makeRun('.github/workflows/security.yml', { id: 20 }),
            makeRun('.github/workflows/e2e.yml', {
              id: 30,
              status: poll === 1 ? 'in_progress' : 'completed',
              conclusion: poll === 1 ? null : 'success',
            }),
          ];
        },
        listRunJobs: async (_o, _r, runId) => {
          if (runId === 10) {
            return [
              { name: 'build', status: 'completed', conclusion: 'success' },
              { name: 'Go Verification', status: 'completed', conclusion: 'success' },
            ];
          }
          if (runId === 20) {
            return [
              { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
              { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
            ];
          }
          return [{ name: 'Real Server E2E', status: 'completed', conclusion: 'success' }];
        },
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        pollIntervalMs: 15_000,
        missingGraceMs: 120_000,
        maxWaitMs: 600_000,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, true);
      assert.equal(poll, 2);
      assert.equal(outcome.results.length, 3);
    });
  });

  describe('waitForMergeGate - failure cases', () => {
    it('fails immediately when CI fails', async () => {
      const clock = makeFakeClock(15_000);
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => [
          makeRun('.github/workflows/ci.yml', { id: 10, status: 'completed', conclusion: 'failure' }),
          makeRun('.github/workflows/security.yml', { id: 20, status: 'in_progress', conclusion: null }),
        ],
        listRunJobs: async () => [],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /ci\.yml.*failure/);
      assert.equal(clock.now(), 0);
    });

    it('fails immediately when Security fails (e.g. production npm audit high finding)', async () => {
      const clock = makeFakeClock(15_000);
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => [
          makeRun('.github/workflows/ci.yml', { id: 10 }),
          makeRun('.github/workflows/security.yml', {
            id: 20,
            status: 'completed',
            conclusion: 'failure',
          }),
        ],
        listRunJobs: async () => [
          { name: 'build', status: 'completed', conclusion: 'success' },
          { name: 'Go Verification', status: 'completed', conclusion: 'success' },
        ],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /security\.yml.*failure/);
    });

    it('fails immediately when e2e.yml exists and fails', async () => {
      const clock = makeFakeClock(15_000);
      const client = {
        fileExists: async (_o, _r, path) => path === '.github/workflows/e2e.yml',
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => [
          makeRun('.github/workflows/ci.yml', { id: 10 }),
          makeRun('.github/workflows/security.yml', { id: 20 }),
          makeRun('.github/workflows/e2e.yml', {
            id: 30,
            status: 'completed',
            conclusion: 'cancelled',
          }),
        ],
        listRunJobs: async (_o, _r, runId) => {
          if (runId === 10) {
            return [
              { name: 'build', status: 'completed', conclusion: 'success' },
              { name: 'Go Verification', status: 'completed', conclusion: 'success' },
            ];
          }
          return [
            { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
            { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
          ];
        },
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /e2e\.yml.*cancelled/);
    });

    it('aborts if PR head SHA changes mid-wait', async () => {
      const clock = makeFakeClock(15_000);
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr({ head: { sha: '9999999999999999999999999999999999999999' } }),
        listWorkflowRuns: async () => [],
        listRunJobs: async () => [],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /head SHA changed/);
    });
  });

  describe('waitForMergeGate - missing check and timeout cases', () => {
    it('fails once missing-check grace window elapses when Security never starts', async () => {
      const clock = makeFakeClock(30_000);
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => [makeRun('.github/workflows/ci.yml', { id: 10 })],
        listRunJobs: async () => [
          { name: 'build', status: 'completed', conclusion: 'success' },
          { name: 'Go Verification', status: 'completed', conclusion: 'success' },
        ],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        pollIntervalMs: 30_000,
        missingGraceMs: 60_000,
        maxWaitMs: 300_000,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /security\.yml did not start within 60s/);
      assert.equal(clock.now(), 60_000);
    });

    it('fails when e2e.yml exists on main but never starts a run', async () => {
      const clock = makeFakeClock(30_000);
      const client = {
        fileExists: async (_o, _r, path) => path === '.github/workflows/e2e.yml',
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => [
          makeRun('.github/workflows/ci.yml', { id: 10 }),
          makeRun('.github/workflows/security.yml', { id: 20 }),
        ],
        listRunJobs: async (_o, _r, runId) =>
          runId === 10
            ? [
                { name: 'build', status: 'completed', conclusion: 'success' },
                { name: 'Go Verification', status: 'completed', conclusion: 'success' },
              ]
            : [
                { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
                { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
              ],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        pollIntervalMs: 30_000,
        missingGraceMs: 60_000,
        maxWaitMs: 300_000,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /e2e\.yml did not start/);
    });

    it('fails on overall timeout if a check stays in_progress forever', async () => {
      const clock = makeFakeClock(60_000);
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => [
          makeRun('.github/workflows/ci.yml', { id: 10, status: 'in_progress', conclusion: null }),
          makeRun('.github/workflows/security.yml', { id: 20 }),
        ],
        listRunJobs: async () => [
          { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
          { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
        ],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        pollIntervalMs: 60_000,
        missingGraceMs: 120_000,
        maxWaitMs: 180_000,
        sleep: clock.sleep,
        now: clock.now,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /Timed out after 180s/);
    });

    it('fails if the overall deadline expires during the final API poll', async () => {
      let current = 0;
      const client = {
        fileExists: async () => false,
        getPullRequest: async () => makePr(),
        listWorkflowRuns: async () => {
          current = 1_200_001;
          return [
            makeRun('.github/workflows/ci.yml', { id: 10 }),
            makeRun('.github/workflows/security.yml', { id: 20 }),
          ];
        },
        listRunJobs: async (_o, _r, runId) =>
          runId === 10
            ? [
                { name: 'build', status: 'completed', conclusion: 'success' },
                { name: 'Go Verification', status: 'completed', conclusion: 'success' },
              ]
            : [
                { name: 'CodeQL Analysis', status: 'completed', conclusion: 'success' },
                { name: 'NPM Audit', status: 'completed', conclusion: 'success' },
              ],
      };

      const outcome = await waitForMergeGate(client, {
        owner: 'lusky3',
        repo: 'Flow-Theme-for-transfer.sh',
        prNumber: 371,
        headSha: HEAD_SHA,
        maxWaitMs: 1_200_000,
        sleep: async () => {
          current += 1000;
        },
        now: () => current,
        log: silentLog,
      });

      assert.equal(outcome.ok, false);
      assert.match(outcome.reason, /Timed out after 1200s/);
    });
  });

  describe('evaluateWorkflowStatus and validatePullRequest edge cases', () => {
    it('treats skipped workflow conclusion as failed', () => {
      const result = evaluateWorkflowStatus({
        workflowSpec: ALWAYS_REQUIRED_WORKFLOWS[0],
        runs: [makeRun('.github/workflows/ci.yml', { id: 10, conclusion: 'skipped' })],
        jobs: [],
        headSha: HEAD_SHA,
        elapsedMs: 1000,
        missingGraceMs: 120_000,
      });
      assert.equal(result.state, 'failed');
      assert.match(result.reason, /skipped/);
    });

    it('rejects non-Dependabot PRs by default', () => {
      const res = validatePullRequest(makePr({ user: { login: 'someone' } }), {
        headSha: HEAD_SHA,
      });
      assert.equal(res.ok, false);
      assert.match(res.reason, /dependabot\[bot\]/);
    });

    it('handles GitHub API 404 vs 500 in fileExists', async () => {
      const client404 = createGitHubClient({
        token: 'test-token',
        fetchImpl: async () => new Response('', { status: 404 }),
      });
      assert.equal(
        await client404.fileExists('lusky3', 'Flow-Theme-for-transfer.sh', '.github/workflows/e2e.yml', 'main'),
        false
      );

      const client500 = createGitHubClient({
        token: 'test-token',
        fetchImpl: async () => new Response('server error', { status: 500 }),
      });
      await assert.rejects(
        () =>
          client500.fileExists(
            'lusky3',
            'Flow-Theme-for-transfer.sh',
            '.github/workflows/e2e.yml',
            'main'
          ),
        /GitHub API 500/
      );
    });
  });
});
