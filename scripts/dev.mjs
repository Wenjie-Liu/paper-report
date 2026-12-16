// Local, loopback-only single-user adapter. Trusted identity headers from the network are never forwarded.
import "./build.mjs";
import { createServer } from "node:http";
import {bucket,identity} from "./local-store.mjs";
const {default:worker}=await import("../dist/server/index.js");
const argIndex=process.argv.indexOf("--port");
const port=Number(argIndex>0?process.argv[argIndex+1]:process.env.PORT||8787);
if(!Number.isInteger(port)||port<1||port>65535)throw Error("Invalid port");
const base="http://127.0.0.1:"+port;
const server=createServer(async(req,res)=>{
  try{
    const host=req.headers.host;
    if(!/^(?:127[.]0[.]0[.]1|localhost)(?::[0-9]{1,5})?$/.test(host)) {res.writeHead(403).end();return;}
    const url=new URL(req.url,"http://"+host);
    if(url.host!==host || url.protocol!=="http:") {res.writeHead(403).end();return;}
    const headers=new Headers({"oai-authenticated-user-id":identity});
    for(const name of ["origin","content-type","mcp-protocol-version"])if(req.headers[name])headers.set(name,req.headers[name]);
    const parts=[];
    let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>8000000){res.writeHead(413).end();return;}parts.push(chunk);}
    const request=new Request(url,{method:req.method,headers,body:parts.length?Buffer.concat(parts):undefined});
    const response=await worker.fetch(request,{BUCKET:bucket});
    res.writeHead(response.status,Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500).end("Request failed");}
});
server.listen(port,"127.0.0.1",()=>console.log("Paper Report (local): "+base));
