const fs=require('fs'),base='.test-workbench/experiments/client-dashboard-25722/',ref=n=>JSON.parse(fs.readFileSync(base+n)).root;
const master=ref('age-status-matrix-reference.json'),status=ref('age-status-status-reference.json'),age=ref('age-status-run-reference.json');
const d=JSON.parse(fs.readFileSync(master+'/results.json')),s=JSON.parse(fs.readFileSync(status+'/results.json')),a=JSON.parse(fs.readFileSync(age+'/results.json')),cases=JSON.parse(fs.readFileSync(master+'/case-source.json'));
if(!fs.existsSync(master+'/results-before-rechecks.json'))fs.copyFileSync(master+'/results.json',master+'/results-before-rechecks.json');
for(const c of cases){const from=c.module==='项目状态'?s:c.case_id.startsWith('CLIENT-DASH-25722-AGE-V3-')?a:null;if(from){const row=from.results.find(r=>r.case_id===c.case_id);if(!row)throw Error('MISSING_RECHECK');d.results[d.results.findIndex(r=>r.case_id===c.case_id)]=row;}}
d.recheck_roots={status,age};d.observations=[...d.observations.filter(o=>o.part!=='项目状态'&&o.view!=='项目'),...s.observations.filter(o=>o.part==='项目状态'),...a.observations];
if(d.observations.filter(o=>o.part==='新老剧').some(o=>o.column_restored!==true))throw Error('COLUMN_NOT_RESTORED');
fs.writeFileSync(master+'/results.json',JSON.stringify(d,null,2));fs.writeFileSync(base+'age-status-run-reference.json',JSON.stringify({root:master,recheck_roots:d.recheck_roots},null,2));console.log(JSON.stringify({master,recheck_roots:d.recheck_roots,counts:d.results.reduce((x,r)=>(x[r.status]=(x[r.status]||0)+1,x),{})}));
