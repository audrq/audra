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
  const SIZE = { card: 5, decision: 3.8, lesson: 3.7, session: 3 };
  const PALETTE = [
    [236, 176, 104], [112, 166, 226], [104, 196, 170], [226, 126, 104], [178, 198, 112], [218, 142, 172],
    [106, 188, 210], [206, 162, 130],
  ];
  const LOOSE_COLOR = [226, 220, 204];
  const WARM = [255, 228, 188];
  const WHITE = [255, 255, 255];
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
  const smooth = (low, high, value) => {
    const t = clamp((value - low) / (high - low), 0, 1);
    return t * t * (3 - 2 * t);
  };

  // Soft value noise; it repeats after `wrap` units along x (a power of two, at most 16), so a texture can tile.
  const lattice = Float32Array.from({ length: 4096 }, randomFrom(11));
  function noise(x, y, wrap) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = x - x0;
    const fy = y - y0;
    const sx = fx * fx * (3 - 2 * fx);
    const sy = fy * fy * (3 - 2 * fy);
    const left = x0 & (wrap - 1);
    const right = (x0 + 1) & (wrap - 1);
    const top = (y0 & 63) * 64;
    const bottom = ((y0 + 1) & 63) * 64;
    const upper = lattice[top + left] + (lattice[top + right] - lattice[top + left]) * sx;
    const lower = lattice[bottom + left] + (lattice[bottom + right] - lattice[bottom + left]) * sx;
    return upper + (lower - upper) * sy;
  }
  const cloud = (x, y, wrap) =>
    noise(x, y, wrap) * 0.55 + noise(x * 2, y * 2 + 17, wrap * 2) * 0.3 + noise(x * 4, y * 4 + 31, wrap * 4) * 0.15;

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

  const ARM_CURVE = 0.68;

  // Cards sit at the core; the rest follow the arms from newest to oldest.
  function shapeCluster(cluster) {
    const random = randomFrom(hash(String(cluster.id)));
    const count = cluster.notes.length;
    const kind = ["barred", "loose", "tight"][Math.floor(random() * 3)];
    cluster.radius = (42 + 13 * Math.sqrt(count)) * (0.86 + random() * 0.34);
    cluster.barred = kind === "barred";
    cluster.arms = cluster.barred || random() < 0.5 ? 2 : 3;
    // How far an arm winds, how narrow it is and how far out it starts.
    cluster.twist = (random() < 0.5 ? -1 : 1) * ({ barred: 2.5, loose: 2.3, tight: 4 }[kind] + random() * 0.8);
    cluster.sharp = { barred: 4.4, loose: 3, tight: 3.8 }[kind];
    cluster.start = cluster.barred ? 0.27 : 0.1;
    cluster.speed = Math.sign(cluster.twist) * -0.016;
    cluster.phase = random() * TAU;
    cluster.rise = random() - 0.5;
    const tilt = 0.1 + random() * 0.48;
    const way = random() * TAU;
    const n = [Math.sin(tilt) * Math.cos(way), Math.cos(tilt), Math.sin(tilt) * Math.sin(way)];
    const flat = Math.hypot(n[0], n[1]);
    const u = [n[1] / flat, -n[0] / flat, 0];
    cluster.n = n;
    cluster.u = u;
    cluster.v = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];

    const onArm = (t, loose) => {
      const reach = cluster.radius * (cluster.start + (1 - cluster.start) * Math.pow(t, ARM_CURVE));
      const arm = Math.floor(random() * cluster.arms) / cluster.arms * TAU;
      const angle = arm + t * cluster.twist + spread(random) * loose;
      return [
        Math.cos(angle) * reach + spread(random) * 5,
        Math.sin(angle) * reach + spread(random) * 5,
        spread(random) * cluster.radius * 0.1 * Math.max(0.2, 1.3 - t),
      ];
    };
    cluster.notes.sort((a, b) => (b.type === "card") - (a.type === "card") || newerFirst(a, b));
    cluster.notes.forEach((note, i) => {
      // Try a few spots and keep the roomiest, so points stay separately clickable.
      let best = null;
      for (let attempt = 0; attempt < 7; attempt += 1) {
        const at = onArm((i + 0.5) / count, 0.34);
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

  // Lays the clusters out for the shape of the window: a wide swirl, or staggered columns on a phone.
  function placeClusters(clusters) {
    const spots = view.compact ? inColumns(clusters) : inSwirl(clusters, clamp(view.w / view.h, 0.8, 2.2) * 0.8);
    const [right, , toward] = axes(HOME.yaw, 0);
    clusters.forEach((cluster, i) => {
      const [across, near] = spots[i];
      cluster.x = right[0] * across + toward[0] * near;
      cluster.y = cluster.rise * cluster.radius * (view.compact ? 0.4 : 1.3);
      cluster.z = right[2] * across + toward[2] * near;
    });
    extent = clusters.reduce((far, c) => Math.max(far, Math.hypot(c.x, c.y, c.z) + c.radius), 100);
  }

  function inSwirl(clusters, stretch) {
    const wide = Math.sqrt(stretch);
    const spots = [];
    clusters.forEach((cluster, i) => {
      // One in the middle, then rings of 6, 12, 18 and so on; the last ring spreads out evenly.
      let ring = 0;
      let before = 0;
      while (i > before) before += 6 * ++ring;
      const first = before - 6 * ring + 1;
      const inRing = Math.min(6 * ring, clusters.length - first) || 1;
      const angle = ((i - first) / inRing + 0.04) * TAU + ring * 0.4 + cluster.rise * 0.35;
      for (let away = 0; ; away += 8) {
        const x = Math.cos(angle) * away * wide;
        const z = Math.sin(angle) * away / wide;
        const clear = spots.every(([ox, oz], j) => Math.hypot(ox - x, oz - z) > (clusters[j].radius + cluster.radius) * 1.06 + 34);
        if (clear) {
          spots.push([x, z]);
          break;
        }
      }
    });
    return spots;
  }

  function inColumns(clusters) {
    const count = Math.max(1, Math.round(Math.sqrt(clusters.length * view.w / view.h)));
    const columns = Array.from({ length: count }, () => ({ end: 0, widest: 0 }));
    const spots = clusters.map((cluster, i) => {
      const column = columns[i % count];
      const near = column.end + cluster.radius;
      column.end = near + cluster.radius + COLUMN_GAP;
      column.widest = Math.max(column.widest, cluster.radius);
      return [i % count, near];
    });
    const tall = Math.max(...columns.map(column => column.end), 1) - COLUMN_GAP;
    const widest = Math.max(...columns.map(column => column.widest));
    const step = Math.max(widest * 2 + 24, (tall * 1.12 * view.w / view.h - widest * 2) / Math.max(1, count - 1));
    return spots.map(([column, near]) => [(column - (count - 1) / 2) * step, near - (columns[column].end - COLUMN_GAP) / 2]);
  }
  const COLUMN_GAP = 104;

  const HOME = { yaw: 0.35, pitch: 0.98 };
  const view = { w: 1, h: 1, ratio: 1, focal: 1, compact: false };
  let extent = 100;

  // Screen directions in the world: right, up and towards the viewer.
  function axes(yaw, pitch) {
    const [cy, sy, cp, sp] = [Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch)];
    return [[cy, 0, -sy], [-sy * sp, cp, -cy * sp], [sy * cp, sp, cy * cp]];
  }
  const along = (point, axis) => point.x * axis[0] + point.y * axis[1] + point.z * axis[2];
  // Half the size a tilted disc covers along a screen direction, as a share of its radius.
  const cover = (n, axis) => Math.sqrt(Math.max(0, 1 - (n[0] * axis[0] + n[1] * axis[1] + n[2] * axis[2]) ** 2));

  const data = window.BRAIN_DATA || {};
  const model = buildModel({ projects: data.projects || [], notes: data.notes || [], links: data.links || [] });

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
      c.lineWidth = r * 0.22;
      c.arc(0, 0, r * 0.95, 0, TAU);
      c.stroke();
      c.beginPath();
      c.arc(0, 0, r * 0.22, 0, TAU);
      c.fill();
    } else {
      c.arc(0, 0, r * 0.72, 0, TAU);
      c.fill();
    }
  }

  const SPRITE_ROOM = 5;
  const GLOW = { card: 0.55, decision: 0.36, lesson: 0.28, session: 0.36 };
  // In disc radii: half the width of the galaxy picture, and where its light ends.
  const HAZE = 1.5;
  const RIM = 1.3;

  // Writes light values (0 to 255 per channel) as pixels meant for additive drawing.
  function putLight(image, at, light, dither) {
    const peak = Math.max(light[0], light[1], light[2]);
    if (peak < 0.4) return;
    const alpha = clamp(Math.round(peak + dither), 1, 255);
    for (let i = 0; i < 3; i += 1) image.data[at + i] = light[i] / peak * 255;
    image.data[at + 3] = alpha;
  }

  // A face-on spiral galaxy: dusty arms with dark inner lanes, a faint disc, a warm core and perhaps a bar.
  function paintGalaxy(c, half, cluster) {
    const { color, arms, twist, sharp, start, barred, random } = cluster;
    const size = half * 2;
    const image = c.createImageData(size, size);
    const [ox, oy] = [random() * 16, random() * 40 + 10];
    const side = Math.sign(twist) * 1.25;
    const inner = mix(color, WARM, 0.45);
    const light = [0, 0, 0];
    for (let py = 0; py < size; py += 1) {
      for (let px = 0; px < size; px += 1) {
        const x = (px + 0.5 - half) / half * HAZE;
        const y = (py + 0.5 - half) / half * HAZE;
        const r = Math.hypot(x, y);
        if (r >= RIM) continue;
        const grain = cloud(x * 3.4 + ox, y * 3.4 + oy, 16);
        const fine = noise(x * 21 + ox, y * 21 + oy, 64);
        const t = r > start ? Math.pow((r - start) / (1 - start), 1 / ARM_CURVE) : 0;
        const wave = arms * (Math.atan2(y, x) - Math.min(t, 1.5) * twist) + (grain - 0.5) * 2.6;
        const swell = 0.5 + 0.5 * Math.cos(wave);
        const ridge = 0.62 * Math.pow(swell, sharp) + 0.4 * swell * swell;
        const dip = 0.5 + 0.5 * Math.cos(wave + side);
        const lane = dip * dip * dip * dip * dip;
        const edge = 1 - smooth(0.55, RIM, r);
        const grown = smooth(start * 0.4, start + 0.14, r);
        const shade = 1 - 0.75 * lane * grown * grain * 1.4;
        const clumps = 0.12 + 2.1 * grain * grain * (0.55 + 0.9 * fine);
        const arm = ridge * grown * edge * Math.exp(-r * 0.95) * clumps * shade;
        const disc = Math.exp(-r * 2.3) * 0.34 * edge * shade * (0.6 + 0.8 * grain);
        let core = r < 0.6 ? Math.exp(-r * 13) * 0.9 + Math.exp(-r * r / 0.03) * 0.38 : 0;
        if (barred && r < 0.6) core += Math.exp(-Math.pow(x / 0.27, 4) - Math.pow(y / 0.07, 2)) * 0.42;
        for (let i = 0; i < 3; i += 1) {
          light[i] = Math.min(255, arm * color[i] * 0.95 + arm * arm * 60 + disc * inner[i] + core * WARM[i]);
        }
        putLight(image, (py * size + px) * 4, light, random() - 0.5);
      }
    }
    c.putImageData(image, 0, 0);
    c.globalCompositeOperation = "lighter";
    const scale = half / (cluster.radius * HAZE);
    const tints = [mix(color, WHITE, 0.45), mix(color, WARM, 0.6), color].map(tint => rgba(tint, 1));
    for (let i = 0; i < size * 2.6; i += 1) {
      const t = random() * 1.18;
      const at = cluster.onArm(t, 0.8);
      const dot = 0.7 + Math.pow(random(), 4) * 1.3;
      c.globalAlpha = (0.14 + Math.pow(random(), 3) * 0.7) * (1.15 - t * 0.6);
      c.fillStyle = tints[i % 3];
      c.fillRect(at[0] * scale, at[1] * scale, dot, dot);
    }
  }

  for (const cluster of model.clusters) {
    cluster.sprites = {};
    for (const type of TYPES) {
      cluster.sprites[type] = [48, 200].map(size => surface(size, (c, half) => {
        glow(c, half, cluster.color, GLOW[type]);
        paintShape(c, half / SPRITE_ROOM, type, cluster.color);
      }));
    }
    cluster.core = surface(128, (c, half) => glow(c, half, mix(cluster.color, WARM, 0.75), 0.5));
    cluster.halo = surface(160, (c, half) => {
      const ring = c.createRadialGradient(0, 0, 0, 0, 0, half);
      [[0.2, 0], [0.49, 0.3], [0.53, 0.3], [0.7, 0.08], [1, 0]].forEach(([at, alpha]) => ring.addColorStop(at, rgba(cluster.color, alpha)));
      c.fillStyle = ring;
      c.fillRect(-half, -half, half * 2, half * 2);
    });
    // Drawn lying in the plane of the disc, along the same arms as the notes.
    cluster.haze = surface(model.clusters.length > 10 ? 256 : 448, (c, half) => paintGalaxy(c, half, cluster));
    // A few loose stars above and below the disc give it thickness when the view turns.
    const amount = Math.round(clamp(2400 / model.clusters.length, 30, 160));
    cluster.dust = Array.from({ length: amount }, () => {
      const at = cluster.onArm(cluster.random() * 1.3, 0.95);
      at[2] *= 1.6;
      at.push(0.12 + Math.pow(cluster.random(), 3) * 0.6);
      return at;
    });
    cluster.dustColor = rgba(mix(cluster.color, [255, 255, 255], 0.35), 1);
    cluster.lit = cluster.litGoal = 1;
    cluster.nameLit = 0;
  }

  // Three depths of stars: on the far sphere, around the clusters, and between them and the viewer.
  const skyRandom = randomFrom(7);
  const starTints = ["#cfdbe6", "#f1dfc6", "#b4c9ea"];
  const farStars = starTints.map((tint, i) => Array.from({ length: [3000, 900, 900][i] }, () => {
    const y = skyRandom() * 2 - 1;
    const angle = skyRandom() * TAU;
    const flat = Math.sqrt(1 - y * y);
    return [Math.cos(angle) * flat, y, Math.sin(angle) * flat, 0.12 + Math.pow(skyRandom(), 5) * 0.75, skyRandom() < 0.1 ? 1.6 : 1];
  }));
  const fieldStars = Array.from({ length: 460 }, () => [
    spread(skyRandom) * 2.4, spread(skyRandom) * 1.6, spread(skyRandom) * 2.4, 0.12 + skyRandom() * 0.3,
  ]);
  const flare = surface(64, (c, half) => glow(c, half, [214, 226, 240], 0.5));

  // The nebula band tiles sideways and is drawn as one faint pattern.
  const NEBULA = { w: 480, h: 200 };
  const nebula = document.createElement("canvas");
  nebula.width = NEBULA.w;
  nebula.height = NEBULA.h;
  {
    const c = nebula.getContext("2d");
    const image = c.createImageData(NEBULA.w, NEBULA.h);
    for (let py = 0; py < NEBULA.h; py += 1) {
      const v = py / NEBULA.h - 0.5;
      const edge = 1 - smooth(0.28, 0.5, Math.abs(v));
      for (let px = 0; px < NEBULA.w; px += 1) {
        const u = px / NEBULA.w * 8;
        const bend = (cloud(u, 3, 8) - 0.5) * 0.32;
        const band = Math.exp(-(((v + bend) / 0.19) ** 2)) * edge;
        const thick = cloud(u, v * 5 + 9, 8);
        const dark = smooth(0.42, 0.72, cloud(u + 3, v * 9 + 40, 8));
        const light = band * (0.12 + 1.5 * thick * thick) * (1 - 0.7 * dark) * 0.36;
        putLight(image, (py * NEBULA.w + px) * 4, mix([72, 116, 142], [158, 118, 92], smooth(0.35, 0.7, thick)).map(v => v * light),
          skyRandom() - 0.5);
      }
    }
    c.putImageData(image, 0, 0);
  }
  const nebulaPattern = ctx.createPattern(nebula, "repeat-x");

  function glyph(type, color) {
    const canvas = document.createElement("canvas");
    const ratio = Math.max(2, Math.ceil(devicePixelRatio || 1));
    canvas.width = canvas.height = 20 * ratio;
    canvas.className = "glyph";
    canvas.setAttribute("aria-hidden", "true");
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);
    c.translate(10, 10);
    paintShape(c, 4.8 * SIZE[type] / SIZE.card + (type === "card" ? 0 : 0.6), type, color);
    return canvas;
  }

  // ---------------------------------------------------------------- camera

  const camera = { x: 0, y: 0, z: 0, yaw: HOME.yaw, pitch: HOME.pitch, dist: 1000, cx: 0, cy: 0 };
  const goal = { x: 0, y: 0, z: 0, yaw: HOME.yaw, pitch: HOME.pitch, dist: 1000, cx: 0, cy: 0 };
  const EASED = ["x", "y", "z", "yaw", "pitch", "cx", "cy"];
  let follow = null;
  let atHome = true;
  let homeDist = 1000;
  let homeShift = [0, 0];
  let spin = 0;
  let turn = null;

  // While idle the view sways instead of circling, so the overview keeps its composition.
  const sway = () => [Math.sin(spin * 0.08) * 0.13, Math.sin(spin * 0.053) * 0.035];

  // The part of the window that no list, panel or control covers.
  function freeArea() {
    const panelOpen = !$("panel").hidden;
    const listOpen = !$("drop").hidden;
    const area = { left: 0, right: view.w, top: 0, bottom: view.h - 56 };
    if (view.compact) {
      area.top = listOpen && !panelOpen ? Math.min($("drop").getBoundingClientRect().bottom, view.h * 0.6) : 56;
      area.bottom = panelOpen ? view.h * 0.44 : view.h - 84;
    } else {
      if (listOpen) area.left = 360;
      if (panelOpen) area.right = view.w - 384;
    }
    return area;
  }

  function aim() {
    const area = freeArea();
    goal.cx = (area.left + area.right) / 2 + (atHome ? homeShift[0] : 0);
    goal.cy = (area.top + area.bottom) / 2 + (atHome ? homeShift[1] : 0);
  }

  // Finds the distance at which all discs fill the intended share of the window, and how to centre them.
  function fitHome() {
    const area = freeArea();
    const [w, h] = [area.right - area.left, area.bottom - area.top];
    const boxW = view.compact ? w * 0.92 : Math.min(view.w * 0.76, w * 0.84);
    const boxH = view.compact ? Math.min(view.h * 0.67, h * 0.92) : Math.min(view.h * 0.76, h * 0.9);
    const [right, up, toward] = axes(HOME.yaw, homePitch());
    for (let dist = 150, i = 0; i < 400; i += 1, dist *= 1.015) {
      const box = [Infinity, -Infinity, Infinity, -Infinity];
      for (const c of model.clusters) {
        const depth = dist - along(c, toward);
        if (depth < c.radius) {
          box[1] = Infinity;
          break;
        }
        const scale = view.focal / depth;
        const [x, y] = [along(c, right) * scale, -along(c, up) * scale];
        const [rx, ry] = [c.radius * scale * cover(c.n, right), c.radius * scale * cover(c.n, up)];
        box[0] = Math.min(box[0], x - rx);
        box[1] = Math.max(box[1], x + rx);
        box[2] = Math.min(box[2], y - ry);
        box[3] = Math.max(box[3], y + ry);
      }
      if (box[1] - box[0] > boxW || box[3] - box[2] > boxH) continue;
      homeDist = dist;
      homeShift = model.clusters.length ? [-(box[0] + box[1]) / 2, -(box[2] + box[3]) / 2] : [0, 0];
      return;
    }
  }
  const homePitch = () => (view.compact ? 1.12 : HOME.pitch);

  // Adapts to a new free area.
  function refit() {
    fitHome();
    aim();
    if (atHome) Object.assign(goal, { pitch: homePitch(), dist: homeDist });
    else if (selected) frameNote(selected);
    wake();
  }

  // Moves the camera so all these notes sit inside the free area.
  function frameNotes(notes) {
    atHome = false;
    follow = null;
    aim();
    const area = freeArea();
    const pad = view.compact ? 32 : 64;
    const halfW = Math.max(40, (area.right - area.left) / 2 - pad) / view.focal;
    const halfH = Math.max(40, (area.bottom - area.top) / 2 - pad) / view.focal;
    const [yaw, pitch] = sway();
    const [right, up, toward] = axes(goal.yaw + yaw, goal.pitch + pitch);
    const points = notes.map(note => [along(note, right), along(note, up), along(note, toward)]);
    const range = values => [Math.min(...values), Math.max(...values)];
    const at = [0, 1, 2].map(i => range(points.map(p => p[i]))).map(([low, high]) => (low + high) / 2);
    let dist = clusterDistance(notes[0].cluster) * 0.85;
    for (let i = 0; i < 200; i += 1) {
      const depths = points.map(p => dist - (p[2] - at[2]));
      if (Math.min(...depths) > NEAR * 4) {
        const [x0, x1] = range(points.map((p, j) => (p[0] - at[0]) / depths[j]));
        const [y0, y1] = range(points.map((p, j) => (p[1] - at[1]) / depths[j]));
        at[0] += (x0 + x1) / 2 * dist;
        at[1] += (y0 + y1) / 2 * dist;
        if (x1 - x0 < halfW * 2 && y1 - y0 < halfH * 2) {
          if (Math.abs(x0 + x1) + Math.abs(y0 + y1) < 0.004) break;
          continue;
        }
      }
      dist *= 1.05;
    }
    goal.dist = dist;
    ["x", "y", "z"].forEach((axis, i) => {
      goal[axis] = right[i] * at[0] + up[i] * at[1] + toward[i] * at[2];
    });
    wake();
  }
  const frameNote = note => frameNotes([note, ...note.links.map(link => link.note)]);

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

  function letGo() {
    follow = null;
    atHome = false;
  }

  function zoomAt(factor, px, py) {
    const next = clamp(goal.dist * factor, 60, Math.max(goal.dist, homeDist * 1.8));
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

  const drifting = () => !paused && !calm.matches && !selected && !held && !(searching && !follow);

  // The opening flight runs once; any input hands over to the normal camera.
  const OPENING = 2.1;
  let opening = calm.matches ? OPENING : 0;
  for (const kind of ["pointerdown", "wheel", "keydown", "touchstart"]) {
    addEventListener(kind, () => { opening = OPENING; }, { capture: true, passive: true });
  }

  function wake() {
    if (!frameId && !document.hidden) frameId = requestAnimationFrame(frame);
  }

  function frame(now) {
    frameId = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;
    const moving = step(dt);
    draw();
    const naming = model.clusters.some(c => c.named && c.nameLit < 0.99);
    if (moving || naming || drifting()) wake();
    else last = 0;
  }

  function step(dt) {
    const instant = calm.matches;
    if (drifting() && !hovered) spin += dt;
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
    if (opening < OPENING) {
      opening += dt;
      const left = Math.pow(1 - Math.min(1, opening / OPENING), 3);
      Object.assign(camera, goal);
      camera.dist = goal.dist * Math.exp(1.35 * left);
      camera.yaw = goal.yaw - 0.7 * left;
      camera.pitch = goal.pitch - 0.45 * left;
      moving = true;
    }

    const fade = instant ? 1 : 1 - Math.exp(-dt * 8);
    const settle = item => {
      const gap = (item.litGoal ?? item.goal) - item.lit;
      if (Math.abs(gap) > 0.004) moving = true;
      item.lit += gap * fade;
    };
    model.notes.forEach(settle);
    model.clusters.forEach(settle);
    for (const c of model.clusters) c.nameLit = c.named ? c.nameLit + (1 - c.nameLit) * fade : 0;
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
    const [yaw, pitch] = [camera.yaw + sway()[0], camera.pitch + sway()[1]];
    turn = { cy: Math.cos(yaw), sy: Math.sin(yaw), cp: Math.cos(pitch), sp: Math.sin(pitch), yaw, pitch, axes: axes(yaw, pitch) };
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
    const { w, h, focal, ratio } = view;
    // The band runs from lower left to upper right, away from the search box, and lags behind the stars.
    const scale = Math.max(w, h) * 1.35 / NEBULA.w;
    const [cos, sin] = [Math.cos(-0.45) * scale * ratio, Math.sin(-0.45) * scale * ratio];
    const slide = ((turn.yaw * focal * 0.3 / scale) % NEBULA.w + NEBULA.w) % NEBULA.w;
    const lift = (turn.pitch - homePitch()) * focal * 0.3;
    const long = Math.hypot(w, h) / scale;
    ctx.setTransform(cos, sin, -sin, cos, w / 2 * ratio, (h / 2 + lift) * ratio);
    ctx.translate(-slide, -NEBULA.h / 2);
    ctx.globalAlpha = searching ? 0.5 : 1;
    ctx.fillStyle = nebulaPattern;
    ctx.fillRect(slide - long, 0, long * 2, NEBULA.h);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);

    farStars.forEach((stars, i) => {
      ctx.fillStyle = starTints[i];
      for (const [x, y, z, light, size] of stars) {
        const flat = x * turn.sy + z * turn.cy;
        const depth = -(y * turn.sp + flat * turn.cp);
        if (depth < 0.15) continue;
        const sx = w / 2 + (x * turn.cy - z * turn.sy) / depth * focal;
        const sy = h / 2 - (y * turn.cp - flat * turn.sp) / depth * focal;
        if (sx < 0 || sy < 0 || sx > w || sy > h) continue;
        ctx.globalAlpha = light;
        ctx.fillRect(sx, sy, size, size);
        if (light > 0.72) ctx.drawImage(flare, sx - 9, sy - 9, 19, 19);
      }
    });
    ctx.fillStyle = starTints[0];
    for (const [x, y, z, light] of fieldStars) {
      if (!project(x * extent, y * extent, z * extent, spot)) continue;
      const near = camera.dist / spot.depth;
      const size = clamp(near * 1.1, 0.7, 2.2);
      ctx.globalAlpha = clamp(light * near, 0.05, 0.6);
      ctx.fillRect(spot.sx, spot.sy, size, size);
    }
  }

  // How strongly something at this depth shows; nearer is brighter.
  const nearness = depth => clamp(Math.pow(camera.dist / depth, 1.4), 0.22, 1.25);

  function drawHaze(c) {
    c.halfW = c.radius * c.scale * cover(c.n, turn.axes[0]);
    c.halfH = c.radius * c.scale * cover(c.n, turn.axes[1]);
    if (!c.visible) return;
    const reach = c.radius * HAZE;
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
    ctx.globalAlpha = Math.min(1, strength);
    ctx.setTransform(a[0] * r, a[1] * r, b[0] * r, b[1] * r, c.sx * r, c.sy * r);
    ctx.drawImage(c.haze, -reach, -reach, reach * 2, reach * 2);
    ctx.setTransform(r, 0, 0, r, 0, 0);
    const core = c.radius * c.scale * 0.8;
    ctx.globalAlpha = Math.min(1, strength * 0.7);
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
    const hush = (searching ? 0.25 : 1) * (selected ? 0.4 : 1);
    model.inner.forEach(bend);
    model.outer.forEach(bend);
    ctx.lineWidth = 0.8;
    // Shorter and shorter middle parts on top of each other fade the ends without a gradient per link.
    for (const [start, end] of model.inner.length + model.outer.length > 1500 ? LINK_PARTS.slice(1) : LINK_PARTS) {
      for (const c of model.clusters) c.path = null;
      for (const link of model.inner) {
        const c = link.from.cluster;
        if (!c.path) c.path = new Path2D();
        trace(c.path, link, start, end);
      }
      for (const c of model.clusters) {
        if (!c.path) continue;
        ctx.strokeStyle = rgba(c.color, 1);
        ctx.globalAlpha = 0.1 * hush * nearness(Math.max(c.depth, camera.dist * 0.5)) * (0.3 + 0.7 * c.lit);
        ctx.stroke(c.path);
      }
      const path = new Path2D();
      for (const link of model.outer) trace(path, link, start, end);
      ctx.strokeStyle = "#9fb4c6";
      ctx.globalAlpha = 0.06 * hush;
      ctx.stroke(path);
    }
    if (!selected) return;
    ctx.lineWidth = 1.4;
    ctx.globalAlpha = 0.85;
    for (const { link } of selected.links) {
      if (!link.shown) continue;
      const fade = ctx.createLinearGradient(link.from.sx, link.from.sy, link.to.sx, link.to.sy);
      [[0, 0], [0.25, 1], [0.75, 1], [1, 0]].forEach(([at, alpha]) => fade.addColorStop(at, rgba(selected.cluster.color, alpha)));
      const path = new Path2D();
      trace(path, link, 0, 1);
      ctx.strokeStyle = fade;
      ctx.stroke(path);
    }
  }
  const LINK_PARTS = [[0.08, 0.92], [0.18, 0.82], [0.3, 0.7]];

  // Finds the control point on screen; links between clusters arch upwards.
  function bend(link) {
    const { from, to } = link;
    link.shown = from.visible && to.visible;
    if (!link.shown) return;
    if (from.cluster === to.cluster) {
      link.sx = (from.sx + to.sx) / 2;
      link.sy = (from.sy + to.sy) / 2;
      return;
    }
    const lift = Math.hypot(from.x - to.x, from.y - to.y, from.z - to.z) * 0.3;
    link.shown = project((from.x + to.x) / 2, (from.y + to.y) / 2 + lift, (from.z + to.z) / 2, link);
  }

  // Adds the part of a link between two shares of its length.
  function trace(path, link, start, end) {
    if (!link.shown) return;
    const { from, to } = link;
    const x = (s, t) => (1 - s) * (1 - t) * from.sx + ((1 - s) * t + s * (1 - t)) * link.sx + s * t * to.sx;
    const y = (s, t) => (1 - s) * (1 - t) * from.sy + ((1 - s) * t + s * (1 - t)) * link.sy + s * t * to.sy;
    path.moveTo(x(start, start), y(start, start));
    if (from.cluster === to.cluster) path.lineTo(x(end, end), y(end, end));
    else path.quadraticCurveTo(x(start, end), y(start, end), x(end, end), y(end, end));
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
      const ring = noteRadius(note) * 2 + 5;
      const half = ring * 1.96;
      ctx.globalAlpha = light;
      ctx.drawImage(note.cluster.halo, note.sx - half, note.sy - half, half * 2, half * 2);
      ctx.strokeStyle = rgba(mix(note.cluster.color, WHITE, 0.3), 1);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(note.sx, note.sy, ring, 0, TAU);
      ctx.stroke();
    }
  }

  // Places for a name around its disc, as [angle, gap]: below, beside, above, then the slants, then further out.
  const PLACES = [10, 22, 38].flatMap(gap =>
    [4, 0, 12, 8, 2, 6, 14, 10, 1, 3, 5, 7, 9, 11, 13, 15].map(step => [step / 16 * TAU, gap]));
  const crosses = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  function touchesDisc(box, c) {
    const x = (clamp(c.sx, box.x, box.x + box.w) - c.sx) / (c.halfW * 1.04);
    const y = (clamp(c.sy, box.y, box.y + box.h) - c.sy) / (c.halfH * 1.04);
    return x * x + y * y < 1;
  }

  function drawLabels() {
    labels = [];
    const area = freeArea();
    const searchBox = { x: 0, y: 0, w: view.compact ? view.w : 360, h: view.compact ? 56 : 80 };
    const order = model.clusters.filter(c => c.visible).sort((a, b) => a.depth - b.depth);
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    for (const c of order) {
      const size = view.compact ? 14 : 15;
      ctx.font = "600 " + size + "px " + getFamily();
      const w = ctx.measureText(c.name).width + 4;
      const h = size + 6;
      const boxAt = ([angle, gap]) => ({
        x: c.sx + Math.cos(angle) * (c.halfW + gap + w / 2) - w / 2,
        y: c.sy + Math.sin(angle) * (c.halfH + gap + h / 2) - h / 2,
        w, h, cluster: c,
      });
      const free = box => box.x >= area.left + 16 && box.x + w <= area.right - 16 && box.y >= Math.max(16, area.top)
        && box.y + h <= area.bottom && !crosses(box, searchBox) && !labels.some(other => crosses(box, other))
        && !order.some(other => touchesDisc(box, other));
      // A cluster outside the free area gets no name. Otherwise keep the last place while it works, so names
      // don't jump around, unless a closer one opens up.
      const seen = c.sx > area.left && c.sx < area.right && c.sy > area.top && c.sy < area.bottom;
      const best = seen ? PLACES.find(place => free(boxAt(place))) : null;
      if (!c.place || !best || best[1] < c.place[1] || !free(boxAt(c.place))) c.place = best;
      const box = best && boxAt(c.place);
      c.named = Boolean(box);
      if (!box) continue;
      labels.push(box);
      ctx.globalAlpha = c.nameLit * clamp(nearness(c.depth), 0.7, 1) * (0.35 + 0.65 * c.lit);
      ctx.strokeStyle = "rgba(5,8,12,0.75)";
      ctx.lineWidth = 4;
      ctx.strokeText(c.name, box.x + 2, box.y + size);
      ctx.fillStyle = rgba(mix(c.color, WHITE, 0.45), 1);
      ctx.fillText(c.name, box.x + 2, box.y + size);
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
  function labelAt(x, y) {
    // On a phone a name is a 44px target.
    const pad = view.compact ? 12 : 2;
    return labels.find(b => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad)?.cluster;
  }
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
    const note = noteAt(x, y, event.pointerType === "touch" ? 20 : 7);
    const label = labelAt(x, y);
    lastTap = { x, y, time: event.timeStamp, cluster: note?.cluster || label || clusterAt(x, y) };
    if (note) openNote(note);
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

  // Appends text with the start of each matching word in a <mark>; everything stays a text node.
  function marked(node, text, terms) {
    let done = 0;
    for (const { 0: word, index } of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
      const folded = fold(word);
      const term = terms.filter(item => folded.startsWith(item)).sort((a, b) => b.length - a.length)[0];
      if (!term) continue;
      // Folding can change the length, so count in the original letters.
      let end = 0;
      while (end < word.length && fold(word.slice(0, end)).length < term.length) end += 1;
      node.append(text.slice(done, index), el("mark", "", word.slice(0, end)));
      done = index + end;
    }
    node.append(text.slice(done));
    return node;
  }

  // The words around a match, for a note whose title doesn't show why it was found.
  function excerpt(text, terms) {
    for (const { 0: word, index } of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
      if (!terms.some(term => fold(word).startsWith(term))) continue;
      const start = index < 40 ? 0 : text.indexOf(" ", index - 32) + 1;
      const end = start + 96 >= text.length ? text.length : text.lastIndexOf(" ", start + 96);
      return (start ? "… " : "") + text.slice(start, Math.max(end, index + word.length)) + (end < text.length ? " …" : "");
    }
    return "";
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
  // Matches, or the open note and the notes linked to it, stay bright; the rest go quiet.
  function light() {
    const lit = new Set(searching ? matches : []);
    if (selected) for (const note of [selected, ...selected.links.map(link => link.note)]) lit.add(note);
    const rest = searching ? 0.1 : selected ? 0.38 : 1;
    for (const note of model.notes) note.goal = lit.has(note) ? 1 : rest;
    for (const c of model.clusters) c.litGoal = rest === 1 || c.notes.some(note => note.goal === 1) ? 1 : rest === 0.1 ? 0 : 0.4;
    wake();
  }

  function search(move) {
    clearTimeout(flight);
    const terms = wordsOf(query.value);
    matches = findNotes(terms);
    searching = Boolean(terms.length || scope);
    light();
    shown = PAGE;
    setActive(terms.length && matches.length ? 0 : -1, false);
    renderList();
    list.scrollTop = 0;
    if (move && terms.length && matches.length) {
      const best = matches.slice(0, 6);
      flight = setTimeout(() => frameNotes(best), calm.matches ? 0 : 260);
    }
    wake();
  }

  function renderList() {
    const terms = wordsOf(query.value);
    const typed = terms.length > 0;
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
        const meta = [note.cluster.name, T.types[note.type], showDate(note.raw.date)].join(" · ");
        item.append(glyph(note.type, note.cluster.color), marked(el("span"), note.title, terms));
        const why = typed && !terms.every(term => (note.find.title + note.find.project + note.find.type).includes(" " + term))
          ? excerpt(String(note.raw.text || ""), terms) : "";
        if (why) item.append(marked(el("span", "why"), why, terms));
        item.append(marked(el("span", "meta"), meta, terms));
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
    if (option?.note) flight = setTimeout(() => frameNotes([option.note]), calm.matches ? 0 : 120);
    wake();
  }

  function choose(index) {
    const option = options[index];
    if (!option) return;
    clearTimeout(flight);
    if (option.note) {
      setActive(index, true);
      clearTimeout(flight);
      openNote(option.note);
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
  function openNote(note) {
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
      button.addEventListener("click", () => openNote(other));
      item.append(button);
      return item;
    }));
    $("panel").hidden = false;
    $("panel").scrollTop = 0;
    document.body.classList.add("panel-open");
    clearTimeout(flight);
    light();
    frameNote(note);
    $("note-title").focus({ preventScroll: true });
    wake();
  }

  function closeNote() {
    if (!selected) return;
    const inside = $("panel").contains(document.activeElement);
    selected = null;
    light();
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
    placeClusters(model.clusters);
    placeNotes();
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
  Object.assign(camera, goal);
  if (!model.notes.length) {
    $("status").textContent = T.empty;
    drop.hidden = false;
  }
})();
