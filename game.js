(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const W = canvas.width;
  const H = canvas.height;

  // UI elements
  const scoreEl = document.getElementById("scoreVal");
  const lapsEl = document.getElementById("lapsVal");
  const streakEl = document.getElementById("streakVal");
  const lapTimeEl = document.getElementById("lapTimeVal");
  const bestLapEl = document.getElementById("bestLapVal");
  const bestScoreEl = document.getElementById("bestScoreVal");
  const speedEl = document.getElementById("speedVal");
  const startOverlay = document.getElementById("startOverlay");
  const pauseOverlay = document.getElementById("pauseOverlay");
  const wrongWayBanner = document.getElementById("wrongWayBanner");

  const startBtn = document.getElementById("startBtn");
  const resumeBtn = document.getElementById("resumeBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const restartBtn = document.getElementById("restartBtn");
  const pauseRestartBtn = document.getElementById("pauseRestartBtn");
  const muteBtn = document.getElementById("muteBtn");

  // Track geometry: stadium-shaped oval (2 straights + 2 semicircles)
  const TRACK = {
    cx: W / 2,
    cy: H / 2,
    halfStraight: 225, // distance from center to semicircle center
    radius: 205,       // centerline curve radius
    width: 128,        // asphalt width
  };
  TRACK.innerR = TRACK.radius - TRACK.width / 2;
  TRACK.outerR = TRACK.radius + TRACK.width / 2;
  TRACK.wallOuterR = TRACK.outerR + 34;
  TRACK.wallInnerR = TRACK.innerR - 28;

  // Start/finish line at bottom straight center (car drives RIGHT, i.e., counter-clockwise)
  const START_X = TRACK.cx;
  const START_Y = TRACK.cy + TRACK.radius;

  // Precomputed scenic trees outside the track
  const trees = [
    { x: 64, y: 68, r: 26 },
    { x: 112, y: 42, r: 22 },
    { x: 52, y: 125, r: 20 },
    { x: 988, y: 52, r: 25 },
    { x: 1038, y: 92, r: 28 },
    { x: 1052, y: 148, r: 19 },
    { x: 58, y: 580, r: 27 },
    { x: 108, y: 626, r: 22 },
    { x: 1030, y: 590, r: 26 },
    { x: 984, y: 632, r: 21 },
    { x: 1056, y: 536, r: 18 },
    { x: 42, y: 526, r: 19 },
  ];

  // Input state
  const keys = {
    up: false,
    down: false,
    left: false,
    right: false,
    drift: false,
  };

  // Persistent high scores
  let bestScore = Number(localStorage.getItem("ovalDash_bestScore") || 0);
  let bestLap = localStorage.getItem("ovalDash_bestLap");
  bestLap = bestLap !== null ? Number(bestLap) : null;

  // Sound synthesis (Web Audio API)
  let audioCtx = null;
  let engineOsc = null;
  let engineGain = null;
  let muted = false;

  function ensureAudio() {
    if (audioCtx) {
      if (audioCtx.state === "suspended") audioCtx.resume();
      return;
    }
    const AudioContext = window.AudioContext || window.webkitAudioContext;
    if (!AudioContext) return;
    audioCtx = new AudioContext();
    engineOsc = audioCtx.createOscillator();
    engineGain = audioCtx.createGain();
    engineOsc.type = "sawtooth";
    engineOsc.frequency.value = 55;
    engineGain.gain.value = 0;

    const filter = audioCtx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 280;

    engineOsc.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(audioCtx.destination);
    engineOsc.start();
  }

  function playTone(freqStart, freqEnd, duration, volume = 0.08, type = "triangle") {
    if (muted || !audioCtx) return;
    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(freqEnd, 20), now + duration);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playLapChime() {
    if (muted || !audioCtx) return;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, i) => {
      const now = audioCtx.currentTime + i * 0.07;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "triangle";
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.09, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now);
      osc.stop(now + 0.26);
    });
  }

  // Game state
  let mode = "menu"; // "menu" | "playing" | "paused"
  let score = 0;
  let laps = 0;
  let streak = 1;
  let currentLapTime = 0;
  let lapStarted = false;
  let offTrackThisLap = false;
  let wallHitThisLap = false;
  let wrongWayTimer = 0;
  let lastWallSound = 0;

  // Checkpoints (counter-clockwise from bottom start/finish):
  // 0: right curve (x > cx + halfStraight)
  // 1: top straight (y < cy - radius/2)
  // 2: left curve (x < cx - halfStraight)
  let passedCheckpoints = [false, false, false];
  let prevX = START_X - 24;

  // Visual effects
  const skidMarks = [];
  const particles = [];
  const floatingTexts = [];
  let flashTimer = 0;

  const car = {
    x: START_X - 24,
    y: START_Y,
    vx: 0,
    vy: 0,
    angle: 0, // facing right (counter-clockwise)
    length: 42,
    width: 22,
    offTrack: false,
  };

  function resetGame() {
    score = 0;
    laps = 0;
    streak = 1;
    currentLapTime = 0;
    lapStarted = false;
    offTrackThisLap = false;
    wallHitThisLap = false;
    wrongWayTimer = 0;
    passedCheckpoints = [false, false, false];
    flashTimer = 0;

    car.x = START_X - 24;
    car.y = START_Y;
    car.vx = 0;
    car.vy = 0;
    car.angle = 0;
    car.offTrack = false;
    prevX = car.x;

    skidMarks.length = 0;
    particles.length = 0;
    floatingTexts.length = 0;
    wrongWayBanner.classList.add("hidden");
    updateHUD();
  }

  function updateHUD() {
    scoreEl.textContent = score.toLocaleString();
    lapsEl.textContent = laps;
    streakEl.textContent = `x${streak}`;
    lapTimeEl.textContent = `${currentLapTime.toFixed(2)}s`;
    bestLapEl.textContent = bestLap !== null ? `${bestLap.toFixed(2)}s` : "--";
    bestScoreEl.textContent = bestScore.toLocaleString();
    const speedPx = Math.hypot(car.vx, car.vy);
    speedEl.textContent = Math.round(speedPx * 0.42);
  }

  // Track signed distance helper
  function getTrackMetrics(x, y) {
    const clampedX = Math.max(TRACK.cx - TRACK.halfStraight, Math.min(TRACK.cx + TRACK.halfStraight, x));
    const dx = x - clampedX;
    const dy = y - TRACK.cy;
    const distFromSpine = Math.hypot(dx, dy);
    const offsetFromCenter = distFromSpine - TRACK.radius; // 0 on centerline

    // Tangent direction for counter-clockwise driving: (-dy, dx) / dist
    let tx = 1;
    let ty = 0;
    if (distFromSpine > 0.001) {
      tx = dy / distFromSpine;
      ty = -dx / distFromSpine;
    }

    return {
      clampedX,
      dx,
      dy,
      distFromSpine,
      offsetFromCenter,
      onTrack: Math.abs(offsetFromCenter) <= TRACK.width / 2,
      tx,
      ty,
    };
  }

  function spawnParticles(x, y, count, color, speedMin = 40, speedMax = 190, life = 0.6) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      particles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        size: 2.5 + Math.random() * 4,
        color,
        life: life * (0.65 + Math.random() * 0.5),
        maxLife: life,
      });
    }
  }

  function spawnText(x, y, text, color = "#fbbf24", size = 20) {
    floatingTexts.push({
      x,
      y,
      vy: -48,
      text,
      color,
      size,
      life: 1.4,
      maxLife: 1.4,
    });
  }

  function completeLap() {
    laps += 1;
    const cleanLap = !offTrackThisLap && !wallHitThisLap;

    let points = 100;
    let bonusLabel = "";

    if (cleanLap) {
      streak = Math.min(streak + 1, 5);
      points += 50;
      bonusLabel = "CLEAN LAP";
    } else {
      streak = 1;
    }

    // Fast lap bonus (under 9.0 seconds)
    if (lapStarted && currentLapTime > 2.5 && currentLapTime < 9.0) {
      points += 40;
      bonusLabel = bonusLabel ? `${bonusLabel} • FAST!` : "FAST LAP!";
    }

    const totalGain = points * streak;
    score += totalGain;

    if (lapStarted && (bestLap === null || currentLapTime < bestLap)) {
      bestLap = currentLapTime;
      localStorage.setItem("ovalDash_bestLap", String(bestLap));
      if (!bonusLabel) bonusLabel = "NEW BEST LAP!";
    }

    if (score > bestScore) {
      bestScore = score;
      localStorage.setItem("ovalDash_bestScore", String(bestScore));
    }

    flashTimer = 0.4;
    playLapChime();

    // Celebration confetti at start/finish
    const colors = ["#38bdf8", "#fbbf24", "#22c55e", "#f43f5e", "#ffffff"];
    for (let i = 0; i < 28; i++) {
      spawnParticles(
        START_X,
        START_Y + (Math.random() - 0.5) * TRACK.width * 0.85,
        1,
        colors[i % colors.length],
        70,
        240,
        0.9
      );
    }

    spawnText(car.x, car.y - 34, `+${totalGain}`, "#38bdf8", 28);
    if (bonusLabel) {
      spawnText(car.x, car.y - 62, bonusLabel, "#fbbf24", 16);
    }

    // Reset lap tracking
    currentLapTime = 0;
    lapStarted = true;
    offTrackThisLap = false;
    wallHitThisLap = false;
    passedCheckpoints = [false, false, false];
  }

  function step(dt) {
    if (mode !== "playing") {
      if (engineGain && audioCtx) {
        engineGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.08);
      }
      return;
    }

    const forwardX = Math.cos(car.angle);
    const forwardY = Math.sin(car.angle);
    const rightX = -forwardY;
    const rightY = forwardX;

    // Decompose velocity into forward & lateral components
    let forwardSpeed = car.vx * forwardX + car.vy * forwardY;
    let lateralSpeed = car.vx * rightX + car.vy * rightY;

    const metrics = getTrackMetrics(car.x, car.y);
    car.offTrack = !metrics.onTrack;
    if (car.offTrack && Math.abs(forwardSpeed) > 60) {
      offTrackThisLap = true;
    }

    // Acceleration & braking
    const accel = car.offTrack ? 290 : 480;
    const reverseAccel = 260;
    const maxSpeed = car.offTrack ? 235 : 470;
    const maxReverse = -150;

    if (keys.up) {
      if (!lapStarted) lapStarted = true;
      forwardSpeed += accel * dt;
    } else if (keys.down) {
      forwardSpeed -= (forwardSpeed > 25 ? 580 : reverseAccel) * dt;
    } else {
      // Natural rolling friction
      forwardSpeed *= Math.pow(car.offTrack ? 0.18 : 0.42, dt);
      if (Math.abs(forwardSpeed) < 3) forwardSpeed = 0;
    }

    if (car.offTrack) {
      forwardSpeed *= Math.pow(0.45, dt);
    }

    forwardSpeed = Math.max(maxReverse, Math.min(maxSpeed, forwardSpeed));

    // Steering scaled by speed
    const steerInput = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    const speedFactor = Math.min(1, Math.abs(forwardSpeed) / 140);
    const reverseSign = forwardSpeed >= 0 ? 1 : -1;
    const turnRate = keys.drift ? 3.55 : 2.9;
    car.angle += steerInput * turnRate * speedFactor * reverseSign * dt;

    // Lateral grip (drift leaves skid marks)
    const grip = keys.drift ? 2.4 : car.offTrack ? 4.2 : 8.5;
    lateralSpeed *= Math.exp(-grip * dt);

    // Recombine velocity
    const newFx = Math.cos(car.angle);
    const newFy = Math.sin(car.angle);
    const newRx = -newFy;
    const newRy = newFx;
    car.vx = newFx * forwardSpeed + newRx * lateralSpeed;
    car.vy = newFy * forwardSpeed + newRy * lateralSpeed;

    prevX = car.x;
    car.x += car.vx * dt;
    car.y += car.vy * dt;

    // Wall collisions (outer & inner barriers)
    const post = getTrackMetrics(car.x, car.y);
    const carRadius = 15;
    let hitWall = false;

    if (post.distFromSpine > TRACK.wallOuterR - carRadius) {
      const nx = post.dx / (post.distFromSpine || 1);
      const ny = post.dy / (post.distFromSpine || 1);
      car.x = post.clampedX + nx * (TRACK.wallOuterR - carRadius);
      car.y = TRACK.cy + ny * (TRACK.wallOuterR - carRadius);
      const dot = car.vx * nx + car.vy * ny;
      if (dot > 0) {
        car.vx -= 1.45 * dot * nx;
        car.vy -= 1.45 * dot * ny;
        car.vx *= 0.8;
        car.vy *= 0.8;
        hitWall = dot > 45;
      }
    } else if (post.distFromSpine < TRACK.wallInnerR + carRadius) {
      const nx = -post.dx / (post.distFromSpine || 1);
      const ny = -post.dy / (post.distFromSpine || 1);
      car.x = post.clampedX - nx * (TRACK.wallInnerR + carRadius);
      car.y = TRACK.cy - ny * (TRACK.wallInnerR + carRadius);
      const dot = car.vx * nx + car.vy * ny;
      if (dot > 0) {
        car.vx -= 1.45 * dot * nx;
        car.vy -= 1.45 * dot * ny;
        car.vx *= 0.8;
        car.vy *= 0.8;
        hitWall = dot > 45;
      }
    }

    if (hitWall) {
      wallHitThisLap = true;
      streak = 1;
      spawnParticles(car.x, car.y, 8, "#fbbf24", 60, 200, 0.35);
      const now = performance.now();
      if (now - lastWallSound > 160) {
        playTone(130, 52, 0.14, 0.08, "sawtooth");
        lastWallSound = now;
      }
    }

    // Skid marks when drifting or sharp turning
    if ((Math.abs(lateralSpeed) > 62 || keys.drift) && Math.abs(forwardSpeed) > 100) {
      const rearOffset = -14;
      const trackHalf = 8;
      for (const side of [-1, 1]) {
        skidMarks.push({
          x: car.x + newFx * rearOffset + newRx * trackHalf * side,
          y: car.y + newFy * rearOffset + newRy * trackHalf * side,
          alpha: 0.38,
        });
      }
      if (skidMarks.length > 420) skidMarks.splice(0, 2);
    }

    // Off-track dust
    if (car.offTrack && Math.hypot(car.vx, car.vy) > 95 && Math.random() < 0.45) {
      spawnParticles(
        car.x - newFx * 16,
        car.y - newFy * 16,
        1,
        "#a3e635",
        15,
        45,
        0.35
      );
    }

    // Checkpoint progression (counter-clockwise)
    if (car.x > TRACK.cx + TRACK.halfStraight + 15) {
      passedCheckpoints[0] = true;
    }
    if (passedCheckpoints[0] && car.y < TRACK.cy - TRACK.radius * 0.4) {
      passedCheckpoints[1] = true;
    }
    if (passedCheckpoints[1] && car.x < TRACK.cx - TRACK.halfStraight - 15) {
      passedCheckpoints[2] = true;
    }

    // Finish line crossing (bottom straight, moving left -> right)
    const onBottomStraight = car.y > TRACK.cy && Math.abs(car.x - START_X) < 80;
    if (onBottomStraight && prevX < START_X && car.x >= START_X) {
      if (passedCheckpoints[0] && passedCheckpoints[1] && passedCheckpoints[2]) {
        completeLap();
      }
    }

    // Wrong way indicator
    const speedMag = Math.hypot(car.vx, car.vy);
    const tangentDot = post.tx * car.vx + post.ty * car.vy;
    if (speedMag > 90 && tangentDot < -45) {
      wrongWayTimer += dt;
    } else {
      wrongWayTimer = 0;
    }
    wrongWayBanner.classList.toggle("hidden", wrongWayTimer < 0.45);

    // Timer
    if (lapStarted) {
      currentLapTime += dt;
    }

    // Update particles & floating texts
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.pow(0.25, dt);
      p.vy *= Math.pow(0.25, dt);
      p.life -= dt;
      if (p.life <= 0) particles.splice(i, 1);
    }

    for (let i = floatingTexts.length - 1; i >= 0; i--) {
      const t = floatingTexts[i];
      t.y += t.vy * dt;
      t.vy *= Math.pow(0.35, dt);
      t.life -= dt;
      if (t.life <= 0) floatingTexts.splice(i, 1);
    }

    if (flashTimer > 0) flashTimer = Math.max(0, flashTimer - dt);

    // Engine hum modulation
    if (engineOsc && engineGain && audioCtx) {
      if (muted) {
        engineGain.gain.setTargetAtTime(0, audioCtx.currentTime, 0.05);
      } else {
        const pitch = 52 + (speedMag / maxSpeed) * 140;
        const vol = 0.018 + (speedMag / maxSpeed) * 0.032;
        engineOsc.frequency.setTargetAtTime(pitch, audioCtx.currentTime, 0.06);
        engineGain.gain.setTargetAtTime(vol, audioCtx.currentTime, 0.08);
      }
    }

    updateHUD();
  }

  // Drawing helpers
  function traceStadium(radius) {
    ctx.beginPath();
    ctx.arc(TRACK.cx + TRACK.halfStraight, TRACK.cy, radius, -Math.PI / 2, Math.PI / 2);
    ctx.lineTo(TRACK.cx - TRACK.halfStraight, TRACK.cy + radius);
    ctx.arc(TRACK.cx - TRACK.halfStraight, TRACK.cy, radius, Math.PI / 2, (Math.PI * 3) / 2);
    ctx.closePath();
  }

  function drawCurbs(radius, count) {
    const straightLen = TRACK.halfStraight * 2;
    const curveLen = Math.PI * radius;
    const perimeter = straightLen * 2 + curveLen * 2;
    const stepLen = perimeter / count;

    ctx.save();
    ctx.lineWidth = 10;
    ctx.setLineDash([stepLen, stepLen]);
    traceStadium(radius);
    ctx.strokeStyle = "#ef4444";
    ctx.stroke();

    ctx.lineDashOffset = stepLen;
    traceStadium(radius);
    ctx.strokeStyle = "#f8fafc";
    ctx.stroke();
    ctx.restore();
  }

  function drawBackground() {
    // Rich mowed grass stripes
    ctx.fillStyle = "#1b4332";
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#214e3a";
    const stripeW = 55;
    for (let x = 0; x < W; x += stripeW * 2) {
      ctx.fillRect(x, 0, stripeW, H);
    }

    // Grandstand at top
    const standW = 360;
    const standH = 38;
    const standX = TRACK.cx - standW / 2;
    const standY = 18;
    ctx.fillStyle = "#334155";
    ctx.beginPath();
    ctx.roundRect(standX, standY, standW, standH, 8);
    ctx.fill();
    ctx.strokeStyle = "#64748b";
    ctx.lineWidth = 2;
    ctx.stroke();
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i % 2 === 0 ? "#475569" : "#1e293b";
      ctx.fillRect(standX + 12, standY + 8 + i * 9, standW - 24, 5);
    }

    // Decorative trees
    for (const tree of trees) {
      ctx.fillStyle = "rgba(0,0,0,0.22)";
      ctx.beginPath();
      ctx.arc(tree.x + 5, tree.y + 6, tree.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#14532d";
      ctx.beginPath();
      ctx.arc(tree.x, tree.y, tree.r, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "#166534";
      ctx.beginPath();
      ctx.arc(tree.x - tree.r * 0.22, tree.y - tree.r * 0.22, tree.r * 0.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawTrack() {
    // Outer runoff gravel/wall shadow
    ctx.save();
    traceStadium(TRACK.wallOuterR);
    ctx.fillStyle = "#94a3b8";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#e2e8f0";
    ctx.stroke();

    // Outer grass buffer
    traceStadium(TRACK.outerR + 8);
    ctx.fillStyle = "#2d6a4f";
    ctx.fill();

    // Asphalt road
    traceStadium(TRACK.outerR);
    ctx.fillStyle = "#1f2937";
    ctx.fill();

    // Subtle asphalt texture ring
    traceStadium(TRACK.radius);
    ctx.strokeStyle = "rgba(255,255,255,0.03)";
    ctx.lineWidth = TRACK.width - 18;
    ctx.stroke();

    // Inner grass buffer
    traceStadium(TRACK.innerR);
    ctx.fillStyle = "#2d6a4f";
    ctx.fill();

    // Inner wall border
    traceStadium(TRACK.wallInnerR);
    ctx.fillStyle = "#1b4332";
    ctx.fill();
    ctx.lineWidth = 6;
    ctx.strokeStyle = "#cbd5e1";
    ctx.stroke();

    // Infield logo & directional arrows
    ctx.fillStyle = "rgba(255,255,255,0.08)";
    ctx.font = "900 44px Inter, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("OVAL DASH", TRACK.cx, TRACK.cy - 10);
    ctx.font = "700 13px Inter, sans-serif";
    ctx.fillStyle = "rgba(255,255,255,0.22)";
    ctx.fillText("COUNTER-CLOCKWISE  ↺", TRACK.cx, TRACK.cy + 24);

    // Apex curbs (red & white)
    drawCurbs(TRACK.outerR + 1, 72);
    drawCurbs(TRACK.innerR - 1, 44);

    // Dashed centerline
    ctx.save();
    traceStadium(TRACK.radius);
    ctx.setLineDash([24, 24]);
    ctx.lineWidth = 3;
    ctx.strokeStyle = "rgba(248, 250, 252, 0.35)";
    ctx.stroke();
    ctx.restore();

    // Painted direction chevrons on straightaways
    ctx.fillStyle = "rgba(56, 189, 248, 0.16)";
    // Bottom straight (pointing right)
    drawArrow(TRACK.cx + 120, TRACK.cy + TRACK.radius, 0);
    // Top straight (pointing left)
    drawArrow(TRACK.cx, TRACK.cy - TRACK.radius, Math.PI);

    // Start/Finish checkered line (bottom straight)
    const sq = 12;
    const rows = Math.ceil(TRACK.width / sq);
    const topY = TRACK.cy + TRACK.innerR;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < 2; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? "#ffffff" : "#0f172a";
        ctx.fillRect(START_X - sq + c * sq, topY + r * sq, sq, Math.min(sq, topY + TRACK.width - (topY + r * sq)));
      }
    }

    // Lap flash glow on finish line
    if (flashTimer > 0) {
      ctx.fillStyle = `rgba(56, 189, 248, ${flashTimer * 0.8})`;
      ctx.fillRect(START_X - 18, topY, 36, TRACK.width);
    }

    ctx.restore();
  }

  function drawArrow(x, y, angle) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-10, -14);
    ctx.lineTo(-4, 0);
    ctx.lineTo(-10, 14);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawSkidMarks() {
    ctx.fillStyle = "rgba(10, 12, 16, 0.42)";
    for (const s of skidMarks) {
      ctx.fillRect(s.x - 2, s.y - 2, 4, 4);
    }
  }

  function drawCar() {
    ctx.save();
    ctx.translate(car.x, car.y);
    ctx.rotate(car.angle);

    // Ground shadow
    ctx.fillStyle = "rgba(0, 0, 0, 0.35)";
    ctx.beginPath();
    ctx.roundRect(-car.length / 2 + 2, -car.width / 2 + 4, car.length, car.width, 6);
    ctx.fill();

    // Tires
    ctx.fillStyle = "#0f172a";
    const wheelPositions = [
      [-13, -12],
      [-13, 7],
      [10, -12],
      [10, 7],
    ];
    for (const [wx, wy] of wheelPositions) {
      ctx.fillRect(wx, wy, 10, 5);
    }

    // Body
    const bodyGrad = ctx.createLinearGradient(-car.length / 2, 0, car.length / 2, 0);
    bodyGrad.addColorStop(0, "#0284c7");
    bodyGrad.addColorStop(0.55, "#38bdf8");
    bodyGrad.addColorStop(1, "#0ea5e9");
    ctx.fillStyle = bodyGrad;
    ctx.beginPath();
    ctx.roundRect(-car.length / 2, -car.width / 2, car.length, car.width, 7);
    ctx.fill();

    // Racing stripe
    ctx.fillStyle = "#f8fafc";
    ctx.fillRect(-car.length / 2 + 2, -2.5, car.length - 4, 5);

    // Windshield & cockpit
    ctx.fillStyle = "#0f172a";
    ctx.beginPath();
    ctx.roundRect(-8, -7, 17, 14, 4);
    ctx.fill();
    ctx.fillStyle = "#334155";
    ctx.beginPath();
    ctx.roundRect(-6, -5.5, 9, 11, 3);
    ctx.fill();

    // Headlights
    ctx.fillStyle = "#fef08a";
    ctx.fillRect(car.length / 2 - 3, -8, 3, 5);
    ctx.fillRect(car.length / 2 - 3, 3, 3, 5);

    // Brake lights
    ctx.fillStyle = keys.down ? "#ff2a55" : "#9f1239";
    ctx.fillRect(-car.length / 2, -8, 2.5, 5);
    ctx.fillRect(-car.length / 2, 3, 2.5, 5);

    // Rear spoiler
    ctx.fillStyle = "#0c4a6e";
    ctx.fillRect(-car.length / 2 - 1, -car.width / 2 - 1, 5, car.width + 2);

    ctx.restore();
  }

  function drawEffects() {
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    for (const t of floatingTexts) {
      ctx.globalAlpha = Math.max(0, t.life / t.maxLife);
      ctx.font = `900 ${t.size}px Inter, sans-serif`;
      ctx.textAlign = "center";
      ctx.lineWidth = 4;
      ctx.strokeStyle = "rgba(15, 23, 42, 0.85)";
      ctx.strokeText(t.text, t.x, t.y);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, t.x, t.y);
    }
    ctx.globalAlpha = 1;
  }

  function render() {
    drawBackground();
    drawTrack();
    drawSkidMarks();
    drawCar();
    drawEffects();
  }

  // Main loop
  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    step(dt);
    render();
    requestAnimationFrame(loop);
  }

  // Controls
  function startGame() {
    ensureAudio();
    mode = "playing";
    startOverlay.classList.add("hidden");
    pauseOverlay.classList.add("hidden");
    pauseBtn.textContent = "⏸";
  }

  function togglePause() {
    if (mode === "menu") return;
    if (mode === "playing") {
      mode = "paused";
      pauseOverlay.classList.remove("hidden");
      pauseBtn.textContent = "▶";
    } else {
      mode = "playing";
      pauseOverlay.classList.add("hidden");
      pauseBtn.textContent = "⏸";
      lastTime = performance.now();
    }
  }

  function setKey(code, pressed) {
    switch (code) {
      case "ArrowUp":
      case "KeyW":
        keys.up = pressed;
        return true;
      case "ArrowDown":
      case "KeyS":
        keys.down = pressed;
        return true;
      case "ArrowLeft":
      case "KeyA":
        keys.left = pressed;
        return true;
      case "ArrowRight":
      case "KeyD":
        keys.right = pressed;
        return true;
      case "Space":
        keys.drift = pressed;
        return true;
      default:
        return false;
    }
  }

  window.addEventListener("keydown", (e) => {
    if (setKey(e.code, true)) {
      e.preventDefault();
      if (mode === "menu" && (e.code === "Space" || e.code === "ArrowUp" || e.code === "KeyW")) {
        startGame();
      }
    } else if (e.code === "KeyP" && !e.repeat) {
      togglePause();
    } else if (e.code === "KeyR" && !e.repeat) {
      resetGame();
      if (mode === "paused") togglePause();
    }
  });

  window.addEventListener("keyup", (e) => {
    setKey(e.code, false);
  });

  // Buttons
  startBtn.addEventListener("click", startGame);
  resumeBtn.addEventListener("click", togglePause);
  pauseBtn.addEventListener("click", togglePause);
  restartBtn.addEventListener("click", () => {
    ensureAudio();
    resetGame();
    if (mode === "menu" || mode === "paused") startGame();
  });
  pauseRestartBtn.addEventListener("click", () => {
    ensureAudio();
    resetGame();
    startGame();
  });
  muteBtn.addEventListener("click", () => {
    ensureAudio();
    muted = !muted;
    muteBtn.textContent = muted ? "🔇" : "🔊";
  });

  // Touch buttons
  document.querySelectorAll(".touch-btn").forEach((btn) => {
    const k = btn.dataset.key;
    const press = (e) => {
      e.preventDefault();
      ensureAudio();
      if (mode === "menu") startGame();
      keys[k] = true;
    };
    const release = (e) => {
      e.preventDefault();
      keys[k] = false;
    };
    btn.addEventListener("pointerdown", press);
    btn.addEventListener("pointerup", release);
    btn.addEventListener("pointercancel", release);
    btn.addEventListener("pointerleave", release);
  });

  resetGame();
  render();
  requestAnimationFrame(loop);
})();
