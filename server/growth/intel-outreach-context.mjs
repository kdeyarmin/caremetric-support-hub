// Setting context for new legacy Hub outreach. This does not change send authorization.
import {isResidentialOrGeneral,matchingLegacyRosterRecord} from './legacy-intel-setting.mjs';
const plain=value=>String(value??'').replace(/\s+/g,' ').trim().toLowerCase();
const cmsRecord=claim=>/^CMS Provider of Services file\b/i.test(String(claim??''));
export function boundIntelSources(sources,name,setting){
  return (sources??[]).filter(source=>{
    if(!cmsRecord(source.claim))return true;
    const record=matchingLegacyRosterRecord(source.claim,name);
    return Boolean(record&&(setting===record.setting||setting==='both'));
  });
}
export function currentIntelBrief(brief,setting,name,sources){
  if(!brief||brief.setting!==setting)return null;
  if(!isResidentialOrGeneral(setting))return brief;
  const subject=plain(name);
  const exact=(value,url=null)=>Boolean(subject&&plain(value).startsWith(subject+' ')&&(sources??[]).some(s=>(!url||s.source_url===url)&&plain(s.claim)===plain(value)));
  const safe=value=>exact(value)?value:'';
  return {setting,briefVersion:brief.briefVersion,
    angle:['territory','competitors','visit_prep'].includes(brief.angle)?brief.angle:'territory',
    summary:safe(brief.summary),serviceArea:safe(brief.serviceArea),ownership:safe(brief.ownership),pains:[],
    triggers:(Array.isArray(brief.triggers)?brief.triggers:[]).filter(t=>exact(t.fact,t.sourceUrl)).slice(0,6),
    hook:brief.hook&&exact(brief.hook.sentence,brief.hook.sourceUrl)?brief.hook:null,
  };
}
export function intelCountySource(fact,setting){
  if(!fact?.claim||!['home_health','hospice','nursing_home','both'].includes(setting))return null;
  const text=String(fact.key??'').replace(/_/g,' ')+' '+String(fact.claim);
  if(/\b(?:personal care|assisted living|adult family|residential care)\b/i.test(text))return null;
  if(setting!=='both'&&setting!=='home_health'&&/\bhome health\b/i.test(text))return null;
  if(setting!=='both'&&setting!=='hospice'&&/\bhospices?\b/i.test(text))return null;
  if(setting!=='nursing_home'&&/\b(?:nursing homes?|skilled nursing)\b/i.test(text))return null;
  const label=String(fact.source??'');
  return /\b(?:CMS|Medicare)\b/i.test(label)?'https://data.cms.gov/':/\bCensus\b/i.test(label)?'https://www.census.gov/':null;
}
export const neutralIntelAngles=Object.freeze(['territory','competitors','visit_prep']);
export function mismatchedIntelCopy(text,setting){
  if(!isResidentialOrGeneral(setting))return false;
  const words=String(text??'');
  if(/\b(?:your|this|our)\s+(?:own\s+)?(?:home health agenc(?:y|ies)|hospice(?: agency)?|nursing homes?|skilled nursing facilit(?:y|ies)|Medicare-certified agenc(?:y|ies))\b/i.test(words))return true;
  // A narrow, affirmative description of potential partner providers is not a claim about
  // the recipient. Remove only the certification adjective in a bounded research phrase;
  // leave other claims (including recipient certification or market share) for the guard.
  const partnerQualified=words.replace(/\b((?:research|find|identify|locate|look up|explore|review|map|search for)\s+(?:(?:nearby|local|potential|area)\s+){0,2})Medicare[- ]certified(?=\s+(?:home health agencies|hospices|hospice agencies|skilled nursing facilities|nursing homes|providers|facilities)(?:\s+in\s+(?:your|the)\s+(?:county|area|territory|community))?\s+as\s+(?:potential\s+)?(?:community|referral|outreach|professional)\s+partners\b)/gi,'$1');
  if(/\b(?:Medicare[- ]certif(?:ied|ication)|Medicare (?:market )?share|CMS (?:star|quality|rating|payment)|(?:physicians?|clinicians?) (?:who|that) certif(?:y|ied)|home health physician certifications?)\b/i.test(partnerQualified))return true;
  if(setting!=='personal_care'&&/\b(?:your|this)\s+personal care (?:homes?|facilit(?:y|ies)|residences?)\b/i.test(words))return true;
  if(setting!=='assisted_living'&&/\b(?:your|this)\s+assisted living (?:homes?|facilit(?:y|ies)|residences?|communit(?:y|ies))\b/i.test(words))return true;
  return /\b(?:your|this)\s+adult family (?:care )?homes?\b/i.test(words);
}
