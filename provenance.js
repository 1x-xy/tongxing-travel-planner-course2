/* 数据来源核验与「未核实」标注（选题二：旅游规划智能体）
   - 每个 POI、票价、营业时间均附「来源 + 获取时间 + 核实状态」。
   - 严禁把大模型直接生成的价格或营业时间当作事实：llm_generated 一律判为未核实。
   - 无法获取或不确定的信息显式标注「未核实」，不得编造。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_PROV = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

  // 内置离线样本库归档日期（仓库首次提交 2026-12-07），可在调用时以 ctx.offlineFetchedAt 覆盖
  var OFFLINE_SNAPSHOT_AT = '2026-12-07';
  var UNVERIFIED = '未核实';

  var SOURCES = {
    offline_sample: {
      label: '内置离线样本库（公开地标参考坐标）',
      url: 'data.js',
      credibility: 0.6,
      verified: false
    },
    amap_web: {
      label: '高德地图 Web 服务',
      url: 'https://lbs.amap.com/api/webservice/summary',
      credibility: 0.9,
      verified: true
    },
    official: {
      label: '景区/场馆官方信息',
      url: '官方公告',
      credibility: 1.0,
      verified: true
    },
    user_input: {
      label: '用户填写',
      url: '本地表单',
      credibility: 0.5,
      verified: false
    },
    llm_generated: {
      label: '大模型生成（不可作为事实来源）',
      url: '—',
      credibility: 0.2,
      verified: false
    }
  };

  function nowDate() {
    return new Date().toISOString().slice(0, 10);
  }

  function sourceOf(key) {
    return SOURCES[key] || SOURCES.offline_sample;
  }

  function makeField(value, sourceKey, fetchedAt, verified, note) {
    var src = sourceOf(sourceKey);
    var ok = !!(verified && src.verified);
    return {
      value: value == null ? '' : value,
      source: sourceKey || 'offline_sample',
      sourceLabel: src.label,
      sourceUrl: src.url,
      credibility: src.credibility,
      fetchedAt: fetchedAt || UNVERIFIED,
      verified: ok,
      status: ok ? '已核实' : UNVERIFIED,
      note: note || ''
    };
  }

  // 给单个站点补齐 POI/票价/营业时间三条溯源记录（不修改原对象引用以外的数据）
  function annotateSpot(spot, ctx) {
    ctx = ctx || {};
    if (!spot || typeof spot !== 'object') return spot;
    var spotSource = spot.provenanceSource || (spot.source === 'amap' ? 'amap_web' : 'offline_sample');
    var fetchedAt = spot.fetchedAt || (spotSource === 'amap_web'
      ? (ctx.amapFetchedAt || nowDate())
      : (ctx.offlineFetchedAt || OFFLINE_SNAPSHOT_AT));
    if (spotSource === 'llm_generated') spotSource = 'offline_sample'; // 模型不可作为 POI 来源
    var src = sourceOf(spotSource);

    var poi = makeField(spot.name, spotSource, fetchedAt, src.verified,
      spot.custom ? '用户自定义地点，坐标按所选城市估算' : '');

    // 票价：内置样本的 ticket 是估算值，未经实时票务核验；高德/官方提供且显式核实才算已核实
    var ticketSource = spot.ticketSource || (spotSource === 'amap_web' ? 'amap_web' : 'offline_sample');
    if (!SOURCES[ticketSource] || ticketSource === 'llm_generated') ticketSource = 'offline_sample';
    var ticketFetchedAt = spot.ticketFetchedAt || fetchedAt;
    var ticketValue = spot.ticket == null ? null : spot.ticket;
    var ticketVerified = spot.ticketVerified === true && sourceOf(ticketSource).verified;
    var ticket = makeField(
      ticketValue == null ? UNVERIFIED : (ticketValue === 0 ? '免费（估算·未核实）' : '约 ¥' + ticketValue + '（估算·未核实）'),
      ticketSource, ticketVerified ? ticketFetchedAt : UNVERIFIED,
      ticketVerified,
      ticketVerified ? '' : '票价为离线估算或实时信息缺失，出发前以景区/票务平台为准'
    );

    // 营业时间：默认未提供，必须显式标注「未核实」，严禁模型臆造
    var hoursSource = spot.openingHoursSource || (spotSource === 'amap_web' ? 'amap_web' : 'none');
    if (!SOURCES[hoursSource] || hoursSource === 'llm_generated') hoursSource = 'none';
    var hoursValue = spot.openingHours || '';
    var hoursVerified = !!(hoursValue && spot.openingHoursVerified === true && sourceOf(hoursSource).verified);
    var hours = makeField(
      hoursVerified ? hoursValue : UNVERIFIED,
      hoursSource === 'none' ? 'offline_sample' : hoursSource,
      hoursVerified ? (spot.openingHoursFetchedAt || fetchedAt) : UNVERIFIED,
      hoursVerified,
      hoursVerified ? '' : '未提供可核查的营业时间，不采用模型生成结果'
    );

    var unverifiedFields = [];
    if (!ticket.verified) unverifiedFields.push('票价');
    if (!hours.verified) unverifiedFields.push('营业时间');
    spot.provenance = {
      poi: poi,
      ticket: ticket,
      openingHours: hours,
      verified: poi.verified,
      unverifiedFields: unverifiedFields,
      status: poi.verified ? 'POI 已核实' : 'POI 未核实',
      text: '来源：' + poi.sourceLabel + '｜获取时间：' + poi.fetchedAt +
        '｜' + poi.status + (unverifiedFields.length ? '｜' + unverifiedFields.join('、') + '未核实' : '')
    };
    return spot;
  }

  function collectSources(plan) {
    var map = {};
    (plan.stops || []).forEach(function (s) {
      var p = s.provenance && s.provenance.poi;
      if (!p) return;
      map[p.source] = (map[p.source] || 0) + 1;
    });
    return Object.keys(map).map(function (k) {
      return { source: k, label: sourceOf(k).label, count: map[k], credibility: sourceOf(k).credibility };
    });
  }

  function annotatePlan(plan, ctx) {
    if (!plan || !Array.isArray(plan.stops)) return plan;
    plan.stops.forEach(function (s) { annotateSpot(s, ctx); });
    (plan.days || []).forEach(function (d) {
      (d.stops || []).forEach(function (s) { annotateSpot(s, ctx); });
    });
    var verified = 0, unverified = 0;
    plan.stops.forEach(function (s) {
      if (s.provenance && s.provenance.verified) verified++; else unverified++;
    });
    var dates = plan.stops.map(function (s) {
      return s.provenance && s.provenance.poi && s.provenance.poi.fetchedAt;
    }).filter(function (d) { return d && d !== UNVERIFIED; }).sort();
    plan.provenanceSummary = {
      total: plan.stops.length,
      verifiedCount: verified,
      unverifiedCount: unverified,
      sources: collectSources(plan),
      fetchedAtRange: dates.length ? dates[0] + (dates[dates.length - 1] !== dates[0] ? ' ~ ' + dates[dates.length - 1] : '') : UNVERIFIED,
      disclaimer: 'POI、票价与营业时间均标注来源与获取时间；未标注据实显示「未核实」，实际营业与价格请以官方渠道为准。'
    };
    return plan;
  }

  function formatSpot(spot) {
    return (spot && spot.provenance && spot.provenance.text) || '来源：未提供｜获取时间：' + UNVERIFIED + '｜' + UNVERIFIED;
  }

  // 合规校验：用于测试与运行时自检，禁止模型生成的价格/营业时间混入
  function complianceCheck(plan) {
    var violations = [];
    if (!plan || !Array.isArray(plan.stops)) return { ok: false, violations: ['方案缺少 stops'] };
    plan.stops.forEach(function (s, i) {
      if (!s.provenance) { violations.push('第 ' + (i + 1) + ' 站「' + s.name + '」缺少溯源信息'); return; }
      var p = s.provenance;
      ['poi', 'ticket', 'openingHours'].forEach(function (k) {
        var f = p[k];
        if (!f) { violations.push('第 ' + (i + 1) + ' 站缺少 ' + k + ' 溯源'); return; }
        if (f.source === 'llm_generated') violations.push('第 ' + (i + 1) + ' 站 ' + k + ' 不得来自大模型生成');
        if (!f.verified && !String(f.status).includes('未核实')) violations.push('第 ' + (i + 1) + ' 站 ' + k + ' 未核实时必须显式标注');
      });
    });
    return { ok: violations.length === 0, violations: violations };
  }

  return {
    SOURCES: SOURCES,
    OFFLINE_SNAPSHOT_AT: OFFLINE_SNAPSHOT_AT,
    UNVERIFIED: UNVERIFIED,
    annotateSpot: annotateSpot,
    annotatePlan: annotatePlan,
    formatSpot: formatSpot,
    complianceCheck: complianceCheck
  };
});
