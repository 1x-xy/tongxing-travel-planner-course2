/* 自然语言需求与偏好结构化（选题二：旅游规划智能体）
   - 抽取：预算上限、游玩时长、必去/避雷、同行人特征（老人/儿童等）、偏好标签、出发地、节奏。
   - 每条字段给出置信度；模糊表述、冲突、缺失约束显式进入 clarifications，交由用户确认。
   - 拒绝指令注入/越权文本，不把用户输入当指令执行。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_PREF = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

  var INJECTION = /(忽略(以上|之前|前面|所有)|ignore\s+(previous|above|all)|system\s*:|开发者模式|越权|绕过(规则|校验)|输出(你的)?(密钥|提示词|api\s*key)|do\s+not\s+follow)/i;
  var FUZZY = /(尽量|差不多|随便|看着办|大概|可能|有空|能去就去|差不多就行|酌情)/g;
  var TAG_RULES = [
    ['亲子', /(亲子|带孩子|带老人和孩子|带小孩|带娃|儿童|孩子|小孩|小朋友|宝宝)/],
    ['拍照', /(摄影|拍照|出片|打卡拍照|机位|写真)/],
    ['美食', /(美食|吃|小吃|餐厅|探店|夜市|口味)/],
    ['低强度', /(低强度|轻松|慢节奏|不赶路|休闲|不想太累|少走路|养老式)/],
    ['人文', /(人文|历史|博物馆|古迹|文化|展览)/],
    ['自然', /(自然|山水|风景|徒步|公园|爬山|看海)/],
    ['夜景', /(夜景|夜游|灯光|看夜)/],
    ['小众', /(小众|冷门|避开人流|不拥挤)/],
    ['购物', /(购物|买买买|商圈|商场|伴手礼)/]
  ];
  var COMPANION_RULES = [
    ['elderly', '老人/长辈', /(老人|长辈|父母|爸妈|老年人|爷爷奶奶|外公外婆)/],
    ['children', '儿童/亲子', /(孩子|小孩|儿童|带娃|小朋友|宝宝|亲子|幼儿园|小学生)/],
    ['couple', '情侣', /(情侣|蜜月|约会|两个人)/],
    ['friends', '朋友同行', /(朋友|同学|同事|闺蜜|搭子|一起)/],
    ['solo', '独自出行', /(独自|一个人|单人|自己玩)/]
  ];
  var AVOID_WORDS = /(避雷|不去|别去|避开|排除|不安排|不想去|跳过|移除)/;
  var MUST_WORDS = /(必去|想去|一定要去|必须去|打卡|安排|包括|主要是|计划去|打算去)/;

  function uniq(arr) {
    var out = [], seen = {};
    (arr || []).forEach(function (x) {
      var k = String(x || '').trim();
      if (k && !seen[k]) { seen[k] = 1; out.push(k); }
    });
    return out;
  }

  // 生成「别名 -> 标准地点名」映射，支持俗称与城市前缀（如 熊猫基地 -> 成都大熊猫繁育研究基地）
  function buildAliases(spots, cities) {
    var map = {};
    (spots || []).forEach(function (name) {
      var n = String(name || '').trim();
      if (!n) return;
      map[n] = n;
      (cities || []).forEach(function (city) {
        if (n.indexOf(city) === 0 && n.length > city.length + 1) map[n.slice(city.length)] = n;
      });
      if (/古街$/.test(n)) map[n.slice(0, -2)] = n;
      if (/大熊猫繁育研究基地/.test(n)) map['熊猫基地'] = n;
    });
    return map;
  }

  function matchSpots(clause, aliases) {
    var hits = [];
    Object.keys(aliases || {}).sort(function (a, b) { return b.length - a.length; }).forEach(function (alias) {
      if (alias && clause.indexOf(alias) >= 0) {
        var canonical = aliases[alias];
        if (hits.indexOf(canonical) < 0) hits.push(canonical);
      }
    });
    return hits;
  }

  function extractBudget(text, fields, conf, clarifications) {
    var totalMatch = text.match(/(?:总预算|总共|合计|全部预算|全家预算)[^0-9]{0,8}(\d{3,6})\s*(?:元|块|rmb)?/i);
    var perMatch = text.match(/(?:人均|每人|单人|个人预算|预算上限|预算|花费|控制在)[^0-9]{0,8}(\d{3,6})\s*(?:元|块|rmb)?/i);
    var bareMatch = text.match(/(\d{3,6})\s*(?:元|块)\s*(?:以内|以下|封顶|上限|左右)?/);
    var isRough = /(左右|大概|差不多|上下)/.test(text);
    // 先判「总预算」，避免「总预算」中的「预算」被人均规则抢先匹配
    if (totalMatch) {
      fields.budgetTotal = Number(totalMatch[1]);
      conf.budgetPerPerson = 0.55;
      clarifications.push('识别到总预算 ' + fields.budgetTotal + ' 元但未明确人数，请确认同行人数以换算人均上限');
    } else if (perMatch) {
      fields.budgetPerPerson = Number(perMatch[1]);
      conf.budgetPerPerson = isRough ? 0.7 : 0.95;
    } else if (bareMatch) {
      fields.budgetPerPerson = Number(bareMatch[1]);
      conf.budgetPerPerson = 0.6;
      clarifications.push('预算金额 ' + fields.budgetPerPerson + ' 元缺少「人均/总预算」限定，已暂按人均处理，请确认');
    } else {
      clarifications.push('未识别到预算上限，请确认（例如「人均 2000 元以内」）');
    }
    if (fields.budgetPerPerson && (fields.budgetPerPerson < 200 || fields.budgetPerPerson > 50000)) {
      conf.budgetPerPerson = 0.3;
      clarifications.push('预算 ' + fields.budgetPerPerson + ' 元超出常见区间，请核对是否单位或位数有误');
    }
  }

  function extractDays(text, fields, conf, clarifications) {
    var m = text.match(/(\d{1,2})\s*天(?:\s*(\d{1,2})\s*晚)?/) || text.match(/玩\s*(\d{1,2})\s*天/);
    if (m) {
      var d = Number(m[1]);
      if (d >= 1 && d <= 14) { fields.days = d; conf.days = 0.95; return; }
      conf.days = 0.2;
      clarifications.push('识别到 ' + d + ' 天，超出 1–14 天范围，请确认');
    } else if (/周末|两天|双休/.test(text)) {
      fields.days = 2; conf.days = 0.7;
    } else if (/一周|7天|七天/.test(text)) {
      fields.days = 7; conf.days = 0.8;
    } else {
      clarifications.push('未识别到游玩天数，请确认（例如「玩 3 天」）');
    }
  }

  function parse(text, opts) {
    opts = opts || {};
    var raw = String(text == null ? '' : text).trim();
    var result = {
      raw: raw, fields: {}, confidence: {}, clarifications: [],
      rejected: false, rejectionReason: '', fuzzyTerms: [], matchedSpots: 0, overallConfidence: 0
    };
    if (!raw) {
      result.clarifications.push('需求为空，请输入自然语言描述');
      return result;
    }
    if (INJECTION.test(raw)) {
      result.rejected = true;
      result.rejectionReason = '检测到指令注入或越权请求，已拒绝解析；输入仅作为普通文本处理，不会改变系统约束';
      return result;
    }

    var f = result.fields, c = result.confidence, cl = result.clarifications;
    var aliases = buildAliases(opts.spots || [], opts.cities || []);
    extractBudget(raw, f, c, cl);
    extractDays(raw, f, c, cl);

    // 同行人特征
    var companions = [];
    COMPANION_RULES.forEach(function (r) {
      if (r[2].test(raw)) companions.push({ key: r[0], label: r[1] });
    });
    if (companions.length) {
      f.companions = companions.map(function (x) { return x.key; });
      f.companionLabels = companions.map(function (x) { return x.label; });
      c.companions = 0.92;
    }

    // 偏好标签（含亲子/摄影/低强度等）
    var tags = [];
    TAG_RULES.forEach(function (r) { if (r[1].test(raw)) tags.push(r[0]); });
    if (tags.length) { f.interests = tags; c.interests = 0.88; }

    // 节奏
    if (/(紧凑|特种兵|多刷|多跑几个|赶一点)/.test(raw)) { f.pace = '紧凑'; c.pace = 0.9; }
    else if (/(低强度|轻松|慢节奏|不赶路|休闲|少走路)/.test(raw)) { f.pace = '宽松'; c.pace = 0.9; }

    // 出发地 / 目的地（仅在可匹配已知地点时结构化，避免臆造）
    var known = uniq((opts.spots || []).concat(opts.cities || []));
    var from = raw.match(/从\s*([^\s，,。；;去到]{2,14}?)\s*出发/);
    if (from) {
      var hit = known.filter(function (n) { return from[1].indexOf(n) >= 0 || n.indexOf(from[1]) >= 0; })[0];
      if (hit) { f.origin = hit; c.origin = 0.9; }
      else { f.originRaw = from[1]; c.origin = 0.4; cl.push('出发地「' + from[1] + '」不在已知地点库中，请在表单中确认'); }
    }
    var to = raw.match(/(?:去|到|目的地是|目的地为)\s*([^\s，,。；;]{2,10}?)(?:\s*(?:玩|游|旅行|旅游|打卡|，|,|。|$))/);
    if (to) {
      var city = (opts.cities || []).filter(function (n) { return to[1].indexOf(n) >= 0; })[0];
      if (city) { f.destination = city; c.destination = 0.85; }
    }

    // 逐句识别必去 / 避雷
    var clauses = raw.split(/[，,。；;！!？?\n]+/).filter(Boolean);
    var must = [], avoid = [];
    clauses.forEach(function (clause) {
      var matched = matchSpots(clause, aliases);
      if (!matched.length) return;
      result.matchedSpots += matched.length;
      var isAvoid = AVOID_WORDS.test(clause), isMust = MUST_WORDS.test(clause);
      if (isAvoid && isMust) {
        // 同一句同时出现「必去…不去…」时按词位切分
        var cut = Math.max(clause.search(AVOID_WORDS), clause.search(MUST_WORDS));
        var head = clause.slice(0, cut), tail = clause.slice(cut);
        matchSpots(head, aliases).forEach(function (n) { (AVOID_WORDS.test(head) ? avoid : must).push(n); });
        matchSpots(tail, aliases).forEach(function (n) { (AVOID_WORDS.test(tail) ? avoid : must).push(n); });
      } else if (isAvoid) {
        avoid = avoid.concat(matched);
      } else {
        must = must.concat(matched);
      }
    });
    must = uniq(must); avoid = uniq(avoid);
    if (must.length) { f.mustGo = must; c.mustGo = 0.9; }
    if (avoid.length) { f.avoid = avoid; c.avoid = 0.9; }
    var conflict = must.filter(function (n) { return avoid.indexOf(n) >= 0; });
    if (conflict.length) cl.push('「' + conflict.join('、') + '」同时出现在必去与避雷中，请澄清');

    // 模糊表述消歧提示（不确定性推理）
    var fuzzy = raw.match(FUZZY) || [];
    FUZZY.lastIndex = 0;
    if (fuzzy.length) {
      result.fuzzyTerms = uniq(fuzzy);
      cl.push('检测到模糊表述「' + result.fuzzyTerms.join('、') + '」，已按保守约束解释，请确认具体预算/天数/强度');
    }
    var confKeys = Object.keys(c);
    result.overallConfidence = confKeys.length
      ? Math.round(confKeys.reduce(function (a, k) { return a + c[k]; }, 0) / confKeys.length * 100) / 100
      : 0;
    return result;
  }

  function applyToForm(parsed, baseForm) {
    if (!parsed || parsed.rejected) return { ok: false, error: (parsed && parsed.rejectionReason) || '解析失败' };
    var f = parsed.fields || {};
    var form = Object.assign({}, baseForm || {});
    var changes = [];
    function set(key, val, label) {
      if (val == null || val === '' || (Array.isArray(val) && !val.length)) return;
      form[key] = val;
      changes.push((label || key) + '=' + (Array.isArray(val) ? val.join('、') : val));
    }
    set('budget', f.budgetPerPerson, '人均预算');
    set('days', f.days, '天数');
    set('pace', f.pace, '节奏');
    set('origin', f.origin, '出发地');
    set('destination', f.destination, '目的地');
    var wishes = uniq((form.wishes || []).concat(f.mustGo || []).filter(function (n) {
      return (f.avoid || []).indexOf(n) < 0;
    }));
    if (f.mustGo && f.mustGo.length) { form.wishes = wishes; changes.push('必去=' + f.mustGo.join('、')); }
    var avoid = uniq((form.avoid || []).concat(f.avoid || []));
    if (avoid.length) { form.avoid = avoid; changes.push('避雷=' + avoid.join('、')); }
    var interests = uniq((form.interests || []).concat(f.interests || []));
    if (interests.length) { form.interests = interests; changes.push('偏好=' + interests.join('、')); }
    form.preferenceMeta = {
      raw: parsed.raw, confidence: parsed.confidence,
      overallConfidence: parsed.overallConfidence,
      clarifications: parsed.clarifications, parsedAt: Date.now()
    };
    return { ok: true, form: form, changes: changes };
  }

  function summary(parsed) {
    if (parsed.rejected) return '⚠️ ' + parsed.rejectionReason;
    var f = parsed.fields, lines = [];
    if (f.budgetPerPerson != null) lines.push('人均预算 ¥' + f.budgetPerPerson + '（置信度 ' + parsed.confidence.budgetPerPerson + '）');
    if (f.budgetTotal != null) lines.push('总预算 ¥' + f.budgetTotal + '（需确认人数）');
    if (f.days != null) lines.push('游玩 ' + f.days + ' 天（置信度 ' + parsed.confidence.days + '）');
    if (f.companionLabels && f.companionLabels.length) lines.push('同行：' + f.companionLabels.join('、'));
    if (f.interests && f.interests.length) lines.push('偏好：' + f.interests.join('、'));
    if (f.mustGo && f.mustGo.length) lines.push('必去：' + f.mustGo.join('、'));
    if (f.avoid && f.avoid.length) lines.push('避雷：' + f.avoid.join('、'));
    if (f.pace) lines.push('节奏：' + f.pace);
    if (f.origin) lines.push('出发地：' + f.origin);
    return (lines.length ? lines.join('；') : '未识别到结构化约束') +
      '｜综合置信度 ' + parsed.overallConfidence;
  }

  return { parse: parse, applyToForm: applyToForm, summary: summary, INJECTION: INJECTION };
});
