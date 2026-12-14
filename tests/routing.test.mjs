import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateCapabilityRouting} from '../packages/core/dist/index.js';

function candidate(id,extra={}) {return {id,estimatedTokens:1000,manifest:{id,description:`Guidance for ${id}`,capabilities:[id],compatible_agents:[],activation:{},dependencies:{skills:[]},...extra}};}
test('routing uses exact tokens, project evidence, negative triggers and compatibility',()=>{
  const candidates=[candidate('supabase'),candidate('firebase'),candidate('ui'),candidate('claude-only',{compatible_agents:['claude']})];
  assert.deepEqual(evaluateCapabilityRouting('build authentication',candidates,{projectCapabilities:['supabase']}).selected,['supabase']);
  assert.deepEqual(evaluateCapabilityRouting('build application',candidates).selected,[]);
  assert.deepEqual(evaluateCapabilityRouting('claude-only',candidates,{agent:'codex'}).selected,[]);
  assert.deepEqual(evaluateCapabilityRouting('firebase migration',[candidate('supabase',{activation:{triggers:['migration'],negative_triggers:['firebase']}})]).selected,[]);
});
test('pins cannot bypass compatibility; dependency closure respects budget and cycles',()=>{
  const candidates=[candidate('frontend',{dependencies:{skills:['review']}}),candidate('review')];
  assert.deepEqual(evaluateCapabilityRouting('frontend',candidates).selected,['review','frontend']);
  assert.deepEqual(evaluateCapabilityRouting('frontend',candidates,{budgetTokens:1500}).selected,[]);
  assert.throws(()=>evaluateCapabilityRouting('frontend',candidates,{budgetTokens:1500,pinned:['frontend']}),/budget/);
  assert.throws(()=>evaluateCapabilityRouting('frontend',[candidate('frontend',{dependencies:{skills:['missing']}})]),/approved and enabled/);
  assert.throws(()=>evaluateCapabilityRouting('frontend',[candidate('frontend',{dependencies:{skills:['frontend']}})]),/Circular/);
  assert.deepEqual(evaluateCapabilityRouting('other',[candidate('frontend')],{pinned:['frontend']}).selected,['frontend']);
});

