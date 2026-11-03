'use strict';
// Offline process fixture; never communicates with DingTalk or sends messages.
const argv = process.argv.slice(2);
if (argv[0] === 'profile') console.log(JSON.stringify({ profiles: [{ profile: 'fixture:reader', isOrgCurrent: true }] }));
else if (argv[0] === 'drive' && argv[1] === 'info') console.log(JSON.stringify({ success: true, result: { extension: 'adoc', nodeType: 'file' } }));
else if (argv[0] === 'doc' && argv[1] === '+fetch' && argv.includes('full')) console.log(JSON.stringify({
  contractVersion: 'doc.content.v1', complete: true, status: 'success',
  content: { title: 'Portable document fixture', revision: '1', success: true,
    jsonml: JSON.stringify(['root', {}, ['h1', {}, 'Portable document'], ['table', {}, ['tr', {}, ['tc', {}, 'Rule'], ['tc', {}, 'Expected']], ['tr', {}, ['tc', {}, 'status'], ['tc', {}, 'enabled']]]]) },
}));
else { console.error(JSON.stringify({ error: { reason: 'fixture_unsupported_call' } })); process.exitCode = 1; }
