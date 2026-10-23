'use strict';
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const { sha256File } = require('../tools/common');
const { ruleRevision } = require('../tools/requirement-understanding');
const dir = path.join(root, '.test-workbench', 'understanding-smoke', `${Date.now()}-${process.pid}`);
fs.mkdirSync(dir, { recursive: true });
const file = name => path.join(dir, name);
const save = (name, data) => fs.writeFileSync(file(name), JSON.stringify(data, null, 2));
save('project.json', { systems: { demo: { classifier: { explicit: ['demo'] } } }, intelligence: { generation_mode: 'generic-harness-coverage-aware' } });
const env = { ...process.env, HARNESS_PROJECT_CONFIG: file('project.json') };
function cli(tool, args) {
  return JSON.parse(execFileSync(process.execPath, [path.join(root, 'tools', tool), ...args], { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }));
}
try {
  save('evidence.json', { operation: 'requirement_document_fetch', status: 'READY_FOR_CODEX', requirement_documents: [
    { id: 'd1', status: 'FETCHED', content: 'The Project page heading must display Project.', meta: { title: 'demo' } } ], review_items: [] });
  cli('requirement-cli.js', ['rules-init', '--evidence', file('evidence.json'), '--output', file('rules.json')]);
  const catalog = JSON.parse(fs.readFileSync(file('rules.json'))), source = catalog.documents[0];
  const scope = { systems: ['demo'], business_lines: [], pages: ['Project'], roles: [] };
  const rule = { id: 'HEADING', module: 'Project', origin: 'explicit', scope, preconditions: [], inputs: [], expected: 'Heading displays Project', uncertainties: [],
    evidence_refs: [{ file: source.file, sha256: sha256File(source.file), line: 1, quote: 'The Project page heading must display Project.' }] };
  rule.review = { status: 'confirmed', reviewer: 'local-smoke-fixture', reason: 'Explicit fixture requirement', definition_revision: ruleRevision(rule) };
  catalog.rules = [rule]; save('rules.json', catalog);
  const review = cli('requirement-cli.js', ['rules-check', '--file', file('rules.json')]);
  assert.equal(review.status, 'RULES_REVIEWED'); assert.equal(review.inventory_complete, false);
  save('input.json', { title: 'demo', metadata: { target_system: 'demo', rule_catalog: file('rules.json'), generate_from_rule_catalog: true } });
  cli('case-generator.js', ['generate', '--input', file('input.json'), '--output', file('draft-cases.json'), '--project-config', file('project.json')]);
  const generated=JSON.parse(fs.readFileSync(file('draft-cases.json'))),c=generated.cases[0];assert.equal(c.actions.length,0);
  c.test_design={version:2,resources:[],resource_review:{reviewer:"local-smoke-fixture",reason:"Self-contained heading fixture needs no external resources"},strategy:{type:"dashboard",reason:"Read-only literal heading presentation",components:["dashboard"],checks:Object.keys(require(path.join(root,"tools/design-methods.js")).methods.dashboard).map(id=>({id:"dashboard/"+id,status:id==="presentation-export"?"covered":"not-applicable",reason:id==="presentation-export"?"Literal heading assertion":"Outside heading-only fixture scope",step_ids:id==="presentation-export"?["HEADING"]:[]}))},prerequisites:[],review:{reviewer:'local-smoke-fixture',reason:'Reviewed literal Project heading design'},steps:[{
    step_id:'HEADING',resource_ids:[],purpose:'Verify the Project heading',requires:[],input:null,
    operation:{target:'Project page heading',description:'Open local fixture and compare heading text',allowed_actions:['goto','expect-text']},
    completion:'Heading visible on local fixture',expected:'Heading displays Project',rule_ids:['HEADING'],verification:'Literal Project text compared independently',evidence:['screenshot'],on_precondition_failure:'stop'}]};
  save('design-plan.json',{case_source_revision:'sha256:'+sha256File(file('draft-cases.json')),cases:[{case_id:c.case_id,test_design:c.test_design}]});
  assert.equal(cli('case-cli.js',['design','--input',file('draft-cases.json'),'--plan',file('design-plan.json'),'--output',file('cases.json')]).status,'DESIGN_READY_NOT_BOUND');
  const plan = { case_source_revision: 'sha256:' + sha256File(file('cases.json')), cases: [{ case_id: c.case_id, scope,
    review: { reviewer: 'local-smoke-fixture', reason: 'Frozen Project page fixture and literal independent heading' },
    actions: [{ action: 'goto', url: 'data:text/html,<h1>Project</h1>' }, { action: 'expect-text', selector: 'h1', text: 'Project' }],
    step_bindings:[{step_id:'HEADING',target:'Project page heading',action_indices:[0,1],assertion_indices:[1],review:{reviewer:'local-smoke-fixture',reason:'Frozen literal heading mapping'}}],
    verification: { level: 'business', bindings: [{ rule_id: 'HEADING', kind: 'presentation', assertion_indices: [1],
      review: { reviewer: 'local-smoke-fixture', reason: 'Literal heading required by fixture' },
      oracle: { kind: 'requirement', rule_ids: ['HEADING'], description: 'Independent literal in frozen source' } }] } }] };
  save('bindings.json', plan);
  assert.equal(cli('case-cli.js', ['bind', '--input', file('cases.json'), '--bindings', file('bindings.json'), '--output', file('bound.json')]).status, 'BOUND_NOT_EXECUTED');
  plan.cases[0].scope = { ...scope, pages: ['Advertisement'] }; save('wrong-bindings.json', plan);
  assert.throws(() => cli('case-cli.js', ['bind', '--input', file('cases.json'), '--bindings', file('wrong-bindings.json'), '--output', file('wrong-bound.json')]), error => String(error.stderr).includes('BINDING_SCOPE_OUTSIDE_REVIEWED_CASE'));
  assert.equal(fs.existsSync(file('wrong-bound.json')), false);
  console.log(JSON.stringify({ status: 'PASS', rules_check: 'PASS', reviewed_binding: 'PASS', wrong_page_rejected: true, business_execution: false, evidence: dir }));
} catch (error) { console.error('UNDERSTANDING_SMOKE_FAILED'); process.exitCode = 1; }
