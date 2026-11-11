// Loaded only by verify-dsh.ps1 in its isolated verification Profile.
import fs from 'node:fs';
export const name = 'agent-auto-test-install-probe';
export const inject = ['tools'];
export function apply(ctx, config) {
  const deadline = Date.now() + 20000;
  async function check() {
    const names = ['auto_test_setup', 'auto_test_guide', 'auto_test_command'];
    if (names.some(name => !ctx.tools.get(name))) {
      if (Date.now() < deadline) { setTimeout(check, 200); return; }
      fs.writeFileSync(config.resultFile, JSON.stringify({ ok: false, error: 'NATIVE_TOOLS_NOT_REGISTERED' })); return;
    }
    try {
      const exec = { agent: { session: { header: { cwd: config.workspace } } }, signal: new AbortController().signal };
      const setup = JSON.parse(await ctx.tools.get('auto_test_setup').execute({}, exec));
      if (!setup.ready) throw Error('NATIVE_SETUP_FAILED:' + JSON.stringify(setup.results));
      const guide = JSON.parse(await ctx.tools.get('auto_test_guide').execute({ topic: 'workflow' }, exec));
      if (!guide.text.includes('preflight')) throw Error('NATIVE_GUIDE_FAILED');
      const result = JSON.parse(await ctx.tools.get('auto_test_command').execute({ command: 'demo', args: [] }, exec));
      if (result.exit_code !== 0) throw Error('NATIVE_BROWSER_FAILED:' + result.output);
      const demo = JSON.parse(result.output);
      if (demo.result?.summary?.outcome !== 'PASS') throw Error('NATIVE_BROWSER_NOT_PASS');
      fs.writeFileSync(config.resultFile, JSON.stringify({ ok: true, tools: names, core_ready: setup.ready, browser_outcome: 'PASS', report: demo.report_file, engine: setup.engine, note: 'Real DSH registry and host process; registered tool bodies called without an LLM or business requests.' }, null, 2));
    } catch (error) { fs.writeFileSync(config.resultFile, JSON.stringify({ ok: false, error: error.message }, null, 2)); }
  }
  setTimeout(check, 0);
}
