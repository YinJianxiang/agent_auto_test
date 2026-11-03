'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {execFileSync}=require('node:child_process');
test('borrowed TAPD adapter searches pages, creates once, verifies, attaches and links only the chosen story',()=>{
  const harness=`
import importlib.util, io, json, os, sys
spec=importlib.util.spec_from_file_location('acceptance_adapter',sys.argv[1])
m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m)
assert os.environ['TAPD_HTTP_RETRIES']=='1'
pages=[]
def stories(workspace,opts):
    pages.append(opts['page'])
    rows=[{'Story':{'id':str(i),'name':'requirement'}} for i in range(200)] if opts['page']==1 else [{'Story':{'id':'last','name':'requirement'}}]
    return {'status':1,'data':rows}
m.client.get_stories=stories
sys.stdin=io.StringIO(json.dumps({'operation':'search','workspace_id':'123','query':'requirement'}))
assert len(m.main()['candidates'])==201 and pages==[1,2]
calls=[]
def bugs(workspace,opts):
    return {'status':1,'data':[{'Bug':{'id':'1001','title':'[AUTO-key] bug'}}] if 'id' in opts else []}
def request(method,endpoint,data):
    calls.append((method,endpoint,data))
    return {'status':1,'data':{'Bug':{'id':'1001'}} if endpoint=='bugs' else {}}
m.client.get_bugs=bugs;m.client.request=request
m.client.upload_attachment=lambda *args: {'status':1,'data':{}}
sys.stdin=io.StringIO(json.dumps({'operation':'submit','workspace_id':'123','story_id':'999','marker':'[AUTO-key]','payload':{'workspace_id':'123','title':'[AUTO-key] bug','description':'approved'},'attachments':['evidence.png']}))
result=m.main()
assert result['id']=='1001' and result['failures']==[]
assert [c[1] for c in calls]==['bugs','relations']
assert calls[1][2]['source_id']=='999' and calls[1][2]['target_id']=='1001'
print('PASS')
`;
  const output=execFileSync(process.env.PYTHON || 'python',['-c',harness,path.resolve('tools/tapd-acceptance.py')],{encoding:'utf8',timeout:10000});
  assert.equal(output.trim(),'PASS');
});
