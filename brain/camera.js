// The camera: where it is, where it is going, and how a place in the galaxy lands on the screen.
(Brain => {
  "use strict";

  const { TAU, clamp, ramp } = Brain.base;
  const { R } = Brain.layout;

  const TURN_SPEED = -0.007;
  const INTRO = 2;
  const CLOSEST = 130;
  const NEAR = 20;
  const EASED = ["x", "y", "z", "yaw", "pitch", "roll", "cx", "cy"];
  const ANGLES = ["yaw", "pitch", "roll"];
  const RIM = Array.from({ length: 36 }, (_, i) => ({ x: Math.cos(i * TAU / 36) * R * 0.99, y: 0, z: Math.sin(i * TAU / 36) * R * 0.99 }));

  // view: { w, h, focal, compact, calm }. freeArea() gives the part of the screen the interface leaves open.
  // onChange(refitted) is called whenever the goal has moved.
  function create(view, freeArea, onChange) {
    const now = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0.6, roll: 0, dist: 2000, cx: 0, cy: 0 };
    const goal = { ...now };
    // What stays framed when the free area changes: { notes, pose, least }.
    let subject = null;
    let intro = null;
    // The view to return to after a visit, and the time since a gentle flight began.
    let back = null;
    let gentle = null;
    let sway = 0;
    const self = {
      goal, atHome: true, homeDist: 2000, spin: 0, lens: null,
      get dist() {
        return now.dist;
      },
      get inIntro() {
        return Boolean(intro);
      },
      project, radiusAt, discAngle, look, step, refit, goHome, flyToCluster, flyToNote, visit, leave, stay, zoomAt, pan, rotate, jump, startIntro,
    };

    function discAngle() {
      return 0.55 + self.spin * TURN_SPEED;
    }

    function makeLens(c, yawShift = 0) {
      const yaw = c.yaw + yawShift;
      return {
        x: c.x, y: c.y, z: c.z, dist: c.dist, cx: c.cx, cy: c.cy, focal: view.focal,
        cosYaw: Math.cos(yaw), sinYaw: Math.sin(yaw), cp: Math.cos(c.pitch), sp: Math.sin(c.pitch), cr: Math.cos(c.roll), sr: Math.sin(c.roll),
      };
    }

    // Fixes the lens for the coming frame.
    function look() {
      self.lens = makeLens(now, sway * 0.07 * Math.sin(self.spin * 0.16));
    }

    // Writes the screen place into `out`. False when the point is behind the camera.
    function project(x, y, z, out, l = self.lens) {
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
      const l = self.lens;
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

    // Where something will be once it has stopped moving, so that the view doesn't aim at a note still in flight.
    function restingPlace(item) {
      if (!item.move) return item;
      const [x, z, y] = item.move.end;
      const [cos, sin] = [Math.cos(discAngle()), Math.sin(discAngle())];
      return { x: x * cos - z * sin, y, z: x * sin + z * cos };
    }

    // Finds the distance and screen offset at which the places just fill the free area.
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

    function setGoal(next) {
      // Take the short way round.
      for (const key of ["yaw", "roll"]) now[key] += Math.round((next[key] - now[key]) / TAU) * TAU;
      Object.assign(goal, next);
    }

    // Adapts to a new window, free area or subject.
    function refit() {
      const homePose = view.compact ? { yaw: 0, pitch: 0.66, roll: -1.15 } : { yaw: 0, pitch: 0.6, roll: -0.2 };
      const home = fit(RIM, homePose, 600, view.compact ? 4 : 44);
      self.homeDist = home.dist;
      if (self.atHome) setGoal(home);
      else if (subject) setGoal(fit(subject.notes.map(restingPlace), subject.pose, subject.least, view.compact ? 30 : 64));
      onChange(true);
    }

    function goHome() {
      subject = back = gentle = null;
      self.atHome = true;
      refit();
    }

    // Looks inwards from outside the arm, so the core glows on the horizon.
    function outsideYaw({ arm }, item) {
      const { x, z } = restingPlace(item);
      return arm ? Math.atan2(x, z) + 0.22 : goal.yaw;
    }

    function flyTo(next) {
      self.atHome = false;
      back = gentle = null;
      subject = next;
      refit();
    }
    function flyToCluster(cluster) {
      const pitch = !cluster.arm ? 0.66 : view.compact ? 0.62 : 0.4;
      flyTo({ notes: cluster.notes, pose: { yaw: outsideYaw(cluster, cluster), pitch, roll: view.compact ? -0.3 : -0.06 }, least: 330 });
    }
    function flyToNote(note) {
      const pose = { yaw: outsideYaw(note.cluster, note.cluster), pitch: view.compact ? 0.85 : 0.6, roll: view.compact ? -0.12 : -0.06 };
      flyTo({ notes: [note, ...note.links.map(link => link.note)], pose, least: 430 });
    }

    // Turns to some notes, the most important one first, and remembers where the view was.
    function visit(notes, least) {
      const from = back || { atHome: self.atHome, subject, goal: { ...goal } };
      const [first] = notes;
      flyTo({ notes, pose: { yaw: outsideYaw(first.cluster, first), pitch: view.compact ? 0.85 : 0.58, roll: view.compact ? -0.12 : -0.06 }, least });
      back = from;
      gentle = 0;
    }
    // Ends a visit.
    function leave() {
      if (!back) return;
      const from = back;
      if (from.atHome) goHome();
      else {
        flyTo(from.subject);
        if (!from.subject) setGoal(from.goal);
      }
      gentle = 0;
    }
    // Makes the present view the user's own.
    function stay() {
      back = null;
    }

    function letGo() {
      subject = back = gentle = null;
      self.atHome = false;
    }

    function zoomAt(factor, px = goal.cx, py = goal.cy) {
      const next = clamp(goal.dist * factor, CLOSEST, self.homeDist * 1.8);
      const shift = (1 - next / goal.dist) * goal.dist / view.focal;
      goal.dist = next;
      moveBy((goal.cx - px) * shift, (goal.cy - py) * shift);
    }

    // Shifts the scene by a distance in pixels.
    function pan(dx, dy) {
      const unit = goal.dist / view.focal;
      moveBy(dx * unit, dy * unit);
    }

    // Moves the target so the scene shifts by world units along the screen axes.
    function moveBy(across, along) {
      letGo();
      const l = makeLens(goal);
      const right = across * l.cr + along * l.sr;
      const down = along * l.cr - across * l.sr;
      goal.x -= right * l.cosYaw + down * l.sinYaw * l.sp;
      goal.y += down * l.cp;
      goal.z -= down * l.cosYaw * l.sp - right * l.sinYaw;
      const far = Math.hypot(goal.x, goal.y, goal.z);
      if (far > R) for (const axis of ["x", "y", "z"]) goal[axis] *= R / far;
      onChange(false);
    }

    function rotate(dx, dy) {
      letGo();
      goal.yaw -= (dx * Math.cos(goal.roll) + dy * Math.sin(goal.roll)) * 0.005;
      goal.pitch = clamp(goal.pitch + (dy * Math.cos(goal.roll) - dx * Math.sin(goal.roll)) * 0.005, 0.16, 1.5);
      onChange(false);
    }

    function startIntro() {
      intro = { time: 0 };
    }
    // Ends the opening flight, if any, and goes straight to the goal.
    function jump() {
      intro = null;
      Object.assign(now, goal);
    }

    function drift(dt) {
      self.spin += dt;
      sway += ((self.atHome ? 0 : 1) - sway) * (1 - Math.exp(-dt * 1.2));
      if (self.atHome) return;
      // Away from the overview the camera rides along with the disc.
      const angle = dt * TURN_SPEED;
      const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
      for (const c of back ? [now, goal, back.goal] : [now, goal]) {
        [c.x, c.z] = [c.x * cos - c.z * sin, c.x * sin + c.z * cos];
        c.yaw -= angle;
      }
      for (const framed of [subject, back?.subject]) if (framed) framed.pose.yaw -= angle;
    }

    function stepIntro(dt) {
      intro.time += dt;
      const t = clamp(intro.time / INTRO, 0, 1);
      const left = Math.pow(1 - t, 3);
      Object.assign(now, goal);
      now.dist = goal.dist * Math.pow(9, left);
      now.pitch = goal.pitch + 0.55 * left;
      now.yaw = goal.yaw - 0.9 * left;
      if (t === 1) intro = null;
    }

    function approach(dt, rate) {
      const ease = view.calm ? 1 : 1 - Math.exp(-dt * rate);
      let moving = false;
      for (const key of EASED) {
        const gap = goal[key] - now[key];
        const near = Math.abs(gap) <= (ANGLES.includes(key) ? 0.0004 : 0.05);
        // Arriving exactly matters: an unchanged view needs no new drawing.
        now[key] = near ? goal[key] : now[key] + gap * ease;
        moving ||= !near;
      }
      const ratio = Math.log(goal.dist / now.dist);
      const near = Math.abs(ratio) <= 0.0006;
      now.dist = near ? goal.dist : now.dist * Math.exp(ratio * ease);
      return moving || !near;
    }

    // Advances by dt seconds and tells whether the camera is under way. `ready` lets the opening flight begin.
    function step(dt, { drifting, held, ready }) {
      if (drifting) drift(dt);
      if (!intro) {
        if (gentle !== null) gentle += dt;
        const moving = approach(dt, held ? 18 : gentle === null ? 3.6 : 2.6 * ramp(0, 0.9, gentle));
        if (!moving) gentle = null;
        return moving;
      }
      stepIntro(ready ? dt : 0);
      return ready;
    }

    return self;
  }

  Brain.camera = { create };
})(globalThis.Brain ??= {});
