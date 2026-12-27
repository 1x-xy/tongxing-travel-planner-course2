/* 不确定性推理：证据可信度加权、天气风险概率、预算浮动区间与模糊约束置信度
   - 对应课程知识单元「不确定性推理」：概率、可信度分级与加权、区间估计。
   - 证据分级：官方公告(1.0) > 高德 Web 服务(0.9) > 离线样本(0.6) > 用户填写(0.5) > 模型生成(0.2，不可作事实)。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_UNC = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

  var WEIGHTS = {
    official: 1.0, amap_web: 0.9, offline_sample: 0.6,
    user_input: 0.5, llm_generated: 0.2, none: 0.3
  };
  var OUTDOOR_NAME = /(公园|山|湖|江|海边|广场|古镇|老街|步行街|基地|动物园|植物园|观景|露营|骑行|沙滩|瀑布|栈道)/;
  var OUTDOOR_TYPES = { '自然': 1, '夜景': 1, '拍照': 1, '休闲': 1, '亲子': 1 };

  function credibility(source) {
    return WEIGHTS[source] != null ? WEIGHTS[source] : WEIGHTS.offline_sample;
  }

  function weatherRisk(stops, forecast) {
    forecast = forecast || {};
    var list = stops || [];
    var p = Number(forecast.rainProbability);
    if (!isFinite(p) || p < 0 || p > 1) p = 0;
    var outdoor = list.filter(function (s) {
      return OUTDOOR_TYPES[s.type] || OUTDOOR_NAME.test(s.name || '');
    });
    var ratio = list.length ? outdoor.length / list.length : 0;
    var score = Math.round(p * ratio * 100) / 100;
    var level = score >= 0.4 ? '高' : (score >= 0.2 ? '中' : '低');
    return {
      rainProbability: p,
      outdoorCount: outdoor.length,
      totalCount: list.length,
      outdoorRatio: Math.round(ratio * 100) / 100,
      riskScore: score,
      level: level,
      advice: level === '高'
        ? '降雨与户外占比均高，建议触发动态重规划，替换为室内场馆'
        : (level === '中' ? '建议把户外站点调整到雨势较小时段，并备室内替代' : '当前天气风险可控')
    };
  }

  // 证据可信度加权评分（评分与可信度加权平均），并给出置信区间半宽
  function weightedRating(stops) {
    var wSum = 0, vSum = 0, n = 0;
    (stops || []).forEach(function (s) {
      var r = Number(s.rating);
      if (!isFinite(r) || r <= 0) return;
      var src = (s.provenance && s.provenance.poi && s.provenance.poi.source) ||
        (s.source === 'amap' ? 'amap_web' : 'offline_sample');
      var w = credibility(src);
      wSum += w; vSum += r * w; n++;
    });
    if (!wSum) return { mean: 0, confidence: 0, halfWidth: 0, evidenceCount: 0 };
    var mean = Math.round(vSum / wSum * 100) / 100;
    var conf = Math.round(wSum / Math.max(1, n) * 100) / 100;
    // 证据越少、平均可信度越低，区间半宽越大
    var halfWidth = Math.round((0.15 + (1 - conf) * 0.35 + 1 / Math.max(1, n)) * 100) / 100;
    return {
      mean: mean, confidence: conf, halfWidth: halfWidth,
      interval: [Math.round((mean - halfWidth) * 100) / 100, Math.round(Math.min(5, mean + halfWidth) * 100) / 100],
      evidenceCount: n
    };
  }

  // 预算浮动区间：票价/营业时间未核实时采用保守浮动（下限 -12%，上限 +20%）
  function budgetInterval(cost, opts) {
    opts = opts || {};
    var base = Number(opts.perPerson != null ? opts.perPerson : (cost && cost.perPerson));
    if (!isFinite(base) || base <= 0) return { ok: false, reason: '缺少有效人均预算' };
    var lowRate = opts.lowRate != null ? opts.lowRate : 0.12;
    var highRate = opts.highRate != null ? opts.highRate : 0.20;
    var low = Math.round(base * (1 - lowRate));
    var high = Math.round(base * (1 + highRate));
    return {
      ok: true,
      estimate: Math.round(base),
      low: low, high: high,
      band: low + ' ~ ' + high + ' 元/人',
      reason: '票价、住宿与餐饮含未核实估算项，按 -' + Math.round(lowRate * 100) + '% / +' +
        Math.round(highRate * 100) + '% 给出保守区间'
    };
  }

  function fuzzyRisk(preferenceMeta) {
    var cl = (preferenceMeta && preferenceMeta.clarifications) || [];
    return {
      count: cl.length,
      confidence: Number(preferenceMeta && preferenceMeta.overallConfidence) || 0,
      items: cl,
      level: cl.length >= 3 ? '高' : (cl.length ? '中' : '低'),
      advice: cl.length ? '存在待确认的模糊或冲突约束，生成后请复核关键字段' : '约束明确，无待消歧项'
    };
  }

  function evaluatePlan(plan, ctx) {
    ctx = ctx || {};
    if (!plan) return { ok: false, error: '缺少方案' };
    var budget = budgetInterval(plan.cost, ctx.budgetOpts);
    var rating = weightedRating(plan.stops);
    var days = plan.days || [];
    var dayRisks = days.map(function (d, i) {
      return Object.assign({ day: d.day || (i + 1) }, weatherRisk(d.stops || [], ctx.forecast || {}));
    });
    var maxRisk = dayRisks.reduce(function (a, r) { return Math.max(a, r.riskScore); }, 0);
    var sum = (plan.provenanceSummary && plan.provenanceSummary.total) || (plan.stops || []).length;
    var verified = (plan.provenanceSummary && plan.provenanceSummary.verifiedCount) || 0;
    return {
      ok: true,
      budget: budget,
      evidenceRating: rating,
      provenanceRate: sum ? Math.round(verified / sum * 100) / 100 : 0,
      dayRisks: dayRisks,
      maxWeatherRisk: maxRisk,
      weatherLevel: maxRisk >= 0.4 ? '高' : (maxRisk >= 0.2 ? '中' : '低'),
      fuzzy: fuzzyRisk(plan.preferenceMeta || (plan.stops && plan.stops[0] && plan.stops[0].preferenceMeta) || ctx.preferenceMeta),
      disclaimer: '概率与区间为不确定性估计，不构成实时票价或天气承诺'
    };
  }

  return {
    WEIGHTS: WEIGHTS, credibility: credibility, weatherRisk: weatherRisk,
    weightedRating: weightedRating, budgetInterval: budgetInterval,
    fuzzyRisk: fuzzyRisk, evaluatePlan: evaluatePlan
  };
});
