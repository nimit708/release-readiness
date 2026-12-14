import Resolver from '@forge/resolver';
import { findReleases, listReleases, checkRelease, createReleaseGates } from './core/readiness.js';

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
    const report = await checkRelease({ projectKey: payload.projectKey, versionId: payload.versionId });
    // The agent only needs findings and counts; the full ticket list stays on the dashboard.
    const { tickets, ...forAgent } = report;
    return forAgent;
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

// ---------- Dashboard resolver ----------

const resolver = new Resolver();

resolver.define('getReleases', async ({ context }) => {
  const projectKey = context.extension?.project?.key;
  return listReleases(projectKey);
});

resolver.define('checkReadiness', async ({ payload, context }) => {
  const projectKey = context.extension?.project?.key;
  return checkRelease({ projectKey, versionId: payload.versionId });
});

resolver.define('createGates', async ({ payload, context }) => {
  const projectKey = context.extension?.project?.key;
  return createReleaseGates({ projectKey, versionId: payload.versionId });
});

export const uiResolver = resolver.getDefinitions();
