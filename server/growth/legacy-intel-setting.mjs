// Marketing context, never licensing verification or permission to contact. Do not infer an operator's
// category from partners, services received, a location or an old model brief. Unclear/mixed categories stay general.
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
  ['excluded', /\badult family homes?\b/i],
  ['personal_care', /\bpersonal care (?:homes?|facilit(?:y|ies)|residences?)\b/i],
  ['assisted_living', /\bassisted living\b/i],
  ['nursing_home', /\b(?:nursing homes?|nursing (?:and|&) rehab(?:ilitation)?|rehabilitation (?:and|&) nursing|nursing cent(?:er|re)s?|skilled nursing (?:facility|facilities|cent(?:er|re)s?))\b/i],
  ['home_health', /\bhome\s*health(?:care)?\b/i],
  ['hospice', /\bhospice\b/i],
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
const recordKind = /^CMS Provider of Services file[^:]*:.*? is a Medicare-certified (home health agency|hospice)\b/i;
function identityKinds(name, evidence) {
  const named = String(name??'').trim();
  const self = named ? new RegExp('^'+escaped(named)+'\\s+(?:is|operates|runs|provides)\\s+','i') : null;
  const types=[];
  for(const item of evidence??[]){
    const claim=String(item?.claim??'').trim();
    const match=self?.exec(claim);
    // A concise source assertion may be "A hospice." or "A licensed personal care home."
    // Do not classify from free text such as "works with hospices" or "serves assisted living residents".
    const subject=match?claim.slice(match[0].length):/^(?:an?|the)\s+/i.test(claim)?claim:null;
    if(subject===null)continue;
    const predicate=subject.replace(/^(?:(?:an?|the)\s+)?(?:(?:state[- ]licensed|licensed|Medicare[- ]certified|independent|nonprofit|family[- ]owned|locally[- ]owned|privately[- ]owned|faith[- ]based|community[- ]based|not[- ]for[- ]profit|for[- ]profit|[1-9][0-9]{0,3}[- ]bed)\s+)*/i,'');
    // Only a type at the start of the predicate identifies the operator. Subsequent partner/service mentions do not.
    const first=patterns.find(([,re])=>{const m=re.exec(predicate);return m?.index===0;});
    if(!first)continue;
    types.push(first[0]);
    // An explicitly combined HH/hospice or residential designation is ambiguous unless it is one reviewed pair.
    const conjunction=predicate.match(/^(?:home\s*health(?:care)?(?: agency)?|hospice(?: agency)?|personal care homes?|assisted living(?: facilit(?:y|ies)| residences?| communities)?)\s*(?:and|&|\/)\s*(.*)$/i);
    if(conjunction){
      const second=patterns.find(([,re])=>re.exec(conjunction[1])?.index===0);
      if(second)types.push(second[0]);
    }
  }
  return types;
}
export function legacyIntelSetting({name='',evidence=[],rosterSettings=[]}={}){
  const named=words(String(name??''));
  const asserted=identityKinds(name,evidence);
  if(named.includes('excluded')||asserted.includes('excluded'))return 'excluded';
  const records=(evidence??[]).flatMap(item=>{
    const m=recordKind.exec(String(item?.claim??''));
    return m?[m[1].toLowerCase()==='hospice'?'hospice':'home_health']:[];
  });
  const roster=[...records,...rosterSettings.filter(isMedicareAgency)];
  if(roster.length){
    // A conflicting residential identity must not inherit an agency's Medicare metrics or report.
    if([...named,...asserted].some(k=>k==='personal_care'||k==='assisted_living'))return 'general';
    return combine(roster);
  }
  return combine([...named,...asserted]);
}
