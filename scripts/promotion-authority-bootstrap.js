#!/usr/bin/env node
'use strict';

const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {createGovernanceLock,GITHUB_ACTIONS_INTEGRATION_ID,refPatternMatches,refConditions}=require('./promotion-repository-governance');

const DEFAULT_REPOSITORY='jiying2007/codex-debug';
const DEFAULT_RULESET_NAME='codex-debug-main-promotion-governance';
const DEFAULT_REQUIRED_CHECK='CI Gate';
const DEFAULT_LOCK_OUTPUT='PROMOTION_REPOSITORY_GOVERNANCE_LOCK.candidate.json';
const DEFAULT_PROVIDER_MODE='openai';
const WORKFLOW='promotion-model-eval.yml';

function rulesetPayload({name=DEFAULT_RULESET_NAME,requiredCheck=DEFAULT_REQUIRED_CHECK}={}){
  return {
    name,
    target:'branch',
    enforcement:'active',
    bypass_actors:[],
    conditions:{ref_name:{include:['refs/heads/main'],exclude:[]}},
    rules:[
      {type:'pull_request',parameters:{allowed_merge_methods:['squash'],dismiss_stale_reviews_on_push:true,require_code_owner_review:false,require_last_push_approval:false,required_approving_review_count:0,required_review_thread_resolution:true}},
      {type:'required_status_checks',parameters:{do_not_enforce_on_create:false,required_status_checks:[{context:requiredCheck,integration_id:GITHUB_ACTIONS_INTEGRATION_ID}],strict_required_status_checks_policy:true}},
      {type:'non_fast_forward'},
      {type:'deletion'}
    ]
  };
}

function calibrationArgs({repository=DEFAULT_REPOSITORY,codexVersion='latest',model='',verifierModel='',providerMode=DEFAULT_PROVIDER_MODE,providerBaseUrl=''}={}){
  return ['workflow','run',WORKFLOW,'--repo',repository,'--ref','main','-f',`codex_version=${codexVersion}`,'-f',`model=${model}`,'-f',`verifier_model=${verifierModel}`,'-f',`provider_mode=${providerMode}`,'-f',`provider_base_url=${providerBaseUrl}`,'-f','promotion_mode=false','-f','acknowledge_historical_execution=true'];
}

