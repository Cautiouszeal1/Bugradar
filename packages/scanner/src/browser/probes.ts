// Code that runs inside the scanned page. Kept as plain ES5-style strings on
// purpose: transpilers (tsx/esbuild keepNames, Vite) can inject helper calls
// into functions passed to page.evaluate(), which then fail in the page.
// Every probe is read-only except the menu probe, which toggles one menu
// button and puts it back.

const HELPERS = String.raw`
var __br = {
  visible: function (el) {
    var r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return false;
    var s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && parseFloat(s.opacity || "1") > 0.05;
  },
  sel: function (el) {
    if (el.id && /^[A-Za-z][\w-]{0,60}$/.test(el.id) && document.querySelectorAll("#" + el.id).length === 1) return "#" + el.id;
    var parts = [];
    var node = el;
    while (node && node.nodeType === 1 && node !== document.documentElement && parts.length < 5) {
      if (node.id && /^[A-Za-z][\w-]{0,60}$/.test(node.id)) { parts.unshift("#" + node.id); break; }
      var part = node.tagName.toLowerCase();
      var cls = Array.prototype.filter.call(node.classList, function (c) { return /^[A-Za-z][\w-]{0,40}$/.test(c); }).slice(0, 2);
      if (cls.length) part += "." + cls.join(".");
      var parent = node.parentElement;
      if (parent) {
        var tag = node.tagName;
        var same = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === tag; });
        if (same.length > 1) part += ":nth-of-type(" + (same.indexOf(node) + 1) + ")";
      }
      parts.unshift(part);
      node = parent;
    }
    return parts.join(" > ");
  },
  text: function (el, n) { return (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, n || 80); },
  clipped: function (el) {
    for (var p = el.parentElement; p && p !== document.documentElement; p = p.parentElement) {
      var s = getComputedStyle(p);
      if (/(hidden|clip|auto|scroll)/.test(s.overflowX) || s.position === "fixed") return true;
    }
    return false;
  }
};
`;

export const LINK_PROBE = String.raw`(function () {
  var out = [];
  var anchors = document.querySelectorAll("a[href]");
  for (var i = 0; i < anchors.length && out.length < 2000; i++) {
    var a = anchors[i];
    if (typeof a.href !== "string") continue;
    out.push({
      href: a.href,
      text: (a.textContent || "").replace(/\s+/g, " ").trim().slice(0, 100),
      download: a.hasAttribute("download")
    });
  }
  return out;
})()`;

export interface LinkProbeResult {
  href: string;
  text: string;
  download: boolean;
}

export const INTERACTION_PROBE = String.raw`(function () {
  ${HELPERS}
  var result = { brokenAnchors: [], requiredMissing: [], insecureForms: [] };

  var anchors = document.querySelectorAll('a[href^="#"]');
  for (var i = 0; i < anchors.length && result.brokenAnchors.length < 10; i++) {
    var a = anchors[i];
    var href = a.getAttribute("href") || "";
    if (href.length < 2 || href === "#!" || /^#(top|main|content)?$/i.test(href)) continue;
    if (a.getAttribute("role") === "button" || a.hasAttribute("aria-controls") || a.hasAttribute("data-toggle") ||
        a.hasAttribute("data-bs-toggle") || a.hasAttribute("onclick")) continue;
    var id = href.slice(1);
    try { id = decodeURIComponent(id); } catch (e) {}
    if (id.charAt(0) === "/" || id.indexOf("=") !== -1 || id.charAt(0) === "!") continue; // hash routing or tokens
    if (document.getElementById(id) || document.getElementsByName(id).length) continue;
    result.brokenAnchors.push({ href: href.slice(0, 120), text: __br.text(a, 80), selector: __br.sel(a) });
  }

  var fields = document.querySelectorAll("input, select, textarea");
  for (var j = 0; j < fields.length && result.requiredMissing.length < 10; j++) {
    var f = fields[j];
    var type = (f.getAttribute("type") || "").toLowerCase();
    if (/^(hidden|submit|button|reset|image|checkbox|radio)$/.test(type)) continue;
    if (f.required || f.getAttribute("aria-required") === "true" || f.disabled || f.readOnly) continue;
    if (!__br.visible(f)) continue;
    var labelText = "";
    if (f.labels && f.labels.length) labelText = Array.prototype.map.call(f.labels, function (l) { return l.textContent || ""; }).join(" ");
    var labelledby = f.getAttribute("aria-labelledby");
    if (!labelText && labelledby) {
      labelText = labelledby.split(/\s+/).map(function (lid) { var n = document.getElementById(lid); return n ? n.textContent || "" : ""; }).join(" ");
    }
    labelText = labelText.replace(/\s+/g, " ").trim();
    if (/\*\s*:?$|\(required\)|\brequired\b/i.test(labelText)) {
      result.requiredMissing.push({ label: labelText.slice(0, 80), selector: __br.sel(f) });
    }
  }

  if (location.protocol === "https:") {
    for (var k = 0; k < document.forms.length && result.insecureForms.length < 5; k++) {
      var form = document.forms[k];
      var action = form.getAttribute("action") ? form.action : "";
      if (typeof action === "string" && action.indexOf("http://") === 0) {
        result.insecureForms.push({ action: action.slice(0, 300), selector: __br.sel(form) });
      }
    }
  }
  return result;
})()`;

