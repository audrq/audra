// Small pictures drawn many times: stars, glows and the note symbols of the interface.
(Brain => {
  "use strict";

  const { TAU, WHITE, mix, rgba } = Brain.base;
  // A star sprite is this many times wider than the star itself, to hold its glow and spikes.
  const ROOM = 5;
  const SPACE = [4, 5, 8];

  // A square canvas whose origin is its middle.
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
  // Memory: a crescent. Document: a diamond.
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
    } else if (type === "memory") {
      c.beginPath();
      c.arc(0, 0, r * 1.12, 0.7, TAU - 0.7);
      c.arc(r * 0.69, 0, r * 0.74, -1.35, 1.35, true);
      c.fill();
    } else if (type === "document") {
      c.beginPath();
      for (const [x, y] of [[0, -1.3], [0.92, 0], [0, 1.3], [-0.92, 0]]) c.lineTo(x * r, y * r);
      c.fill();
    } else dot(0, 0, r * 0.74);
  }

  function paintStar(c, half, cluster, type) {
    // The core is bright already; its notes need edges more than glow.
    const strength = cluster.id === null ? 0.2 : type === "card" ? 0.75 : 0.5;
    const { color } = cluster;
    glow(c, half, [[0, color, strength], [0.2, color, strength * 0.42], [0.5, color, strength * 0.1], [1, color, 0]]);
    paintShape(c, half / ROOM, type, color);
  }

  // Made on first use: with 40 projects there would be hundreds, most of them never seen large.
  function largeStar(cluster, type) {
    cluster.sprites ??= {};
    return (cluster.sprites[type] ??= surface(200, (c, half) => paintStar(c, half, cluster, type)));
  }

  // The small stars share sheets, so that the graphics card does not switch pictures for every note.
  // A gap between the places keeps the glow of one star out of its neighbour when it is scaled.
  const SMALL = 48;
  const GAP = 2;
  const PITCH = SMALL + GAP;
  const PER_ROW = 20;
  const PER_SHEET = PER_ROW * PER_ROW;
  const sheets = [];
  let used = 0;

  // Where the small star of a project and type lives: { sheet, index, x, y }. Painted when first asked for.
  function small(cluster, type) {
    cluster.places ??= {};
    let place = cluster.places[type];
    if (!place) {
      const index = Math.floor(used / PER_SHEET);
      const cell = used % PER_SHEET;
      used += 1;
      if (!sheets[index]) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = PER_ROW * PITCH;
        sheets[index] = { canvas, c: canvas.getContext("2d") };
      }
      const [x, y] = [(cell % PER_ROW) * PITCH, Math.floor(cell / PER_ROW) * PITCH];
      const { c } = sheets[index];
      c.save();
      c.translate(x + SMALL / 2, y + SMALL / 2);
      paintStar(c, SMALL / 2, cluster, type);
      c.restore();
      place = cluster.places[type] = { sheet: sheets[index].canvas, index, x, y };
    }
    return place;
  }

  // Soft light in the project's colour, laid along its stretch of the arm.
  const armGlow = cluster => (cluster.armGlow ??= surface(128, (c, half) => glow(c, half, [
    [0, cluster.color, 0.62], [0.3, cluster.color, 0.38], [0.65, cluster.color, 0.1], [1, cluster.color, 0],
  ])));

  const flare = () => surface(192, (c, half) => {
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

  // Bright only at the very middle, so the general lessons around it stay readable.
  const bulge = () => surface(512, (c, half) => glow(c, half, [
    [0, [255, 240, 212], 0.9], [0.035, [255, 222, 172], 0.5], [0.1, [255, 198, 132], 0.27], [0.24, [240, 164, 100], 0.14],
    [0.5, [190, 122, 84], 0.055], [1, [120, 80, 70], 0],
  ]));

  // Darkens the sky behind a project name.
  const shade = () => surface(64, (c, half) => glow(c, half, [[0, SPACE, 0.9], [0.5, SPACE, 0.72], [1, SPACE, 0]]));

  // The symbol of a note type, as an element for lists and the legend.
  function glyph(type, color) {
    const ratio = Math.max(2, Math.ceil(devicePixelRatio || 1));
    const canvas = surface(20 * ratio, c => {
      c.scale(ratio, ratio);
      paintShape(c, 4.4, type, color);
    });
    canvas.className = "glyph";
    canvas.setAttribute("aria-hidden", "true");
    return canvas;
  }

  Brain.sprites = { ROOM, SMALL, surface, largeStar, small, armGlow, flare, bulge, shade, glyph };
})(globalThis.Brain ??= {});
