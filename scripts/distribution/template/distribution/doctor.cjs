const fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'..');process.chdir(root);
require('../tools/integrations/tapd').loadEnvFile();
const checks=[];const check=(name,fn,required=true)=>{try{checks.push({name,ok:true,required,detail:fn()});}catch(e){checks.push({name,ok:false,required,detail:e.message});}};
check('release-version',()=>require('../tools/runtime-version').runtimeVersion());
check('knowledge-assets',()=>{
  const manifest=JSON.parse(fs.readFileSync(path.join(root,'release-manifest.json'),'utf8'));
  return require('./knowledge-assets.cjs').checkAssets(root,new Set(manifest.files.map(entry=>entry.file)));
});
check('output-layout',()=>{
  for(const file of ['docs/runtime/output-layout.md','tools/output-migrate.js'])if(!fs.existsSync(path.join(root,file)))throw Error('Missing: '+file);
  const store=require('../tools/output-store');
  for(const method of ['requirement','area'])if(typeof store[method]!=='function')throw Error('Missing output store method: '+method);
  return 'Output v2 store, migration CLI and guide installed; no business artifacts opened or migrated';
});
check('experience-workflow',()=>{require('../tools/experience');if(!fs.existsSync(path.join(root,'docs/experience-workflow.md')))throw Error('Experience workflow documentation missing');return 'Local guidance capture, scoped snapshots, review and feedback gates installed; remote service not configured';});
check('node',()=>{if(Number(process.versions.node.split('.')[0])<24)throw Error('Node.js 24+ required');return process.version;});
for(const name of Object.keys(require('../package.json').dependencies))check(name,()=>require.resolve(name));
check('data-tools',()=>{
  for(const file of ['tools/data-cli.js','tools/data/session.js','tools/data/owned-rows.js','tools/data/redis-business.js','tools/data-assertion.js','tools/business/pre-roi-check.js','docs/runtime/database-inventory.md','docs/runtime/agent-data.md','docs/runtime/data-cli.md','docs/runtime/data-assertions.md','docs/runtime/redis-cli.md','docs/runtime/redis-business.md','docs/test-data/control/client-pre-roi.md','docs/runtime/check-planning.md','docs/runtime/execution-agents.md','.env.example'])if(!fs.existsSync(path.join(root,file)))throw Error('Missing: '+file);
  if(typeof require('../tools/data/session').operate!=='function')throw Error('Missing data session');
  return 'MySQL and Redis tools installed; no database connection attempted';
});
check('dws-cli',()=>require('../tools/integrations/dws').executable(),false);
check('operations-tools',()=>{for(const file of ['requirements.txt','ops-tools/README.md','ops-tools/market_admin/sync_accounts.py','ops-tools/market_job/trigger_standard_zhiqing_auto_delivery.py'])if(!fs.existsSync(path.join(root,file)))throw Error('Operations module missing: '+file);return 'Account sync and job modules installed; credentials and service addresses are local configuration';});
check('tool-execution',()=>{const {catalog}=require('../tools/tool-execution');for(const tool of Object.values(catalog))if(!fs.existsSync(path.join(root,'ops-tools',...tool.module.split('.'))+'.py'))throw Error('Tool module missing');if(!fs.existsSync(path.join(root,'docs/runtime/tool-execution.md')))throw Error('Tool execution guide missing');return 'Independent tools with task/case/step evidence installed; business verification remains separate';});
check('requirement-document',()=>{require('../tools/requirement-document');if(!fs.existsSync(path.join(root,'skills/requirement-document/SKILL.md')))throw Error('Bundled document skill missing');return 'TAPD + DingTalk CLI reader installed; real access needs DWS login';});
check('requirement-understanding',()=>{require('../tools/requirement-understanding');require('../tools/requirement-case-binding');if(!fs.existsSync(path.join(root,'docs/requirement-understanding.md')))throw Error('Rule workflow documentation missing');return 'Rule provenance, scope and confirmation checks installed';});
check('scenario-matrix',()=>{const {validateMatrix}=require('../tools/scenario-matrix');validateMatrix(JSON.parse(fs.readFileSync(path.join(root,'docs/examples/test-design-profile.json'),'utf8')).scenario_matrix);if(!fs.existsSync(path.join(root,'docs/scenario-matrix.md')))throw Error('Scenario matrix documentation missing');return 'Generic matrix audit and portable project profile example installed; business dimensions remain external';});
check('agent-workflow',()=>{require('../tools/agent-workflow');if(!fs.existsSync(path.join(root,'skills/agent-workflow/SKILL.md'))||!fs.existsSync(path.join(root,'docs/agent-workflow.md')))throw Error('Agent entry documentation missing');return 'Stage guidance and evidence checks installed; model decisions belong to client';});
check('local-code-assistance',()=>{const c=require('../tools/code-assistance');if(!fs.existsSync(path.join(root,'docs/runtime/code-assisted-testing.md'))||!fs.existsSync(path.join(root,'docs/examples/code-repositories.example.json')))throw Error('Local code assistance documentation/example missing');return {installed:true,local_configuration:c.status().status,note:'Repository paths and code evidence stay in local task state; no knowledge import'};});
check('page-data-reliability',()=>{require('../tools/page-controls');require('../tools/state-wait');require('../tools/business-resources');require('../tools/resource-cli');if(!fs.existsSync(path.join(root,'docs/page-data-reliability.md')))throw Error('Page/data documentation missing');return 'Versioned controls, bounded state wait, upload and owned resource cleanup installed';});
check('business-test-data-quality',()=>{require('../tools/fixture-quality');if(!fs.existsSync(path.join(root,'docs/runtime/business-like-test-data.md'))||!fs.existsSync(path.join(root,'docs/examples/business-like-fixtures.example.json')))throw Error('Business data quality documentation/example missing');return 'Baseline, business identifier/reference checks, declared reader readiness and business resource quality contract installed';});
check('module-test-data',()=>{for(const file of ['skills/test-data/SKILL.md','docs/test-data/README.md','docs/test-data/execution.md','docs/test-data/control/auto-pause-delete.md','docs/test-data/control/datacontrol-bytedance.md'])if(!fs.existsSync(path.join(root,file)))throw Error('Module data recipe missing: '+file);return 'Module recipes and shared fixture execution installed; per-run resources require local verification';});
check('chromium',()=>{const p=require('playwright').chromium.executablePath();if(!fs.existsSync(p))throw Error('Run npx playwright install chromium');return p;});
check('project-config',()=>require('../tools/project-config').loadSystemCatalog().__file);
check('writable-workspace',()=>{const p=path.join(root,'.test-workbench');fs.mkdirSync(p,{recursive:true});const f=path.join(p,`doctor-${process.pid}`);fs.writeFileSync(f,'ok');fs.unlinkSync(f);return p;});
const ready=checks.filter(c=>c.required).every(c=>c.ok);
console.log(JSON.stringify({ready,integration_ready:checks.filter(c=>!c.required).every(c=>c.ok),checks},null,2));if(!ready)process.exitCode=1;
