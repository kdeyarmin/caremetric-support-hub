// Marketing context, not a licensing verification or permission to contact. A label from a
// different operator, a partner mention or a previous model brief cannot establish this operator's setting.
export const legacyIntelKinds = Object.freeze(['home_health','hospice','nursing_home','personal_care','assisted_living','both','general','excluded']);
const labels = Object.freeze({
  home_health:'home health agency', hospice:'hospice', nursing_home:'nursing home',
  personal_care:'personal care home', assisted_living:'assisted living facility',
  both:'home health and hospice agency', general:'healthcare organization',
});
export const legacyIntelLabel = kind => Object.hasOwn(labels,kind) ? labels[kind] : labels.general;
export const isMedicareAgency = kind => kind==='home_health'||kind==='hospice';
export const isResidentialOrGeneral = kind => ['personal_care','assisted_living','general'].includes(kind);
const patterns = [
  ['excluded', /\badult family (?:care )?homes?\b/i],
  ['personal_care', /\bpersonal care (?:homes?|facilit(?:y|ies)|residences?)\b/i],
  ['assisted_living', /\bassisted living(?: (?:facilit(?:y|ies)|residences?|communit(?:y|ies)|homes?))?\b/i],
  ['nursing_home', /\b(?:nursing homes?|nursing (?:and|&) rehab(?:ilitation)?(?: cent(?:er|re)s?| facilit(?:y|ies))?|rehabilitation (?:and|&) nursing(?: cent(?:er|re)s?| facilit(?:y|ies))?|nursing cent(?:er|re)s?|skilled nursing (?:facility|facilities|cent(?:er|re)s?))\b/i],
  ['home_health', /\bhome\s*health(?:care)?(?: (?:care|agencies|agency|providers?))?\b/i],
  ['hospice', /\bhospice(?: (?:care|agencies|agency|providers?))?\b/i],
];
const combine = kinds => {
  const unique = [...new Set(kinds)];
  if(unique.includes('excluded'))return 'excluded';
  if(unique.length===1)return unique[0];
  if(unique.length===2&&unique.includes('home_health')&&unique.includes('hospice'))return 'both';
  return 'general';
};
const words = text => patterns.filter(([,re])=>re.test(text)).map(([kind])=>kind);
const escaped = value => value.replace(/[.*+?^$()|[\]\\]/g,'\\$&');
const normalizeName = value => String(value??'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const rosterRecord = /^CMS Provider of Services file[^:]*:\s*(.*?)\s+\(CCN ([0-9A-Z]{6,10})\)\s+is a Medicare-certified (home health agency|hospice)\b/i;
/** Only the complete matching subject may provide an organization-specific roster record. */
export function matchingLegacyRosterRecord(claim,name){
  const m=rosterRecord.exec(String(claim??''));
  const target=normalizeName(name);
  return m&&target&&normalizeName(m[1])===target?{ccn:m[2].toUpperCase(),setting:m[3].toLowerCase()==='hospice'?'hospice':'home_health'}:null;
}
const stripModifiers = value => value.trim().replace(/^(?:(?:an?|the)\s+)?(?:(?:state[- ]licensed|licensed|Medicare[- ]certified|independent|nonprofit|family[- ]owned|locally[- ]owned|privately[- ]owned|faith[- ]based|community[- ]based|not[- ]for[- ]profit|for[- ]profit|[1-9][0-9]{0,3}[- ]bed)\s+)*/i,'');
function typeAtStart(value){
  for(const [kind,re] of patterns){
    const match=re.exec(value);
    if(match?.index===0)return {kind,length:match[0].length};
  }
  return null;
}
// Parse only a bounded identity designation. The whole standalone description must be an identity,
// not an article-led sentence about some other operator. Named identities may have trailing qualifiers.
function designation(value,standalone=false){
  let rest=stripModifiers(value);
  const kinds=[];
  for(let i=0;i<6;i++){
    const type=typeAtStart(rest);
    if(!type)return [];
    kinds.push(type.kind);
    rest=rest.slice(type.length).trim();
    if(!rest||/^[.!]$/.test(rest))return kinds;
    const conjunction=/^(?:and\b|&|\/)\s*/i.exec(rest);
    if(conjunction){
      const next=stripModifiers(rest.slice(conjunction[0].length));
      if(typeAtStart(next)){rest=next;continue;}
      // An additional service/relationship does not define another care-setting identity.
      return !standalone&&/^(?:offers|provides|serves|has|partners|works)\b/i.test(next)?kinds:[];
    }
    if(!standalone&&/^(?:in|located in|with|serving|offering|providing|that)\b/i.test(rest))return kinds;
    return [];
  }
  return [];
}
function identityKinds(name,evidence){
  const named=String(name??'').trim();
  const self=named?new RegExp('^'+escaped(named)+'\\s+(is|operates|runs|provides)\\s+','i'):null;
  const kinds=[];
  for(const item of evidence??[]){
    // Deep research appends this exact date annotation after the claim. It is metadata, not part of the identity assertion.
    const claim=String(item?.claim??'').trim().replace(/ \(dated \d{4}-\d{2}-\d{2}\)$/,'').trim();
    const match=self?.exec(claim);
    if(match){
      const predicate=claim.slice(match[0].length);
      if(match[1].toLowerCase()==='provides'){
        // Only a direct provision of the care itself, not referrals, support or services to other operators.
        const care=/^(home health care|hospice care)(?:[.!]?$|\s+(?:in|to patients in|at)\s+)/i.exec(predicate);
        if(care)kinds.push(care[1].toLowerCase()==='hospice care'?'hospice':'home_health');
      }else kinds.push(...designation(predicate));
    }else if(/^(?:an?)\s+/i.test(claim)){
      kinds.push(...designation(claim,true));
    }
  }
  return kinds;
}
export function legacyIntelSetting({name='',evidence=[],rosterSettings=[]}={}){
  const named=words(String(name??''));
  const asserted=identityKinds(name,evidence);
  if(named.includes('excluded')||asserted.includes('excluded'))return 'excluded';
  const records=(evidence??[]).flatMap(item=>{
    const record=matchingLegacyRosterRecord(item?.claim,name);
    return record?[record.setting]:[];
  });
  const roster=[...records,...(rosterSettings??[]).filter(isMedicareAgency)];
  if(roster.length){
    if([...named,...asserted].some(k=>!isMedicareAgency(k)))return 'general';
    return combine(roster);
  }
  // A business describing itself as a vendor or intermediary is not thereby an operator.
  if(!asserted.length&&/\b(?:consulting|consultants?|advisors?|placement|directory|software|staffing|association|referral service)\b/i.test(String(name??'')))return 'general';
  return combine([...named,...asserted]);
}
