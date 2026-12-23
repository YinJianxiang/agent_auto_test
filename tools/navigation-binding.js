'use strict';
const path = require('node:path');
const { ROOT, readDocument, sha256File, hashDefinition } = require('./common');

function checkNavigationProof(proof) {
  const observationFile = path.resolve(ROOT, proof.file);
  if (sha256File(observationFile) !== proof.sha256) throw Error('NAVIGATION_OBSERVATION_STALE');
  const observation = readDocument(observationFile);
  if (!observation.review?.reviewer || !observation.review?.reason || !observation.evidence?.length) throw Error('NAVIGATION_OBSERVATION_REVIEW_REQUIRED');
  for (const evidence of observation.evidence) {
    if (!evidence.file || !evidence.sha256 || sha256File(require('./common').artifactPath(evidence.file, path.dirname(observationFile))) !== evidence.sha256) throw Error('NAVIGATION_EVIDENCE_STALE');
  }
  if (hashDefinition(observation.actions) !== proof.actions_revision || hashDefinition(observation.checks) !== proof.checks_revision) throw Error('NAVIGATION_OBSERVATION_MISMATCH');
  return observation;
}

function bindNavigation(navigation, businessActions) {
  if (!navigation?.observation?.file || !navigation.observation.sha256 || !navigation.actions?.length || !navigation.page_ready?.checks?.length) throw Error('NAVIGATION_OBSERVATION_REQUIRED');
  const proof = { ...navigation.observation, actions_revision: hashDefinition(navigation.actions), checks_revision: hashDefinition(navigation.page_ready.checks) };
  checkNavigationProof(proof);
  return { actions: [...navigation.actions.map(a => ({ ...a, phase: 'navigation' })), ...businessActions.map(a => ({ ...a, phase: 'business' }))],
    page_ready: navigation.page_ready, navigation_proof: proof, offset: navigation.actions.length };
}

function navigationProofIssues(testCase) {
  const proof = testCase.metadata?.navigation_proof;
  if (!proof) return [];
  try {
    checkNavigationProof(proof);
    const prefix = testCase.actions.filter(a => a.phase === 'navigation').map(({ phase, ...action }) => action);
    if (hashDefinition(prefix) !== proof.actions_revision || hashDefinition(testCase.metadata.page_ready?.checks) !== proof.checks_revision) throw Error('NAVIGATION_ACTIONS_CHANGED');
    return [];
  } catch (error) { return [error.message]; }
}
module.exports = { bindNavigation, navigationProofIssues };
