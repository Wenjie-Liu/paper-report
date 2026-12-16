// Explicitly invoked, local-only fictional example for the reader and search. Never changes an existing issue.
import "./build.mjs";
import {bucket,identity} from "./local-store.mjs";
const {default:worker}=await import("../dist/server/index.js");
const local=(path,args)=>worker.fetch(new Request("http://localhost"+path,{
  method:args?"POST":"GET",
  headers:{"content-type":"application/json","oai-authenticated-user-id":identity},
  body:args?JSON.stringify(args):undefined
}),{BUCKET:bucket});
const day="2025-01-07";
const prev=await local("/api/issues?date="+day);
if(!prev.ok)throw Error("Unable to load the local store");
if((await prev.json()).issues.length){
  console.log("Example date already contains an issue. Nothing was changed.");
}else{
  const issue={date:day,note:"本地演示。以下均为虚构条目。",papers:[
    {date:"2025-01-07",venue:"演示 · 机器人学习",title:"[Demo] Learning to grasp objects from a handful of examples",
      reading:"虚构示例",url:"https://example.org/robotics",abstractEn:"This fictional example illustrates how a researcher might compare imitation learning with a baseline on a small set of grasp demonstrations.",abstractUrl:"https://example.org/robotics",
      summary:"这条虚构示例展示如何用少量抓取演示比较模仿学习与基线方法。"},
    {date:"2025-01-06",venue:"演示 · 数值优化",title:"[Demo] A proximal method with adaptive step sizes",
      reading:"虚构示例",url:"https://example.org/optimization",summary:"这条虚构示例展示如何用自适应步长处理非光滑目标。"}
  ]};
  const r=await local("/api/issues",{issue,expectedRevision:null});
  if(!r.ok)throw Error("Could not add the local example.");
  console.log("Added two fictional examples to the local reader. Refresh the page.");
}