function parseArgs(argv){
  const out={repository:DEFAULT_REPOSITORY,rulesetName:DEFAULT_RULESET_NAME,requiredCheck:DEFAULT_REQUIRED_CHECK,lockOutput:DEFAULT_LOCK_OUTPUT,codexVersion:'latest',model:'',verifierModel:'',providerMode:DEFAULT_PROVIDER_MODE,providerBaseUrl:'',applyRuleset:false,acknowledgeRulesetChange:false,repairRulesetId:'',expectedRulesetUpdatedAt:'',triggerCalibration:false,acknowledgeHistoricalExecution:false};
  for(let i=0;i<argv.length;i++){
    const arg=argv[i];
    if(arg==='--repository')out.repository=argv[++i];
    else if(arg==='--ruleset-name')out.rulesetName=argv[++i];
    else if(arg==='--required-check')out.requiredCheck=argv[++i];
    else if(arg==='--lock-output')out.lockOutput=argv[++i];
    else if(arg==='--codex-version')out.codexVersion=argv[++i];
    else if(arg==='--model')out.model=argv[++i];
    else if(arg==='--verifier-model')out.verifierModel=argv[++i];
    else if(arg==='--provider-mode')out.providerMode=argv[++i];
    else if(arg==='--provider-base-url')out.providerBaseUrl=argv[++i];
    else if(arg==='--repair-ruleset-id'||arg==='--expected-ruleset-updated-at'){
      const value=argv[++i];
      assert.ok(typeof value==='string'&&value.length>0&&!value.startsWith('--'),`${arg} requires a value`);
      const key=arg==='--repair-ruleset-id'?'repairRulesetId':'expectedRulesetUpdatedAt';
      assert.equal(out[key],'',`${arg} may be supplied only once`);
      out[key]=value;
    }
    else if(arg==='--apply-ruleset')out.applyRuleset=true;
    else if(arg==='--acknowledge-ruleset-change')out.acknowledgeRulesetChange=true;
    else if(arg==='--trigger-calibration')out.triggerCalibration=true;
    else if(arg==='--acknowledge-historical-execution')out.acknowledgeHistoricalExecution=true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return out;
}

function validateProviderArgs(args){
  assert.ok(['openai','openai-compatible'].includes(String(args.providerMode||'')),'--provider-mode must be openai or openai-compatible');
  const base=String(args.providerBaseUrl||'').trim();
  if(args.providerMode==='openai'){
    assert.equal(base,'','--provider-base-url must be empty for --provider-mode openai');
    return args;
  }
  assert.ok(base,'--provider-base-url is required for --provider-mode openai-compatible');
  let url;
  try{url=new URL(base);}catch{throw new Error('--provider-base-url must be a valid HTTPS URL');}
  assert.equal(url.protocol,'https:','--provider-base-url must use HTTPS for promotion calibration');
  assert.equal(url.username,'','--provider-base-url must not contain credentials');
  assert.equal(url.password,'','--provider-base-url must not contain credentials');
  assert.equal(url.search,'','--provider-base-url must not contain query parameters');
  assert.equal(url.hash,'','--provider-base-url must not contain a fragment');
  return args;
}

function validateArgs(args){
  assert.match(String(args.repository||''),/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/,'--repository must be owner/name');
  assert.ok(String(args.rulesetName||''),'--ruleset-name is required');
  assert.ok(String(args.requiredCheck||''),'--required-check is required');
  assert.ok(String(args.lockOutput||''),'--lock-output is required');
  assert.match(String(args.codexVersion||''),/^(?:latest|\d+\.\d+\.\d+)$/,'--codex-version must be latest or x.y.z');
  validateProviderArgs(args);
  if(args.applyRuleset)assert.equal(args.acknowledgeRulesetChange,true,'--apply-ruleset requires --acknowledge-ruleset-change');
  if(args.repairRulesetId||args.expectedRulesetUpdatedAt){
    assert.equal(args.applyRuleset,true,'existing Ruleset repair requires --apply-ruleset');
    assert.match(String(args.repairRulesetId||''),/^[1-9][0-9]*$/,'--repair-ruleset-id must be a positive integer');
    assert.ok(Number.isSafeInteger(Number(args.repairRulesetId)),'--repair-ruleset-id must be a safe integer');
    assert.ok(args.expectedRulesetUpdatedAt&&!Number.isNaN(Date.parse(args.expectedRulesetUpdatedAt)),'--expected-ruleset-updated-at is required for existing Ruleset repair');
  }
  if(args.triggerCalibration)assert.equal(args.acknowledgeHistoricalExecution,true,'--trigger-calibration requires --acknowledge-historical-execution');
  return args;
}

function defaultRunGh(args,{input=''}={}){
  const result=spawnSync('gh',args,{encoding:'utf8',input,maxBuffer:4*1024*1024,env:process.env});
  if(result.error)throw result.error;
  if(result.status!==0)throw new Error(`gh ${args.join(' ')} failed (${result.status}): ${String(result.stderr||result.stdout||'').trim()}`);
  return String(result.stdout||'').trim();
}

function parseJson(text,label){
  try{return JSON.parse(String(text||''));}
  catch(error){throw new Error(`${label} did not return JSON: ${error.message}`);}
}

function dryRunPlan(args){
  validateArgs({...args,applyRuleset:false,triggerCalibration:false});
  return Object.freeze({
    mode:'dry-run',
    repository:args.repository,
    ruleset:{mutationRequires:['--apply-ruleset','--acknowledge-ruleset-change'],payload:rulesetPayload({name:args.rulesetName,requiredCheck:args.requiredCheck}),lockOutput:args.lockOutput},
    calibration:{mutationRequires:['--trigger-calibration','--acknowledge-historical-execution'],providerMode:args.providerMode,providerBaseUrl:args.providerBaseUrl,ghArgs:calibrationArgs(args),promotionMode:false},
    notes:['No repository mutation or workflow dispatch is performed without both action-specific flags.','Governance Lock output is a review candidate only; this script never edits the checked-in lock, commits, merges, changes lifecycle, or publishes a release.']
  });
}

function listRulesets(repository,runGh){
  const data=parseJson(runGh(['api',`repos/${repository}/rulesets?per_page=100`]),'ruleset list');
  assert.ok(Array.isArray(data),'ruleset list must be an array');
  assert.ok(data.length<100,'Ruleset inventory may be truncated; explicitly identify an existing Ruleset by id');
  return data;
}

function fetchRuleset(repository,id,runGh){
  assert.ok(Number.isInteger(Number(id))&&Number(id)>0,'ruleset id is invalid');
  return parseJson(runGh(['api',`repos/${repository}/rulesets/${id}`]),'ruleset detail');
}

function exactNamedRuleset(items,name){
  const matches=items.filter(item=>String(item?.name||'')===name);
  assert.ok(matches.length<=1,`multiple rulesets named ${name}; refusing ambiguous mutation`);
  return matches[0]||null;
}

function candidateOutput(file){
  const resolved=path.resolve(file),parent=fs.realpathSync(path.dirname(resolved));
  const output=path.join(parent,path.basename(resolved));
  const checkedIn=path.join(fs.realpathSync(path.join(__dirname,'..','quality')),'promotion-repository-governance-lock.json');
  assert.notEqual(output,checkedIn,'refusing to write the checked-in Governance Lock');
  try{fs.lstatSync(output);throw new Error('Governance Lock candidate already exists; choose a new output path');}
  catch(error){if(error.code!=='ENOENT')throw error;}
  return output;
}

function writableRulesetFields(detail){
  return {name:detail.name,target:detail.target,enforcement:detail.enforcement,bypass_actors:detail.bypass_actors,conditions:detail.conditions,rules:detail.rules};
}

function repairExistingRuleset(args,runGh){
  const id=Number(args.repairRulesetId),repository=parseJson(runGh(['api',`repos/${args.repository}`]),'repository detail');
  assert.equal(repository.full_name,args.repository,'repository identity changed');
  assert.equal(repository.default_branch,'main','existing Ruleset repair requires the default branch to still be main');
  const detail=fetchRuleset(args.repository,id,runGh);
  assert.equal(detail.id,id,'existing Ruleset id mismatch');
  assert.equal(detail.name,args.rulesetName,'existing Ruleset name mismatch');
  assert.equal(detail.source_type,'Repository','repair requires a repository-owned Ruleset');
  assert.equal(detail.source,args.repository,'existing Ruleset repository mismatch');
  assert.equal(detail.updated_at,args.expectedRulesetUpdatedAt,'existing Ruleset changed since the reviewed snapshot');
  assert.equal(detail.target,'branch','repair requires a branch Ruleset');
  assert.equal(detail.enforcement,'active','repair requires an active Ruleset');
  assert.deepEqual(detail.bypass_actors,[],'repair requires administrator-visible empty bypass_actors');
  const refs=detail.conditions?.ref_name;
  assert.ok(refs&&Array.isArray(refs.include)&&Array.isArray(refs.exclude),'repair requires explicit ref conditions');
  assert.deepEqual(refs.exclude,[],'repair will not rewrite Ruleset exclusions');
  assert.ok(refs.include.length===1&&['~DEFAULT_BRANCH','refs/heads/main'].includes(refs.include[0]),'repair will not narrow broad or multi-branch coverage');
  assert.ok(Array.isArray(detail.rules),'existing Ruleset rules are missing');
  assert.equal(new Set(detail.rules.map(rule=>rule.type)).size,detail.rules.length,'repair refuses duplicate rule types');
  const pull=detail.rules.find(rule=>rule.type==='pull_request');
  assert.ok(pull?.parameters&&typeof pull.parameters.dismiss_stale_reviews_on_push==='boolean','repair requires an existing PR review policy');
  const payload=writableRulesetFields(detail);
  const changed=refs.include[0]!=='refs/heads/main'||pull.parameters.dismiss_stale_reviews_on_push!==true;
  payload.conditions={...detail.conditions,ref_name:{...refs,include:['refs/heads/main']}};
  payload.rules=detail.rules.map(rule=>rule.type==='pull_request'?{...rule,parameters:{...rule.parameters,dismiss_stale_reviews_on_push:true}}:rule);
  // Validate the candidate without claiming that the proposed rules are live.
  createGovernanceLock({repository:args.repository,branch:'main',requiredCheck:args.requiredCheck,ruleset:{...detail,...payload}});
  if(!changed)return {detail,updated:false};
  // Re-read immediately before PUT. GitHub does not supply a compare-and-swap
  // update contract here; the operator must exclude concurrent administrators.
  assert.deepEqual(fetchRuleset(args.repository,id,runGh),detail,'existing Ruleset changed during repair preflight');
  runGh(['api','--method','PUT',`repos/${args.repository}/rulesets/${id}`,'--input','-'],{input:`${JSON.stringify(payload)}\n`});
  const live=fetchRuleset(args.repository,id,runGh);
  assert.equal(live.id,id,'updated Ruleset id mismatch');
  assert.equal(live.source_type,'Repository','updated Ruleset source type mismatch');
  assert.equal(live.source,args.repository,'updated Ruleset repository mismatch');
  assert.deepEqual(writableRulesetFields(live),payload,'live Ruleset differs from the reviewed non-weakening update');
  assert.notEqual(live.updated_at,detail.updated_at,'updated Ruleset revision did not advance');
  return {detail:live,updated:true};
}

function ensureRuleset(args,runGh=defaultRunGh){
  validateArgs(args);
  assert.equal(args.applyRuleset,true,'ensureRuleset requires --apply-ruleset');
  const output=candidateOutput(args.lockOutput);
  let detail,created=false,updated=false;
  if(args.repairRulesetId){
    ({detail,updated}=repairExistingRuleset(args,runGh));
  }else{
    const summaries=listRulesets(args.repository,runGh);
    let summary=exactNamedRuleset(summaries,args.rulesetName);
    if(!summary){
      for(const item of summaries){
        if(item?.target!=='branch'||item?.enforcement!=='active')continue;
        const existing=fetchRuleset(args.repository,item.id,runGh),{include,exclude,valid}=refConditions(existing);
        // Unsupported patterns cannot establish that an active rule is unrelated.
        if(!valid||[...include,...exclude].some(p=>refPatternMatches(p,'refs/heads/main','main')===null)){
          throw new Error(`Existing active Ruleset ${existing.id} has unknown branch coverage; explicitly select it by id`);
        }
        // Treat a dynamic default target conservatively as potential main
        // protection rather than creating an accidental parallel Ruleset.
        if(include.some(p=>refPatternMatches(p,'refs/heads/main','main')===true)&&!exclude.some(p=>p!=='~DEFAULT_BRANCH'&&refPatternMatches(p,'refs/heads/main','main')===true)){
          throw new Error(`Existing active main Ruleset ${existing.id}; explicitly select it by name or use --repair-ruleset-id`);
        }
      }
      const payload=rulesetPayload({name:args.rulesetName,requiredCheck:args.requiredCheck});
      const createdBody=parseJson(runGh(['api','--method','POST',`repos/${args.repository}/rulesets`,'--input','-'],{input:`${JSON.stringify(payload)}\n`}),'ruleset create');
      assert.ok(Number.isInteger(Number(createdBody?.id))&&Number(createdBody.id)>0,'created ruleset did not return an id');
      summary=createdBody;created=true;
    }
    detail=fetchRuleset(args.repository,summary.id,runGh);
  }
  assert.equal(String(detail.name||''),args.rulesetName,'live ruleset name changed unexpectedly');
  assert.equal(detail.source_type,'Repository','Governance Lock requires a repository-owned Ruleset');
  assert.equal(detail.source,args.repository,'Governance Lock Ruleset repository mismatch');
  const lock=createGovernanceLock({repository:args.repository,branch:'main',requiredCheck:args.requiredCheck,ruleset:detail});
  fs.writeFileSync(output,`${JSON.stringify(lock,null,2)}\n`,{encoding:'utf8',flag:'wx',mode:0o600});
  return Object.freeze({created,updated,rulesetId:lock.ruleset.id,rulesetName:lock.ruleset.name,updatedAt:lock.ruleset.updatedAt,lockDigest:lock.lockDigest,lockOutput:output});
}

function triggerCalibration(args,runGh=defaultRunGh){
  validateArgs(args);
  assert.equal(args.triggerCalibration,true,'triggerCalibration requires --trigger-calibration');
  const stdout=runGh(calibrationArgs(args));
  return Object.freeze({triggered:true,workflow:WORKFLOW,promotionMode:false,providerMode:args.providerMode,providerBaseUrl:args.providerBaseUrl,stdout});
}

function runBootstrap(args,{runGh=defaultRunGh}={}){
  validateArgs(args);
  if(!args.applyRuleset&&!args.triggerCalibration)return dryRunPlan(args);
  const result={mode:'apply',repository:args.repository,ruleset:null,calibration:null};
  if(args.applyRuleset)result.ruleset=ensureRuleset(args,runGh);
  if(args.triggerCalibration)result.calibration=triggerCalibration(args,runGh);
  return Object.freeze(result);
}

function main(){
  const args=parseArgs(process.argv.slice(2));
  const result=runBootstrap(args);
  process.stdout.write(`${JSON.stringify(result,null,2)}\n`);
}

if(require.main===module){try{main();}catch(error){console.error(error.stack||error.message);process.exitCode=2;}}
module.exports={DEFAULT_REPOSITORY,DEFAULT_RULESET_NAME,DEFAULT_REQUIRED_CHECK,DEFAULT_LOCK_OUTPUT,DEFAULT_PROVIDER_MODE,WORKFLOW,rulesetPayload,calibrationArgs,parseArgs,validateProviderArgs,validateArgs,dryRunPlan,listRulesets,fetchRuleset,exactNamedRuleset,candidateOutput,repairExistingRuleset,ensureRuleset,triggerCalibration,runBootstrap};
