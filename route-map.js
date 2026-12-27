/* 离线坐标路线示意图：仅使用方案自身已有的经纬度生成 SVG，
   不依赖任何在线地图服务或地图密钥。真实在线地图可用时优先使用在线地图，
   不可用时自动显示本示意图，保证「路线图」交付始终可核验。 */
(function (root) {
  'use strict';
  var api = {};

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function num(v) { var n = Number(v); return isFinite(n) ? n : null; }
  function haversine(a, b) {
    if (!a || !b) return 0;
    var la1 = num(a.lat), lo1 = num(a.lng), la2 = num(b.lat), lo2 = num(b.lng);
    if (la1 == null || lo1 == null || la2 == null || lo2 == null) return 0;
    var R = 6371, r = Math.PI / 180;
    var dLat = (la2 - la1) * r, dLon = (lo2 - lo1) * r;
    var x = Math.sin(dLat / 2) * Math.sin(dLat / 2)
      + Math.cos(la1 * r) * Math.cos(la2 * r) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(x)));
  }
  function fmtKm(km) { return km < 1 ? Math.round(km * 1000) + 'm' : (Math.round(km * 10) / 10) + 'km'; }

  var COLORS = ['#0f766e', '#2563eb', '#c2410c', '#7c3aed', '#be123c', '#0d9488', '#b45309'];

  function render(plan, opts) {
    opts = opts || {};
    if (!plan || !Array.isArray(plan.stops) || !plan.stops.length) {
      return '<div class="map-fallback"><p>暂无可绘制的路线</p></div>';
    }
    var origin = plan.origin || {};
    var points = [];
    if (num(origin.lat) != null && num(origin.lng) != null) {
      points.push({ node: origin, label: '起点 · ' + (origin.name || '出发地'), kind: 'origin', day: 0 });
    }
    plan.stops.forEach(function (s, i) {
      if (num(s.lat) == null || num(s.lng) == null) return;
      points.push({ node: s, label: (i + 1) + '. ' + s.name, kind: 'stop', index: i + 1, day: num(s.day) || 1 });
    });
    if (points.length < 2) {
      return '<div class="map-fallback"><p><b>缺少坐标数据</b></p><p class="tiny">当前站点尚无经纬度，无法绘制路线示意图。</p></div>';
    }
    var latMin = Infinity, latMax = -Infinity, lngMin = Infinity, lngMax = -Infinity;
    points.forEach(function (p) {
      var la = num(p.node.lat), lo = num(p.node.lng);
      if (la < latMin) latMin = la;
      if (la > latMax) latMax = la;
      if (lo < lngMin) lngMin = lo;
      if (lo > lngMax) lngMax = lo;
    });
    var W = 760, H = 460, padX = 78, padY = 66, spanLat = Math.max(0.02, latMax - latMin), spanLng = Math.max(0.02, lngMax - lngMin);
    var cosLat = Math.cos(((latMin + latMax) / 2) * Math.PI / 180);
    // 经向按 cos(纬度) 校正，避免高纬度城市被横向拉伸
    var scale = Math.min((W - 2 * padX) / (spanLng * Math.max(0.25, cosLat)), (H - 2 * padY) / spanLat);
    var cx = (lngMin + lngMax) / 2, cy = (latMin + latMax) / 2;
    var xy = points.map(function (p) {
      var la = num(p.node.lat), lo = num(p.node.lng);
      return {
        x: W / 2 + (lo - cx) * Math.max(0.25, cosLat) * scale,
        y: H / 2 - (la - cy) * scale,
        p: p
      };
    });
    // 轻微加宽边距，避免标签出界
    var xs = xy.map(function (v) { return v.x; }), ys = xy.map(function (v) { return v.y; });
    var minX = Math.min.apply(null, xs), maxX = Math.max.apply(null, xs);
    var minY = Math.min.apply(null, ys), maxY = Math.max.apply(null, ys);
    if (maxX - minX > 1 || maxY - minY > 1) {
      var kx = (W - 2 * padX) / Math.max(1, maxX - minX), ky = (H - 2 * padY) / Math.max(1, maxY - minY);
      var k = Math.min(kx, ky, 2.5);
      xy.forEach(function (v) {
        v.x = W / 2 + (v.x - (minX + maxX) / 2) * k;
        v.y = H / 2 + (v.y - (minY + maxY) / 2) * k;
      });
    }

    var parts = [];
    parts.push('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" '
      + 'role="img" aria-label="旅行路线示意图" style="width:100%;height:auto;display:block;border-radius:12px;background:#f7fbfa">');
    parts.push('<defs><marker id="tx-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">'
      + '<path d="M0 0 L10 5 L0 10 z" fill="#0f766e"/></marker></defs>');
    parts.push('<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#f7fbfa"/>');
    // 淡网格作为空间参照
    for (var gx = 40; gx < W; gx += 48) parts.push('<line x1="' + gx + '" y1="48" x2="' + gx + '" y2="' + (H - 46) + '" stroke="#e4efec" stroke-width="1"/>');
    for (var gy = 56; gy < H - 40; gy += 48) parts.push('<line x1="24" y1="' + gy + '" x2="' + (W - 24) + '" y2="' + gy + '" stroke="#e4efec" stroke-width="1"/>');
    parts.push('<rect x="0" y="0" width="' + W + '" height="42" fill="#0f766e"/>');
    parts.push('<text x="18" y="27" fill="#ffffff" font-size="15" font-weight="700" font-family="sans-serif">'
      + esc((plan.city || (origin.city || '旅行') ) + ' · 路线示意图（V' + (plan.version || 1) + '）') + '</text>');
    parts.push('<text x="' + (W - 18) + '" y="27" text-anchor="end" fill="#d5f2eb" font-size="11" font-family="sans-serif">'
      + '按经纬度投影 · 顺序连线，非真实导航路径</text>');

    var totalKm = 0;
    for (var i = 0; i < xy.length - 1; i++) {
      var a = xy[i], b = xy[i + 1];
      var km = haversine(a.p.node, b.p.node);
      totalKm += km;
      var color = COLORS[(Math.max(1, b.p.day || 1) - 1) % COLORS.length];
      parts.push('<line x1="' + a.x.toFixed(1) + '" y1="' + a.y.toFixed(1) + '" x2="' + b.x.toFixed(1) + '" y2="' + b.y.toFixed(1) + '" '
        + 'stroke="' + color + '" stroke-width="2.6" stroke-dasharray="' + (b.p.kind === 'origin' ? '5 4' : 'none')
        + '" marker-end="url(#tx-arrow)" opacity=".85"/>');
      var mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      parts.push('<rect x="' + (mx - 22).toFixed(1) + '" y="' + (my - 10).toFixed(1) + '" width="44" height="16" rx="8" fill="#ffffff" stroke="#cbdcd7"/>');
      parts.push('<text x="' + mx.toFixed(1) + '" y="' + (my + 2).toFixed(1) + '" text-anchor="middle" fill="#31554d" font-size="10" font-family="sans-serif">'
        + fmtKm(km) + '</text>');
    }
    // 闭合回起点的虚线
    if (plan.returnToStart && xy.length > 2) {
      var last = xy[xy.length - 1], first = xy[0];
      var backKm = haversine(last.p.node, first.p.node);
      parts.push('<line x1="' + last.x.toFixed(1) + '" y1="' + last.y.toFixed(1) + '" x2="' + first.x.toFixed(1) + '" y2="' + first.y.toFixed(1)
        + '" stroke="#94a3b8" stroke-width="1.8" stroke-dasharray="6 5" opacity=".75"/>');
      parts.push('<text x="' + ((last.x + first.x) / 2).toFixed(1) + '" y="' + ((last.y + first.y) / 2 - 6).toFixed(1)
        + '" text-anchor="middle" fill="#64748b" font-size="10" font-family="sans-serif">回起点约 ' + fmtKm(backKm) + '</text>');
    }

    xy.forEach(function (v, idx) {
      var p = v.p, isOrigin = p.kind === 'origin';
      var fill = isOrigin ? '#059669' : COLORS[(Math.max(1, p.day || 1) - 1) % COLORS.length];
      var r = isOrigin ? 10 : 12;
      parts.push('<circle cx="' + v.x.toFixed(1) + '" cy="' + v.y.toFixed(1) + '" r="' + r + '" fill="' + fill + '" stroke="#ffffff" stroke-width="2.5"/>');
      parts.push('<text x="' + v.x.toFixed(1) + '" y="' + (v.y + 4).toFixed(1) + '" text-anchor="middle" fill="#ffffff" font-size="11" font-weight="700" font-family="sans-serif">'
        + (isOrigin ? '起' : p.index) + '</text>');
      // 标签交错上下排布，减少遮挡
      var above = idx % 2 === 0, ly = above ? v.y - 19 : v.y + 27;
      var short = String(p.label).length > 14 ? String(p.label).slice(0, 13) + '…' : p.label;
      var w = Math.min(160, Math.max(66, String(short).length * 11 + 14));
      var tx = Math.max(8, Math.min(W - w - 8, v.x - w / 2));
      parts.push('<rect x="' + tx.toFixed(1) + '" y="' + (ly - 12).toFixed(1) + '" width="' + w + '" height="20" rx="5" fill="#ffffff" stroke="#d5e5e0" opacity=".96"/>');
      parts.push('<text x="' + (tx + w / 2).toFixed(1) + '" y="' + (ly + 2).toFixed(1) + '" text-anchor="middle" fill="#1f3a34" font-size="11" font-family="sans-serif">'
        + esc(short) + '</text>');
    });

    parts.push('<rect x="0" y="' + (H - 40) + '" width="' + W + '" height="40" fill="#eef5f3"/>');
    var dayCount = (plan.days && plan.days.length) || 1;
    var legend = '共 ' + (xy.length - 1) + ' 站 · ' + dayCount + ' 天 · 直线距离合计约 ' + fmtKm(totalKm)
      + (plan.cost && plan.cost.perPerson != null ? ' · 人均预估 ¥' + Math.round(plan.cost.perPerson) : '')
      + ' · 颜色表示所属天数';
    parts.push('<text x="18" y="' + (H - 15) + '" fill="#31554d" font-size="11" font-family="sans-serif">' + esc(legend) + '</text>');
    parts.push('</svg>');
    return parts.join('');
  }

  api.render = render;
  api.haversine = haversine;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TX_ROUTEMAP = api;
})(typeof window !== 'undefined' ? window : globalThis);
