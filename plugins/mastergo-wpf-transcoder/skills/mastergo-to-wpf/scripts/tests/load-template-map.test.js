#!/usr/bin/env node
"use strict";

// 映射表拆分回归：路线映射表声明 extends 指向所选库的组件表、structureRules 指向结构规则表；
// 加载器合并后必须是完整映射表；族内目标专属子键由 familyOverlays 贴回。
// 拆分后单看任一个文件都不再是完整映射表，禁止任何脚本/用例绕过加载器直接解析路线文件。

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { loadTemplateMap } = require(path.join(__dirname, "..", "lib", "load-template-map.js"));

const SKILL = path.join(__dirname, "..", "..");
const ROUTE = path.join(SKILL, "references", "adapters", "mtslg-iocontrol", "mtslg-iocontrol-map.json");
const SHARED = path.join(SKILL, "references", "libraries", "laser", "components.json");
const RULES = path.join(SKILL, "references", "rules", "structure.json");

const route = JSON.parse(fs.readFileSync(ROUTE, "utf8"));
const shared = JSON.parse(fs.readFileSync(SHARED, "utf8"));
const rules = JSON.parse(fs.readFileSync(RULES, "utf8"));
const merged = loadTemplateMap(ROUTE);

// 1) 声明与指向
assert.ok(route.extends, "路线映射表必须声明 extends");
assert.ok(route.structureRules, "路线映射表必须声明 structureRules");
assert.strictEqual(
  path.resolve(path.dirname(ROUTE), route.extends),
  path.resolve(SHARED),
  "extends 必须指向 references/libraries/laser/components.json"
);
assert.strictEqual(
  path.resolve(path.dirname(ROUTE), route.structureRules),
  path.resolve(RULES),
  "structureRules 必须指向 references/rules/structure.json"
);

// 2) 合并结果：规则表、库表与路线表的顶层键都在，且不含指令键
const directiveKeys = new Set(["extends", "familyOverlays", "library", "structureRules"]);
for (const key of [...Object.keys(rules), ...Object.keys(shared), ...Object.keys(route)]) {
  if (directiveKeys.has(key)) continue;
  assert.ok(key in merged, "合并后的映射表缺顶层键: " + key);
}
assert.strictEqual(merged.extends, undefined, "合并结果不得残留 extends");
assert.strictEqual(merged.library, undefined, "合并结果不得残留 library");
assert.strictEqual(merged.structureRules, undefined, "合并结果不得残留 structureRules");
assert.strictEqual(merged.familyOverlays, undefined, "合并结果不得残留 familyOverlays");

// 3) 组件族（库表）、结构规则（规则表）与写入规则（路线表）都必须齐
for (const family of [
  "componentTemplates", "rightSidebarTemplates", "rightSidebarComponentTemplates",
  "inputTemplates", "selectBoxTemplates", "selectionTemplates", "infoGroupTemplates",
  "cameraTemplates", "mainMenuTemplates",
]) {
  assert.ok(merged[family] && merged[family].variants, "合并后的映射表缺组件族: " + family);
  assert.ok(merged[family].emit && merged[family].emit.kind, "组件族必须声明 emit.kind: " + family);
}
assert.ok(merged.tableTemplates && merged.tableTemplates.variants, "合并后的映射表缺表格族");
assert.ok(merged.tableTemplates.emit && merged.tableTemplates.emit.kind === "table", "表格族必须声明 emit.kind=table");
assert.ok(merged.controlTypes, "合并后的映射表缺 IOContorl 写入规则 controlTypes");
assert.ok(merged.layoutRules && merged.layoutRules.bottomBar, "合并后的映射表缺 layoutRules.bottomBar");
assert.ok(merged.buttonFamily && merged.textBlockAlign, "合并后的映射表缺 buttonFamily / textBlockAlign");

// 4) 族内目标专属子键必须由 familyOverlays 贴回
assert.ok(merged.tableTemplates.columnTemplate, "tableTemplates.columnTemplate 必须贴回");
assert.ok(merged.infoGroupTemplates.styleInsets, "infoGroupTemplates.styleInsets 必须贴回");
assert.ok(!("columnTemplate" in rules.tableTemplates), "列定义几何属目标写入，不得留在结构规则表");
assert.ok(!("styleInsets" in shared.infoGroupTemplates), "内容区 inset 属目标写入，不得留在库组件表");

// 5) 无 extends 的映射表按原样返回
const plain = loadTemplateMap(SHARED);
assert.ok(plain.componentTemplates, "无 extends 的映射表必须原样返回");
assert.strictEqual(plain.extends, undefined);

// 6) 空库：familyOverlays 不得拼出半成品族；结构规则仍然合并
const previousLibrary = process.env.MASTERGO_LIBRARY;
process.env.MASTERGO_LIBRARY = "dicing";
const dicingMap = loadTemplateMap(ROUTE);
if (previousLibrary === undefined) delete process.env.MASTERGO_LIBRARY;
else process.env.MASTERGO_LIBRARY = previousLibrary;
assert.ok(!dicingMap.cameraTemplates, "空库不得被 familyOverlays 拼出 cameraTemplates 半成品族");
assert.ok(!dicingMap.infoGroupTemplates, "空库不得被 familyOverlays 拼出 infoGroupTemplates 半成品族");
assert.ok(dicingMap.tableTemplates && dicingMap.layoutRules, "结构规则仍要合并进空库");

// 7) 库级 rules-overlay 只写差异：深合并后同族的其它子键必须保留
const savedLibraryEnv = process.env.MASTERGO_LIBRARY;
delete process.env.MASTERGO_LIBRARY;
const overlayRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mg-overlay-"));
const overlayLib = path.join(overlayRoot, "libraries", "demo");
fs.mkdirSync(overlayLib, { recursive: true });
fs.writeFileSync(path.join(overlayRoot, "rules.json"), JSON.stringify({
  tableTemplates: { match: { structural: {} }, variants: { Table: {} }, emit: { kind: "table", slot: "table" }, columnControlTypePolicy: { decision: "old" } }
}));
fs.writeFileSync(path.join(overlayLib, "components.json"), JSON.stringify({
  componentTemplates: { match: { property: "x" }, variants: { A: {} }, emit: { kind: "buttonGroup" } }
}));
fs.writeFileSync(path.join(overlayLib, "rules-overlay.json"), JSON.stringify({
  tableTemplates: { columnControlTypePolicy: { decision: "new" } }
}));
const overlayRoute = path.join(overlayLib, "..", "route.json");
fs.writeFileSync(overlayRoute, JSON.stringify({
  extends: "./demo/components.json",
  structureRules: "../rules.json"
}));
const overlayMerged = loadTemplateMap(overlayRoute);
assert.strictEqual(overlayMerged.tableTemplates.columnControlTypePolicy.decision, "new", "overlay 的子键必须覆盖");
assert.ok(overlayMerged.tableTemplates.match && overlayMerged.tableTemplates.variants && overlayMerged.tableTemplates.emit,
  "只写差异时，同族的 match / variants / emit 必须保留（深合并）");
fs.rmSync(overlayRoot, { recursive: true, force: true });
if (savedLibraryEnv !== undefined) process.env.MASTERGO_LIBRARY = savedLibraryEnv;

console.log("PASS 映射表拆分（结构规则 + 库组件表 + 路线写入规则 + 加载器）回归测试");
