import { readFileSync, mkdirSync, writeFileSync, renameSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const root=fileURLToPath(new URL("../.paper-report/",import.meta.url));
export const identity=process.env.PAPER_LOCAL_USER || "reader";
function location(key) {
  if(!/^users\/[a-f0-9]{64}\/(?:profile\.json|issues\/(?:\d{8}\.json)?)$/.test(key))throw Error("Invalid key");
  return join(root,key);
}
const hash=body=>createHash("sha256").update(body).digest("hex");
function read(key) {
  try{
    const body=readFileSync(location(key),"utf8");
    return {key,etag:hash(body),json:async()=>JSON.parse(body),text:async()=>body};
  }catch(e){if(e.code==="ENOENT")return null;throw e;}
}
export const bucket={
  get:read,
  put(key,body,{onlyIf}) {
    const prev=read(key);
    if(onlyIf.etagMatches && prev?.etag!==onlyIf.etagMatches || onlyIf.etagDoesNotMatch==="*" && prev)return null;
    const dest=location(key);
    mkdirSync(dirname(dest),{recursive:true,mode:0o700});
    writeFileSync(dest+".tmp",body,{mode:0o600});
    renameSync(dest+".tmp",dest);
    return {etag:hash(body)};
  },
  list({prefix,limit,cursor}) {
    let keys=[];
    try {keys=readdirSync(location(prefix)).filter(key=>/^\d{8}\.json$/.test(key)).sort();}
    catch(e){if(e.code!=="ENOENT")throw e;}
    const start=Number(cursor||0);
    return {objects:keys.slice(start,start+limit).map(k=>({key:prefix+k})),truncated:start+limit<keys.length,cursor:String(start+limit)};
  }
};
