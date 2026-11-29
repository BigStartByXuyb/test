#!/usr/bin/env node
"use strict";

// 映射表加载器（唯一实现）：把「结构规则 + 库组件表 + 路线写入规则」合成一份，
// 合成结果的形状与拆分前的单文件映射表完全一致 —— 生成器/校验器不需要知道拆成了几个文件。
//
//   references/rules/structure.json                     结构规则：与库无关，按 DSL 形状判定（表格签名、布局等）
//   references/libraries/<库>/rules-overlay.json        可选：该库对结构规则的参数覆盖（只写差异）
//   references/libraries/<库>/components.json           库组件表：设计稿组件 → ControlType + 槽位 + emit.kind
//   references/adapters/<路线>/<路线>-map.json            路线写入规则：extends 指向所选库，structureRules 指向规则表
//
// 合并语义：结构规则在前，库级覆盖其次，库组件表再次，路线表最后（后者覆盖前者的同名键）；
// `familyOverlays` 把路线专属的族内子键贴回对应族；`extends` / `library` / `structureRules` /
// `familyOverlays` 本身不出现在结果里。

const fs = require("fs");
const path = require("path");

function readJsonFile(filePath, label) {
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) throw new Error(label + "不存在: " + abs);
  try {
    return JSON.parse(fs.readFileSync(abs, "utf8"));
  } catch (error) {
    throw new Error(label + "不是合法 JSON: " + abs + " - " + error.message);
  }
}

// 所选库：MASTERGO_LIBRARY 覆盖映射表里登记的那一个（同目录结构 libraries/<库>/components.json）。
// 一次运行只加载一个库，两个库的同名族不会相遇。
function libraryPathFor(defaultPath) {
  const id = String(process.env.MASTERGO_LIBRARY || "").trim();
  if (!id || !defaultPath) return defaultPath;
  return path.join(path.dirname(defaultPath), "..", id, path.basename(defaultPath));
}

function loadTemplateMap(filePath) {
  if (!filePath) throw new Error("loadTemplateMap: 缺少映射表路径");
  const abs = path.resolve(filePath);
  const route = readJsonFile(abs, "映射表");
  if (!route.extends) return route;

  const libraryPath = libraryPathFor(path.resolve(path.dirname(abs), route.extends));
  const library = readJsonFile(libraryPath, "库组件表（extends 指向）");

  const merged = {};
  if (route.structureRules) {
    Object.assign(merged, readJsonFile(path.resolve(path.dirname(abs), route.structureRules), "结构规则表"));
  }
  const rulesOverlayPath = path.join(path.dirname(libraryPath), "rules-overlay.json");
  if (fs.existsSync(rulesOverlayPath)) {
    Object.assign(merged, readJsonFile(rulesOverlayPath, "库级规则覆盖"));
  }
  Object.assign(merged, library, route);
  delete merged.extends;
  delete merged.library;
  delete merged.structureRules;

  const overlays = merged.familyOverlays || {};
  delete merged.familyOverlays;
  for (const [family, overlay] of Object.entries(overlays)) {
    // 库没有登记这一族时跳过覆盖：否则会拼出「只有覆盖键、没有 variants」的半成品族。
    if (!merged[family]) continue;
    merged[family] = { ...merged[family], ...overlay };
  }
  return merged;
}

module.exports = { loadTemplateMap };
