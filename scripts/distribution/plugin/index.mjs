import runtime from './runtime.cjs';

export const name = 'agent-auto-test';
export const inject = ['tools'];

export function apply(ctx) {
  for (const tool of runtime.createTools()) ctx.tools.register(tool);
}
