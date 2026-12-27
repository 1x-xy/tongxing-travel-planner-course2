/* 搜索求解基线：TSP 建模（最近邻构造 + 2-opt 改进）与约束分天束搜索（A* 启发式）
   - 作为独立可解释基线，与 AI 规划结果并列对照，不替代 AI 决定顺序与分天。
   - 对应课程知识单元「搜索求解」：状态空间、启发式估价、局部搜索与约束满足。 */
(function (root, factory) {
  var api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else if (root) root.TX_OPT = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
'use strict';

  function rad(x) { return x * Math.PI / 180; }
  function dist(a, b) {
    if (rootDist()) return rootDist()(a, b);
    var R = 6371, dLat = rad(b.lat - a.lat), dLng = rad(b.lng - a.lng);
    var s = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return Math.round(2 * R * Math.asin(Math.sqrt(s)) * 1000) / 1000;
  }
  function rootDist() {
    try { return (typeof window !== 'undefined' && window.TX && window.TX.dist) || null; }
    catch (e) { return null; }
  }

  function routeKm(origin, order, loop) {
    var total = 0, prev = origin;
    (order || []).forEach(function (s) { total += dist(prev, s); prev = s; });
    if (loop && order && order.length) total += dist(prev, origin);
    return Math.round(total * 100) / 100;
  }

  function nearestNeighbor(origin, stops, loop) {
    var rest = (stops || []).slice(), cur = origin, out = [];
    while (rest.length) {
      var best = 0, bd = Infinity;
      for (var i = 0; i < rest.length; i++) {
        var d = dist(cur, rest[i]);
        if (d < bd) { bd = d; best = i; }
      }
      var n = rest.splice(best, 1)[0];
      out.push(n); cur = n;
    }
    return out;
  }

  function twoOpt(origin, path, loop, maxPasses) {
    var best = (path || []).slice(), bestCost = routeKm(origin, best, loop);
    var improved = true, guard = 0, limit = maxPasses || 40;
    while (improved && guard++ < limit) {
      improved = false;
      for (var i = 0; i < best.length - 1; i++) {
        for (var j = i + 1; j < best.length; j++) {
          var cand = best.slice(0, i).concat(best.slice(i, j + 1).reverse(), best.slice(j + 1));
          var c = routeKm(origin, cand, loop);
          if (c < bestCost - 0.001) { best = cand; bestCost = c; improved = true; }
        }
      }
    }
    return best;
  }

  function solveRoute(origin, stops, opts) {
    opts = opts || {};
    var init = nearestNeighbor(origin, stops, !!opts.loop);
    var order = twoOpt(origin, init, !!opts.loop, opts.maxPasses);
    return { order: order, totalKm: routeKm(origin, order, !!opts.loop), method: '最近邻构造 + 2-opt 局部搜索（TSP）' };
  }

  // 束搜索：把「每天站点分配」建模为状态空间搜索，启发式估价 = 剩余停留时长下界 + 当日绕行里程
  // 每步按 (已选集合) 去重，保留估价最优的 beamWidth 个状态
  function partitionDays(origin, stops, days, opts) {
    opts = opts || {};
    var list = (stops || []).slice();
    var D = Math.min(14, Math.max(1, Math.round(days || 1)));
    var cap = Number(opts.capHours) || 9;
    var countCap = Number(opts.countCap) || 4;
    var beamWidth = Number(opts.beamWidth) || 60;
    var loop = !!opts.loop;
    var totalStay = list.reduce(function (a, s) { return a + (Number(s.stay) || 2); }, 0);
    if (totalStay > D * cap) return { ok: false, reason: '停留时长下界超过 ' + D + ' 天容量，无可行分天' };

    var init = {
      dayIdx: 0, mask: 0, stay: 0, km: 0, score: totalStay / cap,
      prev: origin, groups: [], chosen: []
    };
    var beam = [init], seen = {};
    for (var step = 0; step < list.length; step++) {
      var next = [];
      beam.forEach(function (st) {
        for (var i = 0; i < list.length; i++) {
          var bit = 1 << i;
          if (st.mask & bit) continue;
          var s = list[i];
          var stay = (Number(s.stay) || 2);
          if (st.groups[st.dayIdx] && st.groups[st.dayIdx].length >= countCap) continue;
          if (st.stay + stay > cap + 0.001) continue;
          var groups = st.groups.slice();
          if (!groups[st.dayIdx]) groups[st.dayIdx] = [];
          groups[st.dayIdx] = groups[st.dayIdx].concat([s]);
          var km = st.km + dist(st.prev, s);
          var nextDayIdx = st.dayIdx;
          var nextStay = st.stay + stay;
          var nextPrev = s;
          var heur = 0;
          if (nextStay + 0.001 >= cap || groups[st.dayIdx].length >= countCap) {
            nextDayIdx = st.dayIdx + 1;
            nextStay = 0;
            nextPrev = origin;
            if (loop) km += dist(s, origin);
            heur += 0.15; // 换天代价，鼓励紧凑而均衡
          }
          if (nextDayIdx >= D) continue;
          var remainStay = totalStay - (st.chosen.reduce(function (a, k) { return a + (Number(list[k].stay) || 2); }, 0) + stay);
          var score = km + heur * 10 + Math.max(0, remainStay - (D - nextDayIdx - 1) * cap) * 5;
          var key = (st.mask | bit) + ':' + nextDayIdx;
          var cand = {
            dayIdx: nextDayIdx, mask: st.mask | bit, stay: nextStay, km: km,
            score: score, prev: nextPrev, groups: groups, chosen: st.chosen.concat([i])
          };
          if (!seen[key] || seen[key] > score) {
            next.push(cand);
            seen[key] = score;
          }
        }
      });
      if (!next.length) return { ok: false, reason: '在当前每天 ' + cap + ' 小时与 ' + countCap + ' 站约束下搜索不到可行分天' };
      next.sort(function (a, b) { return a.score - b.score; });
      beam = next.slice(0, beamWidth);
    }
    beam.sort(function (a, b) { return a.score - b.score; });
    var best = beam[0];
    var optimizedGroups = best.groups.map(function (g) { return solveRoute(origin, g, { loop: loop }).order; });
    return {
      ok: true,
      groups: optimizedGroups,
      totalKm: routeKm(origin, optimizedGroups.reduce(function (a, g) { return a.concat(g); }, []), loop),
      method: '束搜索（A* 启发式估价）+ 每日 2-opt',
      searchStates: Object.keys(seen).length
    };
  }

  function balanceOf(groups) {
    var hours = (groups || []).map(function (g) {
      return (g.stops || g || []).reduce(function (a, s) { return a + (Number(s.stay) || 2); }, 0);
    }).filter(function (h) { return h > 0; });
    if (hours.length <= 1) return 1;
    var mean = hours.reduce(function (a, b) { return a + b; }, 0) / hours.length;
    var variance = hours.reduce(function (a, h) { return a + Math.pow(h - mean, 2); }, 0) / hours.length;
    return Math.round(Math.max(0, 1 - Math.sqrt(variance) / Math.max(1, mean)) * 100) / 100;
  }

  function evaluatePlan(plan) {
    if (!plan || !Array.isArray(plan.stops)) return { ok: false, error: '缺少方案' };
    var origin = plan.origin;
    var aiOrderKm = routeKm(origin, plan.stops, !!plan.returnToStart);
    var groups = (plan.days || []).map(function (d) {
      return { stops: d.stops || [], km: routeKm(origin, d.stops || [], !!plan.returnToStart) };
    });
    var sumDayKm = groups.reduce(function (a, g) { return a + g.km; }, 0);
    return {
      ok: true,
      aiOrderKm: aiOrderKm,
      sumDayKm: Math.round(sumDayKm * 100) / 100,
      dayCount: groups.length,
      stopCount: plan.stops.length,
      aiBalance: balanceOf(groups),
      travelMinutes: Number(plan.travelMinutes) || 0
    };
  }

  // 与 AI 方案并列对照：给出启发式基线里程、平衡度与相对差异
  function compareWithBaseline(plan, opts) {
    var ev = evaluatePlan(plan);
    if (!ev.ok) return ev;
    opts = opts || {};
    var pace = plan.pace || '宽松';
    var cap = opts.capHours || (pace === '紧凑' ? 11 : 9);
    var countCap = opts.countCap || (plan.localMode ? 4 : 3);
    var route = solveRoute(plan.origin, plan.stops, { loop: !!plan.returnToStart });
    var partition = partitionDays(plan.origin, plan.stops, ev.dayCount, {
      capHours: cap, countCap: countCap, loop: !!plan.returnToStart
    });
    var baseKm = partition.ok ? partition.totalKm : route.totalKm;
    var deltaPct = baseKm > 0 ? Math.round((ev.aiOrderKm - baseKm) / baseKm * 1000) / 10 : 0;
    return {
      ok: true,
      method: partition.ok ? partition.method : route.method,
      aiKm: ev.aiOrderKm,
      baselineKm: baseKm,
      deltaPct: deltaPct,
      aiBalance: ev.aiBalance,
      baselineBalance: partition.ok ? balanceOf(partition.groups) : null,
      baselineFeasible: partition.ok,
      searchStates: partition.ok ? partition.searchStates : 0,
      verdict: (deltaPct <= 0
        ? 'AI 方案总里程比搜索基线少 ' + Math.abs(deltaPct) + '%'
        : 'AI 方案总里程比搜索基线多 ' + deltaPct + '%，可结合主题与体感取舍；基线供人工复核') +
        '（基线算法：' + (partition.ok ? partition.method : route.method) + '）'
    };
  }

  return {
    dist: dist, routeKm: routeKm, nearestNeighbor: nearestNeighbor, twoOpt: twoOpt,
    solveRoute: solveRoute, partitionDays: partitionDays, balanceOf: balanceOf,
    evaluatePlan: evaluatePlan, compareWithBaseline: compareWithBaseline
  };
});
