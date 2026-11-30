#!/usr/bin/env node
"use strict";

// 族 ↔ 发射方式门禁。
//
// 生成器不再认识族名：它只按映射表里每个族的 `emit.kind` 分派发射行为。
// 所以两件事必须对上：
//   1) 映射表里每个"带 variants 的模板族"必须声明合法的 emit.kind；
//   2) 生成器声明的每种 kind 必须真的有发射分支，且至少被一个族使用（防死策略）。
// 生成器是 CLI 线性脚本（顶层即入口），require 会立刻因缺 --dsl 抛错，所以这里按源码解析 EMIT_KINDS。

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const { loadTemplateMap } = require(path.join(__dirname, "..", "lib", "load-template-map.js"));

const SCRIPTS = path.join(__dirname, "..");
const GENERATOR = path.join(SCRIPTS, "adapters", "mtslg-iocontrol", "gen-mtslg-mapping-from-dsl.js");
const MAP = path.join(SCRIPTS, "..", "references", "adapters", "mtslg-iocontrol", "mtslg-iocontrol-map.json");
// 兜底行为：没有 `emitKind ===` 条件，走生成器末尾的按钮组路径。
const FALLBACK_KIND = "buttonGroup";

const generatorSource = fs.readFileSync(GENERATOR, "utf8");
const templateMap = loadTemplateMap(MAP);

// 1) 读发射方式清单（生成器里的 `const EMIT_KINDS = [ ... ];`）。
const declared = generatorSource.match(/const EMIT_KINDS = \[([\s\S]*?)\];/);
assert.ok(declared, "生成器必须声明 EMIT_KINDS（发射方式清单）");
const kinds = [...declared[1].matchAll(/"([^"]+)"/g)].map((match) => match[1]);
assert.strictEqual(new Set(kinds).size, kinds.length, "EMIT_KINDS 不得有重复项: " + JSON.stringify(kinds));
assert.ok(kinds.includes(FALLBACK_KIND), "EMIT_KINDS 必须包含兜底行为 " + FALLBACK_KIND);

// 2) 映射表侧：带 variants 的模板族必须声明合法 emit.kind。
const families = Object.entries(templateMap)
  .filter(([family, spec]) => family.endsWith("Templates") && !family.startsWith("_") &&
    spec && typeof spec === "object" && spec.variants && typeof spec.variants === "object" &&
    Object.keys(spec.variants).length > 0);

const missingKind = families.filter(([, spec]) => !spec.emit || !spec.emit.kind).map(([family]) => family);
assert.deepStrictEqual(missingKind, [], "以下族没有声明 emit.kind: " + JSON.stringify(missingKind));

const unknownKind = families.filter(([, spec]) => !kinds.includes(spec.emit.kind))
  .map(([family, spec]) => family + "=" + spec.emit.kind);
assert.deepStrictEqual(unknownKind, [],
  "以下族的 emit.kind 不在生成器支持列表里: " + JSON.stringify(unknownKind) + "（可选：" + kinds.join("/") + "）");

// 3) 每种 kind 至少要有一个族在用（防死策略）。
const usedKinds = new Set(families.map(([, spec]) => spec.emit.kind));
const unusedKinds = kinds.filter((kind) => !usedKinds.has(kind));
assert.deepStrictEqual(unusedKinds, [], "生成器声明了但没有族使用的发射方式: " + JSON.stringify(unusedKinds));

// 4) 登记 ≠ 实现：除兜底行为外，每种 kind 都要在源码里有真实分派条件。
for (const kind of kinds) {
  if (kind === FALLBACK_KIND) continue;
  assert.ok(generatorSource.includes(`emitKind === "${kind}"`),
    "EMIT_KINDS 登记了 " + kind + "，但生成器源码里找不到它的分派条件（`emitKind === \"" + kind + "\"`）");
}

// 4b) 各发射方式依赖的 emit 参数必须齐（缺了会让发射静默退化）。
const REQUIRED_EMIT_PARAMS = {
  table: ["slot"],
  controlButton: ["slot"],
  controlInput: ["slot", "valueText"],
  controlChoice: ["slot"],
  container: ["slot"],
};
for (const [family, spec] of families) {
  for (const key of (REQUIRED_EMIT_PARAMS[spec.emit.kind] || [])) {
    assert.ok(spec.emit[key] !== undefined,
      "族 " + family + " 的 emit 缺必填参数 " + key + "（kind=" + spec.emit.kind + "）");
  }
}

// 5) emit 子字段必须有消费者：controlButton 的取值规则从 emit 读，生成器不得再硬编码。
for (const needle of ["emitConf.valueText", "emitConf.extraText", "emitConf.icon", "emitConf.slot"]) {
  assert.ok(generatorSource.includes(needle),
    "生成器的 controlButton 分支必须从 emit 读取 " + needle + "（表里的参数必须真的生效）");
}
assert.ok(!generatorSource.includes("^F\\d+$"),
  "生成器不得硬编码 F 键匹配式（应读 emit.extraText.match）");
assert.ok(!generatorSource.includes('inst.properties["显示F"]'),
  "生成器不得硬编码显示F（应读 emit.extraText.property）");

console.log("PASS 族 ↔ 发射方式门禁（映射表 " + families.length + " 族 ↔ " + kinds.length +
  " 种发射方式，全部登记且分支齐备）");