test('sessions route built-in skills by task without any installed packages',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-builtin-routing-'));const previous=process.env.AI_SKILLS_HOME;process.env.AI_SKILLS_HOME=join(root,'home');
  t.after(async()=>{if(previous===undefined)delete process.env.AI_SKILLS_HOME;else process.env.AI_SKILLS_HOME=previous;await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  const login=await planPackageActivation(catalog,root,'add login to my app with secure authentication',{agent:'claude'});
  assert.deepEqual(login.selectedPackages,[]);
  assert.ok(login.builtinSkills.includes('backend-engineer'));
  assert.ok(login.builtinSkills.length<=3);
  assert.ok(login.estimatedContextTokens>0&&login.estimatedContextTokens<login.baselineContextTokens);
  assert.ok(!(await planPackageActivation(catalog,root,'what does the parse function return')).builtinSkills.includes('backend-engineer'));
});

test('research intents pick the right skill and leave look-alikes alone',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-research-routing-'));const previous=process.env.AI_SKILLS_HOME;process.env.AI_SKILLS_HOME=join(root,'home');
  t.after(async()=>{if(previous===undefined)delete process.env.AI_SKILLS_HOME;else process.env.AI_SKILLS_HOME=previous;await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  for(const [task,skill] of [
    ['research whether small teams pay for changelog tools','deep-researcher'],
    ['run the research with parallel agents, one per subquestion','multi-agent-research'],
    ['check the source credibility and whether the funding makes it biased','source-auditor'],
    ['write a decision memo from this research','research-synthesizer'],
    ['fact-check this ai summary and tell me if it made anything up','lie-detector']
  ]){
    const plan=await planPackageActivation(catalog,root,task);
    assert.deepEqual([plan.level,plan.builtinSkills],['full',[skill]],task);
  }
  const research=['deep-researcher','lie-detector','multi-agent-research','research-synthesizer','source-auditor'];
  for(const task of ['fix the memory leak in the server','review the new REST endpoint for auth','rename the research variable',
    'summarize this vendor pricing page','add a search box to the products page','find 20 leads for dental clinics in Leeds'])
    assert.ok(!(await planPackageActivation(catalog,root,task)).builtinSkills.some(id=>research.includes(id)),task);
});

test('backend specialists beat the generalist only in their own area',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-backend-routing-'));const previous=process.env.AI_SKILLS_HOME;process.env.AI_SKILLS_HOME=join(root,'home');
  t.after(async()=>{if(previous===undefined)delete process.env.AI_SKILLS_HOME;else process.env.AI_SKILLS_HOME=previous;await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  const plan=async task=>planPackageActivation(catalog,root,task);
  for(const [task,skill] of [
    ['harden session token handling and revoke stale sessions','backend-auth-security'],
    ['design an openapi contract for the billing endpoints with pagination','api-contract-designer'],
    ['set up a queue worker with retries and dead letter handling','backend-reliability']
  ]) assert.ok((await plan(task)).builtinSkills.includes(skill),task);
  for(const [task,skill] of [
    ['add a REST endpoint that returns paginated orders','backend-engineer'],
    ['add login to my app with secure authentication','backend-engineer'],
    ['add an idempotent payment webhook handler to the server','backend-engineer']
  ]) assert.deepEqual((await plan(task)).builtinSkills,[skill],task);
  for(const task of ['rename the variable count to total in utils.js','build a React settings page with a form','add a scroll animation with three.js'])
    assert.ok(!(await plan(task)).builtinSkills.some(id=>['backend-auth-security','api-contract-designer','backend-reliability'].includes(id)),task);
});

test('frontend specialists own audits and leave feature and design tasks alone',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-frontend-routing-'));const previous=process.env.AI_SKILLS_HOME;process.env.AI_SKILLS_HOME=join(root,'home');
  t.after(async()=>{if(previous===undefined)delete process.env.AI_SKILLS_HOME;else process.env.AI_SKILLS_HOME=previous;await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  const plan=task=>planPackageActivation(catalog,root,task);
  for(const [task,skill] of [
    ['audit the settings page for accessibility and keyboard use','accessibility-auditor'],
    ['check the signup form meets WCAG AA','accessibility-auditor'],
    ['the pricing page LCP is 4.2s on mobile, fix the web vitals','frontend-performance'],
    ['define design tokens for dark mode and the typography scale','frontend-design-system'],
    ['find the flaky test in the checkout spec','frontend-testing']
  ]) assert.ok((await plan(task)).builtinSkills.includes(skill),task);
  assert.deepEqual((await plan('build a React settings page with a form')).builtinSkills,['frontend-engineer']);
  assert.deepEqual((await plan('redesign the landing page typography and layout')).builtinSkills,['design-director']);
  const specialists=['accessibility-auditor','frontend-design-system','frontend-performance','frontend-testing'];
  for(const task of ['rename the variable count to total in utils.js','add a scroll animation with three.js'])
    assert.ok(!(await plan(task)).builtinSkills.some(id=>specialists.includes(id)),task);
});

test('name-only skills never load unnamed and still load in full when named',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-name-only-'));const previous=process.env.AI_SKILLS_HOME;process.env.AI_SKILLS_HOME=join(root,'home');
  t.after(async()=>{if(previous===undefined)delete process.env.AI_SKILLS_HOME;else process.env.AI_SKILLS_HOME=previous;await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  const plan=task=>planPackageActivation(catalog,root,task);
  const nameOnly=['app-dissector','maintainer-eye','work-loss-breaker'];
  for(const task of ['why does this app use so much RAM?','could trimming or sleeping apps lose unsaved work?','review my diff as a maintainer before I submit'])
    assert.ok(!(await plan(task)).builtinSkills.some(id=>nameOnly.includes(id)),task);
  for(const [task,skill] of [
    ['review my diff with maintainer-eye before I submit','maintainer-eye'],
    ['dissect why this app uses RAM with app-dissector','app-dissector'],
    ['use work-loss-breaker on these rules','work-loss-breaker']
  ]){
    const result=await plan(task);
    assert.deepEqual([result.level,result.builtinSkills],['full',[skill]],task);
  }
});

test('benchmark switch removes built-in skills from routing',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-nobuiltin-'));const previous={h:process.env.AI_SKILLS_HOME,b:process.env.AI_SKILLS_BENCHMARK_NO_BUILTINS};
  process.env.AI_SKILLS_HOME=join(root,'home');t.after(async()=>{for(const [k,v] of [['AI_SKILLS_HOME',previous.h],['AI_SKILLS_BENCHMARK_NO_BUILTINS',previous.b]]){if(v===undefined)delete process.env[k];else process.env[k]=v;}await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  const task='add login to my app with secure authentication';
  assert.ok((await planPackageActivation(catalog,root,task)).builtinSkills.length>0);
  process.env.AI_SKILLS_BENCHMARK_NO_BUILTINS='1';
  assert.deepEqual((await planPackageActivation(catalog,root,task)).builtinSkills,[]);
});

test('code slop cleanup loads unslop-code and leaves normal feature work alone',async t=>{
  const {mkdtemp,rm}=await import('node:fs/promises');const {join}=await import('node:path');const {tmpdir}=await import('node:os');
  const {openPackageCatalog,planPackageActivation}=await import('../packages/core/dist/index.js');
  const root=await mkdtemp(join(tmpdir(),'aiskills-unslop-routing-'));const previous=process.env.AI_SKILLS_HOME;process.env.AI_SKILLS_HOME=join(root,'home');
  t.after(async()=>{if(previous===undefined)delete process.env.AI_SKILLS_HOME;else process.env.AI_SKILLS_HOME=previous;await rm(root,{recursive:true,force:true});});
  const catalog=await openPackageCatalog();t.after(()=>catalog.close());
  const plan=task=>planPackageActivation(catalog,root,task);
  for(const task of ['clean up the ai slop in this module','remove the dead code and duplicated helpers from this module'])
    assert.deepEqual((await plan(task)).builtinSkills,['unslop-code'],task);
  for(const task of ['add a search box to the products page','fix the typo in the README heading','rename the variable count to total'])
    assert.ok(!(await plan(task)).builtinSkills.includes('unslop-code'),task);
});
