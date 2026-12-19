/* VicsTour carousel template — one renderer for the Studio page (browser) and the agent (Node).
 *
 * VicsTemplate.render(makeCanvas, photos, spec) -> { canvas, slides, width, height }
 *   makeCanvas(w, h)  returns a canvas with a 2D context (document.createElement or @napi-rs/canvas)
 *   photos            [{ img, w, h, label }]  img = anything drawImage accepts
 *   spec              { layout, bg, torn, labels, title, seed, bgCrop, bgTone, bgBlur }
 *   extras            { bgImage: { img, w, h } }  needed when spec.bg === "image"
 *     bgCrop {zoom >= 1, x 0..1, y 0..1}  which part of the image covers the whole strip
 *     bgTone -60..60   negative darkens, positive lightens;  bgBlur 0..20
 * The returned canvas is one long strip (slides * 1080) x 1350; cut it into 1080-wide slides.
 *
 * Layouts:  panorama  photos run across the slide edges, so swiping feels continuous
 *           grid      2–4 photos per slide, tidy collage
 *           polaroid  tilted instant-photo frames with tape, crossing slide edges
 *           single    one photo per slide, framed on the background
 */
(function (root) {
  "use strict";
  var SW = 1080, SH = 1350, MAX_SLIDES = 10;
  var FONT = "Caveat";

  var BGS = {
    white: { fill: "#ffffff", ink: "#1d1d1b", grain: 0 },
    paper: { fill: "#f2eee6", ink: "#2a2722", grain: 0.05 },
    grey:  { fill: "#d6d6d4", ink: "#1d1d1b", grain: 0.03 },
    black: { fill: "#121212", ink: "#f4f1ea", grain: 0.04 }
  };
  var LAYOUTS = ["panorama", "grid", "polaroid", "single"];
  var DEFAULTS = { layout: "panorama", bg: "paper", torn: true, labels: true, title: "", seed: 7 };

  function rng(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
  function ratioOf(p) { return clamp(p.w / p.h, 0.68, 1.6); }

  /* ---------- drawing helpers ---------- */

  function drawCover(ctx, p, x, y, w, h) {
    var r = p.w / p.h, tr = w / h, sx, sy, sw, sh;
    if (r > tr) { sh = p.h; sw = sh * tr; sx = (p.w - sw) / 2; sy = 0; }
    else { sw = p.w; sh = sw / tr; sx = 0; sy = (p.h - sh) / 2; }
    ctx.drawImage(p.img, sx, sy, sw, sh, x, y, w, h);
  }

  // rectangle path whose chosen edges are ragged like torn paper
  function edgePath(ctx, x, y, w, h, torn, rnd, amp) {
    var step = 13;
    function rough(x1, y1, x2, y2, on) {
      if (!on) { ctx.lineTo(x2, y2); return; }
      var len = Math.hypot(x2 - x1, y2 - y1), n = Math.max(2, Math.round(len / step));
      var nx = -(y2 - y1) / len, ny = (x2 - x1) / len;
      for (var i = 1; i < n; i++) {
        var t = i / n, d = (rnd() - 0.5) * amp + (rnd() < 0.15 ? (rnd() - 0.5) * amp * 1.6 : 0);
        ctx.lineTo(x1 + (x2 - x1) * t + nx * d, y1 + (y2 - y1) * t + ny * d);
      }
      ctx.lineTo(x2, y2);
    }
    torn = torn || {};
    ctx.beginPath();
    ctx.moveTo(x, y);
    rough(x, y, x + w, y, torn.t);
    rough(x + w, y, x + w, y + h, torn.r);
    rough(x + w, y + h, x, y + h, torn.b);
    rough(x, y + h, x, y, torn.l);
    ctx.closePath();
  }

  function shadow(ctx, on, dark) {
    ctx.shadowColor = on ? (dark ? "rgba(0,0,0,0.55)" : "rgba(40,30,20,0.28)") : "rgba(0,0,0,0)";
    ctx.shadowBlur = on ? 26 : 0;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = on ? 9 : 0;
  }

  // a photo piece: optional torn paper edge, optional slight rotation
  function piece(ctx, p, box, opt, rnd, theme) {
    var cx = box.x + box.w / 2, cy = box.y + box.h / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((opt.rot || 0) * Math.PI / 180);
    var x = -box.w / 2, y = -box.h / 2;
    var torn = opt.torn;
    if (torn) {
      // white paper fringe that peeks out behind the torn photo edge
      var seed = Math.floor(rnd() * 1e9);
      shadow(ctx, true, theme === "black");
      ctx.fillStyle = "#fbfaf5";
      edgePath(ctx, x - (torn.l ? 9 : 0), y - (torn.t ? 9 : 0), box.w + (torn.l ? 9 : 0) + (torn.r ? 9 : 0),
        box.h + (torn.t ? 9 : 0) + (torn.b ? 9 : 0), torn, rng(seed), 16);
      ctx.fill();
      shadow(ctx, false);
      ctx.save();
      edgePath(ctx, x, y, box.w, box.h, torn, rng(seed + 1), 10);
      ctx.clip();
      drawCover(ctx, p, x, y, box.w, box.h);
      ctx.restore();
    } else {
      shadow(ctx, opt.shadow !== false, theme === "black");
      ctx.fillStyle = "#000";
      ctx.fillRect(x, y, box.w, box.h);
      shadow(ctx, false);
      drawCover(ctx, p, x, y, box.w, box.h);
    }
    ctx.restore();
  }

  function polaroid(ctx, p, box, opt, rnd, theme, ink, showLabel) {
    var pad = Math.round(box.w * 0.055), bottom = Math.round(box.w * 0.26);
    var fw = box.w + pad * 2, fh = box.h + pad + bottom;
    ctx.save();
    ctx.translate(box.x + box.w / 2, box.y + (fh - pad) / 2);
    ctx.rotate((opt.rot || 0) * Math.PI / 180);
    var fx = -fw / 2, fy = -fh / 2;
    shadow(ctx, true, theme === "black");
    ctx.fillStyle = "#fcfbf7";
    ctx.fillRect(fx, fy, fw, fh);
    shadow(ctx, false);
    drawCover(ctx, p, fx + pad, fy + pad, box.w, box.h);
    // faint inner edge so the photo sits in the frame
    ctx.strokeStyle = "rgba(0,0,0,0.08)";
    ctx.lineWidth = 2;
    ctx.strokeRect(fx + pad, fy + pad, box.w, box.h);
    if (showLabel && p.label) {
      ctx.fillStyle = "#2b2824";
      ctx.font = "600 " + Math.round(Math.max(bottom * 0.56, 48)) + "px " + FONT;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(p.label, 0, fy + pad + box.h + bottom * 0.52, fw - pad * 2);
    }
    // a strip of tape over the top edge
    ctx.rotate(((rnd() - 0.5) * 10) * Math.PI / 180);
    ctx.fillStyle = "rgba(233,222,196,0.82)";
    var tw = fw * 0.34, th = Math.round(fw * 0.075);
    edgePath(ctx, -tw / 2, fy - th * 0.55, tw, th, { l: 1, r: 1 }, rnd, 7);
    ctx.fill();
    ctx.restore();
  }

  var HALO = null; // set while rendering over a photo background, so labels stay readable
  function label(ctx, text, x, y, size, ink, rot, align) {
    if (!text) return;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((rot || 0) * Math.PI / 180);
    if (HALO) { ctx.shadowColor = HALO; ctx.shadowBlur = 14; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; }
    ctx.fillStyle = ink;
    ctx.font = "600 " + size + "px " + FONT;
    ctx.textAlign = align || "left";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 0, 0);
    ctx.restore();
  }

  // the post's title on slide 1, on a torn paper slip so it reads over any photo
  function titleSlip(ctx, text, rnd) {
    if (!text) return;
    var size = 86;
    ctx.font = "700 " + size + "px " + FONT;
    var tw = ctx.measureText(text).width, w = Math.min(tw + 90, SW - 140), h = size * 1.45;
    ctx.save();
    ctx.translate(70 + w / 2, 96 + h / 2);
    ctx.rotate(-2.2 * Math.PI / 180);
    shadow(ctx, true, false);
    ctx.fillStyle = "#fbfaf5";
    edgePath(ctx, -w / 2, -h / 2, w, h, { l: 1, r: 1 }, rnd, 12);
    ctx.fill();
    shadow(ctx, false);
    ctx.fillStyle = "#1d1d1b";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, 0, 4, w - 50);
    ctx.restore();
  }

  // the strip covered by one image: zoom + focus point decide the crop
  function cropRect(iw, ih, w, h, crop) {
    crop = crop || {};
    var zoom = clamp(+crop.zoom || 1, 1, 4);
    var sc = Math.max(w / iw, h / ih) * zoom;
    var vw = w / sc, vh = h / sc;
    var fx = clamp(crop.x == null ? 0.5 : +crop.x, 0, 1), fy = clamp(crop.y == null ? 0.5 : +crop.y, 0, 1);
    return { sx: (iw - vw) * fx, sy: (ih - vh) * fy, sw: vw, sh: vh };
  }

  function imageBackground(makeCanvas, ctx, w, h, bi, spec, strip) {
    var r = cropRect(bi.w, bi.h, w, h, spec.bgCrop);
    var blur = clamp(+spec.bgBlur || 0, 0, 20);
    if (blur > 0) {
      // soft focus by drawing small and scaling up: same look in the browser and in Node
      var k = 1 + blur * 0.9, sw = Math.max(8, Math.round(w / k)), sh = Math.max(8, Math.round(h / k));
      var small = makeCanvas(sw, sh), sc = small.getContext("2d");
      sc.imageSmoothingEnabled = true; sc.imageSmoothingQuality = "high";
      sc.drawImage(bi.img, r.sx, r.sy, r.sw, r.sh, 0, 0, sw, sh);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
      ctx.drawImage(small, 0, 0, sw, sh, 0, 0, w, h);
    } else {
      ctx.drawImage(bi.img, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
    }
    var tone = clamp(+spec.bgTone || 0, -60, 60);
    if (tone) {
      ctx.fillStyle = tone < 0 ? "rgba(0,0,0," + (-tone / 100) + ")" : "rgba(255,255,255," + (tone / 100) + ")";
      ctx.fillRect(0, 0, w, h);
    }
    // pick label ink from how bright the background came out
    var probe = makeCanvas(24, 6), pc = probe.getContext("2d");
    pc.drawImage(strip, 0, 0, w, h, 0, 0, 24, 6);
    var d = pc.getImageData(0, 0, 24, 6).data, sum = 0;
    for (var i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    var lum = sum / (d.length / 4) / 255;
    return lum > 0.55 ? { ink: "#1d1d1b", halo: "rgba(255,255,255,0.75)" } : { ink: "#f6f3ec", halo: "rgba(0,0,0,0.6)" };
  }

  function background(ctx, w, h, bg, rnd) {
    ctx.fillStyle = bg.fill;
    ctx.fillRect(0, 0, w, h);
    if (!bg.grain) return;
    // fine paper grain
    var dots = Math.round(w * h / 900);
    for (var i = 0; i < dots; i++) {
      var light = rnd() < 0.5;
      ctx.fillStyle = light ? "rgba(255,255,255," + bg.grain * 2 + ")" : "rgba(0,0,0," + bg.grain + ")";
      ctx.fillRect(rnd() * w, rnd() * h, 1.6, 1.6);
    }
  }

  /* ---------- layouts: each returns {slides, draw(ctx)} ---------- */

  // shared flow for panorama and polaroid: photos placed left to right over one long strip
  function flow(photos, rnd, sizes, margin, overlap, maxW) {
    var items = photos.map(function (p, i) {
      var big = i % 2 === 0;
      var h = SH * (big ? sizes[0] : sizes[1]) * (0.94 + rnd() * 0.12);
      var w = h * ratioOf(p);
      if (w > maxW) { w = maxW; h = w / ratioOf(p); }
      return { p: p, w: w, h: h, big: big };
    });
    var natural = margin * 2 + items.reduce(function (s, it) { return s + it.w; }, 0) - overlap * (items.length - 1);
    var slides = clamp(Math.ceil(natural / SW), Math.min(2, photos.length), MAX_SLIDES);
    var total = slides * SW;
    var gap = items.length > 1 ? (total - margin * 2 - items.reduce(function (s, it) { return s + it.w; }, 0)) / (items.length - 1) : 0;
    var x = items.length > 1 ? margin : (total - items[0].w) / 2;
    var up = rnd() < 0.5;
    items.forEach(function (it, i) {
      it.x = x;
      if (it.big) it.y = (SH - it.h) / 2 + (rnd() - 0.5) * 70;
      else { it.y = up ? 120 + rnd() * 40 : SH - it.h - 150 - rnd() * 40; up = !up; }
      x += it.w + gap;
    });
    nudgeSeams(items, total);
    return { items: items, slides: slides };
  }

  // keep slide edges from cutting a thin sliver off a photo
  function nudgeSeams(items, total) {
    var minPart = 110;
    items.forEach(function (it) {
      for (var s = SW; s < total; s += SW) {
        var left = s - it.x, right = it.x + it.w - s;
        if (left > 0 && right > 0) {
          if (left < minPart) it.x = s + 4;
          else if (right < minPart) it.x -= right + 4;
        }
      }
      it.x = clamp(it.x, 40, total - it.w - 40);
    });
  }

  var layouts = {
    panorama: function (photos, spec, rnd, theme) {
      var f = flow(photos, rnd, [0.74, 0.5], 70, 70, SW * 1.25);
      return {
        slides: f.slides,
        draw: function (ctx, ink) {
          // big photos first, small ones layered over them
          var order = f.items.filter(function (i) { return i.big; }).concat(f.items.filter(function (i) { return !i.big; }));
          order.forEach(function (it) {
            var torn = null;
            if (spec.torn) {
              torn = it.big ? { l: rnd() < 0.6, r: rnd() < 0.6 } : { t: rnd() < 0.5, b: rnd() < 0.5, l: rnd() < 0.4, r: rnd() < 0.4 };
              if (!torn.l && !torn.r && !torn.t && !torn.b) torn.r = true;
            }
            piece(ctx, it.p, it, { torn: torn, rot: it.big ? 0 : (rnd() - 0.5) * 3.2 }, rnd, theme);
          });
          if (spec.labels) f.items.forEach(function (it) {
            if (!it.p.label) return;
            var below = it.y + it.h + 80 < SH - 20;
            var ly = below ? it.y + it.h + 56 : it.y - 46;
            if (ly < 60) return;
            label(ctx, it.p.label, it.x + 18, ly, 78, ink, (rnd() - 0.5) * 6);
          });
        }
      };
    },

    polaroid: function (photos, spec, rnd, theme) {
      var f = flow(photos, rnd, [0.56, 0.48], 100, 20, SW * 0.78);
      f.items.forEach(function (it) {
        var bottom = it.w * 0.26;
        it.y = clamp(it.y, 90, SH - it.h - bottom - 90);
      });
      return {
        slides: f.slides,
        draw: function (ctx, ink) {
          f.items.forEach(function (it, i) {
            var rot = (i % 2 ? 1 : -1) * (2.5 + rnd() * 4);
            polaroid(ctx, it.p, it, { rot: rot }, rnd, theme, ink, spec.labels);
          });
        }
      };
    },

    grid: function (photos, spec, rnd, theme) {
      var n = photos.length, groups = [];
      // a carousel needs at least two slides, so 2–4 photos split over two slides
      var slides = clamp(Math.ceil(n / 4), Math.min(2, n), MAX_SLIDES);
      var base = Math.floor(n / slides), extra = n % slides, k = 0;
      for (var s = 0; s < slides; s++) {
        var c = Math.min(4, base + (s < extra ? 1 : 0));
        groups.push(photos.slice(k, k + c));
        k += c;
      }
      var m = 64, g = 16;
      return {
        slides: slides,
        draw: function (ctx, ink) {
          groups.forEach(function (grp, s) {
            var ox = s * SW + m, oy = m + (spec.labels ? 0 : 0), W = SW - m * 2, H = SH - m * 2 - (spec.labels ? 70 : 0);
            var cells = cellsFor(grp, ox, oy, W, H, g);
            cells.forEach(function (c, i) {
              var torn = null;
              if (spec.torn && i === 0 && s > 0) torn = { l: true };
              if (spec.torn && i === cells.length - 1 && s < groups.length - 1) torn = { r: true };
              piece(ctx, grp[i], c, { torn: torn, shadow: false }, rnd, theme);
            });
            if (spec.labels) {
              var words = grp.map(function (p) { return p.label; }).filter(Boolean);
              if (words.length) label(ctx, words.join(" · "), s * SW + m + 6, SH - m - 22, 66, ink, -1.2);
            }
          });
        }
      };
    },

    single: function (photos, spec, rnd, theme) {
      var slides = clamp(photos.length, 1, MAX_SLIDES);
      return {
        slides: slides,
        draw: function (ctx, ink) {
          photos.slice(0, slides).forEach(function (p, s) {
            var maxW = SW - 150, maxH = SH - 150 - (spec.labels && p.label ? 110 : 0);
            var r = p.w / p.h, w = maxW, h = w / r;
            if (h > maxH) { h = maxH; w = h * r; }
            var box = { x: s * SW + (SW - w) / 2, y: (SH - h) / 2 - (spec.labels && p.label ? 45 : 0), w: w, h: h };
            var torn = spec.torn ? { t: true, b: true } : null;
            piece(ctx, p, box, { torn: torn }, rnd, theme);
            if (spec.labels && p.label) label(ctx, p.label, s * SW + SW / 2, box.y + h + 80, 76, ink, -1.5, "center");
          });
        }
      };
    }
  };

  function cellsFor(grp, x, y, W, H, g) {
    var n = grp.length, portrait = function (p) { return p.h > p.w; };
    if (n === 1) return [{ x: x, y: y, w: W, h: H }];
    if (n === 2) {
      if (portrait(grp[0]) && portrait(grp[1])) return [{ x: x, y: y, w: (W - g) / 2, h: H }, { x: x + (W + g) / 2, y: y, w: (W - g) / 2, h: H }];
      return [{ x: x, y: y, w: W, h: (H - g) / 2 }, { x: x, y: y + (H + g) / 2, w: W, h: (H - g) / 2 }];
    }
    if (n === 3) {
      var lw = W * 0.56;
      return [{ x: x, y: y, w: lw, h: H },
        { x: x + lw + g, y: y, w: W - lw - g, h: (H - g) / 2 },
        { x: x + lw + g, y: y + (H + g) / 2, w: W - lw - g, h: (H - g) / 2 }];
    }
    var cw = (W - g) / 2, ch = (H - g) / 2;
    return [{ x: x, y: y, w: cw, h: ch }, { x: x + cw + g, y: y, w: cw, h: ch },
      { x: x, y: y + ch + g, w: cw, h: ch }, { x: x + cw + g, y: y + ch + g, w: cw, h: ch }];
  }

  function normalize(spec) {
    var s = {};
    for (var k in DEFAULTS) s[k] = DEFAULTS[k];
    for (var j in (spec || {})) if (spec[j] !== undefined && spec[j] !== null) s[j] = spec[j];
    if (LAYOUTS.indexOf(s.layout) < 0) s.layout = DEFAULTS.layout;
    if (!BGS[s.bg] && s.bg !== "image") s.bg = DEFAULTS.bg;
    s.seed = (s.seed | 0) || 1;
    return s;
  }

  function plan(photos, spec) {
    spec = normalize(spec);
    var list = photos.slice(0, MAX_SLIDES * 4);
    if (spec.layout !== "grid") list = list.slice(0, spec.layout === "single" ? MAX_SLIDES : 12);
    var rnd = rng(spec.seed);
    return { spec: spec, rnd: rnd, plan: layouts[spec.layout](list, spec, rnd, spec.bg) };
  }

  function render(makeCanvas, photos, spec, extras) {
    if (!photos.length) throw new Error("no photos");
    spec = normalize(spec);
    var bi = extras && extras.bgImage;
    if (spec.bg === "image" && !(bi && bi.img)) spec.bg = "paper";
    var pl = plan(photos, spec), s = pl.spec;
    var w = pl.plan.slides * SW, canvas = makeCanvas(w, SH), ctx = canvas.getContext("2d");
    var ink, theme = s.bg;
    if (s.bg === "image") {
      var look = imageBackground(makeCanvas, ctx, w, SH, bi, s, canvas);
      ink = look.ink; HALO = look.halo; theme = look.ink === "#1d1d1b" ? "paper" : "black";
    } else {
      background(ctx, w, SH, BGS[s.bg], rng(s.seed + 99));
      ink = BGS[s.bg].ink; HALO = null;
    }
    try { pl.plan.draw(ctx, ink, theme); } finally { HALO = null; }
    titleSlip(ctx, s.title, rng(s.seed + 5));
    return { canvas: canvas, slides: pl.plan.slides, width: w, height: SH, spec: s };
  }

  function slideCount(photos, spec) { return plan(photos, normalize(spec)).plan.slides; }

  var api = { render: render, normalize: normalize, cropRect: cropRect, slideCount: slideCount, LAYOUTS: LAYOUTS, BGS: BGS, DEFAULTS: DEFAULTS,
    SLIDE_W: SW, SLIDE_H: SH, MAX_SLIDES: MAX_SLIDES, FONT: FONT };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.VicsTemplate = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
