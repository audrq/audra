// Paints the galaxy once into a few large pictures. The work is a generator, so the page can spread it over many
// frames: every `yield` is a place to stop.
(Brain => {
  "use strict";

  const { TAU, WHITE, clamp, mix, rgba, ramp, randomFrom, spread } = Brain.base;
  const { R, swirl, stretchAt } = Brain.layout;
  const { surface } = Brain.sprites;

  const YOUNG = [150, 186, 244];
  // The pictures reach a little past the visible disc. Tiles are the pieces drawn with their own perspective.
  const REACH = 1.2;
  const TILES = 16;
  const TILE = 2 * REACH * R / TILES;
  // Dust in front of the bright core is a picture of its own, up to this radius.
  const CORE = 0.42;

  function createNoise(random) {
    const lattice = Float32Array.from({ length: 65536 }, () => random());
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
    return (x, y, octaves) => {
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
    };
  }

  // The light of each arm by radius, averaged over a short distance so that neighbouring projects blend.
  function armTints(arms) {
    return arms.map(arm => Array.from({ length: 128 }, (_, i) => {
      const sum = [0, 0, 0];
      for (let j = -3; j <= 3; j += 1) {
        const color = stretchAt(arm, (i + j) / 127 * REACH)?.color || YOUNG;
        for (let k = 0; k < 3; k += 1) sum[k] += (YOUNG[k] * 0.36 + color[k] * 0.64) / 7 / 255;
      }
      return sum;
    }));
  }

  // Light is stored with its brightest channel as alpha, ready for additive drawing.
  function storeLight(pixels, at, red, green, blue, dither) {
    const r = 1 - Math.exp(-red);
    const g = 1 - Math.exp(-green);
    const b = 1 - Math.exp(-blue);
    const top = Math.max(r, g, b);
    if (top < 0.002) return;
    pixels[at] = r / top * 255;
    pixels[at + 1] = g / top * 255;
    pixels[at + 2] = b / top * 255;
    pixels[at + 3] = top * 255 + dither - 0.5;
  }

  function storeDust(pixels, at, amount) {
    pixels[at] = 15;
    pixels[at + 1] = 9;
    pixels[at + 2] = 8;
    pixels[at + 3] = amount * 178;
  }

  const wrap = (turns, count) => ((turns % count) + count) % count;

  // Old stars, young arms and dust as raw pixels. `starry` keeps the light of the arms for placing single stars.
  function* paintFields(size, arms, cloud, random) {
    const [old, young, dust, coreDust] = [0, 1, 2, 3].map(() => new ImageData(size, size));
    const starry = new Float32Array(size * size);
    const tints = armTints(arms);
    const cell = TAU / arms.length;
    const wide = Math.min(0.4, cell * 0.16);
    for (let j = 0; j < size; j += 1) {
      const z = (j + 0.5) / size * 2 * REACH - REACH;
      for (let i = 0; i < size; i += 1) {
        const x = (i + 0.5) / size * 2 * REACH - REACH;
        const r = Math.hypot(x, z);
        if (r >= REACH) continue;
        const wind = swirl(Math.max(r, 0.03));
        // Noise is read in partly unwound coordinates, so it comes out drawn along the arms.
        const cos = Math.cos(wind * 0.86);
        const sin = Math.sin(wind * 0.86);
        const u = x * cos + z * sin;
        const v = z * cos - x * sin;
        const broad = cloud(u * 4 + 40, v * 4 + 40, 3);
        const fine = cloud(u * 13 + 90, v * 13 + 20, 5);
        const grain = cloud(x * 24 + 70, z * 24 + 70, 3);
        const phase = Math.atan2(z, x) - wind + (broad - 0.5) * 0.9 + (fine - 0.5) * 0.35;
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
        const dark = clamp(lane * (0.35 + 1.3 * grain) + thread * (0.2 + ridge) * 0.55, 0, 1);

        const at = (j * size + i) * 4;
        const smooth = (Math.exp(-r * 4.1) * 0.56 + Math.exp(-r * 11) * 0.24) * (0.72 + 0.56 * fine) * edge;
        storeLight(old.data, at, smooth * 1.04, smooth * 0.78, smooth * 0.56, random());

        const light = (ridge * (0.13 + 1.5 * clump * clump) + between * clump * 0.16) * (1.12 - 0.5 * r) * Math.exp(-dark * 1.5);
        const tint = tints[wrap(turns, arms.length)][Math.round(r / REACH * 127)];
        const warm = 1 - ramp(0.16, 0.5, r);
        const shine = (k, core) => light * (tint[k] * (1 - warm) + core * warm);
        storeLight(young.data, at, shine(0, 1), shine(1, 0.82), shine(2, 0.62), random());
        starry[j * size + i] = light;

        const inCore = 1 - ramp(CORE / 2, CORE, r);
        storeDust(dust.data, at, dark * (1 - inCore));
        storeDust(coreDust.data, at, dark * inCore);
      }
      if (j % 4 === 3) yield;
    }
    return { size, old, young, dust, coreDust, starry };
  }

  // Picks places in proportion to the light of the young arms.
  function starryPlace({ starry, size }, random, least) {
    for (let tries = 0; tries < 4000; tries += 1) {
      const x = random();
      const y = random();
      const light = starry[Math.floor(y * size) * size + Math.floor(x * size)];
      if (light > least && random() * 0.9 < light) return [(x * 2 - 1) * REACH, (y * 2 - 1) * REACH];
    }
    return [0, 0];
  }

  function stretched(image, size) {
    const source = document.createElement("canvas");
    source.width = source.height = image.width;
    source.getContext("2d").putImageData(image, 0, 0);
    return surface(size, (c, half) => {
      c.imageSmoothingQuality = "high";
      c.drawImage(source, -half, -half, size, size);
    });
  }

  function speck(c, x, y, size, color, alpha) {
    c.globalAlpha = alpha;
    c.fillStyle = color;
    c.fillRect(x, y, size, size);
  }

  function* paintOldStars(c, unit, random) {
    const colors = ["#ffd9a8", "#ffe9cf", "#f2bd8c", "#e6d7cf"];
    for (let i = 0; i < 26000; i += 1) {
      const r = -Math.log(1 - random() * 0.985) * 0.27;
      const angle = random() * TAU;
      if (r < 1.12) speck(c, Math.cos(angle) * r * unit, Math.sin(angle) * r * unit, 1, colors[i & 3], 0.07 + 0.4 * Math.pow(random(), 3));
      if (i % 2000 === 1999) yield;
    }
  }

  function* paintYoungStars(c, unit, fields, random) {
    const colors = ["#dfeaff", "#bcd4ff", "#ffffff", "#ffe9d2"];
    for (let i = 0; i < 38000; i += 1) {
      const [x, y] = starryPlace(fields, random, 0.01);
      speck(c, x * unit, y * unit, random() < 0.06 ? 1.8 : 1, colors[i & 3], 0.08 + 0.62 * Math.pow(random(), 3));
      if (i % 1000 === 999) yield;
    }
  }

  // Pink and blue gas clouds along the arms.
  function* paintClouds(c, unit, fields, cloud, random) {
    const puffs = [];
    for (const [kind, color] of [[255, 104, 128], [255, 132, 140], [112, 164, 255], [132, 190, 255]].entries()) {
      const image = new ImageData(96, 96);
      for (let i = 0; i < 9216; i += 1) {
        const x = (i % 96 - 47.5) / 48;
        const y = (Math.floor(i / 96) - 47.5) / 48;
        const body = Math.max(0, 1 - Math.hypot(x, y));
        const wisp = cloud(x * 3 + kind * 31 + 60, y * 3 + 60, 4);
        image.data.set(mix(color, WHITE, Math.pow(body, 5) * 0.8), i * 4);
        image.data[i * 4 + 3] = 255 * Math.min(1, Math.pow(body, 1.4) * Math.max(0, wisp * 2.6 - 0.75));
      }
      puffs.push(stretched(image, 96));
      yield;
    }
    for (let i = 0; i < 330; i += 1) {
      const [x, y] = starryPlace(fields, random, 0.16);
      if (Math.hypot(x, y) < 0.24) continue;
      const pink = i % 5 < 2;
      const size = (pink ? 0.018 + 0.04 * random() ** 2 : 0.04 + 0.1 * random() ** 2) * unit * 2;
      c.globalAlpha = (pink ? 0.26 + random() * 0.36 : 0.1 + random() * 0.2) * 0.85;
      c.save();
      c.translate(x * unit, y * unit);
      c.rotate(random() * TAU);
      c.drawImage(puffs[(pink ? 0 : 2) + (i & 1)], -size / 2, -size / 2, size, size);
      c.restore();
    }
  }

  // Everything that lies in the disc, in one picture on black, so a frame has a single large layer to draw.
  function* paintWhole(size, fields, cloud, random) {
    let c;
    const whole = surface(size, context => {
      c = context;
    });
    const half = size / 2;
    const unit = half / REACH;
    const put = (image, alpha, mode) => {
      c.globalCompositeOperation = mode;
      c.globalAlpha = alpha;
      c.drawImage(stretched(image, size), -half, -half);
    };
    c.fillStyle = "#000";
    c.fillRect(-half, -half, size, size);
    put(fields.old, 0.95, "lighter");
    yield* paintOldStars(c, unit, random);
    put(fields.young, 1, "lighter");
    yield* paintYoungStars(c, unit, fields, random);
    put(fields.dust, 0.9, "source-over");
    c.globalCompositeOperation = "lighter";
    yield* paintClouds(c, unit, fields, cloud, random);
    return whole;
  }

  // One soft-edged tile, repeated. Neighbouring edges add up to full strength.
  const softTile = step => surface(step * 2, c => {
    const mask = new ImageData(step * 2, step * 2);
    const weight = i => 0.5 - 0.5 * Math.cos((i + 0.5) / step * Math.PI);
    for (let i = 0; i < step * step * 4; i += 1) mask.data[i * 4 + 3] = 255 * weight(i % (step * 2)) * weight(Math.floor(i / (step * 2)));
    c.putImageData(mask, 0, 0);
  });

  // A picture is kept as four sheets, each cut into soft-edged tiles that do not touch. Drawing every tile with its own
  // transform gives perspective, and the soft edges add up to the whole picture without seams.
  function* cutIntoTiles(whole, reach) {
    const size = whole.width;
    const step = size / TILES;
    const soft = softTile(step);
    const sheets = [];
    for (let part = 0; part < 4; part += 1) {
      sheets.push(surface(size, (c, half) => {
        c.drawImage(whole, -half, -half);
        c.globalCompositeOperation = "destination-in";
        c.setTransform(1, 0, 0, 1, part & 1 ? 0 : -step, part & 2 ? 0 : -step);
        c.fillStyle = c.createPattern(soft, "repeat");
        c.fillRect(-step, -step, size + step * 3, size + step * 3);
      }));
      yield;
    }
    const tiles = [];
    for (let j = 1; j < TILES; j += 1) {
      for (let i = 1; i < TILES; i += 1) {
        const x = i * TILE - REACH * R;
        const z = j * TILE - REACH * R;
        if (Math.hypot(x, z) < reach) tiles.push({ x, z, u: (i - 1) * step, v: (j - 1) * step, sheet: sheets[(i & 1) | ((j & 1) << 1)] });
      }
    }
    return { tiles, size: step * 2 };
  }

  // Points that stay sharp at any distance and stand at their own heights, grouped by project. The brightest come
  // first, so a fast frame can stop early.
  function placePoints(count, model, fields, random) {
    const groups = [...model.clusters, null].map(cluster => ({
      cluster, color: rgba(cluster ? mix(cluster.color, [226, 236, 255], 0.42) : [255, 226, 190], 1), at: [],
    }));
    const { arms } = model;
    for (let i = 0; i < count; i += 1) {
      const [x, z] = starryPlace(fields, random, 0.004);
      const r = Math.hypot(x, z);
      const turns = Math.round((Math.atan2(z, x) - swirl(Math.max(r, 0.05))) / TAU * arms.length);
      const owner = stretchAt(arms[wrap(turns, arms.length)], r);
      groups.find(({ cluster }) => cluster === owner).at.push([x * R, z * R, spread(random) * 62, 0.1 + 0.75 * random() ** 3]);
    }
    for (const { at } of groups) at.sort((a, b) => b[3] - a[3]);
    return groups;
  }

  // Returns { disc, coreDust, points }.
  function* paint(model, small) {
    const random = randomFrom(20);
    const cloud = createNoise(random);
    const fields = yield* paintFields(small ? 640 : 1024, model.arms, cloud, random);
    const size = small ? 1024 : 1536;
    const whole = yield* paintWhole(size, fields, cloud, random);
    return {
      disc: yield* cutIntoTiles(whole, REACH * R),
      coreDust: yield* cutIntoTiles(stretched(fields.coreDust, size / 2), CORE * R + TILE),
      points: placePoints(small ? 3000 : 6500, model, fields, random),
    };
  }

  Brain.disc = { TILE, paint };
})(globalThis.Brain ??= {});
