import assert from "node:assert/strict";
import {test} from "node:test";
import {createHash} from "node:crypto";
import {Script} from "node:vm";
import worker from "../dist/server/index.js";
import {compileFilter, matchPaper, mergeProfile, defaults} from "../worker/profile.js";

const date="2025-03-02";
const paper={date:"2025-03-01",title:"Example: speech",url:"https://example.org/1",venue:"Example",reading:"仅读摘要",summary:"示例简介",researchNote:"keep me",abstractEn:"Sample text.",abstractUrl:"https://example.org/1"};
const issue={date,note:"test",papers:[paper]};
const sha=x=>createHash("sha256").update(x).digest("hex");
function makeEnv(){
  const db=new Map();
  return {db,BUCKET:{
    async get(key){
      const value=db.get(key);
      if(!value)return null;
      return {etag:sha(value),text:async()=>value,json:async()=>JSON.parse(value)};
    },
    async put(key,body,{onlyIf}){
      const previous=db.get(key);
      if(onlyIf.etagMatches && (!previous||sha(previous)!==onlyIf.etagMatches) ||
        onlyIf.etagDoesNotMatch==="*" && previous)return null;
      db.set(key,body);
      return {etag:sha(body)};
    },
    async list({prefix,cursor,limit}){
      const keys=[...db.keys()].filter(k=>k.startsWith(prefix)).sort();
      const start=Number(cursor||0),end=start+limit;
      return {objects:keys.slice(start,end).map(key=>({key})),cursor:String(end),truncated:end<keys.length};
    }
  }};
}
function request(env,user,path,body,headers={}){
  const init={headers:{"content-type":"application/json",...(user?{"oai-authenticated-user-id":user}:{}),...headers}};
  if(body){init.method="POST";init.body=JSON.stringify(body);}
  return worker.fetch(new Request("https://reader.example"+path,init),env);
}
async function rpc(env,user,method,params={},version="2026-07-28",headers={}){
  const response=await request(env,user,"/mcp",{jsonrpc:"2.0",id:1,method,params},{"mcp-protocol-version":version,...headers});
  assert.equal(response.status,200);
  const {result,error}=await response.json();
  assert.equal(error,undefined);
  if(version==="2026-07-28")assert.equal(result.resultType,"complete");
  return result;
}
const call=(env,user,name,args={})=>rpc(env,user,"tools/call",{name,arguments:args});
test("Anonymous visitors see a login prompt and no records, including MCP",async()=>{
  const env=makeEnv();
  for (const p of ["/api/profile","/api/issues","/api/archive"]){
    assert.equal((await request(env,null,p)).status,401);
    assert.equal((await request(env,null,p,{})).status,401);
  }
  const home=await(await request(env,null,"/")).text();
  assert.match(home,/"loginRequired":true/);
  assert.ok((await call(env,null,"save_paper_digest",{issue})).isError);
  assert.ok((await call(env,null,"read_research_profile")).isError);
  assert.equal(env.db.size,0);
});
test("UI resources stay data-free, have working scripts and support old entrypoints",async()=>{
  const env=makeEnv();
  await call(env,"a","save_paper_digest",{issue});
  const {tools}=await rpc(env,null,"tools/list");
  const entry=tools.find(t=>t.name==="open_paper_tracker");
  assert.ok(entry._meta["openai/ui"].entrypoints.some(e=>e.type==="global"));
  const cap=(await rpc(env,null,"server/discover")).capabilities.extensions["openai/settings"];
  for(const name of [cap.readTool,cap.updateTool])assert.ok(tools.some(t=>t.name===name&&t.outputSchema));
  for(const uri of [entry._meta.ui.resourceUri,"ui://ai4eda/paper-desk.html","ui://ai4eda/paper-desk-v3.html"]){
    const {contents:[v]}=await rpc(env,"a","resources/read",{uri},"2025-11-25");
    assert.equal(v.mimeType,"text/html;profile=mcp-app");
    assert.match(v.text,/研究设置/);
    assert.ok(!v.text.includes("keep me")&&!v.text.includes("__INITIAL_DATA__"));
    new Script(v.text.split("<script>")[1].split("</script>")[0]);
  }
  assert.equal((await call(env,"b","open_paper_tracker")).structuredContent.issues.length,0);
});
test("Account profiles use the same storage on web and MCP, stale saves rejected",async()=>{
  const env=makeEnv(), set={topics:"材料科学",include:"photovoltaics",maxPapers:8};
  const a=await call(env,"a","update_research_profile",{set,expectedRevision:null});
  assert.equal(a.structuredContent.values.maxPapers,8);
  assert.ok(a.structuredContent.revision);
  assert.deepEqual((await (await request(env,"a","/api/profile")).json()),a.structuredContent);
  assert.equal((await request(env,"a","/api/profile",{set,expectedRevision:null})).status,409);
  assert.equal((await request(env,"a","/api/profile",{set:{focus:"效率"},expectedRevision:a.structuredContent.revision})).status,200);
  const p=await call(env,"a","read_research_profile");
  assert.equal(p.structuredContent.values.focus,"效率");
  assert.equal(p.structuredContent.values.topics,"材料科学");
  assert.deepEqual((await call(env,"b","read_research_profile")).structuredContent.values,defaults);
  assert.equal((await request(env,"a","/api/profile",{set,expectedRevision:null},{origin:"https://unrelated.example"})).status,403);
  for(const invalid of [{id:"a"},{lookback:0},{maxPapers:2.4},{timeZone:"Unsupported/Zone"},{exclude:["x"]},{peerReviewedOnly:"true"},{focus:"q".repeat(1300)}]){
    assert.throws(()=>mergeProfile(defaults,invalid));
  }
});
test("Competing profile changes cannot silently overwrite one another",async()=>{
  const env=makeEnv();
  const attempts=await Promise.all(["a","b"].map(topics=>call(env,"same","update_research_profile",{set:{topics},expectedRevision:null})));
  assert.equal(attempts.filter(v=>v.isError).length,1);
});
test("Two people can store different issues on the same date. Notes and optional fields survive updates",async()=>{
  const env=makeEnv();
  const a=(await call(env,"a","save_paper_digest",{issue})).structuredContent;
  await call(env,"b","save_paper_digest",{issue:{date,papers:[]}});
  const byUser=async u=>(await call(env,u,"read_paper_digest",{date})).structuredContent;
  assert.equal((await byUser("b")).issues[0].papers.length,0);
  assert.equal((await byUser("a")).issues[0].date,date);
  assert.equal((await byUser("a")).issues[0].papers[0].date,paper.date);
  const next={...issue,papers:[{...paper,reading:"全文",researchNote:undefined,abstractEn:undefined}]};
  assert.ok((await call(env,"a","save_paper_digest",{issue:next,expectedRevision:"wrong"})).isError);
  const ok=(await call(env,"a","save_paper_digest",{issue:next,expectedRevision:a.revision})).structuredContent;
  assert.ok(ok.saved);
  const newPaper=(await byUser("a")).issues[0].papers[0];
  assert.equal(newPaper.researchNote,"keep me");assert.equal(newPaper.abstractEn,paper.abstractEn);
  assert.equal(newPaper.reading,"全文");
  assert.equal((await call(env,"a","save_paper_digest",{issue:next,expectedRevision:a.revision})).structuredContent.revision,ok.revision);
});
test("Old archive is visible only to its configured authenticated owner",async()=>{
  const env=makeEnv();
  env.db.set("issues/"+String(99999999-20250302)+".json",JSON.stringify(issue));
  env.LEGACY_OWNER_EMAIL_HASH=sha("owner@example.org");
  env.LEGACY_PROFILE=JSON.stringify({topics:"Legacy subject"});
  env.LEGACY_ARCHIVE_URL="https://chatgpt.com/space/page_example";
  for (const id of ["other",undefined]){
    const source=await(await request(env,id,"/")).text();
    assert.ok(!source.includes("keep me")&&!source.includes(env.LEGACY_ARCHIVE_URL));
  }
  const owner={"oai-authenticated-user-email":"Owner@example.org"};
  const data=await(await request(env,"verified","/api/issues?timeline=1",null,owner)).json();
  assert.equal(data.issues[0].papers[0].title,paper.title);
  assert.equal(data.archive,env.LEGACY_ARCHIVE_URL);
  assert.equal((await(await request(env,"verified","/api/profile",null,owner)).json()).values.topics,"Legacy subject");
  assert.equal((await(await request(env,"other","/api/profile")).json()).values.topics,"");
  assert.deepEqual(data.issueDates,[date]);
  assert.equal((await request(env,null,"/api/issues",null,owner)).status,401);
});
test("Archive paging, timeline dates, compact deduplication index and isolation",async()=>{
  const env=makeEnv();
  for(let n=0;n<52;n++){
    const d=new Date(Date.UTC(2025,0,n+1)).toISOString().slice(0,10);
    await call(env,"a","save_paper_digest",{issue:{...issue,date:d}});
  }
  await call(env,"b","save_paper_digest",{issue});
  const {structuredContent:first}=await call(env,"a","open_paper_tracker");
  assert.equal(first.issues.length,1);assert.equal(first.issueDates.length,52);
  const results=[];
  let cursor;
  do{
    const page=(await call(env,"a","read_paper_archive_page",{cursor,metadataOnly:true})).structuredContent;
    assert.ok(!JSON.stringify(page).includes("keep me"));
    results.push(...page.issues.map(i=>i.date));cursor=page.nextCursor;
  }while(cursor);
  assert.deepEqual(results,first.issueDates);
  assert.equal((await call(env,"b","read_paper_archive_page",{cursor:"0"})).structuredContent.issues.length,1);
  assert.equal((await call(env,"a","read_paper_digest")).structuredContent.issues.length,7);
});
test("Subject and synonym matching handles bilingual terms, punctuation, acronyms and exclusion priority",()=>{
  const f=compileFilter({topics:"机器学习、计算机视觉",include:"AI, post-training",exclude:"survey，综述"});
  for(const title of ["AI for design","计算机视觉应用","Efficient post training"])assert.ok(matchPaper({title},f));
  for(const title of ["brain","AI survey","机器学习综述","unknown"])assert.ok(!matchPaper({title},f));
  assert.ok(matchPaper({abstractEn:"Methods for POST-TRAINING"},f));
  assert.ok(!matchPaper({researchNote:"AI"},f));
  assert.ok(matchPaper(paper,compileFilter(defaults)));
});
test("Untrusted strings are escaped and invalid issue input is rejected",async()=>{
  const env=makeEnv();
  await call(env,"a","update_research_profile",{set:{topics:"</script><script>bad()</script>"}});
  const source=await(await request(env,"a","/")).text();
  assert.ok(!source.includes("<script>bad()"));
  for(const invalid of [{date:"2025-02-29",papers:[]},{date,papers:[paper,paper]},{date,papers:[{...paper,url:"javascript:0"}]}])
    assert.ok((await call(env,"a","save_paper_digest",{issue:invalid})).isError);
});
test("API and MCP issue revisions interoperate, preserving the issue note on partial field edits",async()=>{
  const env=makeEnv();
  const a=await request(env,"p","/api/issues",{issue,expectedRevision:null});
  assert.equal(a.status,200);
  const read=(await call(env,"p","read_paper_digest",{date})).structuredContent;
  const {revision}=await a.json();
  assert.equal(read.revision,revision);
  const changed={date,papers:[{...paper,title:"Revised"}]};
  assert.ok((await call(env,"p","save_paper_digest",{issue:changed,expectedRevision:revision})).structuredContent.saved);
  const verify=await (await request(env,"p","/api/issues?date="+date)).json();
  assert.equal(verify.issues[0].note,issue.note);
  assert.equal(verify.issues[0].papers[0].title,"Revised");
  assert.notEqual(verify.revision,revision);
});

test("Dated reads expose only the caller's preferences to scheduled clients with legacy tool catalogs",async()=>{
  const env=makeEnv();
  const args={set:{topics:"climate",lookback:30},expectedRevision:null};
  await call(env,"a","update_research_profile",args);
  const selected=await call(env,"a","read_paper_digest",{date});
  const other=await call(env,"b","read_paper_digest",{date});
  assert.equal(selected.structuredContent.profile.values.topics,"climate");
  assert.equal(selected.structuredContent.profile.values.lookback,30);
  assert.equal(selected.structuredContent.revision,null);
  assert.equal(other.structuredContent.profile.values.topics,"");
});