export interface InteractionProbeResult {
  brokenAnchors: Array<{ href: string; text: string; selector: string }>;
  requiredMissing: Array<{ label: string; selector: string }>;
  insecureForms: Array<{ action: string; selector: string }>;
}

export const LOADING_PROBE = String.raw`(function () {
  ${HELPERS}
  var found = [];
  var busy = document.querySelectorAll('[aria-busy="true"], [role="progressbar"]');
  for (var i = 0; i < busy.length && found.length < 5; i++) {
    var el = busy[i];
    if (el.getAttribute("role") === "progressbar" && el.hasAttribute("aria-valuenow")) continue;
    if (__br.visible(el)) found.push({ selector: __br.sel(el), text: __br.text(el, 60), kind: el.getAttribute("aria-busy") === "true" ? "aria-busy" : "progressbar" });
  }
  if (document.body && found.length < 5) {
    var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n = 0;
    while (walker.nextNode() && n < 3000 && found.length < 5) {
      n++;
      var node = walker.currentNode;
      if (/^\s*loading(\.\.\.|\u2026)?\s*$/i.test(node.textContent || "") && node.parentElement && __br.visible(node.parentElement)) {
        found.push({ selector: __br.sel(node.parentElement), text: (node.textContent || "").trim(), kind: "text" });
      }
    }
  }
  return found;
})()`;

export interface LoadingProbeResult {
  selector: string;
  text: string;
  kind: string;
}

