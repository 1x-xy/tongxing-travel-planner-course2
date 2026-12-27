'use strict';
/* 验收数据生成脚本：用真实 web/ 前端模块生成亲子线、摄影线与一次动态重规划，
   输出可复算指标 tools/eval/metrics.json 与供无头浏览器渲染的 HTML。
   页面不画静态假图：所有内容由真实前端脚本在浏览器里渲染。 */
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const web = path.join(root, 'web');
const out = path.join(__dirname, 'eval');
fs.mkdirSync(out, { recursive: true });

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => m.has(String(k)) ? m.get(String(k)) : null,
    setItem: (k, v) => m.set(String(k), String(v)),
    removeItem: (k) => m.delete(String(k)), clear: () => m.clear()
  };
}
function browserContext() {
  const c = {
    console, Date, Math, JSON, Object, Array, String, Number, Boolean, RegExp, Error, Promise,
    setTimeout, clearTimeout, URLSearchParams,
    localStorage: memoryStorage(), sessionStorage: memoryStorage(),
    navigator: { clipboard: null }, location: { href: 'http://127.0.0.1/' },
    CustomEvent: function (type, opts) { this.type = type; this.detail = opts && opts.detail; }
  };
  c.window = c; c.globalThis = c; c.window.addEventListener = function () {};
  vm.createContext(c);
  for (const f of ['data.js', 'amap-default.js', 'amap.js', 'ai.js', 'provenance.js', 'preferences.js',
    'optimizer.js', 'uncertainty.js', 'replan.js', 'route-map.js', 'core.js']) {
    vm.runInContext(fs.readFileSync(path.join(web, f), 'utf8'), c, { filename: f });
  }
  return c;
}

/* 确定性决策器（仅用于无密钥环境下的可复现验收）：按偏好给候选点加权、按停留时长分天。
   真实产品由用户配置的 AI 完成这一步，校验、交通、费用、溯源、重规划与对比全部走真实模块。 */
