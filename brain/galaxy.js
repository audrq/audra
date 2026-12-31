// The memory as one spiral galaxy, from window.BRAIN_DATA. Plain canvas, no dependencies; note text only ever goes
// through text nodes. The disc lies in the plane y = 0 and its core is the origin.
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
  const SIZE = { card: 5, decision: 4.2, lesson: 4.2, session: 3.2 };
  const PALETTE = [
    [255, 190, 112], [122, 190, 255], [120, 226, 190], [255, 142, 122], [214, 222, 128], [240, 158, 200],
    [110, 214, 232], [226, 178, 146],
  ];
  const LOOSE_COLOR = [255, 226, 178];
  const ACCENT = "255,214,150";
  const WHITE = [255, 255, 255];
  const COMPACT = 720;
  const PAGE = 60;
  const TAU = Math.PI * 2;

  // Galaxy measures. R is the radius of the visible disc in world units; INNER and OUTER are fractions of it.
  const R = 1000;
  const INNER = 0.27;
  const OUTER = 0.95;
  const WIND = 3.05;
  const TURN_SPEED = -0.007;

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
    const clusters = data.projects.map((project, i) => ({ id: project.id, name: project.name, notes: [], color: PALETTE[i] || hueColor(i) }));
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
    // Oldest first: later notes land further out.
    for (const cluster of used) cluster.notes.sort((a, b) => newerFirst(b, a));
    const arms = layArms(used.filter(cluster => cluster !== loose));
    if (loose.notes.length) fillCore(loose);
    return { clusters: used, notes, links, arms };
  }

  function hueColor(i) {
    const hue = (i * 137.5 + 20) % 360;
    const part = n => {
      const k = (n + hue / 30) % 12;
      return 255 * (0.72 - 0.24 * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
    };
    return [part(0), part(8), part(4)];
  }

  // Projects follow one another along the arms; those with recent work sit further out.
  function layArms(projects) {
    const count = projects.length > 20 ? 4 : projects.length > 8 ? 3 : 2;
    const middleDate = cluster => cluster.notes[cluster.notes.length >> 1].raw.date || "";
    const arms = Array.from({ length: count }, (_, i) => ({ angle: i * TAU / count, parts: [] }));
    projects.slice().sort((a, b) => middleDate(a).localeCompare(middleDate(b))).forEach((cluster, i) => arms[i % count].parts.push(cluster));
    for (const arm of arms) {
      const weight = cluster => Math.sqrt(cluster.notes.length + 8);
      const total = arm.parts.reduce((sum, cluster) => sum + weight(cluster), 0);
      let from = INNER;
      for (const cluster of arm.parts) {
        cluster.from = from;
        from += weight(cluster) / total * (OUTER - INNER);
        cluster.to = from;
        fillStretch(cluster, arm);
      }
    }
    return arms;
  }

  const armAngle = (arm, r) => arm.angle + WIND * Math.log(r / 0.16);

  function fillStretch(cluster, arm) {
    const random = randomFrom(hash(String(cluster.id)));
    const { from, to, notes } = cluster;
    const place = (t, side) => {
      const along = from + (to - from) * (0.07 + 0.86 * t);
      const angle = armAngle(arm, along);
      const r = along * (1 + side);
      return [Math.cos(angle) * r * R, Math.sin(angle) * r * R];
    };
    notes.forEach((note, i) => {
      // Try a few spots and keep the roomiest, so points stay separately clickable.
      let best = null;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const at = place(clamp((i + 0.5 + spread(random) * 1.6) / notes.length, 0, 1), spread(random) * 0.085);
        let room = Infinity;
        for (let j = Math.max(0, i - 60); j < i; j += 1) room = Math.min(room, Math.hypot(at[0] - notes[j].local[0], at[1] - notes[j].local[1]));
        if (!best || room > best.room) best = { at, room };
      }
      note.local = [best.at[0], best.at[1], 8 + spread(random) * 16];
    });
    const middle = place(0.5, 0);
    cluster.local = [middle[0], middle[1], 8];
  }

  function fillCore(cluster) {
    const random = randomFrom(11);
    cluster.local = [0, 0, 20];
    cluster.notes.forEach((note, i) => {
      const r = R * (0.05 + 0.135 * Math.sqrt((i + 0.5) / cluster.notes.length));
      const angle = i * 2.39996;
      note.local = [Math.cos(angle) * r, Math.sin(angle) * r, 16 + spread(random) * 26];
    });
  }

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

  function glow(c, half, stops) {
    const gradient = c.createRadialGradient(0, 0, 0, 0, 0, half);
    for (const [at, color, alpha] of stops) gradient.addColorStop(at, rgba(color, alpha));
    c.fillStyle = gradient;
    c.fillRect(-half, -half, half * 2, half * 2);
  }

  // Card: a star with diffraction spikes. Decision: a double star. Lesson: a ringed star. Session: a plain star.
  function paintShape(c, r, type, color) {
    c.fillStyle = c.strokeStyle = rgba(mix(color, WHITE, 0.66), 1);
    const dot = (x, y, size) => {
      c.beginPath();
      c.arc(x, y, size, 0, TAU);
      c.fill();
    };
    if (type === "card") {
      c.beginPath();
      for (let i = 0; i < 8; i += 1) {
        const reach = r * (i % 2 ? 0.3 : 2.1);
        c.lineTo(Math.sin(i * Math.PI / 4) * reach, -Math.cos(i * Math.PI / 4) * reach);
      }
      c.fill();
      dot(0, 0, r * 0.6);
    } else if (type === "decision") {
      dot(-r * 0.56, r * 0.4, r * 0.62);
      dot(r * 0.66, -r * 0.46, r * 0.46);
    } else if (type === "lesson") {
      c.lineWidth = r * 0.27;
      c.beginPath();
      c.arc(0, 0, r * 1.02, 0, TAU);
      c.stroke();
      dot(0, 0, r * 0.4);
    } else dot(0, 0, r * 0.74);
  }

  const SPRITE_ROOM = 5;
  for (const cluster of model.clusters) {
    cluster.sprites = {};
    for (const type of TYPES) {
      // The core is bright already; its notes need edges more than glow.
      const strength = cluster.id === null ? 0.2 : type === "card" ? 0.75 : 0.5;
      cluster.sprites[type] = [48, 200].map(size => surface(size, (c, half) => {
        glow(c, half, [[0, cluster.color, strength], [0.2, cluster.color, strength * 0.42], [0.5, cluster.color, strength * 0.1], [1, cluster.color, 0]]);
        paintShape(c, half / SPRITE_ROOM, type, cluster.color);
      }));
    }
  }

  const flare = surface(192, (c, half) => {
    const warm = [255, 232, 196];
    glow(c, half, [[0, warm, 0.75], [0.1, warm, 0.3], [0.35, warm, 0.07], [1, warm, 0]]);
    c.globalCompositeOperation = "lighter";
    for (const [w, h] of [[1, 0.018], [0.018, 1]]) {
      c.save();
      c.scale(w, h);
      glow(c, half, [[0, warm, 1], [0.4, warm, 0.45], [1, warm, 0]]);
      c.restore();
    }
  });

  const bulge = surface(512, (c, half) => glow(c, half, [
    // Bright only at the very middle, so the general lessons around it stay readable.
    [0, [255, 240, 212], 0.9], [0.035, [255, 222, 172], 0.5], [0.1, [255, 198, 132], 0.27], [0.24, [240, 164, 100], 0.14],
    [0.5, [190, 122, 84], 0.055], [1, [120, 80, 70], 0],
  ]));

  const shade = surface(64, (c, half) => glow(c, half, [[0, [4, 5, 8], 0.9], [0.5, [4, 5, 8], 0.72], [1, [4, 5, 8], 0]]));

  function glyph(type, color) {
    const canvas = document.createElement("canvas");
    const ratio = Math.max(2, Math.ceil(devicePixelRatio || 1));
    canvas.width = canvas.height = 20 * ratio;
    canvas.className = "glyph";
    canvas.setAttribute("aria-hidden", "true");
    const c = canvas.getContext("2d");
    c.scale(ratio, ratio);
    c.translate(10, 10);
    paintShape(c, 4.4, type, color);
    return canvas;
  }

  // ---------------------------------------------------------------- the disc, painted once

  const small = Math.min(innerWidth, innerHeight) <= COMPACT && Math.max(innerWidth, innerHeight) <= 1000;
  const paint = randomFrom(20);
  const lattice = Float32Array.from({ length: 65536 }, () => paint());
  function noise(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let fx = x - ix;
    let fy = y - iy;
    fx *= fx * (3 - 2 * fx);
    fy *= fy * (3 - 2 * fy);
    const row = (iy & 255) << 8;
    const next = ((iy + 1) & 255) << 8;
    const a = lattice[row | (ix & 255)];
    const b = lattice[row | ((ix + 1) & 255)];
    const c = lattice[next | (ix & 255)];
    const d = lattice[next | ((ix + 1) & 255)];
    return a + (b - a) * fx + (c - a + (a - b - c + d) * fx) * fy;
  }
  function cloud(x, y, octaves) {
    let sum = 0;
    let part = 0.5;
    let total = 0;
    for (let i = 0; i < octaves; i += 1) {
      sum += noise(x, y) * part;
      total += part;
      part *= 0.55;
      const turnedX = x * 1.62 + y * 1.18 + 17;
      y = y * 1.62 - x * 1.18 + 31;
      x = turnedX;
    }
    return sum / total;
  }
  const ramp = (low, high, value) => {
    const t = clamp((value - low) / (high - low), 0, 1);
    return t * t * (3 - 2 * t);
  };

  // Which project's stretch lies at this radius of an arm, if any.
  const stretchAt = (arm, r) => arm.parts.find(cluster => r >= cluster.from && r < cluster.to) || null;
  const armNumber = turns => ((turns % model.arms.length) + model.arms.length) % model.arms.length;

  const TILES = 16;
  const REACH = 1.2;
  const TILE = 2 * REACH * R / TILES;
  const FIELD = small ? 640 : 1024;

  function paintDisc() {
    const YOUNG = [150, 186, 244];
    const tints = model.arms.map(arm => Array.from({ length: 128 }, (_, i) => {
      // Average over a short distance, so neighbouring projects blend.
      const sum = [0, 0, 0];
      for (let j = -4; j <= 4; j += 1) {
        const color = stretchAt(arm, (i + j) / 127 * REACH)?.color || YOUNG;
        for (let k = 0; k < 3; k += 1) sum[k] += (YOUNG[k] * 0.52 + color[k] * 0.48) / 9 / 255;
      }
      return sum;
    }));
    const [old, young, dark] = [0, 1, 2].map(() => new ImageData(FIELD, FIELD));
    const starry = new Float32Array(FIELD * FIELD);
    const cell = TAU / model.arms.length;
    const wide = Math.min(0.4, cell * 0.16);
    const store = (image, at, red, green, blue) => {
      // Light is stored with its brightest channel as alpha, ready for additive drawing.
      const r = 1 - Math.exp(-red);
      const g = 1 - Math.exp(-green);
      const b = 1 - Math.exp(-blue);
      const top = Math.max(r, g, b);
      if (top < 0.002) return;
      image.data[at] = r / top * 255;
      image.data[at + 1] = g / top * 255;
      image.data[at + 2] = b / top * 255;
      image.data[at + 3] = top * 255 + paint() - 0.5;
    };
    for (let j = 0; j < FIELD; j += 1) {
      const z = (j + 0.5) / FIELD * 2 * REACH - REACH;
      for (let i = 0; i < FIELD; i += 1) {
        const x = (i + 0.5) / FIELD * 2 * REACH - REACH;
        const r = Math.hypot(x, z);
        if (r >= REACH) continue;
        const swirl = WIND * Math.log(Math.max(r, 0.03) / 0.16);
        // Noise is read in partly unwound coordinates, so it comes out drawn along the arms.
        const cos = Math.cos(swirl * 0.86);
        const sin = Math.sin(swirl * 0.86);
        const u = x * cos + z * sin;
        const v = z * cos - x * sin;
        const broad = cloud(u * 4 + 40, v * 4 + 40, 3);
        const fine = cloud(u * 13 + 90, v * 13 + 20, 5);
        const grain = cloud(x * 24 + 70, z * 24 + 70, 3);
        const phase = Math.atan2(z, x) - swirl + (broad - 0.5) * 0.9 + (fine - 0.5) * 0.35;
        const turns = Math.round(phase / cell);
        const off = phase - turns * cell;
        const edge = 1 - ramp(0.74, 1.15, r + (broad - 0.5) * 0.4);
        const grow = ramp(0.1, 0.3, r) * edge;
        const ridge = Math.exp(-((off / wide) ** 2)) * grow;
        const between = Math.exp(-(((Math.abs(off) - cell / 2) / (wide * 0.7)) ** 2)) * grow;
        const clump = Math.max(0, fine * 1.5 + grain * 0.7 - 0.62);
        // The lane hugs the inner side of the arm; feathers branch off it.
        const lane = Math.exp(-(((off - wide * 1.12) / (wide * 0.36)) ** 2)) * ramp(0.12, 0.26, r) * edge;
        const thread = Math.pow(1 - Math.abs(2 * fine - 1), 7) * ramp(0.13, 0.3, r) * edge;
        const dust = clamp(lane * (0.35 + 1.3 * grain) + thread * (0.2 + ridge) * 0.55, 0, 1);

        const at = (j * FIELD + i) * 4;
        const smooth = (Math.exp(-r * 4.1) * 0.56 + Math.exp(-r * 11) * 0.24) * (0.72 + 0.56 * fine) * edge;
        store(old, at, smooth * 1.04, smooth * 0.78, smooth * 0.56);

        const light = (ridge * (0.13 + 1.5 * clump * clump) + between * clump * 0.16) * (1.12 - 0.5 * r) * Math.exp(-dust * 1.5);
        const tint = tints[armNumber(turns)][Math.round(r / REACH * 127)];
        const warm = 1 - ramp(0.16, 0.5, r);
        store(young, at, light * (tint[0] * (1 - warm) + warm), light * (tint[1] * (1 - warm) + 0.82 * warm), light * (tint[2] * (1 - warm) + 0.62 * warm));
        starry[j * FIELD + i] = light;

        dark.data[at] = 15;
        dark.data[at + 1] = 9;
        dark.data[at + 2] = 8;
        dark.data[at + 3] = dust * 178;
      }
    }
    return { old, young, dark, starry };
  }
  const disc = paintDisc();

  // Picks places in proportion to the light of the young arms.
  function starryPlace(random, least) {
    for (let tries = 0; tries < 4000; tries += 1) {
      const x = random();
      const y = random();
      const light = disc.starry[Math.floor(y * FIELD) * FIELD + Math.floor(x * FIELD)];
      if (light > least && random() * 0.9 < light) return [(x * 2 - 1) * REACH, (y * 2 - 1) * REACH];
    }
    return [0, 0];
  }

  // A layer is kept as four sheets, each cut into soft-edged tiles that do not touch. Drawing every tile with its own
  // transform gives perspective, and the soft edges add up to the whole picture without seams.
  function layer(size, y, image, extra) {
    const step = size / TILES;
    const whole = surface(size, (c, half) => {
      if (image) {
        const source = surface(FIELD, () => {});
        source.getContext("2d").putImageData(image, 0, 0);
        c.imageSmoothingQuality = "high";
        c.drawImage(source, -half, -half, size, size);
      }
      c.globalCompositeOperation = "lighter";
      if (extra) extra(c, half / REACH);
    });
    const soft = surface(step * 2, c => {
      const mask = new ImageData(step * 2, step * 2);
      const weight = i => 0.5 - 0.5 * Math.cos((i + 0.5) / step * Math.PI);
      for (let i = 0; i < step * step * 4; i += 1) mask.data[i * 4 + 3] = 255 * weight(i % (step * 2)) * weight(Math.floor(i / (step * 2)));
      c.putImageData(mask, 0, 0);
    });
    const sheets = [0, 1, 2, 3].map(part => surface(size, (c, half) => {
      c.drawImage(whole, -half, -half);
      c.globalCompositeOperation = "destination-in";
      c.setTransform(1, 0, 0, 1, part & 1 ? 0 : -step, part & 2 ? 0 : -step);
      c.fillStyle = c.createPattern(soft, "repeat");
      c.fillRect(-step, -step, size + step * 3, size + step * 3);
    }));
    const tiles = [];
    for (let j = 1; j < TILES; j += 1) {
      for (let i = 1; i < TILES; i += 1) {
        const x = i * TILE - REACH * R;
        const z = j * TILE - REACH * R;
        if (Math.hypot(x, z) < REACH * R) tiles.push({ x, z, u: (i - 1) * step, v: (j - 1) * step, sheet: sheets[(i & 1) | ((j & 1) << 1)] });
      }
    }
    return { y, tiles, size: step * 2 };
  }

  const LAYER = small ? 1024 : 1536;
  const speck = (c, x, y, size, color, alpha) => {
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fillRect(x, y, size, size);
  };
  const oldLayer = layer(LAYER, -26, disc.old, (c, unit) => {
    const colors = ["#ffd9a8", "#ffe9cf", "#f2bd8c", "#e6d7cf"];
    for (let i = 0; i < 26000; i += 1) {
      const r = -Math.log(1 - paint() * 0.985) * 0.27;
      const angle = paint() * TAU;
      if (r < 1.12) speck(c, Math.cos(angle) * r * unit, Math.sin(angle) * r * unit, 1, colors[i & 3], 0.07 + 0.42 * Math.pow(paint(), 3));
    }
  });
  const youngLayer = layer(LAYER, 0, disc.young, (c, unit) => {
    const colors = ["#dfeaff", "#bcd4ff", "#ffffff", "#ffe9d2"];
    for (let i = 0; i < 38000; i += 1) {
      const [x, y] = starryPlace(paint, 0.01);
      speck(c, x * unit, y * unit, paint() < 0.06 ? 1.8 : 1, colors[i & 3], 0.08 + 0.62 * Math.pow(paint(), 3));
    }
  });
  const darkLayer = layer(LAYER / 2, 14, disc.dark);
  const cloudLayer = layer(LAYER / 2, 30, null, (c, unit) => {
    const puffs = [[255, 104, 128], [255, 132, 140], [112, 164, 255], [132, 190, 255]].map((color, kind) => surface(96, sprite => {
      const image = new ImageData(96, 96);
      for (let i = 0; i < 9216; i += 1) {
        const x = (i % 96 - 47.5) / 48;
        const y = (Math.floor(i / 96) - 47.5) / 48;
        const body = Math.max(0, 1 - Math.hypot(x, y));
        const wisp = cloud(x * 3 + kind * 31 + 60, y * 3 + 60, 4);
        image.data.set(mix(color, WHITE, Math.pow(body, 5) * 0.8), i * 4);
        image.data[i * 4 + 3] = 255 * Math.min(1, Math.pow(body, 1.4) * Math.max(0, wisp * 2.6 - 0.75));
      }
      sprite.putImageData(image, 0, 0);
    }));
    for (let i = 0; i < 330; i += 1) {
      const [x, y] = starryPlace(paint, 0.16);
      if (Math.hypot(x, y) < 0.24) continue;
      const pink = i % 5 < 2;
      const size = (pink ? 0.018 + 0.04 * paint() ** 2 : 0.04 + 0.1 * paint() ** 2) * unit * 2;
      c.globalAlpha = pink ? 0.26 + paint() * 0.36 : 0.1 + paint() * 0.2;
      c.save();
      c.translate(x * unit, y * unit);
      c.rotate(paint() * TAU);
      c.drawImage(puffs[(pink ? 0 : 2) + (i & 1)], -size / 2, -size / 2, size, size);
      c.restore();
    }
  });

  // Points that stay sharp at any distance and stand at their own heights, grouped by colour.
  const points = [...model.clusters.map(cluster => mix(cluster.color, [226, 236, 255], 0.6)), [255, 226, 190]]
    .map(color => ({ color: rgba(color, 1), at: [] }));
  for (let i = 0; i < (small ? 3000 : 6500); i += 1) {
    const [x, z] = starryPlace(paint, 0.004);
    const r = Math.hypot(x, z);
    const turns = Math.round((Math.atan2(z, x) - WIND * Math.log(Math.max(r, 0.05) / 0.16)) / TAU * model.arms.length);
    const owner = stretchAt(model.arms[armNumber(turns)], r);
    points[owner ? model.clusters.indexOf(owner) : points.length - 1].at.push([x * R, z * R, spread(paint) * 62, 0.1 + 0.75 * paint() ** 3]);
  }
  // Only needed while painting.
  disc.old = disc.young = disc.dark = disc.starry = null;

  const farStars = Array.from({ length: 1100 }, () => {
    const y = paint() * 2 - 1;
    const angle = paint() * TAU;
    const flat = Math.sqrt(1 - y * y);
    return [Math.cos(angle) * flat, y, Math.sin(angle) * flat, 0.1 + Math.pow(paint(), 6) * 0.8, paint() < 0.1 ? 1.6 : 1];
  });

  // ---------------------------------------------------------------- camera

  const view = { w: 1, h: 1, ratio: 1, focal: 1, compact: false };
  const homePose = () => (view.compact ? { yaw: 0, pitch: 0.66, roll: -1.15 } : { yaw: 0, pitch: 0.6, roll: -0.2 });
  const camera = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0.6, roll: 0, dist: 2000, cx: 0, cy: 0 };
  const goal = { ...camera };
  const EASED = ["x", "y", "z", "yaw", "pitch", "roll", "cx", "cy"];
  const ANGLES = ["yaw", "pitch", "roll"];
  const CLOSEST = 130;
  const NEAR = 20;
  let atHome = true;
  let homeDist = 2000;
  // What the camera keeps framed when the free area changes: { notes, pose, least }.
  let subject = null;
  let spin = 0;
  let clock = 0;
  let sway = 0;
  let lens = null;
  let blocked = [];

  function makeLens(c, yawShift) {
    const yaw = c.yaw + (yawShift || 0);
    return {
      x: c.x, y: c.y, z: c.z, dist: c.dist, cx: c.cx, cy: c.cy, focal: view.focal,
      cosYaw: Math.cos(yaw), sinYaw: Math.sin(yaw), cp: Math.cos(c.pitch), sp: Math.sin(c.pitch), cr: Math.cos(c.roll), sr: Math.sin(c.roll),
    };
  }

  function project(x, y, z, out, l = lens) {
    const dx = x - l.x;
    const dy = y - l.y;
    const dz = z - l.z;
    const flat = dx * l.sinYaw + dz * l.cosYaw;
    const depth = l.dist - (dy * l.sp + flat * l.cp);
    out.depth = depth;
    if (depth < NEAR) return false;
    const scale = l.focal / depth;
    const across = (dx * l.cosYaw - dz * l.sinYaw) * scale;
    const down = (flat * l.sp - dy * l.cp) * scale;
    out.sx = l.cx + across * l.cr - down * l.sr;
    out.sy = l.cy + across * l.sr + down * l.cr;
    out.scale = scale;
    return true;
  }

  // Distance from the core, as a fraction of R, of the disc point seen at a screen position. Infinity above the horizon.
  function radiusAt(sx, sy) {
    const l = lens;
    const a = ((sx - l.cx) * l.cr + (sy - l.cy) * l.sr) / l.focal;
    const b = ((sy - l.cy) * l.cr - (sx - l.cx) * l.sr) / l.focal;
    const fall = b * l.cp + l.sp;
    if (fall < 0.02) return Infinity;
    const far = (l.y + l.sp * l.dist) / fall;
    const back = b * l.sp - l.cp;
    const x = l.x + l.sinYaw * l.cp * l.dist + (l.cosYaw * a + l.sinYaw * back) * far;
    const z = l.z + l.cosYaw * l.cp * l.dist + (l.cosYaw * back - l.sinYaw * a) * far;
    return Math.hypot(x, z) / R;
  }

  function freeArea() {
    const panelOpen = !$("panel").hidden;
    const area = { left: 0, right: view.w, top: 0, bottom: view.h };
    if (view.compact) {
      area.top = 60;
      area.bottom = panelOpen ? view.h * 0.44 : view.h - 88;
      if (!panelOpen && !$("drop").hidden) area.top = Math.min($("finder").getBoundingClientRect().bottom + 8, area.bottom - 140);
    } else {
      if (!$("drop").hidden) area.left = 372;
      if (panelOpen) area.right = view.w - 424;
      // Too narrow for both: the panel matters more than the list.
      if (area.right - area.left < 240) area.left = 0;
      area.bottom -= 44;
      area.top = 12;
    }
    return area;
  }

  // Finds the distance and screen offset at which the points just fill the free area.
  function fit(places, pose, least, pad) {
    const area = freeArea();
    const width = Math.max(90, area.right - area.left - pad * 2);
    const height = Math.max(90, area.bottom - area.top - pad * 2);
    const middle = axis => (Math.min(...places.map(p => p[axis])) + Math.max(...places.map(p => p[axis]))) / 2;
    const found = { x: middle("x"), y: middle("y"), z: middle("z"), ...pose, dist: least, cx: 0, cy: 0 };
    const out = {};
    for (let i = 0; i < 140; i += 1, found.dist *= 1.03) {
      const l = makeLens(found);
      const box = [Infinity, Infinity, -Infinity, -Infinity];
      const seen = places.every(p => {
        if (!project(p.x, p.y, p.z, out, l) || out.depth < found.dist * 0.3) return false;
        box[0] = Math.min(box[0], out.sx);
        box[1] = Math.min(box[1], out.sy);
        box[2] = Math.max(box[2], out.sx);
        box[3] = Math.max(box[3], out.sy);
        return true;
      });
      if (!seen || box[2] - box[0] > width || box[3] - box[1] > height) continue;
      found.cx = (area.left + area.right - box[0] - box[2]) / 2;
      found.cy = (area.top + area.bottom - box[1] - box[3]) / 2;
      break;
    }
    return found;
  }

  const rim = Array.from({ length: 36 }, (_, i) => ({ x: Math.cos(i * TAU / 36) * R * 0.99, y: 0, z: Math.sin(i * TAU / 36) * R * 0.99 }));

  function setGoal(next) {
    // Take the short way round.
    for (const key of ["yaw", "roll"]) camera[key] += Math.round((next[key] - camera[key]) / TAU) * TAU;
    Object.assign(goal, next);
  }

  // Adapts to a new window or free area.
  function refit() {
    const home = fit(rim, homePose(), 600, view.compact ? 4 : 44);
    homeDist = home.dist;
    if (atHome) setGoal(home);
    else if (subject) setGoal(fit(subject.notes, subject.pose, subject.least, view.compact ? 30 : 64));
    blocked = ["finder", "legend", "controls", "panel"].map(id => $(id).getBoundingClientRect()).filter(box => box.width);
    namesDue = 0;
    wake();
  }

  function goHome() {
    subject = null;
    atHome = true;
    refit();
  }

  // Looks inwards from outside the arm, so the core glows on the horizon.
  function outsideYaw(cluster) {
    if (!cluster.from) return goal.yaw;
    const [x, z] = turned(cluster.local);
    return Math.atan2(x, z) + 0.22;
  }
  function flyToCluster(cluster) {
    atHome = false;
    const low = view.compact ? 0.62 : 0.4;
    subject = { notes: cluster.notes, pose: { yaw: outsideYaw(cluster), pitch: cluster.from ? low : 0.66, roll: view.compact ? -0.3 : -0.06 }, least: 330 };
    refit();
  }
  function flyToNote(note) {
    atHome = false;
    const pose = { yaw: outsideYaw(note.cluster), pitch: view.compact ? 0.85 : 0.6, roll: view.compact ? -0.12 : -0.06 };
    subject = { notes: [note, ...note.links.map(link => link.note)], pose, least: 430 };
    refit();
  }

  function letGo() {
    subject = null;
    atHome = false;
  }

  function zoomAt(factor, px, py) {
    const next = clamp(goal.dist * factor, CLOSEST, homeDist * 1.8);
    const shift = (1 - next / goal.dist) * goal.dist / view.focal;
    goal.dist = next;
    pan((goal.cx - px) * shift, (goal.cy - py) * shift);
  }

  // Moves the target so the scene shifts by world units along the screen axes.
  function pan(across, along) {
    letGo();
    const l = makeLens(goal);
    const right = across * l.cr + along * l.sr;
    const down = along * l.cr - across * l.sr;
    goal.x -= right * l.cosYaw + down * l.sinYaw * l.sp;
    goal.y += down * l.cp;
    goal.z -= down * l.cosYaw * l.sp - right * l.sinYaw;
    const far = Math.hypot(goal.x, goal.y, goal.z);
    if (far > R) for (const axis of ["x", "y", "z"]) goal[axis] *= R / far;
    wake();
  }

  function rotate(dx, dy) {
    letGo();
    goal.yaw -= (dx * Math.cos(goal.roll) + dy * Math.sin(goal.roll)) * 0.005;
    goal.pitch = clamp(goal.pitch + (dy * Math.cos(goal.roll) - dx * Math.sin(goal.roll)) * 0.005, 0.16, 1.5);
    wake();
  }

  // ---------------------------------------------------------------- frame

  const INTRO = 2;
  let intro = null;
  let frameId = 0;
  let last = 0;
  let paused = false;
  let held = false;
  let selected = null;
  let active = null;
  let hovered = null;
  let searching = false;
  let typedSearch = false;
  let dim = 1;
  let deepAge = Infinity;
  let namesDue = 0;
  let wasMoving = false;

  const animated = () => !paused && !calm.matches && !held;
  const drifting = () => animated() && !selected && !hovered;

  function wake() {
    if (!frameId && !document.hidden) frameId = requestAnimationFrame(frame);
  }

  function frame(now) {
    frameId = 0;
    const passed = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    const moving = step(Math.min(0.05, passed), Math.min(0.15, passed));
    draw(moving, passed);
    if (moving || animated()) wake();
    if (!frameId) last = 0;
  }

  const discAngle = () => 0.55 + spin * TURN_SPEED;
  function turned(local) {
    const cos = Math.cos(discAngle());
    const sin = Math.sin(discAngle());
    return [local[0] * cos - local[1] * sin, local[0] * sin + local[1] * cos];
  }

  function placeNotes() {
    const cos = Math.cos(discAngle());
    const sin = Math.sin(discAngle());
    const place = item => {
      const [x, z, y] = item.local;
      item.x = x * cos - z * sin;
      item.y = y;
      item.z = x * sin + z * cos;
    };
    model.clusters.forEach(place);
    model.notes.forEach(place);
  }

  function step(dt, passed) {
    if (animated()) clock += dt;
    if (drifting()) {
      spin += dt;
      // Away from the overview the camera rides along with the disc.
      if (!atHome) {
        const angle = dt * TURN_SPEED;
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        for (const c of [camera, goal]) {
          [c.x, c.z] = [c.x * cos - c.z * sin, c.x * sin + c.z * cos];
          c.yaw -= angle;
        }
        if (subject) subject.pose.yaw -= angle;
      }
    }
    placeNotes();
    let moving = false;
    const ease = calm.matches ? 1 : 1 - Math.exp(-dt * (held ? 18 : 3.6));
    if (intro) {
      intro.time += passed;
      const t = clamp(intro.time / INTRO, 0, 1);
      const left = Math.pow(1 - t, 3);
      Object.assign(camera, goal);
      camera.dist = goal.dist * Math.pow(9, left);
      camera.pitch = goal.pitch + 0.55 * left;
      camera.yaw = goal.yaw - 0.9 * left;
      if (t === 1) intro = null;
      moving = true;
    } else {
      for (const key of EASED) {
        const gap = goal[key] - camera[key];
        if (Math.abs(gap) > (ANGLES.includes(key) ? 0.0004 : 0.05)) moving = true;
        camera[key] += gap * ease;
      }
      const ratio = Math.log(goal.dist / camera.dist);
      if (Math.abs(ratio) > 0.0006) moving = true;
      camera.dist *= Math.exp(ratio * ease);
    }
    const settle = (value, target, rate) => {
      if (Math.abs(target - value) < 0.004) return target;
      moving = true;
      return value + (target - value) * (calm.matches ? 1 : 1 - Math.exp(-dt * rate));
    };
    sway = settle(sway, atHome || selected || calm.matches ? 0 : 1, 1.2);
    dim = settle(dim, typedSearch ? 0.36 : selected ? 0.6 : 1, 5);
    for (const note of model.notes) note.lit = settle(note.lit, note.goal, 8);
    for (const c of model.clusters) c.lit = settle(c.lit, c.litGoal, 8);
    return moving;
  }

  const deep = document.createElement("canvas");
  const deepCtx = deep.getContext("2d", { alpha: false });
  const spot = {};

  function draw(moving, passed) {
    const { w, h, ratio } = view;
    lens = makeLens(camera, sway * 0.07 * Math.sin(spin * 0.16));
    // The disc turns slowly; while nothing else moves its soft layers need no more than about 20 frames a second.
    deepAge += passed;
    if (moving || held || deepAge > 0.05) {
      drawDeep();
      deepAge = 0;
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.drawImage(deep, 0, 0, w, h);
    ctx.globalCompositeOperation = "lighter";
    drawSky();
    drawPoints();
    for (const note of model.notes) note.visible = project(note.x, note.y, note.z, note);
    for (const c of model.clusters) c.visible = project(c.x, c.y, c.z, c);
    drawLinks();
    drawNotes();
    ctx.globalCompositeOperation = "source-over";
    drawMarks();
    drawNames(moving, passed);
    ctx.globalAlpha = 1;
    placeTip();
  }

  function drawDeep() {
    const c = deepCtx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1;
    c.fillStyle = "#040508";
    c.fillRect(0, 0, deep.width, deep.height);
    // The arms keep step with the notes; the other layers sway around them and never drift apart.
    const angle = discAngle();
    c.globalCompositeOperation = "lighter";
    drawLayer(oldLayer, angle + 0.09 * Math.sin(spin * 0.05), 0.95);
    drawLayer(youngLayer, angle, 1);
    drawBulge();
    c.globalCompositeOperation = "source-over";
    drawLayer(darkLayer, angle + 0.02 * Math.sin(spin * 0.07 + 1), 0.9);
    c.globalCompositeOperation = "lighter";
    drawLayer(cloudLayer, angle + 0.025 * Math.sin(spin * 0.06 + 2), 0.85);
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = "source-over";
    c.globalAlpha = 1 - dim;
    c.fillRect(0, 0, deep.width, deep.height);
  }

  function drawLayer({ y, tiles, size }, angle, alpha) {
    const l = lens;
    const r = deep.width / view.w;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    // Right, down and towards-the-viewer parts of the layer's two axes.
    const axis = (x, z) => {
      const flat = x * l.sinYaw + z * l.cosYaw;
      return [x * l.cosYaw - z * l.sinYaw, flat * l.sp, flat * l.cp];
    };
    const a = axis(cos, sin);
    const b = axis(-sin, cos);
    const onScreen = d => {
      // Perspective makes an axis that comes nearer also move away from the centre.
      const pull = d[2] / spot.depth;
      const across = d[0] * spot.scale;
      const down = d[1] * spot.scale;
      return [across * l.cr - down * l.sr + (spot.sx - l.cx) * pull, across * l.sr + down * l.cr + (spot.sy - l.cy) * pull];
    };
    for (const tile of tiles) {
      const x = tile.x * cos - tile.z * sin;
      const z = tile.x * sin + tile.z * cos;
      if (!project(x, y, z, spot)) continue;
      const near = clamp((spot.depth - TILE * 0.9) / (TILE * 1.4), 0, 1);
      const reach = TILE * 1.5 * spot.scale;
      if (!near || spot.sx < -reach || spot.sy < -reach || spot.sx > view.w + reach || spot.sy > view.h + reach) continue;
      const p = onScreen(a);
      const q = onScreen(b);
      deepCtx.globalAlpha = near * alpha;
      deepCtx.setTransform(p[0] * r, p[1] * r, q[0] * r, q[1] * r, spot.sx * r, spot.sy * r);
      deepCtx.drawImage(tile.sheet, tile.u, tile.v, size, size, -TILE, -TILE, TILE * 2, TILE * 2);
    }
  }

  // The core is a slightly flattened ball, so it swells above the disc when seen from low down.
  function drawBulge() {
    if (!project(0, 6, 0, spot)) return;
    const r = deep.width / view.w;
    const wide = R * 0.62 * spot.scale * r;
    const tall = wide * (0.62 + 0.38 * lens.sp);
    deepCtx.globalAlpha = clamp((spot.depth - 100) / 300, 0, 1);
    deepCtx.setTransform(lens.cr, lens.sr, -lens.sr, lens.cr, spot.sx * r, spot.sy * r);
    deepCtx.drawImage(bulge, -wide, -tall, wide * 2, tall * 2);
  }

  function drawSky() {
    const { w, h, focal } = view;
    const l = lens;
    ctx.fillStyle = "#dfe4ea";
    for (const [x, y, z, light, size] of farStars) {
      const flat = x * l.sinYaw + z * l.cosYaw;
      const depth = -(y * l.sp + flat * l.cp);
      if (depth < 0.2) continue;
      const across = (x * l.cosYaw - z * l.sinYaw) / depth * focal;
      const down = (flat * l.sp - y * l.cp) / depth * focal;
      const sx = w / 2 + across * l.cr - down * l.sr;
      const sy = h / 2 + across * l.sr + down * l.cr;
      if (sx < 0 || sy < 0 || sx > w || sy > h) continue;
      ctx.globalAlpha = light * (0.4 + 0.6 * dim);
      ctx.fillRect(sx, sy, size, size);
    }
  }

  // How strongly something at this depth shows; nearer is brighter.
  const nearness = depth => clamp(Math.pow(camera.dist / depth, 1.2), 0.35, 1.25);

  function drawPoints() {
    const { w, h } = view;
    const cos = Math.cos(discAngle());
    const sin = Math.sin(discAngle());
    for (const { color, at } of points) {
      ctx.fillStyle = color;
      for (const [x, z, y, light] of at) {
        if (!project(x * cos - z * sin, y, x * sin + z * cos, spot)) continue;
        if (spot.sx < 0 || spot.sy < 0 || spot.sx > w || spot.sy > h) continue;
        const size = clamp(spot.scale * 1.1, 0.8, 2);
        ctx.globalAlpha = Math.min(0.9, light * nearness(spot.depth)) * dim * clamp(spot.depth / 160, 0, 1);
        ctx.fillRect(spot.sx, spot.sy, size, size);
      }
    }
  }

  // Projects the control point of the arc between two notes into `spot`.
  function arcTop(from, to) {
    const lift = 12 + Math.hypot(from.x - to.x, from.z - to.z) * 0.55;
    return from.visible && to.visible && project((from.x + to.x) / 2, (from.y + to.y) / 2 + lift, (from.z + to.z) / 2, spot);
  }
  function arc(path, { from, to }) {
    if (!arcTop(from, to)) return;
    path.moveTo(from.sx, from.sy);
    path.quadraticCurveTo(spot.sx, spot.sy, to.sx, to.sy);
  }

  function drawLinks() {
    const quiet = new Path2D();
    const bright = new Path2D();
    for (const link of model.links) {
      const isLit = selected ? link.from === selected || link.to === selected : searching && link.from.goal === 1 && link.to.goal === 1;
      arc(isLit ? bright : quiet, link);
    }
    ctx.strokeStyle = "#cddcf2";
    ctx.lineWidth = 0.8;
    ctx.globalAlpha = (selected || typedSearch ? 0.05 : 0.15) * (intro ? 0.3 : 1);
    ctx.stroke(quiet);
    if (!selected && !searching) return;
    ctx.strokeStyle = "rgb(" + ACCENT + ")";
    ctx.lineWidth = 5;
    ctx.globalAlpha = selected ? 0.14 : 0.08;
    ctx.stroke(bright);
    ctx.lineWidth = 1.2;
    ctx.globalAlpha = selected ? 0.85 : typedSearch ? 0.6 : 0.3;
    ctx.stroke(bright);
    if (!selected || calm.matches) return;
    // A glint runs from the selected note to each linked one.
    selected.links.forEach(({ note }, i) => {
      if (!arcTop(selected, note)) return;
      const t = (clock * 0.22 + i * 0.37) % 1;
      const [p, q, r] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      const x = p * selected.sx + q * spot.sx + r * note.sx;
      const y = p * selected.sy + q * spot.sy + r * note.sy;
      ctx.globalAlpha = Math.sin(t * Math.PI) * 0.8;
      ctx.drawImage(flare, x - 13, y - 13, 26, 26);
    });
  }

  function noteRadius(note) {
    const size = SIZE[note.type] * (view.compact ? 0.85 : 1);
    return clamp(size * Math.pow(note.scale, 0.6), size * 0.55, 13);
  }

  function drawNotes() {
    const { w, h, ratio } = view;
    const crowd = typedSearch ? clamp(24 / Math.max(1, matches.length), 0.35, 1) : 0;
    for (const note of model.notes) {
      if (!note.visible) continue;
      const half = noteRadius(note) * SPRITE_ROOM;
      if (note.sx < -half || note.sy < -half || note.sx > w + half || note.sy > h + half) continue;
      ctx.globalAlpha = Math.min(1, nearness(note.depth) * note.lit);
      const sprite = note.cluster.sprites[note.type][half * 2 * ratio > 64 ? 1 : 0];
      ctx.drawImage(sprite, note.sx - half, note.sy - half, half * 2, half * 2);
      if (note === selected || (crowd && note.goal === 1)) {
        const beat = calm.matches ? 1 : 1 + 0.12 * Math.sin(clock * 2.2 + note.local[0]);
        const reach = (note === selected ? 46 : 22 + 26 * crowd) * beat;
        ctx.globalAlpha = note === selected ? 0.9 : 0.85 * note.lit;
        ctx.drawImage(flare, note.sx - reach, note.sy - reach, reach * 2, reach * 2);
      }
    }
  }

  // A telescope reticle: four short ticks around the note.
  function drawMarks() {
    ctx.strokeStyle = "rgb(" + ACCENT + ")";
    ctx.lineWidth = 1.5;
    for (const [note, light] of [[active, 0.8], [hovered, 0.8], [selected, 1]]) {
      if (!note || !note.visible) continue;
      const inner = noteRadius(note) * 1.9 + 5;
      ctx.globalAlpha = light;
      ctx.beginPath();
      for (let i = 0; i < 4; i += 1) {
        const [x, y] = [Math.cos(i * TAU / 4 + TAU / 8), Math.sin(i * TAU / 4 + TAU / 8)];
        ctx.moveTo(note.sx + x * inner, note.sy + y * inner);
        ctx.lineTo(note.sx + x * (inner + 7), note.sy + y * (inner + 7));
      }
      ctx.stroke();
    }
  }

  // ---------------------------------------------------------------- project names

  const nameFont = () => "600 " + (view.compact ? 14 : 17) + "px " + getComputedStyle($("note-title")).fontFamily;
  let font = "";
  const crosses = (a, b, c, d) => {
    const side = (p, q, r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
  };
  const cutsBox = (a, b, box) => crosses(a, b, { x: box.x, y: box.y }, { x: box.x + box.w, y: box.y + box.h })
    || crosses(a, b, { x: box.x + box.w, y: box.y }, { x: box.x, y: box.y + box.h });
  const overlap = (a, b, gap) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;
  // Where a leader line from a point meets a box.
  const touch = (box, at) => ({ x: clamp(at.x, box.x, box.x + box.w), y: clamp(at.y, box.y, box.y + box.h) });

  // Looks for open sky near each stretch: off the disc, clear of the interface, other names and their lines.
  function arrangeNames() {
    const area = freeArea();
    const inside = c => c.visible && c.sx > area.left && c.sx < area.right && c.sy > area.top && c.sy < area.bottom;
    const wanted = selected ? new Set([selected.cluster, ...selected.links.map(link => link.note.cluster)]) : null;
    const h = view.compact ? 20 : 24;
    const placed = [];
    const core = project(0, 0, 0, spot) ? { x: spot.sx, y: spot.sy, reach: R * 0.2 * spot.scale } : null;
    const [stepX, stepY] = view.compact ? [9, 9] : [18, 13];
    for (const c of model.clusters.slice().sort((a, b) => (b.to || 0) - (a.to || 0))) {
      const had = c.box;
      c.box = null;
      if (!inside(c) || (wanted && !wanted.has(c))) continue;
      const w = c.nameWidth;
      let best = null;
      let bestCost = Infinity;
      for (let y = area.top + 6; y <= area.bottom - h - 4; y += stepY) {
        for (let x = area.left + 10; x <= area.right - w - 10; x += stepX) {
          const box = { x, y, w, h };
          const end = touch(box, c.point);
          let cost = Math.hypot(end.x - c.sx, end.y - c.sy);
          if (cost < 26) continue;
          if (had) cost += Math.min(70, Math.hypot(had.x - x, had.y - y) * 0.3);
          if (cost >= bestCost) continue;
          if (blocked.some(b => overlap(box, { x: b.left, y: b.top, w: b.width, h: b.height }, 8))) continue;
          if (placed.some(o => overlap(box, o.box, 10))) continue;
          let least = Infinity;
          for (const px of [x, x + w / 2, x + w]) for (const py of [y, y + h]) least = Math.min(least, radiusAt(px, py));
          if (least < 1.02) cost += 500 + 3000 * (1.02 - least);
          if (core && Math.hypot(x + w / 2 - core.x, y + h / 2 - core.y) < core.reach + w / 2) cost += 900;
          for (const o of placed) {
            if (crosses(c.point, end, o.point, o.end)) cost += 260;
            if (cutsBox(o.point, o.end, box) || cutsBox(c.point, end, o.box)) cost += 700;
          }
          if (cost < bestCost) [best, bestCost] = [box, cost];
        }
      }
      if (!best) continue;
      c.box = best;
      placed.push({ box: best, point: c.point, end: touch(best, c.point) });
    }
  }

  function drawNames(moving, passed) {
    if (intro) return;
    for (const c of model.clusters) c.point = { x: c.sx, y: c.sy };
    namesDue = moving || !wasMoving ? namesDue - passed : 0;
    wasMoving = moving;
    if (namesDue <= 0) {
      arrangeNames();
      namesDue = moving ? 0.15 : 1.2;
    }
    ctx.font = font;
    ctx.textBaseline = "middle";
    const ease = calm.matches ? 1 : 1 - Math.exp(-passed * 7);
    for (const c of model.clusters) {
      c.nameLight = clamp((c.nameLight || 0) + (c.box ? 1 : -1) * (calm.matches ? 1 : passed * 3.5), 0, 1);
      if (c.box) {
        if (!c.shown) c.shown = { ...c.box };
        c.shown.x += (c.box.x - c.shown.x) * ease;
        c.shown.y += (c.box.y - c.shown.y) * ease;
        if (Math.hypot(c.box.x - c.shown.x, c.box.y - c.shown.y) > 0.5 || c.nameLight < 1) wake();
      } else if (!c.nameLight) c.shown = null;
      else wake();
      if (!c.shown || !c.visible) continue;
      const { x, y, w, h } = c.shown;
      const light = c.nameLight * (0.35 + 0.65 * c.lit);
      const end = touch({ x: x - 5, y, w: w + 10, h }, c.point);
      ctx.globalAlpha = light * 0.62;
      ctx.strokeStyle = ctx.fillStyle = rgba(mix(c.color, WHITE, 0.45), 1);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(end.x, end.y);
      ctx.lineTo(c.sx, c.sy);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(c.sx, c.sy, 2.2, 0, TAU);
      ctx.fill();
      ctx.globalAlpha = light;
      ctx.drawImage(shade, x - 22, y - 14, w + 44, h + 28);
      ctx.fillStyle = rgba(mix(c.color, WHITE, 0.55), 1);
      ctx.fillText(c.name, x, y + h / 2 + 1);
    }
  }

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
    const gap = noteRadius(hovered) * 2 + 16;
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
      if (score < bestScore) [best, bestScore] = [note, score];
    }
    return best;
  }
  const nameAt = (x, y) => model.clusters.find(({ shown: b, box }) => box && b
    && x >= b.x - 8 && x <= b.x + b.w + 8 && y >= b.y - 10 && y <= b.y + b.h + 10);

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
      if (event.pointerType === "touch" || intro) return;
      const note = noteAt(event.clientX, event.clientY, 7);
      hover(note);
      sky.classList.toggle("over", Boolean(note || nameAt(event.clientX, event.clientY)));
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
      if (lastTap.cluster) {
        closeNote();
        flyToCluster(lastTap.cluster);
      }
      lastTap = null;
      return;
    }
    const named = nameAt(x, y);
    const note = named ? null : noteAt(x, y, event.pointerType === "touch" ? 16 : 7);
    lastTap = { x, y, time: event.timeStamp, cluster: named || (note || noteAt(x, y, 60))?.cluster };
    if (note) openNote(note);
    else closeNote();
    if (named) flyToCluster(named);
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
  let dropRoom = 0;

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

  // How much of the start of a word was searched for, as a length in the original text; 0 when it does not match.
  function matchLength(word, terms) {
    const folded = fold(word);
    const term = terms.filter(t => folded.startsWith(t)).sort((a, b) => b.length - a.length)[0];
    if (!term) return 0;
    let length = 1;
    while (length < word.length && fold(word.slice(0, length)).length < term.length) length += 1;
    return length;
  }
  const WORD = /[\p{L}\p{N}\p{M}]+/gu;
  function marked(node, text, terms) {
    let done = 0;
    for (const { 0: word, index } of terms.length ? text.matchAll(WORD) : []) {
      const length = matchLength(word, terms);
      if (!length) continue;
      node.append(text.slice(done, index), el("mark", "", text.slice(index, index + length)));
      done = index + length;
    }
    node.append(text.slice(done));
    return node;
  }
  function excerpt(note, terms) {
    const text = String(note.raw.text || "").replace(/\s+/g, " ");
    const hit = [...text.matchAll(WORD)].find(({ 0: word }) => matchLength(word, terms));
    if (!hit) return T.tags + ": " + note.tags.join(", ");
    const from = hit.index < 40 ? 0 : text.indexOf(" ", hit.index - 34) + 1;
    return (from ? "… " : "") + text.slice(from, from + 96).trim() + (from + 96 < text.length ? " …" : "");
  }

  let matches = [];
  function search(move) {
    clearTimeout(flight);
    const terms = wordsOf(query.value);
    matches = findNotes(terms);
    searching = Boolean(terms.length || scope);
    typedSearch = terms.length > 0;
    const lit = new Set(matches);
    for (const note of model.notes) note.goal = !searching || lit.has(note) ? 1 : typedSearch ? 0.12 : 0.45;
    for (const c of model.clusters) c.litGoal = !searching || c.notes.some(note => note.goal === 1) ? 1 : 0;
    shown = PAGE;
    setActive(terms.length && matches.length ? 0 : -1, false);
    renderList();
    list.scrollTop = 0;
    // Matches flare all over the galaxy, so show it whole.
    if (move && terms.length && !scope) goHome();
    wake();
  }

  function renderList() {
    const terms = wordsOf(query.value);
    const typed = terms.length > 0;
    const open = !dismissed && (document.activeElement === query || typed || Boolean(scope));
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
        const title = marked(el("span"), note.title, terms);
        const meta = marked(el("span", "meta"), [note.cluster.name, T.types[note.type], showDate(note.raw.date)].join(" · "), terms);
        item.append(glyph(note.type, note.cluster.color), title, meta);
        // Show where the word is when neither line above has it.
        if (terms.length && !item.querySelector("mark")) item.append(marked(el("span", "excerpt"), excerpt(note, terms), terms));
      } else if (option.cluster) {
        const { cluster } = option;
        item.append(glyph("session", cluster.color), el("span", "", cluster.name), el("span", "meta", T.inScope(cluster.notes.length)));
      } else item.append(el("span"), el("span", "", T.more(option.more)));
      item.addEventListener("click", () => choose(i));
      return item;
    }));
    list.hidden = !options.length;
    markActive(false);
    // The list grows and shrinks with the results; keep the view clear of it.
    const room = open ? Math.round($("finder").getBoundingClientRect().height) : 0;
    if (room !== dropRoom) {
      dropRoom = room;
      refit();
    }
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
    if (option?.note) flight = setTimeout(() => flyToNote(option.note), calm.matches ? 0 : 120);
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
    else if (scope) {
      scope = null;
      goHome();
    }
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
    goHome();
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
  let returnHome = false;
  function openNote(note) {
    if (!selected) {
      returnTo = document.activeElement;
      returnHome = atHome;
    }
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
    flyToNote(note);
    $("note-title").focus({ preventScroll: true });
    wake();
  }

  function closeNote() {
    if (!selected) return;
    const inside = $("panel").contains(document.activeElement);
    selected = null;
    $("panel").hidden = true;
    document.body.classList.remove("panel-open");
    if (scope && !typedSearch) flyToCluster(scope);
    else if (returnHome) goHome();
    else refit();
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
  $("reset").addEventListener("click", () => {
    closeNote();
    goHome();
  });
  calm.addEventListener("change", () => {
    if (calm.matches) skipIntro();
    showMotion();
    refit();
  });

  function resize() {
    view.w = Math.max(1, innerWidth);
    view.h = Math.max(1, innerHeight);
    view.ratio = clamp(devicePixelRatio || 1, 1, 3);
    view.focal = Math.max(view.w, view.h) * 0.9;
    view.compact = view.w <= COMPACT;
    sky.width = Math.round(view.w * view.ratio);
    sky.height = Math.round(view.h * view.ratio);
    // The soft layers gain nothing from more pixels than this.
    const share = Math.min(view.ratio, Math.max(0.6, Math.sqrt(1.7e6 / (view.w * view.h))));
    deep.width = Math.round(view.w * share);
    deep.height = Math.round(view.h * share);
    deepAge = Infinity;
    font = ctx.font = nameFont();
    for (const c of model.clusters) {
      c.nameWidth = ctx.measureText(c.name).width;
      c.shown = c.box = null;
    }
    refit();
  }
  addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    cancelAnimationFrame(frameId);
    frameId = 0;
    last = 0;
    wake();
  });

  function skipIntro() {
    if (!intro) return;
    intro = null;
    Object.assign(camera, goal);
    wake();
  }
  for (const type of ["pointerdown", "wheel", "keydown", "input"]) addEventListener(type, skipIntro, { capture: true, passive: true });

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
  for (const c of model.clusters) c.lit = c.litGoal = 1;
  placeNotes();
  showMotion();
  resize();
  renderList();
  Object.assign(camera, goal);
  if (!calm.matches) intro = { time: 0 };
  if (!model.notes.length) {
    $("status").textContent = T.empty;
    drop.hidden = false;
  }
})();