export const RESPONSIVE_PROBE = String.raw`(function (mobile) {
  ${HELPERS}
  var vw = document.documentElement.clientWidth;
  var docWidth = Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0);
  var result = { viewportWidth: vw, scrollWidth: docWidth, offenders: [], wideImages: [], clipped: [], overlaps: [], smallTargets: [] };
  var all = document.body ? document.body.querySelectorAll("*") : [];

  if (docWidth > vw + 1) {
    var candidates = [];
    for (var i = 0; i < all.length && i < 6000; i++) {
      var el = all[i];
      var r = el.getBoundingClientRect();
      if (r.right <= vw + 1 || r.width <= 0 || r.height <= 0) continue;
      var s = getComputedStyle(el);
      if (s.position === "fixed" || s.visibility === "hidden" || s.display === "none") continue;
      if (__br.clipped(el)) continue;
      candidates.push({ el: el, right: r.right, width: r.width });
    }
    var set = new Set(candidates.map(function (c) { return c.el; }));
    var outer = candidates.filter(function (c) {
      for (var p = c.el.parentElement; p; p = p.parentElement) if (set.has(p)) return false;
      return true;
    });
    outer.sort(function (a, b) { return b.right - a.right; });
    result.offenders = outer.slice(0, 5).map(function (c) {
      return { selector: __br.sel(c.el), tag: c.el.tagName.toLowerCase(), right: Math.round(c.right), width: Math.round(c.width) };
    });
  }

  var images = Array.prototype.slice.call(document.images, 0, 300);
  for (var j = 0; j < images.length && result.wideImages.length < 5; j++) {
    var img = images[j];
    if (!__br.visible(img) || __br.clipped(img) || !img.parentElement) continue;
    var ir = img.getBoundingClientRect();
    var parent = img.parentElement;
    var ps = getComputedStyle(parent);
    if (ps.display === "inline" || ps.display === "contents") continue;
    var inner = parent.getBoundingClientRect().width - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight) -
      parseFloat(ps.borderLeftWidth) - parseFloat(ps.borderRightWidth);
    if (ir.width > 40 && ir.width > inner + 1) {
      result.wideImages.push({ selector: __br.sel(img), width: Math.round(ir.width), container: Math.round(inner), src: String(img.currentSrc || img.src).slice(0, 300) });
    }
  }

  for (var k = 0; k < all.length && k < 4000 && result.clipped.length < 5; k++) {
    var t = all[k];
    var ts = getComputedStyle(t);
    var hides = /(hidden|clip)/.test(ts.overflowX) || /(hidden|clip)/.test(ts.overflowY);
    if (!hides || ts.textOverflow === "ellipsis") continue;
    if (ts.webkitLineClamp && ts.webkitLineClamp !== "none") continue;
    var tr = t.getBoundingClientRect();
    if (tr.width <= 2 || tr.height <= 2 || tr.bottom < 0) continue;
    var hasText = Array.prototype.some.call(t.childNodes, function (c) { return c.nodeType === 3 && (c.textContent || "").trim().length > 2; });
    if (!hasText) continue;
    if (t.scrollWidth > t.clientWidth + 2 || t.scrollHeight > t.clientHeight + 4) {
      result.clipped.push({ selector: __br.sel(t), text: __br.text(t, 80), scrollWidth: t.scrollWidth, clientWidth: t.clientWidth, scrollHeight: t.scrollHeight, clientHeight: t.clientHeight });
    }
  }

  var interactive = Array.prototype.slice.call(document.querySelectorAll(
    'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"]'), 0, 300)
    .map(function (el) { return { el: el, r: el.getBoundingClientRect() }; })
    .filter(function (x) { return x.r.width > 0 && x.r.height > 0 && x.r.top < innerHeight && x.r.bottom > 0 && __br.visible(x.el); });

  for (var a = 0; a < interactive.length && result.overlaps.length < 5; a++) {
    for (var b = a + 1; b < interactive.length && result.overlaps.length < 5; b++) {
      var A = interactive[a], B = interactive[b];
      if (A.el.contains(B.el) || B.el.contains(A.el)) continue;
      var w = Math.min(A.r.right, B.r.right) - Math.max(A.r.left, B.r.left);
      var h = Math.min(A.r.bottom, B.r.bottom) - Math.max(A.r.top, B.r.top);
      if (w <= 0 || h <= 0) continue;
      var areaA = A.r.width * A.r.height, areaB = B.r.width * B.r.height;
      var small = areaA <= areaB ? A : B, big = small === A ? B : A;
      if ((w * h) / Math.min(areaA, areaB) < 0.25) continue;
      var cx = small.r.left + small.r.width / 2, cy = small.r.top + small.r.height / 2;
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue;
      var top = document.elementFromPoint(cx, cy);
      if (top && (top === big.el || big.el.contains(top)) && !small.el.contains(top)) {
        result.overlaps.push({ covered: __br.sel(small.el), coveredBy: __br.sel(big.el), coveredText: __br.text(small.el, 40) });
      }
    }
  }

  if (mobile) {
    // WCAG 2.5.8: inline targets in text and well-spaced targets are exempt.
    for (var m = 0; m < interactive.length && result.smallTargets.length < 10; m++) {
      var x = interactive[m];
      if (x.r.width >= 24 && x.r.height >= 24) continue;
      if (getComputedStyle(x.el).display === "inline" && x.el.parentElement) {
        var outside = (x.el.parentElement.textContent || "").replace(x.el.textContent || "", "").trim();
        if (outside.length > 3) continue;
      }
      if (x.el.labels && x.el.labels.length) {
        var lr = x.el.labels[0].getBoundingClientRect();
        if (lr.width >= 24 && lr.height >= 24) continue;
      }
      var cx2 = x.r.left + x.r.width / 2, cy2 = x.r.top + x.r.height / 2, crowded = false;
      for (var q = 0; q < interactive.length && !crowded; q++) {
        var o = interactive[q];
        if (o === x || o.el.contains(x.el) || x.el.contains(o.el)) continue;
        var dx = Math.max(o.r.left - cx2, 0, cx2 - o.r.right);
        var dy = Math.max(o.r.top - cy2, 0, cy2 - o.r.bottom);
        if (Math.sqrt(dx * dx + dy * dy) < 12) crowded = true;
      }
      if (!crowded) continue;
      result.smallTargets.push({ selector: __br.sel(x.el), width: Math.round(x.r.width), height: Math.round(x.r.height), text: __br.text(x.el, 40) });
    }
  }
  return result;
})`;

