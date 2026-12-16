// Shared, dependency-free profile contract. The same code runs in the Worker and UI.
export const defaults = Object.freeze({
  topics:"", include:"", exclude:"", venues:"", focus:"",
  language:"简体中文", timeZone:"Asia/Shanghai", lookback:7, maxPapers:5,
  peerReviewedOnly:false
});
export const fields = {
  topics:{type:"string",title:"研究方向",description:"多个研究方向用逗号或换行分隔",maxLength:500},
  include:{type:"string",title:"关键词与同义词",description:"支持英文短语，任一命中即可",maxLength:1600},
  exclude:{type:"string",title:"排除词",description:"排除词优先于匹配词",maxLength:1000},
  venues:{type:"string",title:"优先会议、期刊或数据库",description:"引导检索，不限制跨领域来源",maxLength:1600},
  focus:{type:"string",title:"我想解决的问题",description:"仅在有具体依据时生成研究启示",maxLength:1200},
  language:{type:"string",title:"日报语言",minLength:1,maxLength:50},
  timeZone:{type:"string",title:"时区",description:"IANA 时区，例如 Asia/Shanghai",minLength:1,maxLength:80},
  lookback:{type:"integer",title:"回扫天数",minimum:1,maximum:90},
  maxPapers:{type:"integer",title:"每期上限",description:"填 0 表示不限",minimum:0,maximum:2000},
  peerReviewedOnly:{type:"boolean",title:"仅选正式接收或已发表的论文"}
};
export const layout = [
  ["研究偏好",["topics","include","exclude","venues","focus"]],
  ["日报选文",["language","timeZone","lookback","maxPapers","peerReviewedOnly"]]
].map(([title, keys])=>({kind:"group",title,items:keys.map(property=>({kind:"property",property}))}));
export function mergeProfile(previous,patch) {
  if(!patch || typeof patch!=="object" || Array.isArray(patch) || !Object.keys(patch).length)
    throw Error("请提供需要保存的设置。");
  const result = {...defaults,...previous};
  for (const [key,value] of Object.entries(patch)) {
    if(!Object.hasOwn(fields,key)) throw Error("设置中有未知字段。");
    const f=fields[key];
    if(f.type==="string") {
      if(typeof value!=="string" || value.trim().length<(f.minLength||0) || value.length>f.maxLength)
        throw Error("请检查「"+f.title+"」的内容和长度。");
      result[key]=value.trim();
    } else if(f.type==="integer") {
      if(!Number.isInteger(value) || value<f.minimum || value>f.maximum)
        throw Error(f.title+"应在 "+f.minimum+" 至 "+f.maximum+" 之间。");
      result[key]=value;
    } else {
      if(typeof value!=="boolean") throw Error("开关值无效。");
      result[key]=value;
    }
  }
  try {new Intl.DateTimeFormat("en",{timeZone:result.timeZone});}
  catch {throw Error("请填写有效时区，例如 Asia/Shanghai。");}
  return result;
}
export const normalizeTerm = value=>String(value||"").normalize("NFKD").replace(/\p{M}/gu,"").toLowerCase().replace(/[\s‐‑–—-]+/gu," ").trim();
export function splitTerms(value) {
  return [...new Set(String(value||"").split(/[，,、；;\n]+/u).map(normalizeTerm).filter(Boolean))];
}
export function compileFilter(profile) {
  const wanted=[...new Set([...splitTerms(profile.topics),...splitTerms(profile.include)])];
  const excluded=splitTerms(profile.exclude);
  return {wanted,excluded,active:Boolean(wanted.length||excluded.length)};
}
function containsPhrase(text,term) {
  // Match short acronyms as tokens. "AI" should not match "brain".
  const latin=/[a-z0-9]/;
  let i=text.indexOf(term);
  while(i!==-1) {
    const adjacentBefore=latin.test(term[0]) && latin.test(text[i-1]||"");
    const adjacentAfter=latin.test(term.at(-1)) && latin.test(text[i+term.length]||"");
    if(!adjacentBefore&&!adjacentAfter) return true;
    i=text.indexOf(term,i+1);
  }
  return false;
}
export function matchPaper(paper,filter) {
  if(!filter.active) return true;
  const content=normalizeTerm([paper.title,paper.abstractEn,paper.summary,paper.venue].join(" "));
  if(filter.excluded.some(term=>containsPhrase(content,term))) return false;
  return !filter.wanted.length || filter.wanted.some(term=>containsPhrase(content,term));
}
