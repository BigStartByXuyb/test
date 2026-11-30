#!/usr/bin/env node
"use strict";

// 自动选库：把设计稿快照里的组件实例逐个拿去对每个库的组件表，命中数最高的库就是这次设计稿用的库。
//
// 判据与映射生成器同一份（lib/family-match.js）；库表合并走 lib/load-template-map.js
// （候选库逐个设 MASTERGO_LIBRARY，读它自己的 type-map.json）。
//
// 只做「选」，不替人猜：
//   - 空库（没有 componentTemplates.variants 的占位库，例如还没登记的刀轮库）不参与候选；
//   - 设计稿里没有组件实例时：只有一个可用库就用它，多个库则失败；
//   - 没有任何库命中 → 失败（说明这份稿子的组件还没在任何库里登记过）；
//   - 最高分并列 → 失败（分不出高下时让人手动指定）。
// 失败原话即最后一行 stderr，run-all.ps1 原样带进错误摘要。
//
// CLI
//   node detect-library.js --dsl <dsl.snapshot.json> --libraries <references/libraries> --out <result.json>
//
// 输出写文件（UTF-8）：stdout 会经控制台代码页，中文名不适合走那里。
//   { "library": "laser", "name": "激光-团队组件库", "total": 26,
//     "scores": [{ "id": "laser", "name": "激光-团队组件库", "matched": 26 }, …] }

const fs = require("fs");
const path = require("path");
const { readJson } = require(path.join(__dirname, "..", "lib", "script-helpers.js"));
const { eachDslNode } = require(path.join(__dirname, "..", "lib", "constraints.js"));
const { loadTemplateMap } = require(path.join(__dirname, "..", "lib", "load-template-map.js"));
const { createFamilyMatcher } = require(path.join(__dirname, "..", "lib", "family-match.js"));

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) throw new Error("无法识别的参数: " + token);
    const key = token.slice(2);
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) throw new Error("--" + key + " 缺少取值");
    i += 1;
    args[key] = value;
  }
  for (const key of ["dsl", "libraries", "out"]) {
    if (!args[key]) throw new Error("缺少 --" + key);
  }
  return args;
}

// 候选库：有 library.json / components.json / type-map.json，且已登记组件族（与 run-all.ps1 的启动校验同一判据）。
function usableLibraries(librariesDir) {
  const found = [];
  for (const entry of fs.readdirSync(librariesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(librariesDir, entry.name);
    const componentsPath = path.join(dir, "components.json");
    const typeMapPath = path.join(dir, "type-map.json");
    if (!fs.existsSync(componentsPath) || !fs.existsSync(typeMapPath)) continue;
    const components = readJson(componentsPath, "库组件表");
    const variants = components && components.componentTemplates && components.componentTemplates.variants;
    if (!variants || Object.keys(variants).length === 0) continue;
    let name = entry.name;
    const metaPath = path.join(dir, "library.json");
    if (fs.existsSync(metaPath)) {
      const meta = readJson(metaPath, "库元数据");
      if (meta && meta.name) name = String(meta.name);
    }
    found.push({ id: entry.name, name, typeMapPath });
  }
  return found;
}

function scoreLibrary(candidate, instances) {
  // 选库入口就是加载器的 MASTERGO_LIBRARY（同目录结构 libraries/<库>/components.json）：按候选逐个设。
  process.env.MASTERGO_LIBRARY = candidate.id;
  const matcher = createFamilyMatcher(loadTemplateMap(candidate.typeMapPath));
  let matched = 0;
  for (const node of instances) {
    if (matcher.formalMatches(node).length > 0) matched += 1;
  }
  return { id: candidate.id, name: candidate.name, matched };
}

function choose(scores, total) {
  const sorted = scores.slice().sort(function (a, b) { return b.matched - a.matched; });
  const best = sorted[0];
  const second = sorted[1] || null;
  const detail = sorted.map(function (item) { return item.id + " " + item.matched + "/" + total; }).join("，");
  if (!best) throw new Error("没有可用的组件库：references/libraries 下没有已登记组件族的库");
  if (total === 0) {
    if (sorted.length === 1) return best;
    throw new Error("自动选库失败：设计稿里没有组件实例，无法判定用哪个库（候选：" + detail + "）；请手动指定组件库（-Library）。");
  }
  if (best.matched === 0) {
    throw new Error("自动选库失败：设计稿里的组件没有被任何已登记库命中（" + detail + "）；" +
      "若这是还没登记组件族的库的设计稿，先在 libraries/<库>/components.json 登记族，或手动指定组件库（-Library）。");
  }
  if (second && second.matched === best.matched) {
    throw new Error("自动选库失败：两个库命中数并列（" + detail + "）；请手动指定组件库（-Library）。");
  }
  return best;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const snapshot = readJson(args.dsl, "DSL snapshot");
  const root = snapshot && snapshot.dsl && Array.isArray(snapshot.dsl.nodes) ? snapshot.dsl.nodes[0] : null;
  if (!root) throw new Error("DSL 快照里没有 dsl.nodes[0]：" + args.dsl);
  // 候选与映射生成器同一口径：INSTANCE / COMPONENT 节点。
  const instances = [];
  eachDslNode(root, function (node) {
    if (node.type === "INSTANCE" || node.type === "COMPONENT") instances.push(node);
  });
  const scores = usableLibraries(args.libraries).map(function (candidate) {
    return scoreLibrary(candidate, instances);
  });
  const chosen = choose(scores, instances.length);
  const result = { library: chosen.id, name: chosen.name, total: instances.length, scores };
  fs.mkdirSync(path.dirname(path.resolve(args.out)), { recursive: true });
  fs.writeFileSync(args.out, JSON.stringify(result, null, 2) + "\n", "utf8");
  console.log("自动选库: " + chosen.id + "（命中 " + chosen.matched + "/" + instances.length + "）");
}

try {
  main();
}
catch (error) {
  console.error(error.message);
  process.exit(2);
}