export interface ResponsiveProbeResult {
  viewportWidth: number;
  scrollWidth: number;
  offenders: Array<{ selector: string; tag: string; right: number; width: number }>;
  wideImages: Array<{ selector: string; width: number; container: number; src: string }>;
  clipped: Array<{
    selector: string;
    text: string;
    scrollWidth: number;
    clientWidth: number;
    scrollHeight: number;
    clientHeight: number;
  }>;
  overlaps: Array<{ covered: string; coveredBy: string; coveredText: string }>;
  smallTargets: Array<{ selector: string; width: number; height: number; text: string }>;
}

/** Finds a mobile menu toggle that is safe to press and marks it for the click. */
export const MENU_FIND_PROBE = String.raw`(function () {
  ${HELPERS}
  var candidates = document.querySelectorAll('button[aria-controls][aria-expanded="false"], [role="button"][aria-controls][aria-expanded="false"]');
  for (var i = 0; i < candidates.length; i++) {
    var el = candidates[i];
    if (!__br.visible(el)) continue;
    if (el.tagName === "A" && el.getAttribute("href")) continue;
    if (el.tagName === "BUTTON" && el.form && (el.getAttribute("type") || "submit").toLowerCase() !== "button") continue;
    var label = ((el.getAttribute("aria-label") || "") + " " + (el.getAttribute("title") || "") + " " + (el.textContent || "")).toLowerCase();
    var inNav = !!el.closest("header, nav, [role=navigation], [role=banner]");
    if (!/menu|navigation|\bnav\b|\u2630/.test(label) && !inNav) continue;
    var target = document.getElementById(el.getAttribute("aria-controls") || "");
    if (!target || __br.visible(target)) continue;
    el.setAttribute("data-bugradar-menu-probe", "1");
    return { label: label.replace(/\s+/g, " ").trim().slice(0, 60), controls: el.getAttribute("aria-controls"), selector: __br.sel(el) };
  }
  return null;
})()`;

export const MENU_CHECK_PROBE = String.raw`(function () {
  ${HELPERS}
  var el = document.querySelector('[data-bugradar-menu-probe="1"]');
  if (!el) return null;
  var target = document.getElementById(el.getAttribute("aria-controls") || "");
  return { expanded: el.getAttribute("aria-expanded"), targetVisible: !!(target && __br.visible(target)) };
})()`;

export const MENU_CLEANUP_PROBE = String.raw`(function () {
  var el = document.querySelector('[data-bugradar-menu-probe="1"]');
  if (el) el.removeAttribute("data-bugradar-menu-probe");
  return true;
})()`;

export function axeRunScript(options: unknown): string {
  return String.raw`(function (options) {
  return window.axe.run(document, options).then(function (results) {
    return results.violations.map(function (v) {
      return {
        id: v.id, impact: v.impact || null, help: v.help, description: v.description, helpUrl: v.helpUrl,
        tags: v.tags, nodeCount: v.nodes.length,
        nodes: v.nodes.slice(0, 5).map(function (n) {
          return { target: n.target.map(String).slice(0, 3), html: String(n.html || "").slice(0, 300), failureSummary: String(n.failureSummary || "").slice(0, 500) };
        })
      };
    });
  });
})(${JSON.stringify(options)})`;
}

export interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  description: string;
  helpUrl: string;
  tags: string[];
  nodeCount: number;
  nodes: Array<{ target: string[]; html: string; failureSummary: string }>;
}

