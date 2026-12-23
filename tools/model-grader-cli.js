'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { RUBRIC, hash, scrub, checkSample, gradeSample, calibrate, renderGrades } = require('./model-grader');
const { readDocument, writeDocument } = require('./common');
function options(argv) {
  const out = { command: argv[0] };
  for (let i=1; i<argv.length; i+=2) { if (!argv[i]?.startsWith('--') || !argv[i+1]) throw Error('EXPECTED_OPTION_VALUE'); out[argv[i].slice(2)] = argv[i+1]; }
  return out;
}
async function main(argv = process.argv.slice(2)) {
  const args = options(argv);
  if (!['judge','review-template','calibrate'].includes(args.command) || !args.input || !args.out) throw Error('Usage: npm run agent:grade -- judge|review-template|calibrate --input <json> --out <new-directory> [--config <local-json>] [--run <run.yaml>]');
  require('./integrations/tapd').loadEnvFile();
  const input = scrub(readDocument(path.resolve(args.input)));
  const out = require('./output-store').resolve(args.out);
  if (args.run) args.run = require('./output-store').resolve(args.run);
  if (fs.existsSync(out)) throw Error('OUTPUT_ALREADY_EXISTS_USE_NEW_DIRECTORY');
  let report;
  if (args.command === 'judge' || args.command === 'review-template') {
    if (!Array.isArray(input.samples) || !input.samples.length || input.samples.length > 100 || new Set(input.samples.map(s=>s.case_id)).size !== input.samples.length) throw Error('EXPECTED_1_TO_100_UNIQUE_SAMPLES');
    input.samples.forEach(checkSample);
    let binding = null;
    if (args.run) {
      const run = require('./run-state').loadRun(path.resolve(args.run));
      const assessment = require('./run-state').summarizeRun(run).business_verification;
      binding = { run_id: run.run_id, attempts: {} };
      for (const sample of input.samples) {
        const attempt = run.results?.[sample.case_id]?.attempts?.at(-1);
        if (!attempt?.completed_at || sample.attempt_id !== attempt.attempt_id) throw Error('LATEST_COMPLETED_ATTEMPT_REQUIRED');
        const business = assessment?.cases?.[sample.case_id]?.status;
        sample.hard_status = business === 'passed' ? 'PASS' : business === 'failed' ? 'FAIL' : ['BLOCKED','NO_DATA'].includes(attempt.outcome) ? 'BLOCKED' : 'UNKNOWN';
        binding.attempts[sample.case_id] = hash(attempt);
      }
    }
    if (args.command === 'review-template') {
      report = { samples: input.samples, rubric_hash: hash(RUBRIC), grades: [], reviews: input.samples.map(s=>({case_id:s.case_id,input_hash:hash(s),rubric_hash:hash(RUBRIC),reviewers:[{id:'',verdict:null,reason:''},{id:'',verdict:null,reason:''}],adjudication:null})) };
    } else {
      const config = args.config ? readDocument(path.resolve(args.config)) : {};
      const grades = [];
      for (const sample of input.samples) {
        const grade=await gradeSample(sample, {config});
        if(sample.rule_assessment){const r=sample.rule_assessment;grade.rule_comparison=require('./grading-disagreement').compareGrading({overall:r.overall,rubrics:r.checks},grade);}
        grades.push(grade);
      }
      report = { version:1, kind:'model-grades', created_at:new Date().toISOString(), rubric:RUBRIC, rubric_hash:hash(RUBRIC), binding, samples:input.samples, grades };
    }
  } else report = calibrate(input);
  fs.mkdirSync(out, {recursive:true});
  writeDocument(path.join(out,'result.json'),report);
  fs.writeFileSync(path.join(out,'report.md'),args.command === 'judge' ? renderGrades(report) : '# 人工校准\n\n```json\n'+JSON.stringify(report,null,2)+'\n```\n');
  if (args.command === 'judge' && args.run) {
    writeDocument(path.join(path.dirname(path.resolve(args.run)), 'model-scores.json'), report);
    require('./run-report').writeRunReport(path.resolve(args.run));
  }
  console.log(JSON.stringify({output:out,status:report.status || args.command,graded:report.grades?.filter(g=>g.status==='GRADED').length || 0}));
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1;});
module.exports={ main };
