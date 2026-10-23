'use strict';

// Project-authored combinations, never inferred from titles or business keywords.
function validateMatrix(matrix) {
  if (!matrix || matrix.version !== 1 || !Array.isArray(matrix.rows) || !matrix.rows.length ||
      !matrix.dimensions || typeof matrix.dimensions !== 'object' || Array.isArray(matrix.dimensions)) throw Error('INVALID_SCENARIO_MATRIX');
  const dimensions = Object.entries(matrix.dimensions);
  if (!dimensions.length || dimensions.some(([key, values]) => !key || !Array.isArray(values) || !values.length ||
      values.some(value => typeof value !== 'string' || !value.trim()) || new Set(values).size !== values.length)) throw Error('INVALID_MATRIX_DIMENSIONS');
  if (dimensions.reduce((size, [, values]) => size * values.length, 1) > 10000) throw Error('MATRIX_TOO_LARGE');
  const ids = new Set(), combinations = new Set();
  for (const row of matrix.rows) {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(row?.id || '') || ids.has(row.id)) throw Error('INVALID_MATRIX_ROW_ID');
    ids.add(row.id);
    if (!row.values || Object.keys(row.values).length !== dimensions.length ||
        dimensions.some(([key, values]) => !values.includes(row.values[key]))) throw Error(`INVALID_MATRIX_VALUES: ${row.id}`);
    const combination = JSON.stringify(dimensions.map(([key]) => row.values[key]));
    if (combinations.has(combination)) throw Error(`DUPLICATE_MATRIX_COMBINATION: ${row.id}`);
    combinations.add(combination);
    if (!['applicable', 'excluded', 'pending'].includes(row.status) ||
        typeof row.reason !== 'string' || !row.reason.trim()) throw Error(`MATRIX_DECISION_REQUIRED: ${row.id}`);
    if (!Array.isArray(row.layers) || !row.layers.length || new Set(row.layers).size !== row.layers.length ||
        row.layers.some(layer => !['module', 'flow'].includes(layer))) throw Error(`INVALID_MATRIX_LAYERS: ${row.id}`);
  }
  return matrix;
}

function auditScenarioMatrix(matrix, cases) {
  if (!matrix) return { status: 'not-evaluated', note: 'No project scenario matrix supplied.' };
  validateMatrix(matrix);
  const known = new Map(matrix.rows.map(row => [row.id, row]));
  const dimensions = Object.entries(matrix.dimensions);
  const combinations = dimensions.reduce((rows, [key, values]) => rows.flatMap(row => values.map(value => ({ ...row, [key]: value }))), [{}]);
  const omitted = combinations.filter(values => !matrix.rows.some(row => dimensions.every(([key]) => row.values[key] === values[key])));
  const invalid = [];
  for (const item of cases) {
    const id = item.metadata?.matrix_row_id;
    if (id === undefined) continue;
    const row = known.get(id);
    if (!row || row.status !== 'applicable' || !row.layers.includes(item.metadata?.case_layer)) invalid.push(item.case_id);
  }
  const rows = matrix.rows.map(row => ({ ...row, coverage: row.layers.map(layer => {
    const matching = cases.filter(item => item.metadata?.matrix_row_id === row.id && item.metadata?.case_layer === layer);
    const planned = matching.filter(item => item.metadata?.design_status !== 'needs-confirmation' && item.metadata?.binding_status !== 'blocked');
    return { layer, case_ids: matching.map(item => item.case_id), status: row.status !== 'applicable' ? row.status : planned.length ? 'planned' : matching.length ? 'blocked' : 'uncovered' };
  }) }));
  const gaps = rows.flatMap(row => row.coverage.filter(cell => ['pending', 'blocked', 'uncovered'].includes(cell.status)).map(cell => ({ row_id: row.id, ...cell })));
  return { status: gaps.length || invalid.length || omitted.length ? 'gaps-found' : matrix.inventory_complete === true ? 'mapped' : 'mapped-partial-inventory',
    rows, gaps, omitted_combinations: omitted, invalid_case_ids: invalid,
    note: 'Planned is a declared design mapping, not binding readiness or execution. Omitted combinations are not inferred as covered.' };
}

module.exports = { validateMatrix, auditScenarioMatrix };
