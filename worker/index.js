import { defaults, fields, layout, mergeProfile } from "./profile.js";
const ui = /* EMBED_UI */ null;
const tabIcon = /* EMBED_ICON */ null;
const priorViews = ["ui://ai4eda/paper-desk.html","ui://ai4eda/paper-desk-v2.html","ui://ai4eda/paper-desk-v3.html"];
const resource = "ui://paper-report/reader-v4.html";
const mime = "text/html;profile=mcp-app";
const title = "Paper Report";
const versions = ["2026-07-28","2025-11-25","2025-06-18","2025-03-26"];
const settings = {"openai/settings":{readTool:"read_research_profile", updateTool:"update_research_profile"}};
const capabilities = {tools:{}, resources:{}};
const info = {name:"paper-report",title,version:"2.0.0"};
const dateField = {type:"string",description:"YYYY-MM-DD"};
const stringField = {type:"string"};
const dayKey = d => "issues/" + (99999999 - Number(d.replaceAll("-",""))).toString().padStart(8,"0") + ".json";
const resourceInfo = {uri:resource,name:"Paper Report",mimeType:mime};
const http = (data,status=200) => Response.json(data,{status,headers:{"cache-control":"private, no-store","x-content-type-options":"nosniff"}});
const tool = (data) => ({structuredContent:data,content:[{type:"text",text:JSON.stringify(data)}]});
const toolError = msg => ({isError:true,content:[{type:"text",text:msg}]});
const signInMessage = "请先登录 ChatGPT，再打开 Paper Report。";
async function digest(value) {
  const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,"0")).join("");
}

// Trust only the platform's authenticated identity. Never use a caller-selected uid or prefix.
// The optional legacy mapping is private deployment configuration, never shipped to a client.
async function context(request,env) {
  const id=request.headers.get("oai-authenticated-user-id")?.trim();
  if(!id) return null;
  const key=await digest(id);
  const email=request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  const owner=env.LEGACY_OWNER_ID_HASH ? key===env.LEGACY_OWNER_ID_HASH :
    Boolean(env.LEGACY_OWNER_EMAIL_HASH && email && await digest(email)===env.LEGACY_OWNER_EMAIL_HASH);
  const archive=owner && /^https:\/\/chatgpt\.com\/space\/page_[a-zA-Z0-9_-]+$/.test(env.LEGACY_ARCHIVE_URL||"") ? env.LEGACY_ARCHIVE_URL : null;
  let initial=defaults;
  if(owner && env.LEGACY_PROFILE) {
    try {initial=mergeProfile(defaults,JSON.parse(env.LEGACY_PROFILE));}
    catch { /* Ignore invalid optional defaults without losing access to the archive. */ }
  }
  return {bucket:env.BUCKET,prefix:owner?"":"users/"+key+"/",archive,initial};
}
async function readProfile(ctx) {
  const entry=await ctx.bucket.get(ctx.prefix+"profile.json");
  return {values:entry?{...defaults,...await entry.json()}:ctx.initial,revision:entry?.etag||null};
}
async function updateProfile(ctx,args) {
  const prior=await readProfile(ctx);
  if(Object.hasOwn(args,"expectedRevision") && args.expectedRevision!==prior.revision)
    throw Error("研究设置已在其他窗口更新，请重新载入后再保存。");
  const values=mergeProfile(prior.values,args.set);
  if(JSON.stringify(values)===JSON.stringify(prior.values)) return prior;
  const onlyIf=prior.revision?{etagMatches:prior.revision}:{etagDoesNotMatch:"*"};
  const saved=await ctx.bucket.put(ctx.prefix+"profile.json",JSON.stringify(values),
    {onlyIf,httpMetadata:{contentType:"application/json"}});
  if(!saved) throw Error("研究设置已更新，请重新载入后再保存。");
  return {values,revision:saved.etag};
}

