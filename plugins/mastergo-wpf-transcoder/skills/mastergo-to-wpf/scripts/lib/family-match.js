"use strict";

// 组件族匹配的唯一实现：设计稿实例 → 模板族/变体。
//
// 两个调用方共用这一份判据：
//   adapters/mtslg-iocontrol/gen-mtslg-mapping-from-dsl.js  生成映射（正式命中 + 冲突台账）
//   core/detect-library.js                                  自动选库（按命中数给每个库打分）
// 各写一份的话，换库后会出现「识别按一套、映射按另一套」。
//
// 匹配的两条路径（口径与拆分前完全一致）：
//   1) 组件集名：实例自身的名字，或变体内部实例子节点的名字（聚合集合的变体用）；
//   2) 公开属性：族登记了 match.property 时，按实例 componentInfo.properties 里同名的值命中变体。

const path = require("path");
const { normalizeToken: normalize } = require(path.join(__dirname, "script-helpers.js"));

// 变体内部实例的组件名（= 独立组件集/组件的名称，用于右栏等族的交叉核对）。
function innerComponentName(n) {
  const child = (n && Array.isArray(n.children) ? n.children : []).find(c => c && c.type === "INSTANCE");
  return child ? String(child.name || "") : "";
}

/*
 * 按一份（已合并的）模板表建匹配器。返回的 conflicts 由匹配过程累积：
 * 「内部组件名与公开属性值指向不同模板」的实例逐条记下，映射产物照旧输出这份台账。
 */
function createFamilyMatcher(templateMap) {
  // componentSet 索引：变体登记了 componentSet 时，允许按内部组件名直接命中。
  const componentSetIndex = new Map();
  for (const [family, spec] of Object.entries(templateMap)) {
    if (!family.endsWith("Templates") || !spec?.variants) continue;
    for (const [variant, entry] of Object.entries(spec.variants)) {
      const componentSet = entry && entry.componentSet;
      if (typeof componentSet !== "string" || !componentSet) continue;
      if (!componentSetIndex.has(componentSet)) componentSetIndex.set(componentSet, []);
      componentSetIndex.get(componentSet).push({ family, variant, spec: entry });
    }
  }
  const conflicts = [];

  function propertyMatches(n) {
    const props = n.componentInfo?.properties || {};
    const matches = [];
    for (const [family, spec] of Object.entries(templateMap)) {
      if (!family.endsWith("Templates") || !spec?.match?.property || !spec.variants) continue;
      const value = Object.keys(props).find(key => normalize(key) === normalize(spec.match.property));
      const variant = value ? props[value] : null;
      if (variant && spec.variants[variant]) matches.push({ family, variant, spec: spec.variants[variant], properties: props, matchKind: "property" });
    }
    return matches;
  }

  function formalMatches(n) {
    if (!n || !["INSTANCE", "COMPONENT"].includes(n.type)) return [];
    const props = n.componentInfo?.properties || {};
    let componentSet = "";
    let byComponent = [];
    // 组件名来源：先看变体内部实例（聚合集合的变体），再看实例自身（独立组件直接放置）。
    // 容器族（childPolicy=nested-page-templates）额外要求命中实例**自身名**等于组件集名：
    // 「先看内部实例名」是给聚合集合（如右栏）用的，页面根的第一个实例子节点恰好与外层容器同名时
    // 会把整页误判成容器，因此容器族不允许走内部实例名这条候选路径。
    const candidateNames = [
      { name: innerComponentName(n), fromInner: true },
      { name: typeof n.name === "string" ? n.name : "", fromInner: false }
    ].filter(candidate => candidate.name);
    for (const candidate of candidateNames) {
      const hits = componentSetIndex.get(candidate.name);
      if (!hits || !hits.length) continue;
      const usable = hits.filter(hit => {
        const variantSpec = templateMap[hit.family]?.variants?.[hit.variant];
        const familySpec = templateMap[hit.family];
        // 只认实例自身名的族（如下面的相机视口）：禁止用"内部实例子节点名"当候选，
        // 否则页面根的第一个实例子节点是相机时，整页会被误判成 Camera。
        if (candidate.fromInner &&
            (variantSpec?.childPolicy === "nested-page-templates" || familySpec?.innerCandidatePolicy === "never")) {
          return false;
        }
        return true;
      });
      if (!usable.length) continue;
      componentSet = candidate.name;
      byComponent = usable;
      break;
    }
    if (byComponent.length > 0) {
      // 同一组件名可能同时登记在“聚合变体族”和“独立组件族”：
      // 实例带该族的公开属性（如 按钮类型）时按聚合族，否则按独立组件族。
      const propertyFamilies = byComponent.filter(h => {
        const spec = templateMap[h.family];
        const matchProperty = spec && spec.match && spec.match.property;
        return matchProperty && Object.keys(props).some(key => normalize(key) === normalize(matchProperty));
      });
      const componentOnlyFamilies = byComponent.filter(h => templateMap[h.family]?.match?.componentSet === true);
      if (propertyFamilies.length > 0) byComponent = propertyFamilies;
      else if (componentOnlyFamilies.length > 0) byComponent = componentOnlyFamilies;
    }
    const byProperty = propertyMatches(n);
    if (byComponent.length > 0) {
      const chosen = byComponent[0];
      if (byProperty.length > 0 &&
          !byProperty.some(m => m.family === chosen.family && m.variant === chosen.variant)) {
        conflicts.push({
          ref: n.id,
          name: n.name || null,
          componentSet,
          propertyMatch: byProperty.map(m => `${m.family}#${m.variant}`).join(", "),
          componentSetMatch: byComponent.map(m => `${m.family}#${m.variant}`).join(", "),
          reason: "内部组件名与公开属性值指向不同模板，按内部组件名（componentSet）执行"
        });
      }
      return byComponent.map(m => ({
        family: m.family, variant: m.variant, spec: m.spec,
        properties: props, matchKind: "componentSet", componentSet
      }));
    }
    return byProperty;
  }

  return { propertyMatches, formalMatches, conflicts };
}

module.exports = { createFamilyMatcher, innerComponentName };