function decide(brief, pref, avoidNames) {
  const target = brief.targetDays;
  const cap = brief.dayCapHours + 1.5;
  const countCap = brief.localMode ? 4 : 3;
  const avoid = avoidNames || [];
  const req = brief.candidates.filter((c) => c.required && avoid.indexOf(c.name) < 0);
  const opt = brief.candidates.filter((c) => !c.required && avoid.indexOf(c.name) < 0);
  const tags = (pref && pref.interests) || [];
  const origin = brief.origin || { lat: 30.66, lng: 104.07 };
  function km(a, b) {
    const r = Math.PI / 180;
    const x = Math.sin((b.lat - a.lat) * r / 2) ** 2
      + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  const tagMap = { '亲子': '亲子', '拍照': '拍照', '夜景': '夜景', '美食': '美食', '低强度': '自然' };
  function score(c) {
    let s = 0;
    tags.forEach((t) => { if (String(c.type || '').indexOf(tagMap[t] || t) >= 0) s += 3; });
    return s - km(origin, c) * 0.02;
  }
  const days = [];
  for (let i = 0; i < target; i++) days.push({ stops: [], hrs: 0 });
  function place(s, allowNew) {
    const h = s.stay || 2;
    const cands = days.map((d, i) => ({ d, i }))
      .filter((x) => x.d.stops.length < countCap && x.d.hrs + h <= cap + 0.001);
    if (!cands.length) {
      if (!allowNew) return false;
      days.push({ stops: [s.name], hrs: h });
      return true;
    }
    cands.sort((a, b) => (a.d.hrs - b.d.hrs) || (a.d.stops.length - b.d.stops.length) || (a.i - b.i));
    cands[0].d.stops.push(s.name);
    cands[0].d.hrs += h;
    return true;
  }
  req.slice().sort((a, b) => (b.stay || 2) - (a.stay || 2)).forEach((s) => place(s, true));
  opt.slice().sort((a, b) => score(b) - score(a)).forEach((s) => {
    if (days.some((d) => d.stops.length < countCap && d.hrs + (s.stay || 2) <= cap + 0.001)) place(s, false);
  });
  return {
    model: 'deterministic-evaluator',
    overview: '按偏好权重与停留时长生成 ' + days.length + ' 天路线；票价与营业时间以来源核验卡为准，未核实项不参与精确预算',
    dayReason: days.length > target ? '必去点与停留时长在 ' + target + ' 天内排不下，增加到 ' + days.length + ' 天' : '',
    days: days.map((d, i) => ({
      day: i + 1, theme: '第 ' + (i + 1) + ' 天', stops: d.stops,
      note: '按顺序游玩，留意开放时间与天气风险提示'
    })),
    stopTips: [], recommendationAdvice: '', budgetAdvice: '', groupAdvice: ''
  };
}

const ctx = browserContext();
const TX = ctx.TX, PR = ctx.TX_PREF, PROV = ctx.TX_PROV, OPT = ctx.TX_OPT, UNC = ctx.TX_UNC, RP = ctx.TX_REPLAN;
const spots = [];
ctx.TX_DATA.CITY_NAMES.forEach((city) => (ctx.TX_DATA.spotsForCity(city) || []).forEach((s) => spots.push(s.name)));
const cities = ctx.TX_DATA.CITY_NAMES;

function resetSolo(plans, form) {
  ctx.localStorage.setItem('tongxing.v1', JSON.stringify({ rooms: {}, solo: { form: form || null, plans: plans || [] }, seq: 2 }));
  TX.reload();
}
function buildCase(name, sentence, baseForm) {
  resetSolo();
  const parsed = PR.parse(sentence, { spots, cities });
  const applied = PR.applyToForm(parsed, baseForm);
  const form = applied.form;
  const briefCtx = { members: [{ id: 'solo', name: form.name || '我', submittedAt: 1, form }], plans: [] };
  const prep = TX.preparePlanBrief(briefCtx, { mode: 'solo' });
  const r = TX.generateSoloPlan(form, { aiDecision: decide(prep.brief, form) });
  if (!r.ok) throw new Error(name + ' 生成失败：' + r.error);
  return { name, parsed, form, plan: r.plan, brief: prep.brief };
}

const baseForm = {
  name: '我', origin: '春熙路', destination: '成都', wishes: [], budget: 800, days: 2,
  interests: [], transport: '公共交通', pace: '宽松', date: '', tripType: '同城打卡', returnToStart: true
};
const family = buildCase('亲子线', '带老人和孩子去成都玩 2 天，人均 800 元以内，必去大熊猫繁育研究基地、宽窄巷子和杜甫草堂，偏好亲子、低强度', baseForm);
const photo = buildCase('摄影线', '去成都拍照看夜景玩 2 天，人均 800 元以内，必去宽窄巷子和太古里，偏好拍照、夜景', baseForm);

const disruption = RP.detectDisruptions(family.plan, [{ type: 'weather', rainProbability: 0.85, target: '大熊猫繁育研究基地', time: '上午' }]);
resetSolo([family.plan], family.form);
const familyReviseForm = Object.assign({}, family.form, {
  wishes: family.form.wishes.filter((n) => disruption.removeNames.indexOf(n) < 0),
  avoid: Array.from(new Set((family.form.avoid || []).concat(disruption.removeNames)))
});
const reviseBrief = TX.preparePlanBrief({ members: [{ id: 'solo', name: '我', submittedAt: 2, form: familyReviseForm }], plans: [family.plan] }, { mode: 'solo' });
const revised = TX.generateSoloPlan(familyReviseForm, {
  aiDecision: decide(reviseBrief.brief, familyReviseForm, disruption.removeNames),
  prev: family.plan, reason: '强降雨 85% 触发动态重规划'
});
if (!revised.ok) throw new Error('重规划失败：' + revised.error);
const compare = RP.comparePlans(family.plan, revised.plan);
compare.reasons = (disruption.conflicts || []).filter((c) => c.severity !== 0 && c.reason).map((c) => c.reason);

function summarize(c) {
  const p = c.plan;
  return {
    case: c.name,
    sentence: c.parsed.raw,
    fields: c.parsed.fields,
    overallConfidence: c.parsed.overallConfidence,
    clarifications: c.parsed.clarifications,
    stops: p.stops.map((s) => ({ name: s.name, day: s.day, city: s.city, type: s.type, stay: s.stay, ticket: s.ticket })),
    days: p.days.length,
    totalKm: Math.round((OPT.evaluatePlan(p).aiOrderKm || 0) * 10) / 10,
    cost: p.cost,
    provenance: PROV.complianceCheck(p),
    provenanceSources: (() => {
      const map = {};
      (p.stops || []).forEach((s) => {
        const src = (s.provenance && s.provenance.poi && s.provenance.poi.source) || 'unknown';
        map[src] = (map[src] || 0) + 1;
      });
      return map;
    })(),
    uncertainty: UNC.evaluatePlan(p, {}),
    baseline: OPT.compareWithBaseline(p)
  };
}
const metrics = {
  generatedAt: new Date().toISOString(),
  family: summarize(family),
  photo: summarize(photo),
  disruption,
  replan: { ok: revised.ok, compare, revised: summarize({ name: '亲子线（强降雨重规划）', parsed: family.parsed, plan: revised.plan }) }
};
fs.writeFileSync(path.join(out, 'metrics.json'), JSON.stringify(metrics, null, 2), 'utf8');

function escapeScript(s) { return JSON.stringify(s).replace(/</g, '\\u003c'); }
function makeShot(filename, store, opts) {
  opts = opts || {};
  const html = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8">
<title>同行 · ${opts.title || ''}</title>
<link rel="stylesheet" href="../../web/styles.css">
<script>localStorage.setItem('tongxing.v1', ${escapeScript(JSON.stringify(store))});</script>
</head><body>
<header class="topbar"><div class="topbar-inner"><a class="brand" href="#"><span class="brand-mark"></span><span class="brand-text"><strong>同行</strong><small>把路线定下来</small></span></a>
<nav class="topnav"><button class="nav-link" data-action="go-home">首页</button><button class="nav-link" data-action="ai-settings">AI 设置</button></nav></div></header>
<main id="app" class="container"></main>
<footer class="footer"><span>同行 · 旅行路线规划</span><span class="dot">·</span><span id="storage-note">数据保存在本机浏览器，不上传服务器</span></footer>
<div id="toast" class="toast"></div><div id="modal-root"></div><input type="file" id="import-file" hidden>
<script src="../../web/data.js"></script><script src="../../web/amap-default.js"></script><script src="../../web/amap.js"></script>
<script src="../../web/ai.js"></script><script src="../../web/provenance.js"></script><script src="../../web/preferences.js"></script>
<script src="../../web/optimizer.js"></script><script src="../../web/uncertainty.js"></script><script src="../../web/replan.js"></script>
<script src="../../web/route-map.js"></script><script src="../../web/web-adapter.js"></script><script src="../../web/core.js"></script>
<script src="../../web/app.js"></script>
<script>
  TX_UI.state.view = '${opts.view || 'solo'}';
  TX_UI.state.roomCode = ${opts.roomCode ? "'" + opts.roomCode + "'" : 'null'};
  TX_UI.state.activeTab = '${opts.tab || 'timeline'}';
  TX_UI.state.viewingVersion = ${opts.version == null ? 'null' : opts.version};
  ${opts.result ? 'TX_UI.state.replan.result = ' + escapeScript(opts.result) + ';' : ''}
  ${opts.prefSentence ? 'TX_UI.state.prefText.solo = ' + escapeScript(opts.prefSentence) + ';' : ''}
  ${opts.prefParsed ? 'TX_UI.state.prefResult.solo = ' + escapeScript(opts.prefParsed) + ';' : ''}
  TX_UI.render();
  ${opts.scrollSelector ? `setTimeout(function(){ var el=document.querySelector(${escapeScript(opts.scrollSelector)}); if(el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 70)); }, 250);` : ''}
</script></body></html>`;
  fs.writeFileSync(path.join(out, filename), html, 'utf8');
}
function soloStore(plan, form) { return { rooms: {}, solo: { form, plans: [plan] }, seq: 2 }; }
function roomWithReplan() {
  return {
    rooms: { RE001: {
      code: 'RE001', name: '亲子出行', createdAt: Date.now() - 3600000, currentVersion: 2, lastPlanAt: Date.now(),
      members: [{ id: 'm1', name: '我', submittedAt: 1, form: family.form, joinedAt: 1 }],
      plans: [family.plan, revised.plan]
    } },
    solo: { form: family.form, plans: [family.plan] }, seq: 3
  };
}
makeShot('shot-01-family.html', soloStore(family.plan, family.form), { title: '亲子线方案' });
makeShot('shot-02-photo.html', soloStore(photo.plan, photo.form), { title: '摄影线方案' });
makeShot('shot-03-route-map.html', soloStore(family.plan, family.form), { title: '路线示意图', tab: 'map' });
makeShot('shot-04-replan.html', roomWithReplan(), { title: '动态重规划并列对比', view: 'room', roomCode: 'RE001', result: compare });
makeShot('shot-04b-replan-top.html', roomWithReplan(), { title: '动态重规划方案版本', view: 'room', roomCode: 'RE001', result: compare });
makeShot('shot-05-preferences.html', soloStore(family.plan, family.form), {
  title: '自然语言偏好结构化', prefSentence: family.parsed.raw, prefParsed: family.parsed, scrollSelector: '.pref-card'
});
fs.writeFileSync(path.join(out, 'route-map.svg'), ctx.TX_ROUTEMAP.render(family.plan), 'utf8');

console.log('亲子线:', family.plan.stops.length, '站/', family.plan.days.length, '天/直线', metrics.family.totalKm, 'km/人均 ¥' + Math.round(family.plan.cost.perPerson));
console.log('摄影线:', photo.plan.stops.length, '站/', photo.plan.days.length, '天/直线', metrics.photo.totalKm, 'km/人均 ¥' + Math.round(photo.plan.cost.perPerson));
console.log('重规划对比:', JSON.stringify(compare));
console.log('来源核验:', JSON.stringify(metrics.family.provenance), JSON.stringify(metrics.family.provenanceSources));
console.log('输出:', out);
