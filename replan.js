/* 动态重规划与并列方案对比（选题二：旅游规划智能体）
   - 触发条件：天气突变（降雨概率）、景点闭馆、预算超支。
   - 输出：冲突清单、重规划约束（剔除/降级站点、预算上限）、原方案与新方案的结构化对比与调整理由。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_REPLAN = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

  var OUTDOOR_TYPES = { '自然': 1, '夜景': 1, '拍照': 1, '休闲': 1, '亲子': 1 };
  var OUTDOOR_NAME = /(公园|山|湖|江|海边|广场|古镇|老街|步行街|基地|动物园|植物园|观景|露营|骑行|沙滩|瀑布|栈道)/;

  function isOutdoor(spot) {
    return !!(spot && (OUTDOOR_TYPES[spot.type] || OUTDOOR_NAME.test(spot.name || '')));
  }

  function stopNames(plan) {
    return (plan && plan.stops || []).map(function (s) { return s.name; });
  }

  function dayIndexOf(plan, name) {
    var days = (plan && plan.days) || [];
    for (var i = 0; i < days.length; i++) {
      if ((days[i].stops || []).some(function (s) { return s.name === name; })) return days[i].day || (i + 1);
    }
    return -1;
  }

  function totalCost(plan) {
    var c = (plan && plan.cost) || {};
    return {
      total: Number(c.total) || 0,
      perPerson: Number(c.perPerson) || 0,
      people: Number(c.people) || 1
    };
  }

  // 检测突发事件与当前方案的冲突
  function detectDisruptions(plan, events) {
    if (!plan || !Array.isArray(plan.stops) || !Array.isArray(events)) {
      return { ok: false, error: '缺少方案或事件列表' };
    }
    var conflicts = [], removed = [], budgetCap = null, avoidOutdoor = false;
    var byName = {};
    plan.stops.forEach(function (s) { byName[s.name] = s; });

    events.forEach(function (ev) {
      ev = ev || {};
      if (ev.type === 'weather') {
        var p = Number(ev.rainProbability);
        if (!isFinite(p) || p < 0 || p > 1) {
          conflicts.push({ type: 'weather', severity: 0, reason: '降雨概率缺失或非法（需 0–1），已忽略该事件' });
          return;
        }
        if (p < 0.5) return;
        avoidOutdoor = true;
        var targets = ev.target && byName[ev.target] ? [ev.target]
          : plan.stops.filter(isOutdoor).map(function (s) { return s.name; });
        targets.forEach(function (name) {
          var s = byName[name];
          if (!s) return;
          var severe = p >= 0.8;
          conflicts.push({
            type: 'weather', target: name, rainProbability: p,
            severity: severe ? 'high' : 'medium',
            reason: '降雨概率 ' + Math.round(p * 100) + '%，' + (s.type || '户外') + '类站点「' + name +
              '」体验受影响，建议' + (severe ? '剔除并替换为室内点' : '调整到雨势较小时段或室内备选')
          });
          if (severe) removed.push(name);
        });
      } else if (ev.type === 'closure') {
        var t = ev.target || '';
        if (!byName[t]) {
          conflicts.push({ type: 'closure', target: t, severity: 0, reason: '「' + t + '」不在当前方案中，无需重规划' });
          return;
        }
        removed.push(t);
        conflicts.push({
          type: 'closure', target: t, severity: 'high',
          reason: '「' + t + '」临时闭馆/关闭（' + (ev.note || '突发公告') + '），必须从行程移除并补位'
        });
      } else if (ev.type === 'budget') {
        var cap = Number(ev.cap);
        if (!isFinite(cap) || cap <= 0) {
          conflicts.push({ type: 'budget', severity: 0, reason: '预算上限非法，已忽略' });
          return;
        }
        var cost = totalCost(plan);
        var over = ev.basis === 'total' ? cost.total - cap : cost.perPerson - cap;
        if (over <= 0) {
          conflicts.push({ type: 'budget', severity: 0, reason: '当前' + (ev.basis === 'total' ? '总' : '人均') +
            '花费未超过新上限 ' + cap + ' 元，无需重规划' });
          return;
        }
        budgetCap = cap;
        conflicts.push({
          type: 'budget', basis: ev.basis || 'perPerson', cap: cap, over: Math.round(over),
          severity: over / Math.max(1, cap) > 0.2 ? 'high' : 'medium',
          reason: '预算下调至 ' + (ev.basis === 'total' ? '总额 ' : '人均 ') + cap + ' 元，当前超出约 ' +
            Math.round(over) + ' 元，需压缩高价门票/跨城交通或替换站点'
        });
      }
    });

    var actionable = conflicts.filter(function (c) { return c.severity !== 0; });
    return {
      ok: actionable.length > 0,
      conflicts: conflicts,
      actionableCount: actionable.length,
      removeNames: removed.filter(function (x, i, a) { return a.indexOf(x) === i; }),
      avoidOutdoor: avoidOutdoor,
      budgetCap: budgetCap
    };
  }

  // 把冲突转成 AI 重规划简报补丁与方案元信息
  function buildReplanConstraints(basePlan, detection, opts) {
    opts = opts || {};
    var reasons = (detection.conflicts || []).filter(function (c) { return c.severity !== 0; })
      .map(function (c) { return c.reason; });
    var notice = '这是一次动态重规划（V' + ((basePlan && basePlan.version) || 1) + ' 的修订版）。' +
      '请保留原方案中未受影响的必去点，严格避开以下突发约束：' +
      reasons.join('；') + '。' +
      (detection.avoidOutdoor ? '降雨影响期间优先室内/场馆站点。' : '') +
      (detection.budgetCap != null ? '新预算上限：人均 ' + detection.budgetCap + ' 元。' : '') +
      '在 overview 与 dayReason 中说明相对原方案做了哪些调整及理由。';
    return {
      ok: true,
      removeNames: detection.removeNames || [],
      briefPatch: { disruptionNotice: notice, replanReasons: reasons, avoidOutdoor: !!detection.avoidOutdoor },
      replanMeta: {
        baseVersion: (basePlan && basePlan.version) || 1,
        triggeredAt: Date.now(),
        reasons: reasons,
        conflicts: detection.conflicts || [],
        removeNames: detection.removeNames || []
      }
    };
  }

  // 原方案 vs 新方案的并列对比
  function comparePlans(original, revised) {
    if (!original || !revised) return { ok: false, error: '需要原方案与新方案才能对比' };
    var oldNames = stopNames(original), newNames = stopNames(revised);
    var added = newNames.filter(function (n) { return oldNames.indexOf(n) < 0; });
    var removed = oldNames.filter(function (n) { return newNames.indexOf(n) < 0; });
    var moved = newNames.filter(function (n) {
      return oldNames.indexOf(n) >= 0 && dayIndexOf(original, n) !== dayIndexOf(revised, n);
    }).map(function (n) {
      return { name: n, fromDay: dayIndexOf(original, n), toDay: dayIndexOf(revised, n) };
    });
    var oc = totalCost(original), nc = totalCost(revised);
    var reasons = (revised.replanMeta && revised.replanMeta.reasons) || [];
    return {
      ok: true,
      baseVersion: original.version, newVersion: revised.version,
      old: {
        version: original.version, days: (original.days || []).length, stops: oldNames,
        perPerson: oc.perPerson, total: oc.total, reason: original.dayReason || ''
      },
      next: {
        version: revised.version, days: (revised.days || []).length, stops: newNames,
        perPerson: nc.perPerson, total: nc.total, reason: revised.dayReason || ''
      },
      added: added, removed: removed, moved: moved,
      costDeltaPerPerson: Math.round(nc.perPerson - oc.perPerson),
      costDeltaTotal: Math.round(nc.total - oc.total),
      dayDelta: (revised.days || []).length - (original.days || []).length,
      reasons: reasons,
      verdict: '相对 V' + original.version + '：移除 ' + removed.length + ' 站、新增 ' + added.length +
        ' 站、调整日期 ' + moved.length + ' 站，人均费用变化 ' + (nc.perPerson - oc.perPerson >= 0 ? '+' : '') +
        Math.round(nc.perPerson - oc.perPerson) + ' 元。'
    };
  }

  return { isOutdoor: isOutdoor, detectDisruptions: detectDisruptions, buildReplanConstraints: buildReplanConstraints, comparePlans: comparePlans };
});
