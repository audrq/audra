// Galaxy view of window.BRAIN_DATA. Plain canvas, no dependencies; note text only ever goes through textContent.
(function () {
  "use strict";

  const STRINGS = {
    tr: {
      pageTitle: "Audra beyin",
      skyLabel: "Notların galaksi görünümü. Ok tuşları döndürür, artı ve eksi yakınlaştırır. Notlara arama listesinden de ulaşılır.",
      search: "Notlarda ara",
      clear: "Temizle",
      results: "Sonuçlar",
      legend: "Not türleri",
      reset: "Görünümü sıfırla",
      pause: "Hareketi durdur",
      resume: "Hareketi başlat",
      close: "Kapat",
      loose: "Genel dersler",
      browse: "Bir küme seçin ya da yazmaya başlayın",
      found: n => n + " sonuç",
      inScope: n => n + " not",
      none: query => "“" + query + "” için sonuç yok. Daha kısa bir sözcük deneyin.",
      empty: "Henüz gösterilecek not yok.",
      more: n => n + " not daha göster",
      leaveScope: name => name + " kümesinden çık",
      type: "Tür",
      project: "Proje",
      date: "Tarih",
      source: "Kaynak",
      noDate: "Tarihsiz",
      truncated: "Metnin yalnız başı gösteriliyor.",
      tags: "Etiketler",
      links: n => (n ? "Bağlı notlar (" + n + ")" : "Bağlı not yok"),
      types: { card: "Kart", lesson: "Ders", decision: "Karar", session: "Oturum" },
    },
  };
  const LANG = "tr";
  const T = STRINGS[LANG];

  const TYPES = ["card", "decision", "lesson", "session"];
  const SIZE = { card: 5.2, decision: 3.9, lesson: 4.1, session: 3.1 };
  const PALETTE = [
    [240, 176, 98], [116, 180, 232], [104, 205, 170], [238, 128, 106], [186, 207, 110], [232, 150, 178],
    [92, 200, 214], [214, 160, 126],
  ];
  const LOOSE_COLOR = [232, 226, 208];
  const STAR = "243,217,164";
  const COMPACT = 720;
  const PAGE = 60;
  const NEAR = 12;
  const TAU = Math.PI * 2;

  const $ = id => document.getElementById(id);
  const sky = $("sky");
  const ctx = sky.getContext("2d", { alpha: false });
  const query = $("query");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");

  const clamp = (value, low, high) => Math.min(high, Math.max(low, value));
  const rgba = (color, alpha) => "rgba(" + color.map(Math.round).join(",") + "," + alpha + ")";
  const mix = (color, other, amount) => color.map((value, i) => value + (other[i] - value) * amount);

  function hash(text) {
    let value = 2166136261;
    for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
    return value >>> 0;
  }
  function randomFrom(seed) {
    let state = seed | 0;
    return () => {
      state = (state + 0x6d2b79f5) | 0;
      let t = Math.imul(state ^ (state >>> 15), 1 | state);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const spread = random => random() + random() + random() - 1.5;

  // All four Turkish i letters become one, and accents are dropped, so "İ", "I", "ı" and "i" find each other.
  const fold = text => text.replace(/[İIı]/g, "i").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const wordsOf = text => fold(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const indexed = text => " " + wordsOf(text).join(" ") + " ";

  const dateFormat = new Intl.DateTimeFormat(LANG, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  function showDate(value) {
    if (!value) return T.noDate;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? String(value || "") : dateFormat.format(date);
  }

  // Notes without a date come last.
  const newerFirst = (a, b) => (b.raw.date || "").localeCompare(a.raw.date || "");

  // ---------------------------------------------------------------- model

  function buildModel(data) {
    const clusters = data.projects.map((project, i) => ({
      id: project.id, name: project.name, notes: [],
      color: PALETTE[i] || hueColor(i),
    }));
    const byProject = new Map(clusters.map(cluster => [cluster.id, cluster]));
    const loose = { id: null, name: T.loose, notes: [], color: LOOSE_COLOR };
    const byId = new Map();
    const notes = data.notes.map(raw => {
      const cluster = byProject.get(raw.project) || loose;
      const type = TYPES.includes(raw.type) ? raw.type : "session";
      const tags = raw.tags || [];
      const note = {
        raw, type, tags, cluster, title: String(raw.title || ""), links: [], lit: 1, goal: 1, x: 0, y: 0, z: 0, sx: 0, sy: 0, depth: 0,
        find: {
          title: indexed(String(raw.title || "")), tags: indexed(tags.join(" ")), project: indexed(cluster.name),
          type: indexed(T.types[type]), text: indexed(String(raw.text || "")),
        },
      };
      cluster.notes.push(note);
      byId.set(raw.id, note);
      return note;
    });
    const links = [];
    for (const raw of data.links) {
      const from = byId.get(raw.from);
      const to = byId.get(raw.to);
      if (!from || !to || from === to) continue;
      const link = { from, to, reason: raw.reason };
      links.push(link);
      from.links.push({ note: to, reason: raw.reason, link });
      to.links.push({ note: from, reason: raw.reason, link });
    }
    const used = [loose, ...clusters].filter(cluster => cluster.notes.length);
    used.forEach(shapeCluster);
    placeClusters(used);
    return { clusters: used, notes, inner: links.filter(l => l.from.cluster === l.to.cluster), outer: links.filter(l => l.from.cluster !== l.to.cluster) };
  }

  function hueColor(i) {
    const hue = (i * 137.5 + 20) % 360;
    const part = n => {
      const k = (n + hue / 30) % 12;
      return 255 * (0.68 - 0.26 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return [part(0), part(8), part(4)];
  }

  // Cards sit at the core; the rest follow the arms from newest to oldest.
  function shapeCluster(cluster) {
    const random = randomFrom(hash(String(cluster.id)));
    const count = cluster.notes.length;
    cluster.radius = 46 + 13 * Math.sqrt(count);
    cluster.arms = 2 + Math.floor(random() * 2);
    cluster.twist = (random() < 0.5 ? -1 : 1) * (3 + random() * 1.4);
    cluster.speed = Math.sign(cluster.twist) * -0.011;
    cluster.phase = random() * TAU;
    const tilt = 0.12 + random() * 0.5;
    const way = random() * TAU;
    const n = [Math.sin(tilt) * Math.cos(way), Math.cos(tilt), Math.sin(tilt) * Math.sin(way)];
    const flat = Math.hypot(n[0], n[1]);
    const u = [n[1] / flat, -n[0] / flat, 0];
    cluster.n = n;
    cluster.u = u;
    cluster.v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];

    const onArm = (t, loose) => {
      const reach = cluster.radius * (0.13 + 0.87 * Math.pow(t, 0.62));
      const arm = Math.floor(random() * cluster.arms) / cluster.arms * TAU;
      const angle = arm + t * cluster.twist + spread(random) * loose;
      return [
        Math.cos(angle) * reach + spread(random) * 7,
        Math.sin(angle) * reach + spread(random) * 7,
        spread(random) * cluster.radius * 0.13 * (1.3 - t),
      ];
    };
    cluster.notes.sort((a, b) => (b.type === "card") - (a.type === "card") || newerFirst(a, b));
    cluster.notes.forEach((note, i) => {
      // Try a few spots and keep the roomiest, so points stay separately clickable.
      let best = null;
      for (let attempt = 0; attempt < 7; attempt += 1) {
        const at = onArm((i + 0.5) / count, 0.75);
        let room = Infinity;
        for (let j = Math.max(0, i - 60); j < i; j += 1) {
          const other = cluster.notes[j].local;
          room = Math.min(room, Math.hypot(at[0] - other[0], at[1] - other[1]));
        }
        if (!best || room > best.room) best = { at, room };
      }
      note.local = best.at;
    });
    cluster.onArm = onArm;
    cluster.random = random;
  }

  function placeClusters(clusters) {
    clusters.forEach((cluster, i) => {
      const random = cluster.random;
      let away = 0;
      const angle = i * 2.39996 + 0.5;
      for (;;) {
        cluster.x = Math.cos(angle) * away * 1.18;
        cluster.z = Math.sin(angle) * away;
        const x = cluster.x;
        const z = cluster.z;
        if (clusters.slice(0, i).every(o => Math.hypot(o.x - x, o.z - z) > (o.radius + cluster.radius) * 1.12)) break;
        away += 12;
      }
      cluster.y = (random() - 0.5) * cluster.radius * 1.5;
    });
    const middle = axis => clusters.reduce((sum, c) => sum + c[axis], 0) / clusters.length;
    for (const axis of ["x", "y", "z"]) {
      const offset = middle(axis);
      for (const cluster of clusters) cluster[axis] -= offset;
    }
  }

  const data = window.BRAIN_DATA || {};
  const model = buildModel({ projects: data.projects || [], notes: data.notes || [], links: data.links || [] });
  const extent = model.clusters.reduce((far, c) => Math.max(far, Math.hypot(c.x, c.y, c.z) + c.radius), 100);

  // ---------------------------------------------------------------- sprites

  function surface(size, paint) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = size;
    const c = canvas.getContext("2d");
    c.translate(size / 2, size / 2);
    paint(c, size / 2);
    return canvas;
  }

  function glow(c, half, color, strength) {
    const gradient = c.createRadialGradient(0, 0, 0, 0, 0, half);
    gradient.addColorStop(0, rgba(color, strength));
    gradient.addColorStop(0.22, rgba(color, strength * 0.42));
    gradient.addColorStop(0.55, rgba(color, strength * 0.1));
    gradient.addColorStop(1, rgba(color, 0));
    c.fillStyle = gradient;
    c.fillRect(-half, -half, half * 2, half * 2);
  }

  // The shape has a radius of r; the sprite leaves room around it for the glow.
  function paintShape(c, r, type, color) {
    const bright = rgba(mix(color, [255, 255, 255], 0.62), 1);
    c.fillStyle = bright;
    c.strokeStyle = bright;
    c.beginPath();
    if (type === "card") {
      const long = r * 1.95;
      const waist = r * 0.36;
      for (let i = 0; i < 8; i += 1) {
        const reach = i % 2 ? waist : long;
        c.lineTo(Math.sin(i * Math.PI / 4) * reach, -Math.cos(i * Math.PI / 4) * reach);
      }
      c.fill();
      c.beginPath();
      c.arc(0, 0, r * 0.52, 0, TAU);
      c.fill();
    } else if (type === "decision") {
      c.moveTo(0, -r * 1.2);
      c.lineTo(r * 0.95, 0);
      c.lineTo(0, r * 1.2);
      c.lineTo(-r * 0.95, 0);
      c.fill();
    } else if (type === "lesson") {
      c.lineWidth = r * 0.32;
      c.arc(0, 0, r * 0.95, 0, TAU);
      c.stroke();
      c.beginPath();
      c.arc(0, 0, r * 0.3, 0, TAU);
      c.fill();
    } else {
      c.arc(0, 0, r * 0.72, 0, TAU);
      c.fill();
    }
  }

  const SPRITE_ROOM = 5;
  const GLOW = { card: 0.62, decision: 0.4, lesson: 0.34, session: 0.42 };
  for (const cluster of model.clusters) {
    cluster.sprites = {};
    for (const type of TYPES) {
      cluster.sprites[type] = [48, 200].map(size => surface(size, (c, half) => {
        glow(c, half, cluster.color, GLOW[type]);
        paintShape(c, half / SPRITE_ROOM, type, cluster.color);
      }));
    }
    cluster.core = surface(128, (c, half) => glow(c, half, mix(cluster.color, [255, 244, 224], 0.55), 0.5));
    // Soft haze that follows the same arms as the notes; drawn lying in the plane of the disc.
    const puff = surface(64, (c, half) => glow(c, half, cluster.color, 0.16));
    cluster.haze = surface(384, (c, half) => {
      const scale = half / (cluster.radius * 1.35);
      glow(c, half, cluster.color, 0.2);
      c.globalCompositeOperation = "lighter";
      for (let i = 0; i < 230; i += 1) {
        const t = cluster.random();
        const at = cluster.onArm(t, 0.62);
        const size = (18 + cluster.random() * 44) * (1.15 - t * 0.4);
        c.globalAlpha = 0.75 - t * 0.5;
        c.drawImage(puff, at[0] * scale - size / 2, at[1] * scale - size / 2, size, size);
      }
    });
    const amount = Math.round(clamp(3600 / model.clusters.length, 40, 300));
    cluster.dust = Array.from({ length: amount }, () => {
      const at = cluster.onArm(Math.pow(cluster.random(), 0.8) * 1.12, 1.25);
      at.push(0.12 + Math.pow(cluster.random(), 3) * 0.6);
      return at;
    });
    cluster.dustColor = rgba(mix(cluster.color, [255, 255, 255], 0.35), 1);
    cluster.lit = cluster.litGoal = 1;
  }

  const skyRandom = randomFrom(7);
  const farStars = Array.from({ length: 1700 }, () => {
    const y = skyRandom() * 2 - 1;
    const angle = skyRandom() * TAU;
    const flat = Math.sqrt(1 - y * y);
    return [Math.cos(angle) * flat, y, Math.sin(angle) * flat, 0.1 + Math.pow(skyRandom(), 5) * 0.75, skyRandom() < 0.12 ? 1.6 : 1];
  });
  const fieldStars = Array.from({ length: 420 }, () => [
    spread(skyRandom) * extent * 2, spread(skyRandom) * extent * 1.2, spread(skyRandom) * extent * 2, 0.14 + skyRandom() * 0.3,
  ]);

  function glyph(type, color) {
    const canvas = document.createElement("canvas");
    const ratio = Math.max(2, Math.ceil(devicePixelRatio || 1));
    canvas.width = canvas.height = 20 * ratio;
    canvas.className = "glyph";
    canvas.setAttribute("aria-hidden", "true");
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);
    c.translate(10, 10);
    paintShape(c, 4.6, type, color);
    return canvas;
  }

  // ---------------------------------------------------------------- camera

  const HOME = { yaw: 0.35, pitch: 0.72 };
  const view = { w: 1, h: 1, ratio: 1, focal: 1, compact: false };
  // The free area keeps the subject clear of the list and the panel.
  const camera = { x: 0, y: 0, z: 0, yaw: HOME.yaw - 0.35, pitch: HOME.pitch, dist: 1000, cx: 0, cy: 0 };
  const goal = { x: 0, y: 0, z: 0, yaw: HOME.yaw, pitch: HOME.pitch, dist: 1000, cx: 0, cy: 0 };
  const EASED = ["x", "y", "z", "yaw", "pitch", "cx", "cy"];
  let follow = null;
  let atHome = true;
  let homeDist = 1000;
  let spin = 0;
  let turn = null;

  function freeArea() {
    const panelOpen = !$("panel").hidden;
    const area = { left: 0, right: view.w, top: 0, bottom: view.h };
    if (view.compact) {
      area.top = 56;
      area.bottom = panelOpen ? view.h * 0.44 : view.h - 84;
    } else {
      if (!$("drop").hidden) area.left = 344;
      if (panelOpen) area.right = view.w - 384;
      area.bottom -= 32;
    }
    return area;
  }

  function aim() {
    const area = freeArea();
    goal.cx = (area.left + area.right) / 2;
    goal.cy = (area.top + area.bottom) / 2;
  }

  function fitDistance() {
    const area = freeArea();
    const halfW = (area.right - area.left) / 2 - (view.compact ? 4 : 32);
    const halfH = (area.bottom - area.top) / 2 - (view.compact ? 20 : 16);
    const pitch = homePitch();
    const [cp, sp] = [Math.cos(pitch), Math.sin(pitch)];
    // The view drifts around, so it has to fit from every side.
    const sides = Array.from({ length: 12 }, (_, i) => [Math.cos(i * TAU / 12), Math.sin(i * TAU / 12)]);
    let dist = 150;
    for (let i = 0; i < 160; i += 1, dist *= 1.04) {
      const fits = sides.every(([cy, sy]) => model.clusters.every(c => {
        const flat = c.x * sy + c.z * cy;
        const depth = dist - (c.y * sp + flat * cp);
        if (depth < c.radius) return false;
        const scale = view.focal / depth;
        const label = view.compact ? 0 : 80;
        return Math.abs((c.x * cy - c.z * sy) * scale) + c.radius * scale + label < halfW
          && Math.abs((c.y * cp - flat * sp) * scale) + c.radius * scale * 0.8 < halfH;
      }));
      if (fits) break;
    }
    return dist;
  }
  const homePitch = () => (view.compact ? 1.05 : HOME.pitch);

  // Adapts to a new free area without undoing the drift.
  function refit() {
    aim();
    homeDist = fitDistance();
    if (atHome) Object.assign(goal, { pitch: homePitch(), dist: homeDist });
    wake();
  }

  function goHome() {
    follow = null;
    atHome = true;
    refit();
    // Take the short way round after a long drift.
    camera.yaw -= Math.round((camera.yaw - HOME.yaw) / TAU) * TAU;
    Object.assign(goal, { x: 0, y: 0, z: 0, yaw: HOME.yaw, pitch: homePitch(), dist: homeDist });
    wake();
  }

  function flyTo(target, dist) {
    atHome = false;
    follow = target;
    goal.dist = clamp(dist, 60, homeDist * 1.8);
    aim();
    wake();
  }
  const clusterDistance = cluster => cluster.radius * 2.5 * view.focal / Math.max(240, Math.min(goal.cx * 2, view.h, view.w));
  const flyToCluster = cluster => flyTo(cluster, clusterDistance(cluster));
  const flyToNote = (note, close) => flyTo(note, clusterDistance(note.cluster) * (close ? 0.62 : 0.95));

  function letGo() {
    follow = null;
    atHome = false;
  }

  function zoomAt(factor, px, py) {
    const next = clamp(goal.dist * factor, 60, homeDist * 1.8);
    const shift = (1 - next / goal.dist) * goal.dist / view.focal;
    goal.dist = next;
    pan((goal.cx - px) * shift, (goal.cy - py) * shift);
  }

  // Moves the target so the scene shifts by world units along the screen axes.
  function pan(right, down) {
    letGo();
    const [cy, sy, cp, sp] = [Math.cos(goal.yaw), Math.sin(goal.yaw), Math.cos(goal.pitch), Math.sin(goal.pitch)];
    goal.x -= right * cy + down * sy * sp;
    goal.y += down * cp;
    goal.z -= -right * sy + down * cy * sp;
    const far = Math.hypot(goal.x, goal.y, goal.z);
    if (far > extent) for (const axis of ["x", "y", "z"]) goal[axis] *= extent / far;
    wake();
  }

  function rotate(dx, dy) {
    goal.yaw -= dx * 0.005;
    goal.pitch = clamp(goal.pitch + dy * 0.005, -1.45, 1.45);
    atHome = false;
    wake();
  }

  function project(x, y, z, out) {
    const dx = x - camera.x;
    const dy = y - camera.y;
    const dz = z - camera.z;
    const flat = dx * turn.sy + dz * turn.cy;
    const depth = camera.dist - (dy * turn.sp + flat * turn.cp);
    out.depth = depth;
    if (depth < NEAR) return false;
    const scale = view.focal / depth;
    out.sx = camera.cx + (dx * turn.cy - dz * turn.sy) * scale;
    out.sy = camera.cy - (dy * turn.cp - flat * turn.sp) * scale;
    out.scale = scale;
    return true;
  }

  // ---------------------------------------------------------------- frame

  let frameId = 0;
  let last = 0;
  let paused = false;
  let held = false;
  let selected = null;
  let active = null;
  let hovered = null;
  let searching = false;
  let labels = [];
  let backdrop = null;

  const drifting = () => !paused && !calm.matches && !selected && !held;

  function wake() {
    if (!frameId && !document.hidden) frameId = requestAnimationFrame(frame);
  }

  function frame(now) {
    frameId = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    const moving = step(dt);
    draw();
    if (moving || drifting()) wake();
    else last = 0;
  }

  function step(dt) {
    const instant = calm.matches;
    if (drifting()) {
      spin += dt;
      // Turn the view only when nothing is being looked at closely.
      if (!follow && !searching && !hovered) goal.yaw += dt * 0.012;
    }
    placeNotes();
    if (follow) for (const axis of ["x", "y", "z"]) goal[axis] = follow[axis];
    const ease = instant ? 1 : 1 - Math.exp(-dt * (held ? 18 : 4.2));
    let moving = false;
    for (const key of EASED) {
      const gap = goal[key] - camera[key];
      if (Math.abs(gap) > (key === "yaw" || key === "pitch" ? 0.0004 : 0.05)) moving = true;
      camera[key] += gap * ease;
    }
    const ratio = Math.log(goal.dist / camera.dist);
    if (Math.abs(ratio) > 0.0006) moving = true;
    camera.dist *= Math.exp(ratio * ease);

    const fade = instant ? 1 : 1 - Math.exp(-dt * 8);
    const settle = item => {
      const gap = (item.litGoal ?? item.goal) - item.lit;
      if (Math.abs(gap) > 0.004) moving = true;
      item.lit += gap * fade;
    };
    model.notes.forEach(settle);
    model.clusters.forEach(settle);
    return moving;
  }

  function placeNotes() {
    for (const c of model.clusters) {
      const cos = Math.cos(c.phase + spin * c.speed);
      const sin = Math.sin(c.phase + spin * c.speed);
      c.a = c.u.map((value, i) => value * cos + c.v[i] * sin);
      c.b = c.v.map((value, i) => value * cos - c.u[i] * sin);
      for (const note of c.notes) toWorld(c, note.local, note);
    }
  }
  function toWorld(c, at, out) {
    out.x = c.x + c.a[0] * at[0] + c.b[0] * at[1] + c.n[0] * at[2];
    out.y = c.y + c.a[1] * at[0] + c.b[1] * at[1] + c.n[1] * at[2];
    out.z = c.z + c.a[2] * at[0] + c.b[2] * at[1] + c.n[2] * at[2];
  }

  function draw() {
    const { w, h, ratio } = view;
    turn = { cy: Math.cos(camera.yaw), sy: Math.sin(camera.yaw), cp: Math.cos(camera.pitch), sp: Math.sin(camera.pitch) };
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = backdrop;
    ctx.fillRect(0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";
    drawSky();
    for (const cluster of model.clusters) {
      cluster.visible = project(cluster.x, cluster.y, cluster.z, cluster);
      drawHaze(cluster);
    }
    for (const note of model.notes) note.visible = project(note.x, note.y, note.z, note);
    drawLinks();
    drawDust();
    drawNotes();
    ctx.globalCompositeOperation = "source-over";
    drawMarks();
    drawLabels();
    ctx.globalAlpha = 1;
    placeTip();
  }

  const spot = {};
  function drawSky() {
    const { w, h, focal } = view;
    ctx.fillStyle = "#cfdbe6";
    for (const [x, y, z, light, size] of farStars) {
      const flat = x * turn.sy + z * turn.cy;
      const depth = -(y * turn.sp + flat * turn.cp);
      if (depth < 0.15) continue;
      const sx = w / 2 + (x * turn.cy - z * turn.sy) / depth * focal;
      const sy = h / 2 - (y * turn.cp - flat * turn.sp) / depth * focal;
      if (sx < 0 || sy < 0 || sx > w || sy > h) continue;
      ctx.globalAlpha = light;
      ctx.fillRect(sx, sy, size, size);
    }
    for (const [x, y, z, light] of fieldStars) {
      if (!project(x, y, z, spot)) continue;
      const near = camera.dist / spot.depth;
      const size = clamp(near * 1.1, 0.7, 2.2);
      ctx.globalAlpha = clamp(light * near, 0.05, 0.6);
      ctx.fillRect(spot.sx, spot.sy, size, size);
    }
  }

  // How strongly something at this depth shows; nearer is brighter.
  const nearness = depth => clamp(Math.pow(camera.dist / depth, 1.4), 0.22, 1.25);

  function drawHaze(c) {
    if (!c.visible) return;
    const reach = c.radius * 1.35;
    const strength = clamp((c.depth - reach * 0.75) / reach, 0, 1) * nearness(c.depth) * (0.25 + 0.75 * c.lit);
    if (strength < 0.01) return;
    // Local linear view of the disc plane, including its perspective tilt.
    const axis = d => {
      const flat = d[0] * turn.sy + d[2] * turn.cy;
      const toward = (d[1] * turn.sp + flat * turn.cp) / c.depth;
      return [
        (d[0] * turn.cy - d[2] * turn.sy) * c.scale + (c.sx - camera.cx) * toward,
        -(d[1] * turn.cp - flat * turn.sp) * c.scale + (c.sy - camera.cy) * toward,
      ];
    };
    const a = axis(c.a);
    const b = axis(c.b);
    const r = view.ratio;
    ctx.globalAlpha = Math.min(1, strength * 0.85);
    ctx.setTransform(a[0] * r, a[1] * r, b[0] * r, b[1] * r, c.sx * r, c.sy * r);
    ctx.drawImage(c.haze, -reach, -reach, reach * 2, reach * 2);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    const core = c.radius * c.scale * 0.85;
    ctx.globalAlpha = Math.min(1, strength * 0.75);
    ctx.drawImage(c.core, c.sx - core / 2, c.sy - core / 2, core, core);
  }

  function drawDust() {
    for (const c of model.clusters) {
      if (!c.visible && camera.dist > c.radius * 3) continue;
      ctx.fillStyle = c.dustColor;
      const dim = 0.3 + 0.7 * c.lit;
      for (const at of c.dust) {
        toWorld(c, at, spot);
        if (!project(spot.x, spot.y, spot.z, spot)) continue;
        const size = clamp(spot.scale * 0.95, 0.7, 1.8);
        ctx.globalAlpha = Math.min(0.8, at[3] * nearness(spot.depth) * dim);
        ctx.fillRect(spot.sx, spot.sy, size, size);
      }
    }
  }

  function drawLinks() {
    const hush = (searching ? 0.4 : 1) * (selected ? 0.5 : 1);
    ctx.lineWidth = 0.8;
    for (const c of model.clusters) c.path = null;
    for (const { from, to } of model.inner) {
      if (!from.visible || !to.visible) continue;
      const c = from.cluster;
      if (!c.path) c.path = new Path2D();
      c.path.moveTo(from.sx, from.sy);
      c.path.lineTo(to.sx, to.sy);
    }
    for (const c of model.clusters) {
      if (!c.path) continue;
      ctx.strokeStyle = rgba(c.color, 1);
      ctx.globalAlpha = 0.2 * hush * nearness(Math.max(c.depth, camera.dist * 0.5)) * (0.4 + 0.6 * c.lit);
      ctx.stroke(c.path);
    }
    ctx.beginPath();
    for (const link of model.outer) curve(link);
    ctx.strokeStyle = "#9fb4c6";
    ctx.globalAlpha = 0.13 * hush;
    ctx.stroke();
    if (!selected) return;
    ctx.lineWidth = 1.3;
    ctx.globalAlpha = 0.75;
    ctx.strokeStyle = rgba(selected.cluster.color, 1);
    ctx.beginPath();
    for (const { link } of selected.links) {
      if (link.from.cluster !== link.to.cluster) curve(link);
      else if (link.from.visible && link.to.visible) {
        ctx.moveTo(link.from.sx, link.from.sy);
        ctx.lineTo(link.to.sx, link.to.sy);
      }
    }
    ctx.stroke();
  }

  function curve({ from, to }) {
    if (!from.visible || !to.visible) return;
    const lift = Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z) * 0.3;
    if (!project((from.x + to.x) / 2, (from.y + to.y) / 2 + lift, (from.z + to.z) / 2, spot)) return;
    ctx.moveTo(from.sx, from.sy);
    ctx.quadraticCurveTo(spot.sx, spot.sy, to.sx, to.sy);
  }

  function noteRadius(note) {
    return clamp(SIZE[note.type] * Math.pow(note.scale, 0.78), SIZE[note.type] * 0.5, 17);
  }

  function drawNotes() {
    const { w, h, ratio } = view;
    for (const note of model.notes) {
      if (!note.visible) continue;
      let radius = noteRadius(note);
      if (searching && note.goal === 1) radius *= 1 + 0.25 * note.lit;
      const half = radius * SPRITE_ROOM;
      if (note.sx < -half || note.sy < -half || note.sx > w + half || note.sy > h + half) continue;
      ctx.globalAlpha = Math.min(1, nearness(note.depth) * note.lit);
      const sprite = note.cluster.sprites[note.type][half * 2 * ratio > 64 ? 1 : 0];
      ctx.drawImage(sprite, note.sx - half, note.sy - half, half * 2, half * 2);
    }
  }

  function drawMarks() {
    for (const [note, light] of [[active, 0.7], [hovered, 0.6], [selected, 1]]) {
      if (!note || !note.visible) continue;
      ctx.globalAlpha = light;
      ctx.strokeStyle = "rgb(" + STAR + ")";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(note.sx, note.sy, noteRadius(note) * 2 + 5, 0, TAU);
      ctx.stroke();
    }
  }

  function drawLabels() {
    labels = [];
    const family = getFamily();
    const order = model.clusters.filter(c => c.visible).sort((a, b) => a.depth - b.depth);
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    for (const c of order) {
      const size = clamp(11 + c.scale * 4, 13, 18);
      const reach = c.radius * c.scale;
      ctx.font = "600 " + size + "px " + family;
      const width = ctx.measureText(c.name).width;
      const beside = { x: c.sx + reach * 0.82 + 10, y: c.sy + size * 0.35 };
      const below = { x: c.sx - width / 2, y: c.sy + reach * 0.8 + size };
      const above = { x: c.sx - width / 2, y: c.sy - reach * 0.8 - 4 };
      for (const at of view.compact ? [below, above] : [beside, below, above]) {
        const box = { x: at.x - 6, y: at.y - size - 4, w: width + 12, h: size + 12, cluster: c };
        if (box.x < 0 || box.x + box.w > view.w) continue;
        if (labels.some(o => box.x < o.x + o.w && o.x < box.x + box.w && box.y < o.y + o.h && o.y < box.y + box.h)) continue;
        labels.push(box);
        ctx.globalAlpha = clamp(nearness(c.depth), 0.5, 1) * (0.35 + 0.65 * c.lit);
        ctx.strokeStyle = "rgba(5,8,12,0.75)";
        ctx.lineWidth = 4;
        ctx.strokeText(c.name, at.x, at.y);
        ctx.fillStyle = rgba(mix(c.color, [255, 255, 255], 0.5), 1);
        ctx.fillText(c.name, at.x, at.y);
        break;
      }
    }
  }
  let family = "";
  const getFamily = () => family || (family = getComputedStyle(document.body).fontFamily);

  // ---------------------------------------------------------------- hover and pointer

  const tip = $("tip");
  function hover(note) {
    if (note === hovered) return;
    hovered = note;
    tip.hidden = !note;
    if (note) {
      $("tip-title").textContent = note.title;
      $("tip-meta").textContent = T.types[note.type] + " · " + note.cluster.name;
      tip.box = [tip.offsetWidth, tip.offsetHeight];
    }
    wake();
  }
  function placeTip() {
    if (!hovered) return;
    if (!hovered.visible) return hover(null);
    const gap = noteRadius(hovered) * 2 + 12;
    const [w, h] = tip.box;
    const x = hovered.sx + gap + w > view.w - 8 ? hovered.sx - gap - w : hovered.sx + gap;
    const y = clamp(hovered.sy - h / 2, 8, view.h - h - 8);
    tip.style.transform = "translate(" + Math.round(clamp(x, 8, Math.max(8, view.w - w - 8))) + "px," + Math.round(y) + "px)";
  }

  function noteAt(x, y, reach) {
    let best = null;
    let bestScore = Infinity;
    for (const note of model.notes) {
      if (!note.visible || (searching && note.goal < 1)) continue;
      const gap = Math.hypot(note.sx - x, note.sy - y) - noteRadius(note);
      if (gap > reach) continue;
      const score = Math.max(0, gap) + note.depth / camera.dist * 2;
      if (score < bestScore) {
        best = note;
        bestScore = score;
      }
    }
    return best;
  }
  const labelAt = (x, y) => labels.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.cluster;
  function clusterAt(x, y) {
    let best = null;
    let bestGap = 1.05;
    for (const c of model.clusters) {
      if (!c.visible) continue;
      const gap = Math.hypot(c.sx - x, c.sy - y) / (c.radius * c.scale);
      if (gap < bestGap) {
        best = c;
        bestGap = gap;
      }
    }
    return best;
  }

  const pointers = new Map();
  let press = null;
  let lastTap = null;

  sky.addEventListener("pointerdown", event => {
    sky.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    held = true;
    if (pointers.size === 1) press = { x: event.clientX, y: event.clientY, moved: false, pan: event.button > 0 || event.shiftKey };
    else if (press) press.moved = true;
    wake();
  });

  sky.addEventListener("pointermove", event => {
    const before = pointers.get(event.pointerId);
    if (!before) {
      if (event.pointerType === "touch") return;
      const note = noteAt(event.clientX, event.clientY, 7);
      hover(note);
      sky.classList.toggle("over", Boolean(note || labelAt(event.clientX, event.clientY)));
      return;
    }
    const now = { x: event.clientX, y: event.clientY };
    if (!press.moved && Math.hypot(now.x - press.x, now.y - press.y) < 5) return;
    if (!press.moved) {
      press.moved = true;
      hover(null);
      sky.classList.add("held");
    }
    if (pointers.size === 1) {
      const unit = goal.dist / view.focal;
      if (press.pan) pan((now.x - before.x) * unit, (now.y - before.y) * unit);
      else rotate(now.x - before.x, now.y - before.y);
    } else if (pointers.size === 2) {
      const other = [...pointers].find(([id]) => id !== event.pointerId)[1];
      const gap = p => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
      const unit = goal.dist / view.focal;
      pan((now.x - before.x) / 2 * unit, (now.y - before.y) / 2 * unit);
      zoomAt(gap(before) / gap(now), (now.x + other.x) / 2, (now.y + other.y) / 2);
    }
    pointers.set(event.pointerId, now);
  });

  function release(event) {
    if (!pointers.delete(event.pointerId) || pointers.size) return;
    held = false;
    sky.classList.remove("held");
    const { moved, pan: panning } = press;
    press = null;
    wake();
    if (event.type !== "pointerup" || moved || panning) return;
    const { clientX: x, clientY: y } = event;
    const again = lastTap && event.timeStamp - lastTap.time < 350 && Math.hypot(x - lastTap.x, y - lastTap.y) < 24;
    if (again) {
      // The first tap may already have moved the view, so use what was under it then.
      if (lastTap.cluster) flyToCluster(lastTap.cluster);
      lastTap = null;
      return;
    }
    const note = noteAt(x, y, event.pointerType === "touch" ? 16 : 7);
    const label = labelAt(x, y);
    lastTap = { x, y, time: event.timeStamp, cluster: note?.cluster || label || clusterAt(x, y) };
    if (note) openNote(note, view.compact);
    else if (label) flyToCluster(label);
    else closeNote();
  }
  sky.addEventListener("pointerup", release);
  sky.addEventListener("pointercancel", release);
  sky.addEventListener("pointerleave", () => {
    hover(null);
    sky.classList.remove("over");
  });
  sky.addEventListener("contextmenu", event => event.preventDefault());
  sky.addEventListener("wheel", event => {
    event.preventDefault();
    const lines = event.deltaMode === 1 ? 32 : 1;
    // Browsers report a trackpad pinch as ctrl + wheel with small steps.
    const amount = clamp(event.deltaY * lines, -160, 160) * (event.ctrlKey ? 0.008 : 0.0016);
    zoomAt(Math.exp(amount), event.clientX, event.clientY);
  }, { passive: false });

  sky.addEventListener("keydown", event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const act = {
      ArrowLeft: () => rotate(-24, 0), ArrowRight: () => rotate(24, 0), ArrowUp: () => rotate(0, -24), ArrowDown: () => rotate(0, 24),
      "+": () => zoomAt(0.85, goal.cx, goal.cy), "=": () => zoomAt(0.85, goal.cx, goal.cy), "-": () => zoomAt(1.18, goal.cx, goal.cy),
      0: goHome,
    }[event.key];
    if (!act) return;
    event.preventDefault();
    act();
  });

  // ---------------------------------------------------------------- search and list

  const list = $("results");
  const drop = $("drop");
  let scope = null;
  let options = [];
  let activeIndex = -1;
  let shown = PAGE;
  let dismissed = true;
  let flight = 0;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  const WEIGHT = { title: 8, tags: 5, project: 4, type: 3, text: 1 };
  function findNotes(terms) {
    const pool = scope ? scope.notes : model.notes;
    if (!terms.length) return scope ? pool.slice() : [];
    const hits = [];
    for (const note of pool) {
      let score = 0;
      for (const term of terms) {
        let best = 0;
        for (const field in WEIGHT) {
          const place = note.find[field].indexOf(" " + term);
          if (place < 0) continue;
          const whole = note.find[field].includes(" " + term + " ") ? 1.5 : 1;
          best = Math.max(best, WEIGHT[field] * whole);
        }
        if (!best) {
          score = 0;
          break;
        }
        score += best;
      }
      if (score) hits.push({ note, score });
    }
    return hits.sort((a, b) => b.score - a.score || newerFirst(a.note, b.note)).map(hit => hit.note);
  }

  let matches = [];
  function search(move) {
    clearTimeout(flight);
    const terms = wordsOf(query.value);
    matches = findNotes(terms);
    searching = Boolean(terms.length || scope);
    const lit = new Set(matches);
    for (const note of model.notes) note.goal = !searching || lit.has(note) ? 1 : 0.1;
    for (const c of model.clusters) c.litGoal = !searching || c.notes.some(note => note.goal === 1) ? 1 : 0;
    shown = PAGE;
    setActive(terms.length && matches.length ? 0 : -1, false);
    renderList();
    list.scrollTop = 0;
    if (move && terms.length && matches.length) {
      const best = matches[0];
      flight = setTimeout(() => flyToNote(best, false), calm.matches ? 0 : 260);
    }
    wake();
  }

  function renderList() {
    const typed = wordsOf(query.value).length > 0;
    const open = !dismissed && (document.activeElement === query || typed || Boolean(scope));
    const changed = drop.hidden === open;
    drop.hidden = !open;
    query.setAttribute("aria-expanded", String(open));
    $("clear").hidden = !query.value;
    $("slash").hidden = Boolean(query.value || scope);
    $("scope").hidden = !scope;
    if (scope) {
      $("scope").textContent = scope.name + " ×";
      $("scope").setAttribute("aria-label", T.leaveScope(scope.name));
    }
    if (typed || scope) {
      options = matches.slice(0, shown).map(note => ({ note }));
      if (matches.length > shown) options.push({ more: matches.length - shown });
      $("status").textContent = !matches.length ? T.none(query.value.trim()) : typed ? T.found(matches.length) : T.inScope(matches.length);
    } else {
      options = model.clusters.map(cluster => ({ cluster }));
      $("status").textContent = model.notes.length ? T.browse : T.empty;
    }
    list.replaceChildren(...options.map((option, i) => {
      const item = el("li", "option");
      item.id = "option-" + i;
      item.setAttribute("role", "option");
      if (option.note) {
        const { note } = option;
        item.append(glyph(note.type, note.cluster.color), el("span", "", note.title),
          el("span", "meta", [note.cluster.name, T.types[note.type], showDate(note.raw.date)].join(" · ")));
      } else if (option.cluster) {
        const { cluster } = option;
        item.append(glyph("session", cluster.color), el("span", "", cluster.name), el("span", "meta", T.inScope(cluster.notes.length)));
      } else item.append(el("span"), el("span", "", T.more(option.more)));
      item.addEventListener("click", () => choose(i));
      return item;
    }));
    list.hidden = !options.length;
    markActive(false);
    if (changed) refit();
  }

  function markActive(scroll) {
    [...list.children].forEach((item, i) => item.setAttribute("aria-selected", String(i === activeIndex)));
    const item = list.children[activeIndex];
    if (item) query.setAttribute("aria-activedescendant", item.id);
    else query.removeAttribute("aria-activedescendant");
    if (item && scroll) item.scrollIntoView({ block: "nearest" });
  }

  function setActive(index, move) {
    activeIndex = index;
    active = move ? options[index]?.note || null : index === 0 ? matches[0] || null : null;
    if (!move) return;
    clearTimeout(flight);
    markActive(true);
    const option = options[index];
    if (option?.note) flight = setTimeout(() => flyToNote(option.note, false), calm.matches ? 0 : 120);
    wake();
  }

  function choose(index) {
    const option = options[index];
    if (!option) return;
    clearTimeout(flight);
    if (option.note) {
      setActive(index, true);
      clearTimeout(flight);
      openNote(option.note, true);
    } else if (option.cluster) {
      scope = option.cluster;
      query.value = "";
      search(false);
      query.focus();
      flyToCluster(scope);
    } else {
      shown += PAGE;
      renderList();
      markActive(true);
    }
  }

  function clearSearch() {
    if (query.value) query.value = "";
    else scope = null;
    search(false);
  }

  query.addEventListener("focus", () => {
    dismissed = false;
    // On a phone the sheet would cover the list.
    if (view.compact) closeNote();
    renderList();
  });
  query.addEventListener("blur", renderList);
  query.addEventListener("input", () => {
    dismissed = false;
    search(true);
  });
  query.addEventListener("keydown", event => {
    if (event.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!options.length) return;
      const next = activeIndex < 0 ? (event.key === "ArrowDown" ? 0 : options.length - 1)
        : (activeIndex + (event.key === "ArrowDown" ? 1 : -1) + options.length) % options.length;
      setActive(next, true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      choose(activeIndex);
    } else if (event.key === "Backspace" && !query.value && scope) clearSearch();
  });
  // Keep the caret in the box while the list is used with a mouse.
  drop.addEventListener("mousedown", event => event.preventDefault());
  $("clear").addEventListener("click", () => {
    clearSearch();
    query.focus();
  });
  $("scope").addEventListener("click", () => {
    scope = null;
    search(false);
    query.focus();
  });

  addEventListener("keydown", event => {
    if (event.key === "/" && document.activeElement !== query && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault();
      query.focus();
      query.select();
    } else if (event.key === "Escape" && !event.isComposing) {
      if (selected) closeNote();
      else if (query.value || scope) clearSearch();
      else if (document.activeElement === query) sky.focus({ preventScroll: true });
    }
  });

  // ---------------------------------------------------------------- note panel

  let returnTo = null;
  function openNote(note, fly) {
    if (!selected) returnTo = document.activeElement;
    selected = note;
    hover(null);
    $("note-kind").replaceChildren(glyph(note.type, note.cluster.color), el("span", "", T.types[note.type]));
    $("note-title").textContent = note.title;
    $("note-text").textContent = [note.raw.text, note.raw.truncated && T.truncated].filter(Boolean).join("\n\n");
    const facts = [
      [T.project, note.cluster.name], [T.date, showDate(note.raw.date)], [T.source, note.raw.source], [T.tags, note.tags.join(", ")],
    ].filter(([, value]) => value);
    $("note-facts").replaceChildren(...facts.flatMap(([name, value]) => [el("dt", "", name), el("dd", "", value)]));
    $("links-title").textContent = T.links(note.links.length);
    $("note-links").replaceChildren(...note.links.map(({ note: other, reason }) => {
      const item = el("li");
      const button = el("button");
      button.type = "button";
      const where = other.cluster === note.cluster ? "" : " · " + other.cluster.name;
      button.append(glyph(other.type, other.cluster.color), el("span", "", other.title), el("span", "meta", (reason || "") + where));
      button.addEventListener("click", () => openNote(other, true));
      item.append(button);
      return item;
    }));
    $("panel").hidden = false;
    $("panel").scrollTop = 0;
    document.body.classList.add("panel-open");
    if (fly) flyToNote(note, true);
    else {
      atHome = false;
      aim();
    }
    $("note-title").focus({ preventScroll: true });
    wake();
  }

  function closeNote() {
    if (!selected) return;
    const inside = $("panel").contains(document.activeElement);
    selected = null;
    $("panel").hidden = true;
    document.body.classList.remove("panel-open");
    aim();
    if (inside) (returnTo?.isConnected ? returnTo : sky).focus({ preventScroll: true });
    wake();
  }
  $("close").addEventListener("click", closeNote);

  // ---------------------------------------------------------------- start

  function showMotion() {
    $("motion").hidden = calm.matches;
    $("motion").textContent = paused ? T.resume : T.pause;
  }
  $("motion").addEventListener("click", () => {
    paused = !paused;
    showMotion();
    wake();
  });
  $("reset").addEventListener("click", goHome);
  calm.addEventListener("change", () => {
    showMotion();
    wake();
  });

  function resize() {
    view.w = Math.max(1, innerWidth);
    view.h = Math.max(1, innerHeight);
    view.ratio = clamp(devicePixelRatio || 1, 1, 3);
    view.focal = Math.max(view.w, view.h) * 0.9;
    view.compact = view.w <= COMPACT;
    sky.width = Math.round(view.w * view.ratio);
    sky.height = Math.round(view.h * view.ratio);
    backdrop = ctx.createRadialGradient(view.w * 0.55, view.h * 0.45, 0, view.w * 0.55, view.h * 0.45, Math.hypot(view.w, view.h) * 0.62);
    backdrop.addColorStop(0, "#0a1118");
    backdrop.addColorStop(0.55, "#070c12");
    backdrop.addColorStop(1, "#04070a");
    refit();
  }
  addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(frameId);
    frameId = 0;
    last = 0;
    wake();
  });

  document.documentElement.lang = LANG;
  document.title = T.pageTitle;
  for (const node of document.querySelectorAll("[data-text]")) node.textContent = T[node.dataset.text];
  for (const node of document.querySelectorAll("[data-label]")) node.setAttribute("aria-label", T[node.dataset.label]);
  for (const node of document.querySelectorAll("[data-placeholder]")) node.placeholder = T[node.dataset.placeholder];
  $("legend").append(...TYPES.map(type => {
    const item = el("li");
    item.append(glyph(type, LOOSE_COLOR), el("span", "", T.types[type]));
    return item;
  }));
  showMotion();
  resize();
  renderList();
  // Begin a little closer to a still frame: only the opening turn is eased.
  camera.dist = goal.dist * 1.25;
  camera.pitch = goal.pitch;
  camera.cx = goal.cx;
  camera.cy = goal.cy;
  if (!model.notes.length) {
    $("status").textContent = T.empty;
    drop.hidden = false;
  }
})();