// ---------------------------------------------------------------------------
// Performance (lab). The init script runs before any page script so the
// observers see the whole load; the read probe runs right after load, before
// any other check touches the page (resizing would add layout shifts).
// ---------------------------------------------------------------------------
export const PERF_INIT_SCRIPT = String.raw`(function () {
  if (window.__bugradarPerf) return;
  var store = { fcp: null, lcp: null, lcpSize: 0, lcpTag: null, lcpUrl: null, shifts: [], longTasks: [], observers: [] };
  try {
    Object.defineProperty(window, "__bugradarPerf", { value: store, enumerable: false, configurable: false, writable: false });
  } catch (e) {
    return;
  }
  function observe(type, callback) {
    try {
      var po = new PerformanceObserver(function (list) {
        var entries = list.getEntries();
        for (var i = 0; i < entries.length; i++) callback(entries[i]);
      });
      po.observe({ type: type, buffered: true });
      store.observers.push({ po: po, cb: callback });
    } catch (e) {}
  }
  observe("paint", function (e) { if (e.name === "first-contentful-paint") store.fcp = e.startTime; });
  observe("largest-contentful-paint", function (e) {
    store.lcp = e.renderTime || e.loadTime || e.startTime;
    store.lcpSize = e.size || 0;
    store.lcpTag = e.element ? e.element.tagName.toLowerCase() : null;
    store.lcpUrl = e.url ? String(e.url).slice(0, 300) : null;
  });
  observe("layout-shift", function (e) {
    if (store.shifts.length < 500) store.shifts.push({ v: e.value, t: e.startTime, i: !!e.hadRecentInput });
  });
  observe("longtask", function (e) {
    if (store.longTasks.length < 500) store.longTasks.push({ s: e.startTime, d: e.duration });
  });
})();`;

export interface PerfProbeResult {
  supported: boolean;
  fcpMs: number | null;
  lcpMs: number | null;
  lcpTag: string | null;
  lcpUrl: string | null;
  cls: number | null;
  tbtMs: number | null;
  ttfbMs: number | null;
  domContentLoadedMs: number | null;
  loadEventMs: number | null;
  domNodes: number;
  renderBlocking: string[];
  oversizedImages: Array<{ src: string; natural: string; displayed: string }>;
}

export const PERF_READ_PROBE = String.raw`(function () {
  var store = window.__bugradarPerf;
  // Deliver entries the observers haven't processed yet, so the numbers don't race the read.
  if (store) {
    for (var o = 0; o < store.observers.length; o++) {
      try {
        var pending = store.observers[o].po.takeRecords();
        for (var p = 0; p < pending.length; p++) store.observers[o].cb(pending[p]);
      } catch (e) {}
    }
  }
  var nav = (performance.getEntriesByType("navigation") || [])[0] || null;
  var out = {
    supported: !!store,
    fcpMs: store && store.fcp != null ? Math.round(store.fcp) : null,
    lcpMs: store && store.lcp != null ? Math.round(store.lcp) : null,
    lcpTag: store ? store.lcpTag : null,
    lcpUrl: store ? store.lcpUrl : null,
    cls: null,
    tbtMs: null,
    ttfbMs: nav ? Math.round(nav.responseStart) : null,
    domContentLoadedMs: nav && nav.domContentLoadedEventEnd ? Math.round(nav.domContentLoadedEventEnd) : null,
    loadEventMs: nav && nav.loadEventEnd ? Math.round(nav.loadEventEnd) : null,
    domNodes: document.getElementsByTagName("*").length,
    renderBlocking: [],
    oversizedImages: []
  };
  if (store) {
    // CLS: largest session window (gap < 1 s, window < 5 s), ignoring shifts after input.
    var best = 0, current = 0, first = 0, last = 0;
    for (var i = 0; i < store.shifts.length; i++) {
      var s = store.shifts[i];
      if (s.i) continue;
      if (current > 0 && s.t - last < 1000 && s.t - first < 5000) {
        current += s.v;
      } else {
        current = s.v;
        first = s.t;
      }
      last = s.t;
      if (current > best) best = current;
    }
    out.cls = Math.round(best * 1000) / 1000;
    // TBT: blocking part (over 50 ms) of long tasks after first contentful paint.
    var from = store.fcp != null ? store.fcp : 0;
    var tbt = 0;
    for (var j = 0; j < store.longTasks.length; j++) {
      var t = store.longTasks[j];
      if (t.s + t.d <= from) continue;
      var start = Math.max(t.s, from);
      var blocking = t.s + t.d - start - 50;
      if (blocking > 0) tbt += blocking;
    }
    out.tbtMs = Math.round(tbt);
  }
  var heads = document.head ? document.head.querySelectorAll("script[src]") : [];
  for (var k = 0; k < heads.length && out.renderBlocking.length < 10; k++) {
    var sc = heads[k];
    var type = (sc.getAttribute("type") || "").toLowerCase();
    if (sc.async || sc.defer || type === "module") continue;
    out.renderBlocking.push(String(sc.src).slice(0, 300));
  }
  var images = document.images || [];
  for (var m = 0; m < images.length && out.oversizedImages.length < 10; m++) {
    var img = images[m];
    if (!img.complete || !img.naturalWidth) continue;
    var r = img.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    var dpr = window.devicePixelRatio || 1;
    if (img.naturalWidth >= r.width * dpr * 2 && img.naturalHeight >= r.height * dpr * 2 && img.naturalWidth * img.naturalHeight > 400000) {
      out.oversizedImages.push({
        src: String(img.currentSrc || img.src).slice(0, 300),
        natural: img.naturalWidth + "x" + img.naturalHeight,
        displayed: Math.round(r.width) + "x" + Math.round(r.height)
      });
    }
  }
  return out;
})()`;

