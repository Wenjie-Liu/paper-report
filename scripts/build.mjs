import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = path => readFile(resolve(root, path), "utf8");
const [source, view, profiles, task, icon] = await Promise.all([
  "worker/index.js", "worker/ui.html", "worker/profile.js", "docs/daily-task.md", "worker/icon.svg"
].map(read));
const core = profiles.replace(/^export /gm,"");
if (/<\/script/i.test(core)) throw Error("Unsafe profile script");
const ui = view.replace("/* PROFILE_CODE */", () => core)
  .replace("/* TASK_TEXT */ null", () => JSON.stringify(task.trim()).replaceAll("<","\\u003c"));
const bundle = source.replace(/^import .* from "\.\/profile.js";/m, () => core)
  .replace("/* EMBED_UI */ null", () => JSON.stringify(ui))
  .replace("/* EMBED_ICON */ null", () => JSON.stringify(icon));
if (bundle.includes("/* EMBED_") || !bundle.includes("function matchPaper(")) throw Error("Incomplete build");
const out = resolve(root, "dist");
await mkdir(resolve(out,"server"), {recursive:true});
await writeFile(resolve(out,"server/index.js"), bundle);
const hosting = await read(".openai/hosting.json").catch(error=>{
  if(error.code !== "ENOENT") throw error;
  return null;
});
if (hosting!==null) {
  const config = JSON.parse(hosting);
  if(!config.project_id || config.project_id.includes("YOUR_NEW") || config.r2!=="BUCKET" ||
    !config.capabilities?.includes("mcp")) throw Error("Check Site ID, BUCKET and mcp");
  await mkdir(resolve(out,".openai"),{recursive:true});
  await writeFile(resolve(out,".openai/hosting.json"),hosting);
} else await rm(resolve(out,".openai/hosting.json"),{force:true});
console.log("Built dist/server/index.js" + (hosting ? " with hosting config" : " for local use"));
