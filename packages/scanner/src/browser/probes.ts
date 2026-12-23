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