// ---------------------------------------------------------------------------
// SEO and mixed content (read-only).
// ---------------------------------------------------------------------------
export interface SeoProbeResult {
  title: string | null;
  description: string | null;
  canonicals: string[];
  robots: string | null;
  viewport: string | null;
  h1Count: number;
  lang: string | null;
  ogTitle: boolean;
  ogImage: boolean;
  jsonLd: number;
  jsonLdErrors: string[];
}

export const SEO_PROBE = String.raw`(function () {
  function meta(name) {
    var el = document.querySelector('meta[name="' + name + '" i]');
    return el ? (el.getAttribute("content") || "") : null;
  }
  function prop(name) {
    return !!document.querySelector('meta[property="' + name + '" i][content]');
  }
  var titleEl = document.querySelector("head title") || document.querySelector("title");
  var canon = document.querySelectorAll('link[rel~="canonical" i][href]');
  var canonicals = [];
  for (var i = 0; i < canon.length && canonicals.length < 10; i++) canonicals.push(String(canon[i].href).slice(0, 500));
  var errors = [];
  var ld = document.querySelectorAll('script[type="application/ld+json" i]');
  for (var j = 0; j < ld.length; j++) {
    try { JSON.parse(ld[j].textContent || ""); } catch (e) { if (errors.length < 5) errors.push(String(e && e.message || e).slice(0, 160)); }
  }
  return {
    title: titleEl ? (titleEl.textContent || "").replace(/\s+/g, " ").trim().slice(0, 300) : null,
    description: meta("description") === null ? null : meta("description").replace(/\s+/g, " ").trim().slice(0, 400),
    canonicals: canonicals,
    robots: meta("robots"),
    viewport: meta("viewport"),
    h1Count: document.querySelectorAll("h1").length,
    lang: document.documentElement.getAttribute("lang"),
    ogTitle: prop("og:title"),
    ogImage: prop("og:image"),
    jsonLd: ld.length,
    jsonLdErrors: errors
  };
})()`;

export interface MixedContentProbeResult {
  active: Array<{ tag: string; url: string }>;
  passive: Array<{ tag: string; url: string }>;
}

export const MIXED_CONTENT_PROBE = String.raw`(function () {
  var out = { active: [], passive: [] };
  if (location.protocol !== "https:") return out;
  function scan(selector, attr, bucket) {
    var nodes = document.querySelectorAll(selector);
    for (var i = 0; i < nodes.length && bucket.length < 20; i++) {
      var value = nodes[i].getAttribute(attr) || "";
      if (/^http:\/\//i.test(value.trim())) bucket.push({ tag: nodes[i].tagName.toLowerCase(), url: value.trim().slice(0, 300) });
    }
  }
  scan("script[src]", "src", out.active);
  scan('link[rel~="stylesheet" i][href]', "href", out.active);
  scan("iframe[src]", "src", out.active);
  scan("object[data]", "data", out.active);
  scan("embed[src]", "src", out.active);
  scan("img[src]", "src", out.passive);
  scan("video[src], audio[src], source[src]", "src", out.passive);
  return out;
})()`;
