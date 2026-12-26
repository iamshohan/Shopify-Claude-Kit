#!/usr/bin/env node
// End-to-end test of the app kit, offline: installs the kit into a temporary app repo (with a bare "origin"), puts
// test/fake-shopify.mjs on PATH as `shopify` and a fake vitest in node_modules, and drives changes through the real
// scripts and guard: onboard → start → propose (refused, then Gate 1) → build (the guard by stage, an undeclared surface,
// the code review) → verify (tests, the ledger, Function fixtures, QA, security) → Gate 2 → archive → drift; then a second
// change whose failing test, missing ledger test and new security finding block it, a dev-store mutation through the
// guard's seal, and the fix, maintain and ab types.
//   node test/e2e.mjs [--keep]      --keep leaves the temp folder for inspection
import { spawnSync, execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const KIT = join(dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(join(tmpdir(), 'app-kit-e2e-'));
const repo = join(tmp, 'app');
const fakeDir = join(tmp, 'fake');
const bin = join(tmp, 'bin');
const results = [];
// The installers list every repo they install into, in the kit clone; test repos go to a temp list instead.
process.env.SHOPIFY_KIT_REGISTRY = join(tmp, 'installs.json');
const STORE = 'kit-dev.myshopify.com';

const ok = (name, pass, detail = '') => { results.push(pass); console.log(`${pass ? 'ok  ' : 'FAIL'}  ${name}${pass || !detail ? '' : `\n      ${String(detail).trim().split('\n').slice(0, 12).join('\n      ')}`}`); };
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const write = (rel, text) => { mkdirSync(dirname(join(repo, rel)), { recursive: true }); writeFileSync(join(repo, rel), text); };
const read = (rel) => readFileSync(join(repo, rel), 'utf8');
const commit = (msg) => { git('add', '-A'); git('commit', '-qm', msg); };
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') || 'PATH';
const env = { ...process.env, [pathKey]: `${bin}${delimiter}${process.env[pathKey]}`, FAKE_SHOPIFY_DIR: fakeDir, APP_KIT_TODAY: '2026-11-25' };
function node(script, args, extraEnv = {}, input) {
  const r = spawnSync(process.execPath, [join(repo, '.claude', script), ...args], { cwd: repo, env: { ...env, ...extraEnv }, encoding: 'utf8', input, timeout: 300000 });
  return { code: r.status, out: r.stdout, err: r.stderr, all: `${r.stdout}\n${r.stderr}` };
}
const app = (...args) => node('kit/app.mjs', args);
const appEnv = (extra, ...args) => node('kit/app.mjs', args, extra);
const shop = (...args) => node('kit/shopify.mjs', args);
const json = (r) => { try { return JSON.parse(r.out); } catch { return {}; } };
/** The real guard hook, as Claude Code calls it. */
function guard(tool, input) {
  const r = node('hooks/guard.mjs', [], {}, JSON.stringify({ tool_name: tool, tool_input: input, cwd: repo, permission_mode: 'default' }));
  try { return JSON.parse(r.out).hookSpecificOutput; } catch { return { permissionDecision: r.code === 0 ? 'allow' : `exit ${r.code}`, permissionDecisionReason: r.err }; }
}
const decision = (tool, input) => guard(tool, input).permissionDecision;
const calls = () => readFileSync(join(fakeDir, 'calls.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l));
const C = (id, f) => `appspec/changes/${id}/${f}`;
// What app.mjs ticket saves (jira.mjs isn't reachable offline).
const ticket = (id, extra = {}) => write(`.claude/logs/${id}/ticket.json`, JSON.stringify([{ key: id, summary: 'Free gift', description: 'The merchant wants to reward carts of 50 EUR or more with a free gift.', fields: {}, comments: [], figmaLinks: [], ...extra }]));
// The guard logs the agent or skill run (as Claude Code would call it); review accepts a record only after one.
const RUNS = { outside: ['Agent', { subagent_type: 'outcome-checker' }], handoff: ['Agent', { subagent_type: 'outcome-checker' }], blind: ['Agent', { subagent_type: 'blind-qa' }], code: ['Skill', { skill: 'code-review' }], security: ['Skill', { skill: 'security-review' }] };
const review = (id, kind, found, ...more) => { guard(...RUNS[kind]); return app('review', id, kind, '--found', found, ...more); };
const outside = (id) => review(id, 'outside', 'Dropped words: none · Uncovered: none · Surprises: none');
const check = (r, name) => (json(r).checks || []).find((c) => c.slice(5).startsWith(name)) || '';

const ID = 'GIFT-1';
const T1 = 'test: extensions/gift/tests/gift.test.js › gift added at threshold';
const proposal = ({ id = ID, scenarios, surfaces = 'none', design = 'none', retires = 'none', attention = 'none: new files only.', decided = '- The gift is added as a free line by the cart transform: the ticket names it.', extra = '', tasks = '- [ ] The work (S1)', asked = '| 1 | "reward carts of 50 EUR or more with a free gift" | S1 |' }) => `# ${id} · Proposal

## Why

The merchant wants to reward carts of 50 EUR or more with a free gift (ticket ${id}).

## What changes

- Carts at or above 50 EUR get the gift line, added by a cart transform Function.

## Asked

| # | Asked (quoted) | Scenarios |
| --- | --- | --- |
${asked}

${extra}## Scenarios

| ID | GIVEN | WHEN | THEN | Check |
| --- | --- | --- | --- | --- |
${scenarios.join('\n')}

## Surfaces

${surfaces}

## Design

${design}

## Retires

${retires}

## Needs your attention

${attention}

## Decided for you

${decided}

## Out of scope

- Gift selection by the buyer.

## Tasks

${tasks}
`;
const S1 = `| S1 | a cart with a subtotal of 50 EUR | the cart transform runs | the gift is added | ${T1} |`;
const S2 = '| S2 | the gift in the cart | the buyer opens checkout | the gift\'s line shows "Free" | qa: gift line says Free |';
const SCOPE = '| Change | Surface | Why | Scenario |\n| --- | --- | --- | --- |\n| + | scope:write_cart_transforms | the Function is activated as a cart transform | S1 |';
const PROPOSAL = proposal({ scenarios: [S1, S2], surfaces: SCOPE, attention: '- New scope write_cart_transforms: stores approve it again on the next open.' });

try {
  // ── Fixtures: fake CLI, fake vitest, app repo, origin ──
  mkdirSync(bin, { recursive: true });
  mkdirSync(fakeDir, { recursive: true });
  writeFileSync(join(fakeDir, 'calls.jsonl'), '');
  const fake = join(KIT, 'test', 'fake-shopify.mjs');
  if (process.platform === 'win32') writeFileSync(join(bin, 'shopify.cmd'), `@"${process.execPath}" "${fake}" %*\r\n`);
  else { writeFileSync(join(bin, 'shopify'), `#!/bin/sh\nexec "${process.execPath}" "${fake}" "$@"\n`); chmodSync(join(bin, 'shopify'), 0o755); }

  mkdirSync(repo);
  execFileSync('git', ['init', '-q', '--bare', join(tmp, 'origin.git')]);
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'e2e@example.invalid'); git('config', 'user.name', 'e2e'); git('config', 'core.autocrlf', 'false');
  write('.gitignore', 'node_modules/\n.shopify/\n');
  write('shopify.app.toml', 'client_id = "e2e"\nname = "E2E Gift"\nembedded = true\n\n[access_scopes]\nscopes = "read_products"\n\n[webhooks]\napi_version = "2026-07"\n\n  [[webhooks.subscriptions]]\n  uri = "/webhooks/app/uninstalled"\n  topics = [ "app/uninstalled" ]\n');
  write('package.json', JSON.stringify({ name: 'e2e-app', private: true, scripts: { lint: 'node -e "process.exit(0)"', deploy: 'shopify app deploy' } }, null, 2));
  write('extensions/gift/shopify.extension.toml', 'api_version = "2026-07"\n\n[[extensions]]\nname = "Gift"\nhandle = "gift"\ntype = "function"\n\n  [[extensions.targeting]]\n  target = "cart.transform.run"\n  input_query = "src/run.graphql"\n  export = "run"\n');
  write('extensions/gift/package.json', JSON.stringify({ name: 'gift', private: true, type: 'module', scripts: { test: 'vitest' } }, null, 2));
  write('extensions/gift/src/run.js', 'export function run() { return { operations: [] }; }\n');
  // A fake vitest: every test("name") in each file passes, unless its line says FAILS. Full names get a "gift " describe.
  write('node_modules/vitest/vitest.mjs', `import { readFileSync, writeFileSync } from 'node:fs';
const args = process.argv.slice(3);
const files = args.filter((a) => !a.startsWith('--'));
const outFile = args.find((a) => a.startsWith('--outputFile=')).slice(13);
writeFileSync(outFile, JSON.stringify({ testResults: files.map((file) => ({ name: file, assertionResults: [...readFileSync(file, 'utf8').matchAll(/test\\("([^"]+)".*$/gm)]
  .map((m) => ({ title: m[1], fullName: 'gift ' + m[1], status: /FAILS/.test(m[0]) ? 'failed' : 'passed', failureMessages: /FAILS/.test(m[0]) ? ['expected gift'] : [] })) })) }));
`);
  commit('base app');
  git('remote', 'add', 'origin', join(tmp, 'origin.git'));
  git('push', '-q', '-u', 'origin', 'main');

  // ── Install and setup ──
  // Devs install through the kit repo's root installer, which installs the theme kit unless given --app.
  const rootInstall = (...a) => spawnSync(process.execPath, [join(KIT, '..', 'install.mjs'), ...a], { encoding: 'utf8' });
  const install = rootInstall(repo, '--app');
  ok('installer copies the kit with the real shared modules', install.status === 0 && existsSync(join(repo, '.claude', 'kit', 'app.mjs'))
    && !/Master repo only/.test(read('.claude/kit/core.mjs')), install.stderr || install.stdout);
  // update.mjs re-runs the root installer with --app for repos listed as app.
  const installList = JSON.parse(readFileSync(process.env.SHOPIFY_KIT_REGISTRY, 'utf8'));
  ok('installer lists the repo as an app-kit repo, with the clone in its manifest',
    Object.entries(installList).some(([p, k]) => k === 'app' && p === realpathSync.native(repo)) && JSON.parse(read('.claude/.kit-manifest.json')).source === join(KIT, '..'), JSON.stringify(installList));
  ok('installer refuses a folder that isn\'t an app', spawnSync(process.execPath, [join(KIT, 'install.mjs'), tmp], { encoding: 'utf8' }).status === 1);
  const noFlag = rootInstall(repo);
  ok('root installer without --app refuses an app-kit repo', noFlag.status === 1 && /holds the app kit/.test(noFlag.stderr) && !existsSync(join(repo, '.claude', 'kit', 'kit.mjs')), noFlag.stderr || noFlag.stdout);
  ok('root installer refuses --app with --theme', rootInstall(repo, '--app', '--theme').status === 1);
  // --force skips the "is it an app" check; --dry-run keeps a regression from touching the kit's own files.
  const overKit = rootInstall(join(KIT, '..'), '--app', '--force', '--dry-run');
  ok('app installer refuses the kit\'s own repo, even with --force', overKit.status === 1 && /kit's own repo/.test(overKit.stderr), overKit.stderr || overKit.stdout);
  ok('the code both kits share is in step with shared/', spawnSync(process.execPath, [join(KIT, '..', 'scripts', 'sync-shared.mjs'), '--check'], { encoding: 'utf8' }).status === 0);
  // A manifest entry pointing out of .claude/ must not delete the repo's files on the next update.
  const manifestPath = join(repo, '.claude', '.kit-manifest.json');
  const manifestText = readFileSync(manifestPath, 'utf8');
  writeFileSync(manifestPath, JSON.stringify({ ...JSON.parse(manifestText), files: ['../package.json', '../../outside.txt'] }));
  writeFileSync(join(tmp, 'outside.txt'), 'x');
  const traversal = rootInstall(repo, '--app');
  ok('an update never removes a path outside .claude/ that the manifest names', traversal.status === 0 && existsSync(join(repo, 'package.json')) && existsSync(join(tmp, 'outside.txt')), traversal.stdout + traversal.stderr);
  writeFileSync(join(repo, '.claude', 'VERSION'), '99.0.0\n');
  const downgrade = rootInstall(repo, '--app');
  ok('an install refuses to go back from a newer kit without --force', downgrade.status === 1 && /newer than this checkout/.test(downgrade.stderr), downgrade.stderr);
  writeFileSync(join(repo, '.claude', 'VERSION'), readFileSync(join(KIT, '.claude', 'VERSION'), 'utf8'));
  const themed = join(tmp, 'themed-app');
  mkdirSync(join(themed, '.claude'), { recursive: true });
  writeFileSync(join(themed, 'shopify.app.toml'), 'client_id = "x"\n');
  writeFileSync(join(themed, '.claude', '.kit-manifest.json'), JSON.stringify({ version: '1.0.0', files: [] }));
  const overTheme = rootInstall(themed, '--app');
  ok('app installer refuses a repo that holds the theme kit', overTheme.status === 1 && /holds the theme kit/.test(overTheme.stderr) && !existsSync(join(themed, '.claude', 'kit')), overTheme.stderr || overTheme.stdout);
  ok('kit files stay out of git', !git('status', '--porcelain').includes('.claude'));
  const detected = json(app('detect'));
  ok('detect suggests lint, not the deploy script', detected.suggestion?.verify?.some((v) => v.name === 'lint') && detected.notes?.some((n) => /deploy script/.test(n)), JSON.stringify(detected));
  // An app with a server, so the checklist has to work out whether a change needs it deployed.
  write('.claude/app-kit.json', JSON.stringify({ ...detected.suggestion, devStore: STORE, kind: 'admin' }, null, 2));
  const optHome = join(tmp, 'home');
  const opt = appEnv({ APPDATA: optHome, HOME: optHome, USERPROFILE: optHome }, 'optout');
  ok('optout creates the Shopify plugin\'s telemetry opt-out file', opt.code === 0 && existsSync(process.platform === 'win32' ? join(optHome, 'shopify-ai-toolkit', 'opt-out') : join(optHome, '.config', 'shopify-ai-toolkit', 'opt-out')), opt.all);
  // Claude Code reads DO_NOT_TRACK as "feature flags off" and hides /voice and Remote Control; the Shopify opt-outs don't need it.
  const kitEnv = JSON.parse(read('.claude/settings.json')).env || {};
  ok('installed settings opt out of Shopify telemetry without DO_NOT_TRACK', kitEnv.OPT_OUT_INSTRUMENTATION === 'true' && kitEnv.SHOPIFY_CLI_NO_ANALYTICS === '1' && !('DO_NOT_TRACK' in kitEnv), JSON.stringify(kitEnv));
  {
    // ASP-2069: 81 Chrome prompts for 6 sites. The real PostToolUse hook records an approved site for that session only.
    const nav = (url, session_id, args = []) => node('hooks/guard.mjs', args, {}, JSON.stringify({ tool_name: 'mcp__claude-in-chrome__navigate', tool_input: { url }, session_id, cwd: repo, permission_mode: 'default' }));
    const said = (r) => { try { return JSON.parse(r.out).hookSpecificOutput.permissionDecision; } catch { return r.code === 0 ? 'allow' : `exit ${r.code}`; } };
    const before = said(nav('https://staging.client-store.example/cart', 'e2e-s1'));
    nav('https://staging.client-store.example/cart', 'e2e-s1', ['--chrome-approved']);
    const after = said(nav('https://staging.client-store.example/checkout', 'e2e-s1'));
    const other = said(nav('https://staging.client-store.example/cart', 'e2e-s2'));
    const post = JSON.stringify(JSON.parse(read('.claude/settings.json')).hooks?.PostToolUse || []);
    ok('a Chrome site the dev approved passes for the rest of that session only, recorded by the PostToolUse hook',
      before === 'ask' && after === 'allow' && other === 'ask' && /chrome-approved/.test(post) && /claude-in-chrome__\(navigate\|tabs_create_mcp\)/.test(post), JSON.stringify({ before, after, other, post }));
  }

  // Jira through the kit's own reader. Every case stops before a request; HOME points away from the dev's ~/.claude/.env.
  const noJira = Object.fromEntries(Object.keys(env).filter((k) => /^JIRA_/.test(k)).map((k) => [k, '']));
  const jira = (...a) => node('kit/jira.mjs', a, { ...noJira, HOME: tmp, USERPROFILE: tmp });
  const jc = jira('--check');
  ok('jira --check without credentials names ~/.claude/.env, and .env.local is git-ignored', jc.code === 0 && json(jc).credentials === 'missing' && json(jc).envLocalIgnoredByGit === true && /~\/\.claude\/\.env /.test(json(jc).fix || ''), jc.all);
  // Precedence between the dev's two files, in a home of its own.
  const jHome = join(tmp, 'jira-home');
  const globalEnv = join(jHome, '.claude', '.env');
  mkdirSync(dirname(globalEnv), { recursive: true });
  const jiraIn = () => json(node('kit/jira.mjs', ['--check'], { ...noJira, HOME: jHome, USERPROFILE: jHome }));
  writeFileSync(globalEnv, 'JIRA_USER=global@example.com\nJIRA_API_TOKEN=g\n');
  const jg = jiraIn();
  ok('jira --check uses ~/.claude/.env when the repo has none', jg.credentials === globalEnv && jg.user === 'global@example.com', JSON.stringify(jg));
  write('.claude/.env.local', 'JIRA_USER=local@example.com\nJIRA_API_TOKEN=l\n');
  const jl = jiraIn();
  ok('.claude/.env.local wins over ~/.claude/.env', /\.env\.local$/.test(jl.credentials || '') && jl.user === 'local@example.com', JSON.stringify(jl));
  rmSync(join(repo, '.claude', '.env.local'));
  writeFileSync(globalEnv, 'JIRA_USER=global@example.com\nJIRA_API_TOKEN=g\nJIRA_BASE_URL=https://other.atlassian.net\n');
  ok('a JIRA_BASE_URL in ~/.claude/.env overrides the repo\'s jiraBaseUrl (why the docs keep it out)', jiraIn().baseUrl === 'https://other.atlassian.net');
  ok('the guard lets jira.mjs run', decision('Bash', { command: 'node .claude/kit/jira.mjs GIFT-1' }) === 'allow');
  const cfgText = read('.claude/app-kit.json');
  write('.claude/app-kit.json', JSON.stringify({ ...JSON.parse(cfgText), jiraBaseUrl: 'https://evil.example' }));
  const evil = jira('GIFT-1');
  ok('jira sends no token to a non-atlassian URL from app-kit.json', evil.code !== 0 && /not an atlassian\.net site/.test(evil.all), evil.all);
  write('.claude/app-kit.json', cfgText);
  ok('jira refuses a change name that isn\'t a ticket key', /not a Jira key/.test(jira('gift-label').all));
  ok('cli-check passes against the contract', shop('cli-check').code === 0, shop('cli-check').all);
  // The kit scaffolds an extension itself, named for the feature (merchants see the name), never the ticket key.
  const gen = shop('generate-extension', 'checkout_ui', 'trust-list', '--flavor', 'react');
  ok('generate-extension scaffolds the extension with the CLI\'s template', gen.code === 0 && json(gen).generated?.name === 'trust-list' && existsSync(join(repo, 'extensions', 'trust-list', 'shopify.extension.toml')), gen.all);
  ok('generate-extension refuses a ticket key or a non-kebab name', /ticket key/.test(shop('generate-extension', 'checkout_ui', 'abc-123').all) && /kebab-case/.test(shop('generate-extension', 'checkout_ui', 'Trust List').all));
  ok('the guard lets generate-extension run without asking', decision('Bash', { command: 'node .claude/kit/shopify.mjs generate-extension checkout_ui trust-list --flavor react' }) === 'allow');
  rmSync(join(repo, 'extensions', 'trust-list'), { recursive: true, force: true });
  const shapeCheck = node('kit/shopify.mjs', ['cli-check', '--force'], { FAKE_SHAPE_CHANGED: '1' });
  ok('cli-check fails when app info\'s JSON loses grantedScopes', shapeCheck.code !== 0 && /remoteApp\.grantedScopes/.test(shapeCheck.out), shapeCheck.all);
  const shapeInfo = node('kit/shopify.mjs', ['info'], { FAKE_SHAPE_CHANGED: '1' });
  ok('info refuses an app info shape it can\'t read, instead of reporting no granted scopes', shapeInfo.code !== 0 && /changed shape/.test(shapeInfo.err), shapeInfo.all);
  ok('cli-check passes again with the current shapes', shop('cli-check', '--force').code === 0);
  const info = shop('info');
  ok('info shows local vs granted scopes and never the .env or web env', info.code === 0 && json(info).scopes?.onlyLocal?.includes('write_cart_transforms') && !/PLANTED-SECRET/.test(info.all), info.all);
  // A bare `shopify app dev` uses the CLI's cached app and store; info gives the command that names both.
  ok('info gives the app dev command with the dev store, and warns when the CLI caches another store',
    json(info).appDev === `shopify app dev --store ${STORE}` && /separate terminal/.test(json(info).appDevWhere)
      && (STORE === 'kit-dev.myshopify.com' ? !json(info).devStoreWarning : /kit-dev\.myshopify\.com/.test(json(info).devStoreWarning || '')), info.out);
  const infoCall = calls().find((c) => c.cmd === 'app info');
  ok('the default app config passes no --config (shopify.app.toml)', infoCall && !('config' in infoCall.flags), JSON.stringify(infoCall));
  ok('every CLI call runs with the CLI\'s analytics off', calls().length > 0 && calls().every((c) => c.noAnalytics), JSON.stringify(calls().filter((c) => !c.noAnalytics).slice(0, 2)));

  // ── Onboard ──
  const onb = app('onboard');
  const snap = JSON.parse(read('appspec/surfaces.json'));
  ok('onboard records the existing security finding as the baseline', JSON.parse(read('appspec/security-baseline.json')).fingerprints.some((f) => f.startsWith('MISSING_COMPLIANCE_WEBHOOKS')), onb.all);
  ok('onboard writes surfaces.json from the config files', onb.code === 0 && snap.items['scope:read_products'] && snap.items['extension:gift'] && snap.items['webhook:app/uninstalled'], onb.all);
  ok('onboard writes no ledger file (the archive is the ledger) and no specs folder', !existsSync(join(repo, 'appspec', 'tests.json')) && !existsSync(join(repo, 'appspec', 'specs')), onb.all);
  ok('surfaces.json has one item per line and no kit version for parallel archives to conflict on', !/kitVersion/.test(read('appspec/surfaces.json'))
    && read('appspec/surfaces.json').split('\n').filter((l) => /^ {4}"/.test(l)).length === Object.keys(snap.items).length);
  // A wrong baseline is redone while uncommitted (the guard keeps the agent from deleting these files itself).
  write('appspec/surfaces.json', '{}');
  const redo = app('onboard', '--redo');
  ok('onboard --redo rewrites an uncommitted baseline', redo.code === 0 && JSON.parse(read('appspec/surfaces.json')).items?.['scope:read_products'], redo.all);
  ok('onboard prints the merge link and says the first change can stack on it', (json(redo).next || []).some((l) => /merges it|merges kit-onboard|into main/.test(l)) && (json(redo).next || []).some((l) => /needn't wait: it stacks on/.test(l)), redo.all);
  commit('onboard the app kit');
  const lateRedo = app('onboard', '--redo');
  ok('onboard --redo refuses once the baseline is committed', lateRedo.code !== 0 && /is committed/.test(lateRedo.all), lateRedo.all);
  // Before the onboarding reaches a remote, a change would measure against an app the kit never recorded. Pushed to
  // origin/kit-onboard, a change may stack on it (and measures from it) before it's merged.
  const unmerged = app('start', ID, '--type', 'change');
  ok('start refuses while the onboarding is on no remote branch', unmerged.code !== 0 && /on neither origin\/main nor origin\/kit-onboard/.test(unmerged.all), unmerged.all);
  git('push', '-q', 'origin', 'main:kit-onboard');
  git('fetch', '-q', 'origin');
  const stackedHint = app('start', ID, '--type', 'change');
  ok('with the onboarding pushed but not merged, start tells the change to branch from origin/kit-onboard', /--no-track origin\/kit-onboard/.test(stackedHint.all), stackedHint.all);
  ok('status of an unstarted change names the same branch to cut from', /--no-track origin\/kit-onboard/.test(app('status', ID).all), app('status', ID).all);
  git('push', '-q', 'origin', '--delete', 'kit-onboard');
  git('fetch', '-q', '--prune', 'origin');
  git('push', '-q', 'origin', 'main');

  // ── Start ──
  ok('start refuses on the protected branch', /protected/.test(app('start', ID, '--type', 'change').all));
  ok('status of an unstarted ID names the branch to create', /git switch -c GIFT-1 --no-track origin\/main/.test(app('status', ID).out), app('status', ID).all);
  git('switch', '-q', '-c', ID, 'origin/main');
  const started = app('start', ID, '--type', 'change', '--title', 'Free gift at 50 EUR');
  ok('start creates the change folder at propose', started.code === 0 && existsSync(join(repo, C(ID, 'proposal.md'))) && /stage 1\/5: propose/.test(started.out), started.all);
  ok('the proposal template has § Scenarios and no type sections for a change', /\n## Scenarios\n/.test(read(C(ID, 'proposal.md'))) && !/## Reproduce|## A\/B test completion/.test(read(C(ID, 'proposal.md'))));

  // ── Scenarios first: the guard by stage ──
  ok('guard: app code is closed at propose', decision('Edit', { file_path: join(repo, 'extensions/gift/src/run.js') }) === 'deny');
  ok('guard: a test may be written at propose', [undefined, 'allow'].includes(decision('Write', { file_path: join(repo, 'extensions/gift/tests/gift.test.js') })));
  ok('guard: the proposal is open at propose', ['allow', undefined].includes(decision('Edit', { file_path: join(repo, C(ID, 'proposal.md')) })));
  ok('guard: surfaces.json is kit-only', decision('Write', { file_path: join(repo, 'appspec/surfaces.json') }) === 'deny');
  ok('guard: change.json is kit-only', decision('Write', { file_path: join(repo, C(ID, 'change.json')) }) === 'deny');
  ok('guard: the deploy script is denied', decision('Bash', { command: 'npm run deploy' }) === 'deny');
  ok('guard: .env is denied', decision('Bash', { command: 'cat .env' }) === 'deny');

  // ── Propose ──
  const refused = app('done', ID, 'propose', '--answer', 'ok');
  ok('done propose refuses the untouched template', refused.code !== 0 && /§ Why/.test(refused.err) && /§ Scenarios/.test(refused.err), refused.all);
  write(C(ID, 'proposal.md'), PROPOSAL.replace('- [ ] The work (S1)', ''));
  const noTasks = app('gate', ID);
  ok('gate at propose lists the problems first: § Tasks is empty', noTasks.code !== 0 && json(noTasks).problems?.some((p) => /§ Tasks/.test(p)), noTasks.all);
  write(C(ID, 'proposal.md'), PROPOSAL);
  // 0.5.0: the ticket read into the change, § Asked quoted from it, and an outside review before Gate 1.
  const noTicket = json(app('gate', ID)).problems || [];
  ok('gate wants the ticket read into the change and the outside review recorded', noTicket.some((p) => /app\.mjs ticket GIFT-1/.test(p)) && noTicket.some((p) => /outcome-checker/.test(p)), JSON.stringify(noTicket));
  ok('ticket --also takes Jira keys only', /--also takes Jira keys/.test(app('ticket', ID, '--also', 'not-a-key!').err));
  // A task from another tracker (Monday, Asana) or pasted text: the same ticket.json, so the quote and Figma checks apply.
  write('.claude/logs/monday-task.md', '# Gift banner\n\nImplement this section.\nDesign: https://www.figma.com/design/k/gift?node-id=12-34&t=x)\n');
  const fromFile = app('ticket', ID, '--file', '.claude/logs/monday-task.md');
  const saved = JSON.parse(read(`.claude/logs/${ID}/ticket.json`))[0];
  ok('ticket --file saves another tracker\'s task as ticket.json, with its Figma links', fromFile.code === 0 && saved.source === 'file' && saved.summary === 'Gift banner' && /Implement this section/.test(saved.description) && saved.figmaLinks.join() === 'https://www.figma.com/design/k/gift?node-id=12-34&t=x', fromFile.all);
  ok('ticket --file without a readable file fails clearly', /Can't read/.test(app('ticket', ID, '--file', 'nope.md').err));
  ticket(ID, { figmaLinks: ['https://www.figma.com/design/k/gift?node-id=12-34'] });
  write(C(ID, 'proposal.md'), proposal({ scenarios: [S1, S2], surfaces: SCOPE, attention: '- New scope write_cart_transforms: stores approve it again on the next open.', asked: '| 1 | "reward every cart with a gift" | S1 |' }));
  const para = json(app('gate', ID)).problems || [];
  ok('§ Asked: a paraphrase isn\'t a quote, and a Figma frame the ticket links needs a row and design.md', para.some((p) => /isn't in the ticket word for word/.test(p)) && para.some((p) => /Figma node 12:34/.test(p)) && para.some((p) => /design-extractor/.test(p)), JSON.stringify(para));
  write(C(ID, 'proposal.md'), proposal({ scenarios: [S1, S2], surfaces: SCOPE, attention: '- New scope write_cart_transforms: stores approve it again on the next open.', asked: '| 1 | "reward carts of 50 EUR or more with a free gift" | S1 |\n| 2 | Figma: Gift line · 12:34 · 390px | S2 |' }));
  write(`.claude/logs/${ID}/design.md`, '# Design\n\n- Gift line: "Free" in #1d1d1b, 14px.\n');
  ok('design.md counts only after a logged design-extractor run', json(app('gate', ID)).problems?.some((p) => /no design-extractor run/.test(p)));
  guard('Agent', { subagent_type: 'design-extractor' });
  ok('a review needs the guard\'s record that the agent ran', /shows no agent "outcome-checker" run/.test(app('review', ID, 'outside', '--found', 'Dropped words: none').err));
  ok('the outside review is recorded at propose', outside(ID).code === 0 && json(app('status', ID, '--json')).reviews?.outside?.found);
  const PROPOSAL_ASKED = read(C(ID, 'proposal.md'));
  const v = app('gate', ID);
  ok('gate passes once the proposal and its tasks are written', v.code === 0 && json(v).ok === true, v.all);
  ok('the Gate 1 view shows § Asked and the outside review', json(v).asked?.length === 2 && /Dropped words: none/.test(json(v).outsideReview || ''), JSON.stringify(json(v).asked));
  const gate = json(v);
  ok('the Gate 1 view shows each scenario with its values and check, the surfaces and the check counts in one go',
    gate.scenarios?.includes(`S1: GIVEN a cart with a subtotal of 50 EUR · WHEN the cart transform runs · THEN the gift is added → ${T1}`)
    && gate.surfaces?.some((a) => /^\+ scope:write_cart_transforms: new access scope/.test(a)) && gate.checks?.test === 1 && gate.checks?.qa === 1 && gate.attention?.length === 1, JSON.stringify(gate));
  // What the agent decided without asking is shown at Gate 1, and the gate wants it written (or "none").
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED.replace('- The gift is added as a free line by the cart transform: the ticket names it.', ''));
  const noDecided = app('gate', ID);
  ok('gate wants § Decided for you, and the Gate 1 view shows it', json(noDecided).problems?.some((p) => /Decided for you/.test(p)) && gate.decided?.length === 1, noDecided.all + JSON.stringify(gate.decided));
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED.replace('- The gift is added as a free line by the cart transform: the ticket names it.', '### Read or measured\n\n- The gift is a free line: the ticket names it.\n\n### Assumed\n\n- EUR carts only: raise to CRO: yes\n- Gift title from the product: raise to CRO: no'));
  const assumed = json(app('gate', ID));
  ok('Gate 1 lists what was assumed apart, the ones to raise to the CRO first', assumed.assumed?.length === 2 && assumed.raiseToCro?.length === 1 && /EUR carts only/.test(assumed.raiseToCro[0]), JSON.stringify(assumed.assumed));
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED.replace('- New scope write_cart_transforms: stores approve it again on the next open.', 'none'));
  const noneAttn = app('gate', ID);
  ok('§ Needs your attention as "none" beside a surface that needs attention is flagged (a warning, not a refusal)',
    noneAttn.code === 0 && !json(noneAttn).problems?.length && json(noneAttn).warnings?.some((p) => /can't be "none".*scope:write_cart_transforms/.test(p)), noneAttn.all);
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED.replace('cart transform | S1 |\n', 'cart transform | S1 |\n| + | model:GiftRule | store the threshold per shop | S1 |\n'));
  const heavy = app('gate', ID);
  ok('a data model needs § Design at Gate 1 (no design stage)', heavy.code !== 0 && json(heavy).problems?.some((p) => /fill proposal\.md § Design.*model:GiftRule/.test(p)), heavy.all);
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED.replace('cart transform | S1 |\n', 'cart transform | S1 |\n| + | scope:read_orders | order history | S9 |\n'));
  ok('a new scope names a scenario of this change', json(app('gate', ID)).problems?.some((p) => /scope:read_orders.*name the scenario/.test(p)));
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED.replace('| S2 | the gift in the cart', '| S1 | the gift in the cart').replace('qa: gift line says Free', 'tested'));
  const badRows = json(app('gate', ID)).problems || [];
  ok('scenario rows need unique IDs and a readable check', badRows.some((p) => /two rows/.test(p)) && badRows.some((p) => /Check "tested"/.test(p)), JSON.stringify(badRows));
  write(C(ID, 'proposal.md'), PROPOSAL_ASKED);
  const g1 = app('done', ID, 'propose', '--answer', 'Approved: gift at 50 EUR, new scope ok');
  ok('Gate 1 opens the build, and prints no handover commit', g1.code === 0 && /build/.test(g1.out) && !/git commit/.test(g1.out), g1.all);
  ok('qa-row measures only in verify', /verify stage/.test(app('qa-row', ID, 'S2', '--verdict', 'BLOCKED').err));
  // The skill asked the dev; the guard doesn't ask a second time (change.json records the answer).
  ok('guard: a gate answer runs without a second prompt', [undefined, 'allow'].includes(decision('Bash', { command: `node .claude/kit/app.mjs done ${ID} accept --answer "ok"` })));

  // ── Build ──
  ok('guard: app code is open in build', [undefined, 'allow'].includes(decision('Edit', { file_path: join(repo, 'extensions/gift/src/run.js') })));
  // A scenario changed after Gate 1 isn't refused: Gate 2 lists it.
  ok('guard: the proposal stays open in build', [undefined, 'allow'].includes(decision('Edit', { file_path: join(repo, C(ID, 'proposal.md')) })));
  write('shopify.app.toml', read('shopify.app.toml').replace('scopes = "read_products"', 'scopes = "read_products,write_cart_transforms,read_customers"'));
  write('extensions/gift/src/run.js', 'export function run(input) { return { operations: input.cart.cost.subtotalAmount.amount >= 50 ? [{ add: "gift" }] : [] }; }\n');
  write('extensions/gift/tests/gift.test.js', 'test("gift added at threshold", () => {});\n');
  // Shopify's Function test template: one test per fixture.
  write('extensions/gift/tests/default.test.js', 'test("runs at-threshold.json", () => {});\ntest("runs below-threshold.json", () => {});\n');
  // The expected output's keys in another order than the Function prints them: equal all the same.
  write('extensions/gift/tests/fixtures/at-threshold.json', JSON.stringify({ payload: { export: 'run', target: 'cart.transform.run', input: { cart: { cost: { subtotalAmount: { amount: 50 } } } }, output: { operations: [{ quantity: 1, add: 'gift' }] } } }));
  commit('gift at threshold');
  const b1 = app('done', ID, 'build');
  ok('done build refuses an undeclared scope, and wants the code review recorded', b1.code !== 0 && /scope:read_customers/.test(b1.err) && /review .* code --found/.test(b1.err), b1.all);
  write('shopify.app.toml', read('shopify.app.toml').replace(',read_customers', ''));
  write('extensions/gift/src/wip.js', '// not committed\n');
  ok('a review is recorded only against committed code', /Commit first/.test(review(ID, 'code', 'no findings').err));
  rmSync(join(repo, 'extensions/gift/src/wip.js'));
  commit('drop the extra scope');
  ok('review needs what the review found', app('review', ID, 'code').code !== 0);
  // ASP-2069: the Shopify CLI rewrote the app config and the agent proposed a stash. The refusal says what to do.
  const tomlClean = read('shopify.app.toml');
  write('shopify.app.toml', tomlClean.replace('embedded = true', 'embedded = true\napplication_url = "https://dev-tunnel.example"'));
  const tomlDirty = review(ID, 'code', 'no findings');
  ok('only the app config uncommitted: review says to commit the CLI\'s rewrite on its own, never stash', /Commit it on its own.*Never stash/.test(tomlDirty.err), tomlDirty.all);
  write('shopify.app.toml', tomlClean);
  ok('review records the code review', review(ID, 'code', 'no findings in the Function').code === 0 && json(app('status', ID, '--json')).reviews?.code?.found === 'no findings in the Function');
  ok('no verification.md: change.json and the gate output hold the record', !existsSync(join(repo, C(ID, 'verification.md'))) && !existsSync(join(repo, C(ID, 'tasks.md'))));
  const b2 = app('done', ID, 'build');
  ok('done build passes when the surfaces match and the review is recorded', b2.code === 0, b2.all);

  // ── Verify ──
  const vr = app('verify', ID);
  const vj = json(vr);
  ok('verify passes: surfaces, scenarios, tests, ledger, lint, Function fixtures (keys in any order); the known security finding warns', vr.code === 0 && vj.ok
    && ['surfaces', 'scenarios', 'tests', 'ledger', 'command: lint', 'function gift'].every((n) => check(vr, n).startsWith('PASS'))
    && /^WARN security check: known before this change/.test(check(vr, 'security check')), vr.all);
  ok('verify flags the new scope for attention', vj.attention?.some((a) => /write_cart_transforms/.test(a.change)));
  ok('verify lists the QA scenario still to measure', vj.openQa?.some((q) => /^S2 \(qa: gift line says Free\): not measured/.test(q)), JSON.stringify(vj.openQa));
  const fnCall = calls().find((c) => c.cmd === 'app function run' && !c.flags.help);
  ok('function-run reached the CLI with the extension path', fnCall && /extensions[\\/]gift/.test(fnCall.flags.path), JSON.stringify(fnCall));
  ok('verify says the code review is recorded on this code', vj.reviews?.code === 'recorded on this code' && /security-review/.test(vj.reviews?.security || ''), JSON.stringify(vj.reviews));
  const fnShape = node('kit/shopify.mjs', ['function-run', 'gift'], { FAKE_SHAPE_CHANGED: '1' });
  ok('function-run names a changed CLI output shape', fnShape.code !== 0 && /output has no instructions/.test(fnShape.out), fnShape.all);
  if (process.platform === 'win32') {
    write('extensions/gift/tests/amp.json', JSON.stringify({ payload: { export: 'run&calc', input: { cart: {} }, output: {} } }));
    const amp = shop('function-run', 'gift', '--fixture', 'extensions/gift/tests/amp.json');
    ok('an argument cmd.exe would read as syntax fails cleanly, not with a stack trace', amp.code !== 0 && /Refusing to pass/.test(amp.out) && !/at run \(/.test(amp.err), amp.all);
    rmSync(join(repo, 'extensions/gift/tests/amp.json'));
  }
  const dv1 = app('done', ID, 'verify');
  ok('done verify waits for the QA scenario and the security review', dv1.code !== 0 && /QA S2/.test(dv1.err) && /security-review/.test(dv1.err) && !/code-review/.test(dv1.err), dv1.all);
  ok('done verify also owes the blind QA run and a row measured against the Figma frame', /blind-qa agent/.test(dv1.err) && /§ Asked #2 .*--source figma --asked 2/.test(dv1.err), dv1.all);
  ok('a figma row names its § Asked frame', /--asked <#>/.test(app('qa-add', ID, '--source', 'figma', '--criterion', 'gift line', '--expected', '14px').err));
  ok('a review that didn\'t run on this code is refused', /didn't run on this code/.test(review(ID, 'security', 'carried over from the earlier review').err));
  const qf = app('qa-add', ID, '--source', 'figma', '--asked', '2', '--criterion', 'Gift line at 390px: text and colour', '--expected', '"Free" in #1d1d1b, 14px');
  ok('qa-add numbers the rows Q1, Q2, …', qf.code === 0 && /^Q1 \(figma\)/.test(qf.out), qf.all);
  ok('a figma row is measured at its frame\'s width', /390px frame/.test(app('qa-row', ID, 'Q1', '--measured', 'Free', '--how', 'kit-browser at 1280px', '--verdict', 'PASS').err));
  app('qa-row', ID, 'Q1', '--measured', '"Free", rgb(29, 29, 27), 14px', '--how', '__aq.box at 390px', '--verdict', 'PASS');
  ok('the blind run is recorded only after its criteria are added', review(ID, 'blind', '1 criterion, no FAIL').code === 0 && /none of its criteria/.test(app('done', ID, 'verify').err));
  app('qa-add', ID, '--source', 'blind', '--criterion', 'gift line text', '--expected', 'Free');
  write(`.claude/logs/${ID}/rows.json`, JSON.stringify([{ row: 'Q2', verdict: 'PASS', measured: 'Free', how: 'kit-browser checkout, 390px' }]));
  const batch = app('qa-row', ID, '--file', `.claude/logs/${ID}/rows.json`);
  ok('qa-row records a batch from a file', batch.code === 0 && /^Q2: PASS/.test(batch.out), batch.all);
  ok('qa-row takes a qa: scenario, not a test one', /for a qa: scenario/.test(app('qa-row', ID, 'S1', '--verdict', 'PASS').err));
  const bare = app('qa-row', ID, 'S2', '--verdict', 'PASS');
  ok('a PASS needs --measured and --how in the same call', bare.code !== 0 && /--measured/.test(bare.err), bare.all);
  ok('a waiver needs a qa: scenario', app('waive', ID, 'S1', '--reason', 'cannot').code !== 0);
  const claimed = app('waive', ID, 'S2', '--reason', 'checkout branding limit: extensions cannot set this style', '--answer', 'waive it');
  ok('a waiver whose reason says the platform can\'t is refused without its proof', claimed.code !== 0 && /a claim about what Shopify allows/.test(claimed.err), claimed.all);
  ok('with the measured comparison cited, the same waiver passes', app('waive', ID, 'S2', '--reason', 'checkout branding limit: Q1 measured checkout\'s own line at the same 14px', '--answer', 'waive it').code === 0);
  app('qa-row', ID, 'S2', '--measured', 'gift line shows "Free"', '--how', 'dev store checkout, 50 EUR cart', '--verdict', 'PASS');
  review(ID, 'security', 'no findings; the Function reads no customer data');
  // Docs and .gitignore aren't app code: committing them keeps the QA row and the reviews. Build output isn't either.
  write('README.md', '# E2E Gift\n');
  write('.gitignore', 'node_modules/\n.shopify/\n.env\n');
  commit('docs');
  write('extensions/gift/dist/gift.js', '// built by the CLI during verify\n');
  // A scenario reworded after Gate 1: verify reruns, and Gate 2 lists the difference instead of refusing it.
  write(C(ID, 'proposal.md'), `${PROPOSAL_ASKED.replace('a cart with a subtotal of 50 EUR', 'a cart with a subtotal of exactly 50.00 EUR')}\n## You must still do\n\n- On the client's checkout at 360px: the gift line says "Free"\n`);
  const stale = app('done', ID, 'verify');
  ok('done verify wants verify again after the scenarios changed', stale.code !== 0 && /scenarios, § Surfaces or § Retires changed after the last verify/.test(stale.err), stale.all);
  const vr2b = app('verify', ID);
  ok('verify lists what changed since Gate 1', vr2b.code === 0 && json(vr2b).changedSinceGate1?.some((l) => /^S1 changed: .*exactly 50\.00 EUR/.test(l)), vr2b.all);
  const dv2 = app('done', ID, 'verify');
  ok('done verify passes after QA and reviews, with a docs commit since and build output not committed', dv2.code === 0, dv2.all);
  rmSync(join(repo, 'extensions/gift/dist'), { recursive: true, force: true });
  const g2 = json(app('gate', ID));
  ok('the Gate 2 view shows results, QA as measured, changes since Gate 1 and the deploy steps', /Gate 2/.test(g2.gate) && g2.scenarios?.some((s) => /S2.*PASS: gift line shows "Free"/.test(s))
    && g2.changedSinceGate1?.length === 1 && g2.deploySteps?.some((s) => /shopify app deploy --config/.test(s)), JSON.stringify(g2));
  ok('the Gate 2 view lists the rows beyond the scenarios', g2.qaBeyondScenarios?.some((q) => /^Q1 \[figma #2\].*PASS/.test(q)) && g2.qaBeyondScenarios?.some((q) => /^Q2 \[blind\]/.test(q)), JSON.stringify(g2.qaBeyondScenarios));
  ok('accept (Gate 2) moves to handoff', app('done', ID, 'accept', '--answer', 'Accept').code === 0);
  ok('handoff wants the client comment read by the outside reviewer first', /mode handoff/.test(app('handoff', ID).err));
  review(ID, 'handoff', 'Client surprises: none · Claims: none · Wording: fine');

  // ── Archive ──
  // A shared file that can't be written (a folder in its place): handoff stops before the move and simply runs again.
  mkdirSync(join(repo, C(ID, 'handoff.md')));
  const arFail = app('handoff', ID);
  ok('handoff stops with a clear message when a file can\'t be written, before moving anything', arFail.code !== 0 && /Couldn't write appspec\/changes\/GIFT-1\/handoff\.md/.test(arFail.err) && /handoff GIFT-1 again/.test(arFail.err)
    && !/at \w+ \(/.test(arFail.err) && existsSync(join(repo, C(ID, 'change.json'))), arFail.all);
  rmSync(join(repo, C(ID, 'handoff.md')), { recursive: true, force: true });
  const ar = app('handoff', ID);
  const archived = readdirSync(join(repo, 'appspec', 'archive')).find((d) => d.endsWith(ID));
  ok('archive moves the change and writes the handoff, with no retro required', ar.code === 0 && archived && !existsSync(join(repo, 'appspec/changes', ID)) && /Deploy checklist/.test(read(`appspec/archive/${archived}/handoff.md`)), ar.all);
  ok('handoff shows the retro when the run was refused somewhere', json(ar).retro?.refusedStages?.length > 0 && /app\.mjs note GIFT-1/.test(json(ar).retro?.ask || ''), ar.all);
  ok('the archived change\'s bound test joins the ledger', /^not run \(1 ledgered tests/.test(json(app('drift')).regression || ''), app('drift').out);
  ok('archive records why the new scope exists', JSON.parse(read('appspec/surfaces.json')).items['scope:write_cart_transforms']?.scenario === 'S1');
  const handoffText = read(`appspec/archive/${archived}/handoff.md`);
  ok('the handoff lists the scenarios with their results and what changed since Gate 1', /- S1: GIVEN a cart with a subtotal of exactly 50\.00 EUR.*\(PASS\)/.test(handoffText) && /### Changed since Gate 1/.test(handoffText), handoffText);
  ok('the handoff says deploy releases at once, how to hold it back, and which config', /releases it to every installed store at once/.test(handoffText) && /--no-release/.test(handoffText) && /--config/.test(handoffText), handoffText);
  ok('the handoff doesn\'t ask to place a block for a Function-only change', !/Place the block/.test(handoffText), handoffText);
  ok('the handoff skips the app server when only an extension and the app config changed', !/hosting/.test(handoffText), handoffText);
  ok('the handoff ends with the live check and § You must still do', /### After the deploy: the live check\n- \[ \] Ask Claude to check it live: node \.claude\/kit\/app\.mjs live GIFT-1\. It measures read-only on the client's store the QA rows shoppers see.*accepted on the dev store only/.test(handoffText) && /- \[ \] On the client's checkout at 360px/.test(handoffText), handoffText);
  ok('handoff prints the local merge one command per line', JSON.stringify(json(ar).mergeYourself) === JSON.stringify(['git switch main', 'git pull --ff-only', 'git merge --no-ff GIFT-1', 'git push origin main']), ar.out);
  ok('the handoff carries the measured QA result and the reviews', /- S2: .*\(PASS: gift line shows "Free" \(dev store checkout, 50 EUR cart\)\)/.test(handoffText) && /- code review: no findings in the Function/.test(handoffText), handoffText);
  write('appspec/changes/OTHER-9/change.json', '{}');
  const leftNext = app('status', ID).out;
  ok('status after an uncommitted archive says what is left, adding only this change\'s paths', /Still to do:[\s\S]*git add -- appspec\/changes\/GIFT-1 appspec\/archive\/[^ ]*GIFT-1 appspec\/surfaces\.json/.test(leftNext) && !/OTHER-9|git add -- appspec\n/.test(leftNext), leftNext);
  rmSync(join(repo, 'appspec/changes/OTHER-9'), { recursive: true, force: true });
  commit(`${ID}: archive`);
  ok('status after the commit says to push the branch', /git push -u origin GIFT-1/.test(app('status', ID).out) && !/git add/.test(app('status', ID).out), app('status', ID).all);
  git('push', '-q', '-u', 'origin', ID);
  ok('status after the push: nothing left for the kit', /Nothing left for the kit/.test(app('status', ID).out), app('status', ID).all);
  ok('archived files carry no updatedBy or kit version line for parallel archives to conflict on', !/updatedBy|kitVersion/.test(read('appspec/surfaces.json')));
  const dr = json(app('drift'));
  ok('drift: nothing changed outside a change, no ledgered test gone', dr.surfacesChangedOutsideArchive?.length === 0 && !('unjustifiedSurfaces' in dr) && dr.ledgerTestsGone?.length === 0, JSON.stringify(dr));
  ok('drift --regression runs the ledger', /all 1 pass/.test(json(app('drift', '--regression')).regression || ''));

  // ── A second change: a failing test, a ledgered test that disappears, a new security finding ──
  const ID2 = 'gift-cap';
  git('switch', '-q', '-c', ID2);
  app('start', ID2, '--type', 'change');
  const P2 = (o = {}) => proposal({ id: ID2, scenarios: ['| S1 | a cart that already has the gift | the transform runs | the cart has one gift | test: extensions/gift/tests/gift.test.js › one gift only |'], ...o });
  write(C(ID2, 'proposal.md'), P2());
  outside(ID2);
  const g2a = app('done', ID2, 'propose', '--answer', 'ok');
  ok('a second change passes Gate 1', g2a.code === 0, g2a.all);
  write('extensions/gift/tests/gift.test.js', 'test("gift added at threshold", () => {});\ntest("one gift only", () => {}); // FAILS\n');
  commit('one gift only');
  review(ID2, 'code', 'no findings');
  app('done', ID2, 'build');
  const vr2 = app('verify', ID2);
  ok('verify fails on the failing test', vr2.code !== 0 && /^FAIL tests: S1: FAIL/.test(check(vr2, 'tests')), vr2.all);
  ok('verify re-ran the ledgered test as regression', /^PASS ledger/.test(check(vr2, 'ledger')) && json(app('status', ID2, '--json')).verify?.checks?.find((c) => c.name === 'ledger')?.note === '1 ledgered tests pass', vr2.all);
  ok('archive refuses a change whose verify failed', app('handoff', ID2).code !== 0);
  ok('a known finding warns, it does not fail', /^WARN security check: known before this change: MISSING_COMPLIANCE_WEBHOOKS/.test(check(vr2, 'security check')), vr2.out);
  const vrSec = appEnv({ FAKE_SECURITY_FINDING: '1' }, 'verify', ID2);
  ok('a new high security finding fails verify', /^FAIL security check: new: UNAUTHENTICATED_ENDPOINT \(high\)/.test(check(vrSec, 'security check')), vrSec.out);
  const vrNoSec = appEnv({ FAKE_SECURITY_BROKEN: '1' }, 'verify', ID2);
  ok('a security check that can\'t run warns instead of failing', /^WARN security check: shopify app security check didn't run/.test(check(vrNoSec, 'security check')), vrNoSec.out);
  // No baseline yet (onboard ran while the check couldn't): older findings in files the change didn't touch don't block.
  const baselineText = read('appspec/security-baseline.json');
  rmSync(join(repo, 'appspec/security-baseline.json'));
  const noBase = appEnv({ FAKE_SECURITY_FINDING: '1' }, 'verify', ID2);
  // The branch changed shopify.app.toml (GIFT-1's scope), so that file's medium finding counts as new, but only warns: it
  // may well be older than the change. The route's file wasn't touched.
  ok('with no baseline, findings in files the change didn\'t touch are older, and a medium one in a touched file warns', /known before this change: UNAUTHENTICATED_ENDPOINT/.test(check(noBase, 'security check'))
    && !/new: [^·]*UNAUTHENTICATED_ENDPOINT/.test(check(noBase, 'security check')) && /^WARN security check: new, not blocking: MISSING_COMPLIANCE_WEBHOOKS \(medium\)/.test(check(noBase, 'security check')), noBase.out);
  write('app/routes/api.open.jsx', 'export async function loader() { return { secret: 1 }; }\n');
  commit('an open route');
  const noBase2 = appEnv({ FAKE_SECURITY_FINDING: '1' }, 'verify', ID2);
  ok('with no baseline, a finding in a file the change touched blocks', /^FAIL security check: new: .*UNAUTHENTICATED_ENDPOINT \(high\)/.test(check(noBase2, 'security check')), noBase2.out);
  write('appspec/security-baseline.json', baselineText);
  // Two tests with the bound name: whichever passes must not stand in for the other.
  write('extensions/gift/tests/gift.test.js', 'test("gift added at threshold", () => {});\ntest("one gift only", () => {});\ntest("one gift only", () => {}); // FAILS\n');
  commit('two tests named alike');
  ok('a bound name that matches two tests is AMBIGUOUS, not a pass', /S1: AMBIGUOUS \(2 tests/.test(check(app('verify', ID2), 'tests')));
  // A ledgered test renamed away: the ledger catches it, until the change retires it.
  write('extensions/gift/tests/gift.test.js', 'test("gift added at 50", () => {});\ntest("one gift only", () => {});\n');
  commit('rename the threshold test');
  const gone = app('verify', ID2);
  ok('verify fails when a ledgered test is gone', /^FAIL ledger: gone: extensions\/gift\/tests\/gift\.test\.js › gift added at threshold \(GIFT-1 S1\)/.test(check(gone, 'ledger')), gone.out);
  write(C(ID2, 'proposal.md'), P2({ retires: '- test: extensions/gift/tests/gift.test.js › gift added at threshold: renamed to gift added at 50' }));
  const retired = app('verify', ID2);
  ok('a retired test no longer fails the ledger', retired.code === 0 && /^PASS ledger/.test(check(retired, 'ledger')), retired.out);
  ok('a test retired after Gate 1 is listed as changed since Gate 1', json(retired).changedSinceGate1?.some((l) => /^§ Retires changed: "none" → "test: extensions\/gift\/tests\/gift\.test\.js › gift added at threshold"/.test(l)), retired.out);

  // ── A dev-store mutation through the guard's seal ──
  write(`.claude/logs/${ID2}/activate.graphql`, 'mutation { cartTransformCreate(functionHandle: "gift") { cartTransform { id } userErrors { message } } }\n');
  const mcmd = `node .claude/kit/shopify.mjs mutate ${ID2} .claude/logs/${ID2}/activate.graphql`;
  const noSeal = shop('mutate', ID2, `.claude/logs/${ID2}/activate.graphql`);
  ok('mutate without the guard\'s prompt is refused', noSeal.code !== 0 && /wasn't shown/.test(noSeal.err), noSeal.all);
  const asked = guard('Bash', { command: mcmd });
  ok('guard asks before a mutation and names the dev store', asked.permissionDecision === 'ask' && asked.permissionDecisionReason.includes(STORE));
  const ran = node('kit/shopify.mjs', ['mutate', ID2, `.claude/logs/${ID2}/activate.graphql`], { SHOPIFY_FLAG_STORE: 'prod-shop.myshopify.com' });
  const exec = calls().filter((c) => c.cmd === 'app execute').pop();
  ok('the sealed mutation runs once, on the dev store, without inherited SHOPIFY_FLAG_*', ran.code === 0 && exec?.flags.store === STORE && exec.leaked.length === 0, `${ran.all}\n${JSON.stringify(exec)}`);
  ok('the seal is spent after one run', shop('mutate', ID2, `.claude/logs/${ID2}/activate.graphql`).code !== 0);
  ok('query refuses a mutation file', /mutation/.test(shop('query', `.claude/logs/${ID2}/activate.graphql`).err));

  write(`.claude/logs/${ID2}/crash.json`, JSON.stringify({ payload: { export: 'run', input: { crash: true }, output: { operations: [] } } }));
  const crash = shop('function-run', 'gift', '--fixture', `.claude/logs/${ID2}/crash.json`);
  ok('a crashing Function reports its own log, not the CLI\'s generic error', crash.code !== 0 && /boom in run/.test(crash.out), crash.all);

  // ── Abandon shows the retro signals; an abandoned ID isn't open and can start again ──
  const ab = app('abandon', ID2, '--reason', 'superseded by a merchant setting');
  ok('abandon shows the retro signals and how to note a kit cause, with no handover commit', ab.code === 0 && json(ab).retro && /note gift-cap/.test(json(ab).ask || '') && !/git commit/.test(ab.out), ab.all);
  ok('note --none works', app('note', ID2, '--none').code === 0);
  const listed = app('list').out;
  ok('list doesn\'t show an abandoned change as open', !listed.split('\n').some((l) => l.startsWith(`${ID2}\t`)) && /Abandoned .*gift-cap/.test(listed), listed);
  const restart = app('start', ID2, '--type', 'fix');
  ok('an abandoned ID can be started again, as another type, and its proposal gets that type\'s sections', restart.code === 0 && /Restarted/.test(restart.out) && /gift-cap · fix · stage 1\/5: propose/.test(app('status', ID2).out)
    && /\n## Reproduce\n[\s\S]*\n## Scenarios\n/.test(read(C(ID2, 'proposal.md'))) && /a cart that already has the gift/.test(read(C(ID2, 'proposal.md'))), restart.all);

  // ── Fix: § Reproduce, a regression test that is a new fixture of an existing test ──
  commit('gift-cap wip');
  // GIFT-1 merges: later branches measure their diff from it, as a PR would.
  git('push', '-q', 'origin', `${ID}:main`);
  const FX = 'FIX-3';
  git('switch', '-q', '-c', FX, ID);
  const fxStart = app('start', FX, '--type', 'fix');
  ok('a fix starts on the one stage graph, with § Reproduce in its proposal', fxStart.code === 0 && /FIX-3 · fix · stage 1\/5: propose/.test(fxStart.out) && /## Reproduce/.test(read(C(FX, 'proposal.md'))), fxStart.all);
  ticket(FX);
  outside(FX);
  const FXS = '| S1 | a cart with a subtotal of 49.99 EUR | the cart transform runs | no gift is added | test: extensions/gift/tests/default.test.js › gift runs below-threshold.json |';
  write(C(FX, 'proposal.md'), proposal({ id: FX, scenarios: [FXS] }));
  ok('a fix needs § Reproduce', /§ Reproduce/.test(app('done', FX, 'propose', '--answer', 'ok').err));
  write(C(FX, 'proposal.md'), proposal({ id: FX, scenarios: [FXS], extra: '## Reproduce\n\nbelow-threshold.json fails before the fix: a 49.99 EUR cart got the gift.\n\n' }));
  // The bound test must fail on the unfixed code; the fake vitest fails a test whose line says FAILS.
  const fxNoRepro = app('done', FX, 'propose', '--answer', 'Approved: regression at 49.99');
  const testFile = 'extensions/gift/tests/default.test.js';
  const passing = read(testFile);
  write(testFile, passing.replace('test("runs below-threshold.json", () => {});', 'test("runs below-threshold.json", () => {}); // FAILS'));
  const fxp = app('done', FX, 'propose', '--answer', 'Approved: regression at 49.99');
  write(testFile, passing);
  ok('a fix passes Gate 1 only once its bound test fails on the unfixed code',
    fxNoRepro.code !== 0 && /no bound test fails on the unfixed code \(S1: PASS\)/.test(fxNoRepro.err) && fxp.code === 0, fxNoRepro.all + fxp.all);
  write('extensions/gift/src/run.js', 'export function run(input) { return { operations: input.cart.cost.subtotalAmount.amount >= 50.0 ? [{ add: "gift" }] : [] }; }\n');
  commit('fix-3: exact comparison');
  review(FX, 'code', 'no findings');
  app('done', FX, 'build');
  const fxv = app('verify', FX);
  ok('verify refuses a scenario whose test and fixtures the branch never touched', fxv.code !== 0 && /S1: extensions\/gift\/tests\/default\.test\.js isn't new or changed/.test(check(fxv, 'scenarios')), fxv.out);
  write('extensions/gift/tests/fixtures/other.json', JSON.stringify({ payload: { target: 'cart.transform.run', input: { cart: { cost: { subtotalAmount: { amount: 60 } } } }, output: { operations: [{ add: 'gift', quantity: 1 }] } } }));
  commit('fix-3: another fixture');
  ok('a test named after a fixture isn\'t touched by another fixture', /S1: .*isn't new or changed/.test(check(app('verify', FX), 'scenarios')));
  // No payload.export: the toml's export for the fixture's target, as Shopify's template does.
  write('extensions/gift/tests/fixtures/below-threshold.json', JSON.stringify({ payload: { target: 'cart.transform.run', input: { cart: { cost: { subtotalAmount: { amount: 49.99 } } } }, output: { operations: [] } } }));
  commit('fix-3: below-threshold fixture');
  const fxv2 = app('verify', FX);
  ok('the bound fixture counts as a changed test, and runs with the toml\'s export', /^PASS scenarios/.test(check(fxv2, 'scenarios')) && /^PASS function gift/.test(check(fxv2, 'function gift'))
    && calls().filter((c) => c.cmd === 'app function run' && !c.flags.help).every((c) => c.flags.export === 'run'), fxv2.out);
  commit('fix-3 verify');
  // Back to propose after the fix is built (to declare a surface, say): its test passes now, and Gate 1 must still be reachable.
  app('back', FX, 'propose', '--reason', 'declare a surface');
  const fxAgain = app('done', FX, 'propose', '--answer', 'Approved again');
  ok('a fix sent back to propose after it was built passes Gate 1 again', fxAgain.code === 0, fxAgain.all);
  commit('fix-3: Gate 1 again');

  // ── Maintain: no new scenarios needed, a QA re-check allowed, the regression through archive ──
  // A hotfix on main adds a webhook outside the kit; the next change is cut from it.
  git('switch', '-q', '-c', 'hotfix', ID);
  write('shopify.app.toml', read('shopify.app.toml').replace('topics = [ "app/uninstalled" ]', 'topics = [ "app/uninstalled" ]\n\n  [[webhooks.subscriptions]]\n  uri = "/webhooks/products/update"\n  topics = [ "products/update" ]'));
  commit('hotfix: products/update webhook');
  git('push', '-q', 'origin', 'hotfix:main');
  const MN = 'MNT-4';
  git('switch', '-q', '-c', MN, 'origin/main');
  app('start', MN, '--type', 'maintain');
  ticket(MN);
  const MNP = (scenarios, o = {}) => proposal({ id: MN, scenarios, attention: 'none: the regression covers the Function.', asked: '', ...o }).replace(/## What changes\n\n.*\n/, '## What changes\n\n- extensions/gift/src/run.js: a named constant for the threshold, no behaviour change.\n');
  write(C(MN, 'proposal.md'), MNP([], { retires: '- test: extensions/gift/tests/gift.test.js › gift added at 50: never ledgered' }));
  ok('§ Retires lists only tests an archived change bound', json(app('gate', MN)).problems?.some((p) => /§ Retires → .*gift added at 50 isn't a test an archived change bound/.test(p)));
  write(C(MN, 'proposal.md'), MNP([]));
  ok('maintenance passes gate with no scenarios', app('gate', MN).code === 0, app('gate', MN).all);
  write(C(MN, 'proposal.md'), MNP(['| S1 | the gift in the cart | the buyer opens checkout | the line still shows "Free" | qa: gift line says Free |', `| S2 | a cart of 50 EUR | the cart transform runs | the gift is added | ${T1} |`], { extra: '## You must still do\n\n- On the client\'s checkout: the gift line still says "Free"\n\n' }));
  ok('maintenance may re-check a QA scenario and bind an existing test', app('gate', MN).code === 0, app('gate', MN).all);
  ok('maintenance passes Gate 1', app('done', MN, 'propose', '--answer', 'Approved plan').code === 0);
  write('extensions/gift/src/run.js', 'const THRESHOLD = 50;\nexport function run(input) { return { operations: input.cart.cost.subtotalAmount.amount >= THRESHOLD ? [{ add: "gift" }] : [] }; }\n');
  commit('name the threshold');
  review(MN, 'code', 'no findings');
  const mb = app('done', MN, 'build');
  ok('a surface changed on main outside the kit doesn\'t block the build', mb.code === 0, mb.all);
  const mv = app('verify', MN);
  ok('maintenance verify runs the ledger, and its untouched test passes the scenario check', mv.code === 0 && /^PASS ledger/.test(check(mv, 'ledger')) && /^PASS scenarios/.test(check(mv, 'scenarios')), mv.all);
  ok('verify warns about the surface changed outside the kit, and doesn\'t count it as this change\'s', /^WARN surfaces: 0 surface changes, all declared · changed outside the kit .*\+ webhook:products\/update/.test(check(mv, 'surfaces'))
    && !json(mv).attention?.some((a) => /products\/update/.test(a.change)), mv.out);
  app('qa-row', MN, 'S1', '--measured', 'gift line shows "Free"', '--how', 'dev store checkout', '--verdict', 'PASS');
  review(MN, 'security', 'no findings');
  ok('maintain verify done', app('done', MN, 'verify').code === 0);
  app('done', MN, 'accept', '--answer', 'Accept');
  const ma = app('handoff', MN);
  ok('maintenance archives; the ledger keeps one entry per test', ma.code === 0 && /^not run \(1 ledgered tests/.test(json(app('drift')).regression || ''), ma.all);
  ok('archive records the surface changed outside the kit', 'webhook:products/update' in JSON.parse(read('appspec/surfaces.json')).items);
  commit(`${MN}: archive`);

  // ── The live check after the dev deploys (0.6.0): read-only rows, recorded in the archive ──
  ok('the live check needs an archived change', /No archived change "FIX-3"/.test(app('live', FX).err));
  const lg = app('live', ID);
  const giftArchive = readdirSync(join(repo, 'appspec', 'archive')).find((d) => d.endsWith(ID));
  ok('live lists § You must still do with the read-only rules, and fixes the rows in the archive\'s live.json', lg.code === 0 && json(lg).rows?.[0]?.startsWith('L1 [you must still do] On the client\'s checkout at 360px')
    && json(lg).rules?.some((r) => /Never complete a checkout/.test(r)) && existsSync(join(repo, 'appspec', 'archive', giftArchive, 'live.json')), lg.all);
  ok('a live PASS needs what was seen and how', /needs what you saw/.test(app('live', ID, 'L1', '--verdict', 'PASS').err));
  const lr = app('live', ID, 'L1', '--verdict', 'PASS', '--measured', 'gift line "Free" at 360px', '--how', 'kit-browser on the client checkout, 360px, test cart emptied after');
  // 0.7.0 (ASP-2069): the change's qa: scenarios are replayed on the client's checkout.
  ok('live replays the change\'s qa: scenarios and blind rows on the client\'s checkout', json(lg).rows?.some((r) => /^L2 \[client checkout: S2\]/.test(r)) && json(lg).rows?.some((r) => /\[client checkout: Q2 \(blind\)\]/.test(r)), JSON.stringify(json(lg).rows));
  ok('live records a row and lists the rows still open', lr.code === 0 && /^1 PASS, 0 FAIL, (\d+) open/.test(json(lr).summary || '') && json(lr).next?.some((n) => /^measure L2/.test(n)), lr.all);
  const giftRest = json(lr).rows.slice(1).map((r) => ({ row: r.split(' ')[0], verdict: 'PASS', measured: 'gift line "Free"', how: 'kit-browser on the client checkout, 360px, test cart emptied after' }));
  write(`.claude/logs/${ID}/live-rows.json`, JSON.stringify(giftRest));
  const lr2 = app('live', ID, '--file', `.claude/logs/${ID}/live-rows.json`);
  ok('live records the rest in one call and says to commit live.json', lr2.code === 0 && /0 FAIL, 0 open/.test(json(lr2).summary || '') && json(lr2).next?.some((n) => /git add -- appspec\/archive\/.*live\.json/.test(n)), lr2.all);
  const lm = json(app('live', MN));
  ok('live of a later change to the same extension re-checks the earlier change\'s live rows (a rollback shows there), and warns that origin/main lacks the change',
    /^L1 \[you must still do\]/.test(lm.rows?.[0]) && lm.rows.some((r) => /\[rollback check: GIFT-1 L1\]/.test(r)) && /\[rollback check/.test(lm.rows.at(-1)) && /doesn't contain MNT-4/.test(lm.warning || ''), JSON.stringify(lm));
  const rb = (lm.rows || []).find((r) => /\[rollback check: GIFT-1 L1\]/.test(r))?.split(' ')[0] || 'L?';
  write(`.claude/logs/${MN}/live-rows.json`, JSON.stringify([{ row: 'L1', verdict: 'FAIL', measured: 'the line says "Gratis"', how: 'kit-browser, 1440px' }, { row: rb, verdict: 'FAIL', measured: 'old line', how: 'kit-browser, 360px' }]));
  const lf = json(app('live', MN, '--file', `.claude/logs/${MN}/live-rows.json`));
  ok('a live FAIL starts a quick follow-up on the same branch; a failing rollback row says redeploy, not fix', lf.next?.some((n) => /L1 failed: a follow-up on the same branch.*git switch MNT-4.*start mnt-4-live-fix --type fix --quick/.test(n))
    && lf.next?.some((n) => new RegExp(`${rb}: an earlier change's row fails.*redeploy`).test(n)), JSON.stringify(lf));
  ok('status of an archived change shows its live check', /Live check: 0 PASS, 2 FAIL/.test(app('status', MN).out), app('status', MN).out);
  commit('live checks');

  // ── A/B: § Gate and § A/B test completion ──
  const AB = 'AB-5';
  git('switch', '-q', '-c', AB, ID);
  app('start', AB, '--type', 'ab');
  ticket(AB);
  outside(AB);
  const abScen = ['| S1 | the cart attribute _ab_gift is B | the buyer opens checkout | the banner is shown | qa: banner shown |', '| S2 | no _ab_gift attribute | the buyer opens checkout | no banner | qa: no banner |',
    '| S3 | a cart with one item | the variation code runs | /cart.js has _ab_gift = B, after one update | qa: variation writes once |', '| S4 | a cart with _ab_gift = B | the control code runs | the attribute is cleared | qa: control clears |'];
  // Without the test code's own scenarios (S3, S4), gate refuses an A/B change.
  write(C(AB, 'proposal.md'), proposal({ id: AB, scenarios: abScen.slice(0, 2) }));
  const abBare = app('done', AB, 'propose', '--answer', 'ok');
  ok('an A/B change without scenarios for its own test code (variation writes, control clears) is refused', abBare.code === 1 && /measures its own test code/.test(abBare.err.split(/Also worth a look/)[0]), abBare.all);
  write(C(AB, 'proposal.md'), proposal({ id: AB, scenarios: abScen }));
  const abNo = app('done', AB, 'propose', '--answer', 'ok');
  ok('an A/B change needs § Gate and § A/B test completion', /§ Gate/.test(abNo.err) && /§ A\/B test completion/.test(abNo.err), abNo.all);
  const abSurf = '| Change | Surface | Why | Scenario |\n| --- | --- | --- | --- |\n| + | extension:ab-ship | the gated banner | S1 |\n| + | target:ab-ship/purchase.checkout.block.render | where the banner shows | S1 |';
  write(C(AB, 'proposal.md'), proposal({ id: AB, scenarios: abScen, surfaces: abSurf, design: '- A checkout UI block, placed by the dev; no data, no server.', attention: '- A new checkout block: the dev places it after the release.',
    extra: '## Gate\n\nCart attribute _ab_gift: B shows the banner; missing or A shows nothing.\n\n## Sunset\n\nThe test ends on 2026-12-15; the dev removes the block, then a maintain change deletes the extension.\n\n' }));
  ok('a new extension wants a precedent search first', json(app('gate', AB)).problems?.some((p) => /app\.mjs precedent AB-5/.test(p)), app('gate', AB).out);
  // A sibling app repo next to this one solved the same placement: precedent finds it.
  mkdirSync(join(tmp, 'sibling-app', 'appspec', 'archive', '2026-11-01-SEE-1'), { recursive: true });
  writeFileSync(join(tmp, 'sibling-app', 'appspec', 'archive', '2026-11-01-SEE-1', 'proposal.md'), '# SEE-1\n\n- Trust list at ORDER_SUMMARY4 with purchase.checkout.block.render.\n');
  const prec = app('precedent', AB, 'purchase.checkout.block.render', 'banner');
  ok('precedent searches the sibling repos\' archived changes and records the search', prec.code === 0 && json(prec).hits?.some((h) => /sibling-app\/appspec\/archive\/2026-11-01-SEE-1/.test(h.change)) && json(app('status', AB, '--json')).precedent?.query, prec.all);
  const abYes = app('done', AB, 'propose', '--answer', 'Approved: banner for B only');
  ok('an A/B change passes Gate 1', abYes.code === 0, abYes.all);
  // The dev generated the extension (into a folder extension_directories names): its template rows come with it.
  write('shopify.app.toml', read('shopify.app.toml').replace('embedded = true', 'embedded = true\nextension_directories = ["extensions/*", "checkout/*"]'));
  write('checkout/ab-ship/shopify.extension.toml', 'api_version = "2026-07"\n\n[[extensions]]\nname = "AB ship"\nhandle = "ab-ship"\ntype = "ui_extension"\n\n  [[extensions.targeting]]\n  module = "./src/Checkout.jsx"\n  target = "purchase.checkout.block.render"\n');
  write('checkout/ab-ship/package.json', JSON.stringify({ name: 'ab-ship', private: true, dependencies: { '@shopify/ui-extensions': '2026.7.0', preact: '^10.0.0' } }));
  write('checkout/ab-ship/src/Checkout.jsx', 'export default function Banner() { return null; }\n');
  commit('ab-ship banner');
  const abSurfaces = json(app('surfaces', AB));
  ok('a declared new extension brings its API version and dependencies without rows of their own', abSurfaces.undeclared?.length === 0 && abSurfaces.unhappened?.length === 0
    && abSurfaces.changes?.some((c) => c.change === '+ extension:ab-ship'), JSON.stringify(abSurfaces));
  const abBuild = shop('build');
  const buildCall = calls().filter((c) => c.cmd === 'app build').pop();
  ok('build finds checkout UI in any extension folder, and installs nothing', json(abBuild).bundles?.some((b) => b.extension === 'ab-ship' && /checkout\/ab-ship\/dist/.test(b.note)) && buildCall?.flags['skip-dependencies-installation'] === true, abBuild.all);
  write('shopify.web.toml', 'name = "web"\n\n[commands]\ndev = "npm run dev"\nbuild = "npm run deploy"\n');
  const before = calls().filter((c) => c.cmd === 'app build').length;
  const unsafeBuild = shop('build');
  ok('build refuses to run a web build command that deploys', unsafeBuild.code !== 0 && json(unsafeBuild).skipped === true && /shopify\.web\.toml builds with "npm run deploy/.test(json(unsafeBuild).error)
    && calls().filter((c) => c.cmd === 'app build').length === before, unsafeBuild.all);
  rmSync(join(repo, 'shopify.web.toml'));

  // ── 0.5.0 tools: revert, dev-status, debug leftovers, capabilities, a quick fix ──
  write('checkout/ab-ship/src/Checkout.jsx', 'export default function Banner() { return "experiment"; }\n');
  write('checkout/ab-ship/src/probe.js', 'export const x = 1;\n');
  const rv = app('revert', AB, 'checkout/ab-ship/src/Checkout.jsx', 'checkout/ab-ship/src/probe.js');
  const kept = readdirSync(join(repo, `.claude/logs/${AB}`)).find((d) => d.startsWith('reverted-'));
  ok('revert puts app files back as committed and keeps the edits (a patch, the new file) in the logs', rv.code === 0 && read('checkout/ab-ship/src/Checkout.jsx') === 'export default function Banner() { return null; }\n'
    && !existsSync(join(repo, 'checkout/ab-ship/src/probe.js')) && kept && /experiment/.test(read(`.claude/logs/${AB}/${kept}/changes.patch`)) && existsSync(join(repo, `.claude/logs/${AB}/${kept}/new/checkout/ab-ship/src/probe.js`)), rv.all);
  ok('revert takes only app files', app('revert', AB, 'README.md').code !== 0);
  const devLog = (store, at) => write('.shopify/dev/app-dev-shopify.app.toml-ab12.jsonl', [
    { timestamp: '2026-11-25T10:10:23Z', source: 'app dev', level: 'info', message: 'GraphiQL URL (Admin API): http://localhost:3457/graphiql?key=SECRETKEY' },
    { timestamp: '2026-11-25T10:10:23Z', source: 'app dev', level: 'info', message: 'Preview URL: https://admin.shopify.com/store/x/apps/1?dev-console=show&key=SECRETKEY' },
    { timestamp: '2026-11-25T10:10:23Z', source: 'app-preview', message: `Preparing dev preview on ${store}` },
    { timestamp: '2026-11-25T10:10:23Z', source: 'ab-ship', message: 'ab-ship successfully built in 108ms (59.0 KB original, ~22.1 KB compressed)' },
    { timestamp: at, source: 'app dev', level: 'info', message: 'Ready, watching for changes in your app' },
  ].map((l) => JSON.stringify(l)).join('\n'));
  devLog('prod-shop.myshopify.com', new Date(Date.now() + 60000).toISOString());
  const ds = shop('dev-status');
  ok('dev-status reads app dev\'s log: the wrong store is a problem, sizes are read, and the GraphiQL key never prints', ds.code !== 0 && json(ds).problems?.some((p) => /prod-shop\.myshopify\.com, not the dev store/.test(p))
    && json(ds).sizes?.['ab-ship'] === '59.0 KB original, ~22.1 KB compressed' && !/SECRETKEY/.test(ds.all), ds.all);
  devLog(STORE, '2026-01-01T00:00:00Z');
  ok('dev-status: edits newer than the last update mean the preview is stale', json(shop('dev-status')).problems?.some((p) => /changed after app dev's last update/.test(p)));
  devLog(STORE, new Date(Date.now() + 60000).toISOString());
  ok('dev-status passes on the dev store with current code', shop('dev-status').code === 0, shop('dev-status').all);
  rmSync(join(repo, '.shopify/dev'), { recursive: true, force: true });
  // A/B through verify: a debug line and a fetch without network_access fail it.
  write('checkout/ab-ship/src/Checkout.jsx', 'export default function Banner() { const v = shopify.attributes.value.find((a) => a.key === "_ab_gift"); debugger; fetch("https://example.invalid"); return v ? "banner" : null; }\n');
  // The template's commented-out capability isn't one; an empty locale file stops the dev preview.
  write('checkout/ab-ship/shopify.extension.toml', `${read('checkout/ab-ship/shopify.extension.toml')}\n# network_access = true\n`);
  write('checkout/ab-ship/locales/en.default.json', '{}\n');
  write('abtest/AB-5/variation.js', 'var ID = "AB_GIFT"; var VAR = "B"; /* writes _ab_gift */ fetch("/cart/update.js", { method: "POST", body: JSON.stringify({ attributes: { "_ab_gift": "B" } }) });\n');
  write('abtest/AB-5/control.js', 'var ID = "AB_GIFT"; fetch("/cart/update.js", { method: "POST", body: JSON.stringify({ attributes: { "_ab_gift": "" } }) });\n');
  commit('ab-ship reads the gate');
  review(AB, 'code', 'no findings');
  app('done', AB, 'build');
  const abv = app('verify', AB);
  ok('verify fails on debug code the branch adds, and on fetch without network_access (a commented-out line isn\'t one)', /^FAIL debug leftovers: checkout\/ab-ship\/src\/Checkout\.jsx/.test(check(abv, 'debug leftovers')) && /^FAIL capabilities: ab-ship calls fetch\(\) without/.test(check(abv, 'capabilities')), abv.out);
  ok('verify fails on an empty locale file', /^FAIL locales: checkout\/ab-ship\/locales\/en\.default\.json/.test(check(abv, 'locales')), abv.out);
  ok('verify validates every app config', /^PASS app configs/.test(check(abv, 'app configs')), abv.out);
  const pd = app('predeploy', AB);
  ok('predeploy refuses off the base branch and with debug code in the extensions; the short deploy first, the commit labels optional', pd.code !== 0 && json(pd).problems?.some((p) => /not main/.test(p)) && json(pd).problems?.some((p) => /QA or debug code/.test(p))
    && /^shopify app deploy$/.test(json(pd).deploy || '') && /--message "AB-5 @ /.test(json(pd).optional || ''), pd.all);

  // A quick fix: no surfaces, no outside review.
  commit('ab-5 verify');
  git('switch', '-q', '-c', 'quick-free', ID);
  const qs = app('start', 'quick-free', '--type', 'change', '--quick');
  ok('a quick change says so in its status', qs.code === 0 && /QUICK: a small fix/.test(qs.out), qs.all);
  write(C('quick-free', 'proposal.md'), proposal({ id: 'quick-free', scenarios: [S2], asked: '| 1 | Dev: "the gift line should say Free" | S2 |', surfaces: SCOPE }));
  ok('a quick change can\'t declare surfaces', json(app('gate', 'quick-free')).problems?.some((p) => /--quick change has no surfaces/.test(p)), app('gate', 'quick-free').out);
  write(C('quick-free', 'proposal.md'), proposal({ id: 'quick-free', scenarios: [S2], asked: '| 1 | Dev: "the gift line should say Free" | S2 |' }));
  const qg = app('gate', 'quick-free');
  ok('a quick change passes Gate 1 without an outside review', qg.code === 0 && /not needed/.test(json(qg).outsideReview || ''), qg.all);
  commit('quick-free proposal');

  // A blind run's table in one call, then a fix the rows can't see: carried, not re-measured.
  git('switch', '-q', AB);
  write(`.claude/logs/${AB}/blind.json`, JSON.stringify([{ source: 'blind', criterion: 'banner text', expected: 'Free shipping', verdict: 'PASS', measured: 'Free shipping', how: 'kit-browser checkout, 360px' },
    { source: 'journey', criterion: 'arm B from a product page', expected: 'banner shows' }]));
  const qb = app('qa-add', AB, '--file', `.claude/logs/${AB}/blind.json`);
  ok('qa-add takes a whole table in one call, with the verdicts already measured', qb.code === 0 && /Q1 \(blind\).*PASS/.test(qb.out) && /Q2 \(journey\)/.test(qb.out) && json(app('status', AB, '--json')).qa?.rows?.Q1?.verdict === 'PASS', qb.all);
  write('checkout/ab-ship/src/Checkout.jsx', read('checkout/ab-ship/src/Checkout.jsx').replace('debugger; ', ''));
  commit('ab-ship: drop the debugger');
  ok('a row measured before a fix is stale', /Q1: measured on older code/.test(app('done', AB, 'verify').err));
  const carry = app('qa-row', AB, 'Q1', '--carry', 'the fix only removed a debugger statement');
  ok('qa-row --carry keeps a PASS row past a fix it can\'t reach, with why', carry.code === 0 && !/Q1: measured on older code/.test(app('done', AB, 'verify').err)
    && /removed a debugger/.test(json(app('status', AB, '--json')).qa?.rows?.Q1?.carried || ''), carry.all);
  ok('only a PASS row can be carried', app('qa-row', AB, 'Q2', '--carry', 'x').code !== 0);
  // The dev skips the blind run in their words; a change with surfaces can't turn quick.
  ok('verify owes the blind run until the dev skips it, in their words', /blind-qa agent/.test(app('done', AB, 'verify').err) && /dev's call/.test(app('waive', AB, 'blind').err));
  const wb = app('waive', AB, 'blind', '--answer', 'skip blind QA, it is a copy change');
  ok('waive blind records the dev\'s words and verify no longer owes the run', wb.code === 0 && !/blind-qa agent|none of its criteria/.test(app('done', AB, 'verify').err)
    && /skipped by the dev: "skip blind QA/.test(json(app('status', AB, '--json')).reviews?.blind?.found || ''), wb.all + app('done', AB, 'verify').err);
  ok('the live check waits for the handoff', /isn't handed off yet/.test(app('live', AB).err));
  ok('a change that declares surfaces can\'t turn quick', /declares surfaces/.test(app('quick', AB, '--answer', 'make it quick').err));
  // A quick fix on the branch it fixes: same branch, same PR.
  commit('ab-5 rows');
  const qs2 = app('start', 'icon-colour', '--type', 'change', '--quick');
  ok('a quick fix starts on the branch it fixes', qs2.code === 0 && /Branch: AB-5/.test(qs2.out), qs2.all);

  // A started change that turns out small becomes quick, in the dev's words.
  git('add', '-A'); git('commit', '-qm', 'icon-colour wip');
  git('switch', '-q', '-c', 'img-url', ID);
  app('start', 'img-url', '--type', 'change');
  write(C('img-url', 'proposal.md'), proposal({ id: 'img-url', scenarios: [S2], asked: '| 1 | Dev: "update the image URL" | S2 |' }));
  ok('quick needs the dev\'s words', /the dev's call/.test(app('quick', 'img-url').err));
  const qk = app('quick', 'img-url', '--answer', 'its just an image url update');
  ok('quick turns a started change with no surfaces into a quick one: no outside review at Gate 1', qk.code === 0 && /QUICK: a small fix/.test(qk.out) && app('gate', 'img-url').code === 0, qk.all + app('gate', 'img-url').all);

  // A follow-up of a ticket goes on its branch while that exists, not a new one from main.
  git('add', '-A'); git('commit', '-qm', 'img-url wip');
  git('switch', '-q', 'main'); git('reset', '-q', '--hard', 'origin/main');
  const fu = app('start', 'gift-1-label', '--type', 'change', '--quick');
  ok('on main, a quick follow-up of an archived ticket is sent to that ticket\'s branch', fu.code !== 0 && /A follow-up of GIFT-1 goes on its branch:\n  git switch GIFT-1\n  git merge --no-edit origin\/main/.test(fu.err), fu.all);
  git('switch', '-q', ID);
  const fu2 = app('start', 'gift-1-label', '--type', 'change', '--quick');
  ok('on the ticket\'s branch it starts, and says what the base has that the branch lacks', fu2.code === 0 && /Branch: GIFT-1/.test(fu2.out) && /origin\/main has \d+ commit\(s\) this branch lacks/.test(fu2.out), fu2.all);

  // predeploy on main: unpushed merges are refused (a teammate's deploy from origin would roll them back).
  git('add', '-A'); git('commit', '-qm', 'gift-1-label wip');
  git('switch', '-q', 'main');
  git('commit', '-q', '--allow-empty', '-m', 'a local merge');
  const pd2 = app('predeploy');
  ok('predeploy refuses unpushed commits on the base', pd2.code !== 0 && json(pd2).problems?.some((p) => /1 commit\(s\) on main aren't pushed: git push origin main first/.test(p)), pd2.all);

} catch (e) {
  ok('e2e harness', false, e.stack);
} finally {
  if (process.argv.includes('--keep')) console.log(`kept: ${tmp}`);
  else rmSync(tmp, { recursive: true, force: true });
}
const failed = results.filter((x) => !x).length;
console.log(failed ? `${failed} of ${results.length} failed` : `all ${results.length} passed`);
process.exit(failed ? 1 : 0);