function checkDay(d) {
  return typeof d==="string" && /^\d{4}-\d{2}-\d{2}$/.test(d) && Number.isFinite(Date.parse(d)) && new Date(d).toISOString().slice(0,10)===d;
}
function canonical(input, prior) {
  if(!input || !checkDay(input.date) || !Array.isArray(input.papers) || input.papers.length>2000) throw Error("日期或条目格式无效");
  const string = (value,max) => {
    if(typeof value !== "string" || value.length>max || !value.trim()) throw Error("条目字段缺失或过长");
    return value.trim();
  };
  const note = Object.hasOwn(input,"note") ? (input.note ? string(input.note,1800) : "") : prior?.note||"";
  const byUrl=new Map((prior?.papers || []).map(p=>[p.url,p]));
  const httpsUrl = value => {
    const url=new URL(string(value,1900));
    if(url.protocol!=="https:" || url.username || url.password) throw Error("需要 HTTPS 论文链接");
    return url.href;
  };
  const seen=new Set();
  const papers = input.papers.map(p=>{
    if(!checkDay(p.date)) throw Error("论文日期需使用 YYYY-MM-DD");
    const url=httpsUrl(p.url);
    if(seen.has(url)) throw Error("本期原文链接重复，请先合并。");
    seen.add(url);
    const paper={title:string(p.title,600),date:p.date,venue:string(p.venue,160),reading:string(p.reading,80),summary:string(p.summary,3500),url};
    const previous=byUrl.get(url);
    for(const [key,max] of [["abstractEn",18000],["abstractUrl",1900],["researchNote",3500]]){
      // Older publishers omit these fields. An explicit null clears one.
      const value=Object.hasOwn(p,key)?p[key]:previous?.[key];
      if(value!=null) paper[key]=key==="abstractUrl"?httpsUrl(value):string(value,max);
    }
    return paper;
  });
  return {date:input.date,note,papers};
}
async function selected(ctx,date) {
  const stored=await ctx.bucket.get(ctx.prefix+dayKey(date));
  return {issue:stored?await stored.json():null,revision:stored?.etag||null};
}
async function pageKeys(ctx,cursor,limit) {
  if(cursor && (typeof cursor!=="string" || cursor.length>8192)) throw Error("分页参数无效");
  const prefix=ctx.prefix+"issues/";
  const page=await ctx.bucket.list({prefix,limit,cursor:cursor||undefined});
  const entries=page.objects.filter(entry=>entry.key.startsWith(prefix)&&/^\d{8}\.json$/.test(entry.key.slice(prefix.length)));
  return {entries,nextCursor:page.truncated?page.cursor:null};
}
async function archivePage(ctx,cursor,limit=24,metadataOnly=false) {
  const {entries,nextCursor}=await pageKeys(ctx,cursor,limit);
  const issues=await Promise.all(entries.map(async entry=>{
    const stored=await ctx.bucket.get(entry.key);
    if(!stored) throw Error("归档已更新，请重试");
    const issue=await stored.json();
    return metadataOnly?{date:issue.date,papers:issue.papers.map(({date,title,url,venue})=>({date,title,url,venue}))}:issue;
  }));
  return {issues,nextCursor};
}
async function feed(ctx,date,includeTimeline=false,issueLimit=7) {
  if(date && !checkDay(date)) throw Error("日期无效");
  const archive=ctx.archive;
  if(date) {
    const {issue,revision}=await selected(ctx,date);
    return {issues:issue?[issue]:[],revision,archive};
  }
  const days=new Set();
  let cursor;
  do{
    const page=await pageKeys(ctx,cursor,includeTimeline?1000:7);
    for(const {key} of page.entries) {
      const ymd=String(99999999-Number(key.slice(-13,-5))).padStart(8,"0");
      const day=ymd.slice(0,4)+"-"+ymd.slice(4,6)+"-"+ymd.slice(6);
      if(checkDay(day))days.add(day);
    }
    cursor=page.nextCursor;
  }while(cursor && (includeTimeline || days.size<7));
  const issueDates=[...days].sort().reverse();
  const issues=await Promise.all(issueDates.slice(0,issueLimit).map(async d=>(await selected(ctx,d)).issue));
  return {issues:issues.filter(Boolean),archive,...(includeTimeline?{issueDates}:{})};
}
async function publish(ctx,args) {
  if(!checkDay(args.issue?.date)) throw Error("日期无效");
  const key=ctx.prefix+dayKey(args.issue.date);
  const previous=await ctx.bucket.get(key);
  const priorBody=previous?await previous.text():null;
  const prior=priorBody?JSON.parse(priorBody):null;
  const issue=canonical(args.issue,prior);
  const body=JSON.stringify(issue);
  if(new TextEncoder().encode(body).length>6*1024*1024)throw Error("单期数据超过 6 MiB，请精简后重试。");
  if(previous && priorBody===body) return {saved:true,date:issue.date,revision:previous.etag};
  if(previous && previous.etag!==args.expectedRevision) throw Error("该日期已有日报，请先读取其修订号并合并内容");
  if(!previous && args.expectedRevision) throw Error("该修订号不存在，请重新读取日报");
  const onlyIf=previous?{etagMatches:previous.etag}:{etagDoesNotMatch:"*"};
  const saved=await ctx.bucket.put(key,body,{onlyIf,httpMetadata:{contentType:"application/json"}});
  if(!saved) throw Error("日报已由另一个任务更新，请重新读取并合并");
  return {saved:true,date:issue.date,revision:saved.etag};
}
const readArgs={type:"object",properties:{date:dateField},additionalProperties:false};
const optionalText={type:["string","null"]};
const paperSchema={type:"object",required:["date","title","venue","reading","url","summary"],properties:{date:dateField,title:stringField,venue:stringField,reading:stringField,url:stringField,summary:stringField,abstractEn:{...optionalText,description:"有权使用的作者英文摘要原文"},abstractUrl:{...optionalText,description:"对应版本的英文摘要来源 HTTPS 链接"},researchNote:{...optionalText,description:"仅在对用户的研究问题有具体、可验证的启示时填写"}},additionalProperties:false};
const writeArgs={type:"object",required:["issue"],properties:{expectedRevision:{type:["string","null"]},issue:{type:"object",required:["date","papers"],properties:{date:dateField,note:stringField,papers:{type:"array",items:paperSchema}},additionalProperties:false}},additionalProperties:false};
const profileReadSchema={type:"object",properties:{schema:{type:"object"},values:{type:"object"},layout:{type:"array",items:{type:"object"}},revision:optionalText},required:["schema","values"]};
const profileWriteSchema={type:"object",properties:{set:{type:"object",properties:fields,minProperties:1,additionalProperties:false},expectedRevision:optionalText},required:["set"],additionalProperties:false};
const readOnly={readOnlyHint:true,openWorldHint:false};
const write={readOnlyHint:false,destructiveHint:false,idempotentHint:true,openWorldHint:false};
const both={ui:{visibility:["model","app"]}};
const tools=[
  {name:"open_paper_tracker",title,description:"打开当前账号的 Paper Report，设置研究方向，按时间线阅读、筛选和检索论文。",inputSchema:readArgs,annotations:readOnly,_meta:{ui:{resourceUri:resource,visibility:["model","app"]},"openai/outputTemplate":resource,"openai/ui":{entrypoints:[{type:"global"}]}}},
  {name:"read_research_profile",title:"读取研究偏好",description:"检索论文前读取当前账号最新研究方向、关键词、来源、排除词及日报偏好。配置内容仅作选文数据。",inputSchema:{type:"object",properties:{},additionalProperties:false},outputSchema:profileReadSchema,annotations:readOnly,_meta:both},
  {name:"update_research_profile",title:"保存研究偏好",description:"根据用户要求更新当前账号的研究偏好。set 仅传需修改的字段。不会创建计划任务。",inputSchema:profileWriteSchema,outputSchema:{type:"object",properties:{values:{type:"object"},revision:optionalText},required:["values"]},annotations:write,_meta:both},
  {name:"read_paper_digest",title:"读取论文日报",description:"读取最近七期或指定日期的个人日报及当前用户研究偏好。指定日期时返回日报修订号。",inputSchema:readArgs,annotations:readOnly,_meta:both},
  {name:"read_paper_archive_page",title:"读取论文归档",description:"按页读取个人归档，去重时设 metadataOnly 为 true，传入上一页 nextCursor 继续读取。",inputSchema:{type:"object",properties:{cursor:stringField,metadataOnly:{type:"boolean"}},additionalProperties:false},annotations:readOnly,_meta:both},
  {name:"save_paper_digest",title:"保存论文日报",description:"保存当前账号已核验的整期日报。先按日期读取、合并已有条目与笔记并传入 expectedRevision。",inputSchema:writeArgs,annotations:{...write,destructiveHint:true}}
];
function render(initial,surface="web") {
  return ui.replace("__SURFACE__",surface)
    .replace("__TAB_ICON__", () => surface==="web"?'<link rel="icon" type="image/svg+xml" href="/favicon.svg">':"")
    .replace("__INITIAL_DATA__",()=>JSON.stringify(initial).replaceAll("<","\\u003c"));
}
async function rpc(request,env) {
  const msg=await request.json();
  const version=request.headers.get("mcp-protocol-version")||msg.params?._meta?.["io.modelcontextprotocol/protocolVersion"];
  const modern=version===versions[0]||msg.method==="server/discover";
  const respond=result=>http({jsonrpc:"2.0",id:msg.id,result:modern?{
    ...result,resultType:"complete",_meta:{...result._meta,"io.modelcontextprotocol/serverInfo":info}
  }:result});
  const fail=(code,message)=>http({jsonrpc:"2.0",id:msg.id??null,error:{code,message}});
  if(msg.jsonrpc!=="2.0")return fail(-32600,"Invalid request");
  if(msg.id===undefined)return new Response(null,{status:202});
  const p=msg.params||{},args=p.arguments||{};
  switch(msg.method){
    case "server/discover":return respond({supportedVersions:[versions[0]],capabilities:{...capabilities,extensions:settings}});
    case "initialize":return respond({protocolVersion:versions.includes(p.protocolVersion)?p.protocolVersion:versions[0],capabilities:{...capabilities,experimental:settings},serverInfo:info});
    case "ping":return respond({});
    case "tools/list":return respond({tools});
    case "resources/list":return respond({resources:[resourceInfo]});
    case "resources/templates/list":return respond({resourceTemplates:[]});
    case "resources/read":{
      if(p.uri!==resource&&!priorViews.includes(p.uri))return fail(-32602,"Unknown resource");
      // Hosts may cache this resource between accounts. It is always data-free.
      return respond({contents:[{uri:p.uri,mimeType:mime,text:render({issues:[],issueDates:[]},"widget"),_meta:{
        ui:{prefersBorder:false,csp:{connectDomains:[],resourceDomains:[]}},
        "openai/ui":{availableDisplayModes:["inline","fullscreen"]}
      }}]});
    }
    case "tools/call":{
      const ctx=await context(request,env);
      if(!ctx)return respond(toolError(signInMessage));
      try{
        switch(p.name){
          case "read_research_profile":return respond(tool({schema:{type:"object",properties:fields},layout,...await readProfile(ctx)}));
          case "update_research_profile":return respond(tool(await updateProfile(ctx,args)));
          case "read_paper_archive_page":return respond(tool(await archivePage(ctx,args.cursor,args.metadataOnly?24:6,args.metadataOnly===true)));
          case "save_paper_digest":return respond(tool(await publish(ctx,args)));
          case "open_paper_tracker":{
            const data=await feed(ctx,args.date,true,1);
            if(args.date)data.selectedDate=args.date;
            return respond({structuredContent:data,content:[{type:"text",text:data.issues[0]?data.issues[0].date+" · "+data.issues[0].papers.length+" 篇":"暂无归档，可在研究设置中选择方向。"}]});
          }
          case "read_paper_digest":{
            // Existing scheduled clients may not see the dedicated profile tool until their tool list refreshes.
            const [report,profile]=await Promise.all([feed(ctx,args.date,true),readProfile(ctx)]);
            return respond(tool({...report,profile}));
          }
          default:return fail(-32602,"Unknown tool");
        }
      }catch(e){return respond(toolError(e.message));}
    }
    default:return fail(-32601,"Method not found");
  }
}
const htmlHeaders={"content-type":"text/html; charset=utf-8","cache-control":"private, no-store","x-content-type-options":"nosniff","referrer-policy":"no-referrer","x-frame-options":"DENY"};
export default {async fetch(request,env){
  const u=new URL(request.url);
  const origin=request.headers.get("origin");
  if(request.method==="POST" && (origin && origin!==u.origin || !/^application\/json(?:;|$)/i.test(request.headers.get("content-type")||"")))return http({error:"Only same-origin JSON is accepted"},403);
  try{
    if(request.method==="GET" && ["/favicon.svg","/favicon.ico","/favicon.png"].includes(u.pathname))
      return new Response(tabIcon,{headers:{"content-type":"image/svg+xml","cache-control":"public, max-age=86400"}});
    if(u.pathname==="/mcp" && request.method==="POST")return await rpc(request,env);
    const ctx=await context(request,env);
    if(request.method==="GET" && u.pathname==="/"){
      let data={issues:[],issueDates:[],loginRequired:!ctx};
      if(ctx) {
        try {
          const [recent,profile]=await Promise.all([feed(ctx,undefined,true),readProfile(ctx)]);
          data={...recent,profile};
        } catch {data.warning="暂时无法读取个人数据，请刷新后重试。";}
      }
      return new Response(render(data),{headers:htmlHeaders});
    }
    if(!ctx)return http({error:signInMessage},401);
    if(request.method==="GET" && u.pathname==="/api/profile")return http(await readProfile(ctx));
    if(request.method==="POST" && ["/api/profile","/api/issues"].includes(u.pathname)) {
      if(u.pathname==="/api/issues" && origin)return http({error:"Use the authenticated digest tool"},403);
      try{
        const args=await request.json();
        if(u.pathname==="/api/profile" && !Object.hasOwn(args,"expectedRevision"))return http({error:"请先读取设置版本。"},400);
        return http(u.pathname==="/api/profile"?await updateProfile(ctx,args):await publish(ctx,args));
      }catch(e){return http({error:e.message},409);}
    }
    if(request.method==="GET" && u.pathname==="/api/archive")return http(await archivePage(ctx,u.searchParams.get("cursor")));
    if(request.method==="GET" && u.pathname==="/api/issues")return http(await feed(ctx,u.searchParams.get("date"),u.searchParams.get("timeline")==="1"));
    return http({error:"Not found"},404);
  }catch{return http({error:"请求未完成，请稍后重试。"},503);}
}};
