# Paper Report

[中文说明](README.md) · [Daily task template](docs/daily-task.md) · [API reference in Chinese](docs/api.md)

**A personal research digest and searchable paper archive for ChatGPT and the web.** Choose any field, combine topics, or start with one research question. Store source links, version dates, reading status and concise explanations in a separate archive for each signed-in reader.

## Try it locally

Node.js 22+ is the only requirement. No third-party dependencies are required.

```sh
npm test
node scripts/example.mjs
npm start
```

Visit [http://127.0.0.1:8787](http://127.0.0.1:8787). The optional example adds two fictional papers to the local store if the example date is empty. Local mode binds to loopback with a single development identity. Keep it off the public internet.

## Make it yours

1. Open **研究设置** (research settings). Add topics, aliases, exclusions, preferred venues and a question you want to investigate. Combine any of six presets or enter your own text.
2. Choose your output language, time zone, paper limit, lookback window and publication requirement. The interface is in Simplified Chinese. Digest text can use your preferred language.
3. Open **日报任务** (daily task) to copy the instructions into a web-enabled assistant with access to this plugin. Run it once before scheduling. Each run reads the latest profile.
4. Switch between **全部论文** (all papers) and **我的方向** (my topics). Search spans the archive and prioritizes title matches. Filters never delete records.

Paper Report stores and displays reports. The connected assistant performs literature search and reading. Scheduling requires a host that supports recurring tasks with the relevant tools. The code does not start a crawler or create a schedule on its own.

## Deploy as a ChatGPT plugin

In a ChatGPT environment with Sites and MCP support, start a new private Worker ESM project using this source. Keep the newly assigned project ID in `.openai/hosting.json` and follow the [example manifest](.openai/hosting.example.json) to bind R2 as `BUCKET` and enable `mcp`. Run `npm test`, deploy via Sites, and connect the plugin provisioned for that Site. Then try the following instruction in ChatGPT.

> Open Paper Report. Set my topics to robotics and computer vision, prioritize RSS and CVPR, exclude surveys and write reports in English. Read my saved preferences back to me.

The hosted app uses a verified Site identity for every record. A standalone deployment needs a trusted authentication gateway that strips incoming identity headers, sets verified IDs and prevents direct access to the origin. GitHub Pages alone cannot run the Worker. Keep credentials, local data and real hosting manifests outside Git.

## Contributing

Run `npm test` and include a reproducible example using fictional data. Suggestions for new fields, internationalization, filtering, accessibility or host integrations are welcome. Only store or redistribute abstracts and other material when permitted. Verify claims against the linked papers.
