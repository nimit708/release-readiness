import Resolver from '@forge/resolver';
import {
  findReleases, listReleases, checkRelease, checkAndRecord, checkUpcomingReleases, createReleaseGates,
} from './core/readiness.js';
import { recheckTracked } from './core/history.js';

// ---------- Rovo actions ----------
// Rovo passes the action inputs as top-level properties of the payload.

export async function resolveScope(payload) {
  try {
    const result = await findReleases({
      projectKey: payload.projectKey,
      releaseDate: payload.releaseDate,
      releaseName: payload.releaseName,
    });
    return result;
  } catch (e) {
    return { error: e.message };
  }
}

export async function checkReadiness(payload) {
  try {
    const report = await checkAndRecord({ projectKey: payload.projectKey, versionId: payload.versionId });
    // The agent only needs findings, counts and history; the full ticket list stays on the page.
    const { tickets, ...forAgent } = report;
    return forAgent;
  } catch (e) {
    return { error: e.message };
  }
}

export async function checkUpcoming(payload) {
  try {
    return await checkUpcomingReleases({ projectKey: payload.projectKey, limit: payload.limit });
  } catch (e) {
    return { error: e.message };
  }
}

export async function createGates(payload) {
  try {
    return await createReleaseGates({ projectKey: payload.projectKey, versionId: payload.versionId });
  } catch (e) {
    return { error: e.message };
  }
}

// ---------- Scheduled re-check (hourly) ----------

export async function scheduledRecheck() {
  const results = await recheckTracked(checkRelease);
  console.log(`Release Readiness re-check: ${JSON.stringify(results)}`);
}

// ---------- Dashboard resolver ----------

const resolver = new Resolver();

resolver.define('getReleases', async ({ context }) => {
  const projectKey = context.extension?.project?.key;
  return listReleases(projectKey);
});

resolver.define('checkReadiness', async ({ payload, context }) => {
  const projectKey = context.extension?.project?.key;
  return checkAndRecord({ projectKey, versionId: payload.versionId });
});

resolver.define('checkUpcoming', async ({ context }) => {
  const projectKey = context.extension?.project?.key;
  return checkUpcomingReleases({ projectKey });
});

resolver.define('createGates', async ({ payload, context }) => {
  const projectKey = context.extension?.project?.key;
  return createReleaseGates({ projectKey, versionId: payload.versionId });
});

export const uiResolver = resolver.getDefinitions();
