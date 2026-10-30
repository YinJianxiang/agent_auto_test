'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { ROOT, readDocument } = require('./common');
const { loadProjectCatalog } = require('./project-assets');

function defaultCatalogRef(workbench = path.join(ROOT, 'test-workbench.yaml')) {
  if (fs.existsSync(workbench)) {
    const config = readDocument(workbench);
    if (config.project_config) return config.project_config;
    if (config.project_id) return path.join('projects', config.project_id, 'system-catalog.yaml');
  }
  throw new Error('SYSTEM_CATALOG_NOT_CONFIGURED: set project_config, project_id or HARNESS_PROJECT_CONFIG');
}

function resolveCatalogRef(ref) {
  const value = ref || process.env.HARNESS_PROJECT_CONFIG || defaultCatalogRef();
  return path.isAbsolute(value) ? value : path.resolve(ROOT, value);
}

function loadSystemCatalog(ref) {
  const file = resolveCatalogRef(ref);
  if (!fs.existsSync(file)) throw new Error(`SYSTEM_CATALOG_NOT_FOUND: ${file}`);
  const catalog = loadProjectCatalog(file);
  if (!catalog || typeof catalog !== 'object' || !catalog.systems || typeof catalog.systems !== 'object') {
    throw new Error(`INVALID_SYSTEM_CATALOG: ${file}`);
  }
  return { ...catalog, __file: file };
}

function mergeEnvironmentWithCatalog(environment = {}, catalog = loadSystemCatalog()) {
  const runtimeSystems = catalog.runtime || {};
  return {
    ...environment,
    systems: {
      ...runtimeSystems,
      ...(environment.systems || {}),
    },
    project_catalog: catalog.__file,
  };
}

module.exports = {
  defaultCatalogRef,
  resolveCatalogRef,
  loadSystemCatalog,
  mergeEnvironmentWithCatalog,
};
