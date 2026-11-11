const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'../..');
const out=path.join(root,'.artifacts','releases',`agent-auto-test-${Date.now()}`);
fs.mkdirSync(out,{recursive:true});
// Explicit source allowlist: never copy workspace configuration or credentials.
for(const dir of ['tools','core']) fs.cpSync(path.join(root,dir),path.join(out,dir),{recursive:true,filter:s=>fs.lstatSync(s).isDirectory() || /\.(js|cjs|json|py)$/.test(s)});
for(const name of ['package.json','package-lock.json']) fs.copyFileSync(path.join(root,name),path.join(out,name));
fs.copyFileSync(path.join(root,'requirements.txt'),path.join(out,'requirements.txt'));
fs.cpSync(path.join(root,'ops-tools'),path.join(out,'ops-tools'),{recursive:true,filter:s=>{
 const rel=path.relative(path.join(root,'ops-tools'),s).replaceAll('\\','/');
 if(rel.split('/').some(p=>['__pycache__','tests','.test-workbench','.venv','venv'].includes(p)))return false;
 return fs.lstatSync(s).isDirectory()||/\.(py|md)$/.test(s)||rel==='catalog.json';
}});
const pkg=JSON.parse(fs.readFileSync(path.join(out,'package.json'),'utf8').replace(/^\uFEFF/,''));
pkg.scripts={...Object.fromEntries(Object.entries(pkg.scripts).filter(([k])=>!k.startsWith('test')&&!k.startsWith('package:'))),doctor:'node distribution/doctor.cjs',demo:'node distribution/demo.cjs','demo:dry-run':'node distribution/demo.cjs --dry-run'};
fs.writeFileSync(path.join(out,'package.json'),JSON.stringify(pkg,null,2)+'\n');
fs.cpSync(path.join(__dirname,'template'),out,{recursive:true});
for (const skill of ['requirement-document','agent-workflow','acceptance-workflow','test-data']) fs.cpSync(path.join(root,'skills',skill),path.join(out,'skills',skill),{recursive:true});
fs.mkdirSync(path.join(out,'docs'),{recursive:true});
fs.cpSync(path.join(root,'docs','test-data'),path.join(out,'docs','test-data'),{recursive:true});
fs.cpSync(path.join(root,'docs','business-knowledge','control'),path.join(out,'docs','business-knowledge','control'),{recursive:true});
for(const dir of ['methods','shared']) fs.cpSync(path.join(root,'docs','business-knowledge',dir),path.join(out,'docs','business-knowledge',dir),{recursive:true});
for(const name of ['data-fixtures.md','fixture-crash-recovery.md','dingtalk-cli.md','current-report.md','output-layout.md','acceptance-workflow.md','tool-execution.md']) {
 fs.mkdirSync(path.join(out,'docs','runtime'),{recursive:true});
 fs.copyFileSync(path.join(root,'docs','runtime',name),path.join(out,'docs','runtime',name));
}

fs.copyFileSync(path.join(root,'docs','requirement-understanding.md'),path.join(out,'docs','requirement-understanding.md'));
fs.copyFileSync(path.join(root,'docs','scenario-matrix.md'),path.join(out,'docs','scenario-matrix.md'));
fs.copyFileSync(path.join(root,'docs','generation-review.md'),path.join(out,'docs','generation-review.md'));
fs.mkdirSync(path.join(out,'docs','examples'),{recursive:true});
fs.mkdirSync(path.join(out,'docs','framework'),{recursive:true});
fs.copyFileSync(path.join(root,'docs','framework','system-routing.md'),path.join(out,'docs','framework','system-routing.md'));
fs.copyFileSync(path.join(root,'docs','examples','system-catalog.example.yaml'),path.join(out,'docs','examples','system-catalog.example.yaml'));
fs.copyFileSync(path.join(root,'docs','examples','test-design-profile.json'),path.join(out,'docs','examples','test-design-profile.json'));
fs.copyFileSync(path.join(root,'docs','agent-workflow.md'),path.join(out,'docs','agent-workflow.md'));
fs.mkdirSync(path.join(out,'docs','runtime'),{recursive:true});
fs.copyFileSync(path.join(root,'docs','runtime','code-assisted-testing.md'),path.join(out,'docs','runtime','code-assisted-testing.md'));
fs.copyFileSync(path.join(root,'docs','runtime','business-like-test-data.md'),path.join(out,'docs','runtime','business-like-test-data.md'));
fs.copyFileSync(path.join(root,'docs','examples','business-like-fixtures.example.json'),path.join(out,'docs','examples','business-like-fixtures.example.json'));
for(const name of ['code-repositories.example.json','code-query.example.json']) fs.copyFileSync(path.join(root,'docs','examples',name),path.join(out,'docs','examples',name));
fs.copyFileSync(path.join(root,'docs','experience-workflow.md'),path.join(out,'docs','experience-workflow.md'));
fs.copyFileSync(path.join(root,'docs','structured-test-design.md'),path.join(out,'docs','structured-test-design.md'));
fs.copyFileSync(path.join(root,'docs','business-test-design.md'),path.join(out,'docs','business-test-design.md'));
fs.copyFileSync(path.join(root,'docs','business-coverage.md'),path.join(out,'docs','business-coverage.md'));
fs.mkdirSync(path.join(out,'docs','business-knowledge'),{recursive:true});
fs.copyFileSync(path.join(root,'docs','business-knowledge','batch-creation-testing.md'),path.join(out,'docs','business-knowledge','batch-creation-testing.md'));
fs.copyFileSync(path.join(root,'docs','page-data-reliability.md'),path.join(out,'docs','page-data-reliability.md'));
fs.copyFileSync(path.join(root,'docs','navigation-reliability.md'),path.join(out,'docs','navigation-reliability.md'));
pkg.scripts['requirements:smoke']='node distribution/requirements-smoke.cjs';
pkg.scripts['requirements:rules-smoke']='node distribution/understanding-smoke.cjs';
pkg.scripts['agent:smoke']='node distribution/agent-workflow-smoke.cjs';
pkg.scripts['agent:failure-smoke']='node distribution/agent-workflow-smoke.cjs --failure';
pkg.scripts['reliability:smoke']='node distribution/page-data-smoke.cjs';
fs.copyFileSync(path.join(root,'test','navigation-guard.test.js'),path.join(out,'distribution','navigation-smoke.test.cjs'));
pkg.scripts['agent:navigation-smoke']='node --test distribution/navigation-smoke.test.cjs';
fs.writeFileSync(path.join(out,'package.json'),JSON.stringify(pkg,null,2)+'\n');
const manifest=[];
function scan(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){const f=path.join(dir,item.name);if(item.isSymbolicLink())throw Error('Symlink in release');if(item.isDirectory())scan(f);else manifest.push({file:path.relative(out,f).replaceAll('\\','/'),sha256:crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')});}}
scan(out);fs.writeFileSync(path.join(out,'release-manifest.json'),JSON.stringify({version:pkg.version,created_at:new Date().toISOString(),files:manifest},null,2));
console.log(JSON.stringify({directory:out,files:manifest.length},null,2));

