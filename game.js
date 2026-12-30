(() => {
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const hudLap = document.getElementById('hud-lap');
  const hudTime = document.getElementById('hud-time');
  const hudDelta = document.getElementById('hud-delta');
  const hudLast = document.getElementById('hud-last');
  const hudBest = document.getElementById('hud-best');
  const overlay = document.getElementById('overlay');
  const startBtn = document.getElementById('startBtn');
  const soundStatus = document.getElementById('sound-status');

  const W = canvas.width;
  const H = canvas.height;
  const TRACK_WIDTH = 92;
  const HALF_TRACK = TRACK_WIDTH / 2;

  // Closed-loop control points for a fun technical single-screen circuit
  const CONTROL_POINTS = [
    { x: 500, y: 545 }, // Start/Finish straight (bottom)
    { x: 760, y: 545 },
    { x: 895, y: 470 }, // Turn 1 sweeping right-up
    { x: 880, y: 310 },
    { x: 760, y: 240 }, // Chicane entry
    { x: 845, y: 125 }, // Top-right hairpin
    { x: 675, y: 85 },
    { x: 520, y: 165 }, // Mid-top dip
    { x: 350, y: 90 },  // Top-left fast sweeper
    { x: 145, y: 130 },
    { x: 115, y: 295 }, // Left technical bend
    { x: 245, y: 365 },
    { x: 135, y: 485 }, // Final hairpin
    { x: 265, y: 545 },
  ];

  // Catmull-Rom spline interpolation for smooth closed track
  function catmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;
    return {
      x:
        0.5 *
        (2 * p1.x +
          (-p0.x + p2.x) * t +
          (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
          (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3),
      y:
        0.5 *
        (2 * p1.y +
          (-p0.y + p2.y) * t +
          (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
          (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3),
    };
  }

  function buildTrackSamples(points, samplesPerSeg = 24) {
    const samples = [];
    const n = points.length;
    for (let i = 0; i < n; i++) {
      const p0 = points[(i - 1 + n) % n];
      const p1 = points[i];
      const p2 = points[(i + 1) % n];
      const p3 = points[(i + 2) % n];
      for (let s = 0; s < samplesPerSeg; s++) {
        samples.push(catmullRom(p0, p1, p2, p3, s / samplesPerSeg));
      }
    }
    return samples;
  }

  const trackSamples = buildTrackSamples(CONTROL_POINTS, 24);
  const NUM_SAMPLES = trackSamples.length;

  // Precompute cumulative arc length for progress & delta calculations
  const cumLengths = [0];
  let totalTrackLength = 0;
  for (let i = 1; i <= NUM_SAMPLES; i++) {
    const prev = trackSamples[i - 1];
    const curr = trackSamples[i % NUM_SAMPLES];
    totalTrackLength += Math.hypot(curr.x - prev.x, curr.y - prev.y);
    cumLengths.push(totalTrackLength);
  }

  // Checkpoints (indices along trackSamples)
  const CHECKPOINTS = [
    Math.floor(NUM_SAMPLES * 0.25),
    Math.floor(NUM_SAMPLES * 0.5),
    Math.floor(NUM_SAMPLES * 0.75),
  ];

  // Start line at index 0
  const startPt = trackSamples[0];
  const nextPt = trackSamples[1];
  const startAngle = Math.atan2(nextPt.y - startPt.y, nextPt.x - startPt.x);

  // Input state
  const keys = {};
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'KeyR' && running) {
      resetRun();
    }
    if (e.code === 'KeyM') {
      soundEnabled = !soundEnabled;
      soundStatus.textContent = soundEnabled ? 'ON' : 'OFF';
    }
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
      e.preventDefault();
    }
  });
  window.addEventListener('keyup', (e) => {
    keys[e.code] = false;
  });

  // Simple Web Audio synth for chimes
  let audioCtx = null;
  let soundEnabled = true;

  function playTone(freq, duration, type = 'sine', vol = 0.08) {
    if (!soundEnabled) return;
    if (!audioCtx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audioCtx = new AC();
    }
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, audioCtx.currentTime);
    gain.gain.setValueAtTime(vol, audioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start();
    osc.stop(audioCtx.currentTime + duration);
  }

  // Game state
  let running = false;
  let lap = 1;
  let lapStartTime = 0;
  let lastLapTime = null;
  let bestLapTime = null;

  // Echo recording state
  let currentRunFrames = [];
  let echoFrames = null; // Previous run recording
  let skidMarks = [];
  let particles = [];
  let nextCheckpointIdx = 0;

  const car = {
    x: startPt.x,
    y: startPt.y,
    vx: 0,
    vy: 0,
    angle: startAngle,
    speed: 0,
    drifting: false,
    progressIdx: 0,
  };

  function resetCar() {
    car.x = startPt.x;
    car.y = startPt.y;
    car.vx = 0;
    car.vy = 0;
    car.angle = startAngle;
    car.speed = 0;
    car.drifting = false;
    car.progressIdx = 0;
    nextCheckpointIdx = 0;
  }

  function resetRun() {
    resetCar();
    lap = 1;
    lapStartTime = performance.now();
    currentRunFrames = [];
    skidMarks = [];
    particles = [];
    hudLap.textContent = lap;
    hudDelta.textContent = '--';
    hudDelta.className = 'value mono';
  }

  startBtn.addEventListener('click', () => {
    overlay.classList.add('hidden');
    running = true;
    resetRun();
    playTone(523.25, 0.12, 'triangle', 0.1);
  });

  function formatTime(ms) {
    if (ms === null || ms === undefined) return '--.--';
    const secs = ms / 1000;
    return secs.toFixed(3).padStart(6, '0');
  }

  function closestTrackIndex(x, y) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < NUM_SAMPLES; i++) {
      const dx = x - trackSamples[i].x;
      const dy = y - trackSamples[i].y;
      const d = dx * dx + dy * dy;
      if (d < bestDist) {
        bestDist = d;
        bestIdx = i;
      }
    }
    return { idx: bestIdx, dist: Math.sqrt(bestDist) };
  }

  function updatePhysics(dt, now) {
    const accelInput =
      (keys['KeyW'] || keys['ArrowUp'] ? 1 : 0) -
      (keys['KeyS'] || keys['ArrowDown'] ? 1 : 0);
    const steerInput =
      (keys['KeyD'] || keys['ArrowRight'] ? 1 : 0) -
      (keys['KeyA'] || keys['ArrowLeft'] ? 1 : 0);
    const handbrake = !!keys['Space'];

    const { idx, dist } = closestTrackIndex(car.x, car.y);
    const onTrack = dist <= HALF_TRACK - 4;

    const maxSpeed = onTrack ? 340 : 175;
    const accelRate = onTrack ? 420 : 220;
    const drag = onTrack ? (handbrake ? 1.8 : 1.15) : 3.2;

    // Forward vector
    const fx = Math.cos(car.angle);
    const fy = Math.sin(car.angle);

    // Apply acceleration
    if (accelInput !== 0) {
      const thrust = accelInput > 0 ? accelRate : accelRate * 0.65;
      car.vx += fx * accelInput * thrust * dt;
      car.vy += fy * accelInput * thrust * dt;
    }

    // Decompose velocity into forward & lateral components for arcade drift
    const forwardVel = car.vx * fx + car.vy * fy;
    const rx = -fy;
    const ry = fx;
    const lateralVel = car.vx * rx + car.vy * ry;

    const lateralGrip = handbrake ? 2.5 : onTrack ? 7.5 : 5.0;
    const dampedLateral = lateralVel * Math.exp(-lateralGrip * dt);

    car.vx = fx * forwardVel + rx * dampedLateral;
    car.vy = fy * forwardVel + ry * dampedLateral;

    // Apply drag
    car.vx *= Math.exp(-drag * dt);
    car.vy *= Math.exp(-drag * dt);

    // Clamp speed
    car.speed = Math.hypot(car.vx, car.vy);
    if (car.speed > maxSpeed) {
      const scale = maxSpeed / car.speed;
      car.vx *= scale;
      car.vy *= scale;
      car.speed = maxSpeed;
    }

    // Steering scales with speed
    const speedFactor = Math.min(1, car.speed / 90);
    const dirSign = forwardVel >= -10 ? 1 : -1;
    const turnRate = handbrake ? 3.9 : 3.1;
    car.angle += steerInput * turnRate * speedFactor * dirSign * dt;

    // Move
    car.x += car.vx * dt;
    car.y += car.vy * dt;

    // Keep inside canvas bounds
    car.x = Math.max(18, Math.min(W - 18, car.x));
    car.y = Math.max(18, Math.min(H - 18, car.y));

    car.drifting = Math.abs(lateralVel) > 55 && car.speed > 110;

    if (car.drifting) {
      skidMarks.push({ x: car.x, y: car.y, alpha: 0.45 });
      if (skidMarks.length > 350) skidMarks.shift();
    }

    if (accelInput > 0 && Math.random() < 0.5) {
      particles.push({
        x: car.x - fx * 14,
        y: car.y - fy * 14,
        vx: -fx * 30 + (Math.random() - 0.5) * 20,
        vy: -fy * 30 + (Math.random() - 0.5) * 20,
        life: 0.35,
        maxLife: 0.35,
      });
    }

    // Checkpoint & Lap logic
    const prevIdx = car.progressIdx;
    car.progressIdx = idx;

    if (nextCheckpointIdx < CHECKPOINTS.length) {
      const cp = CHECKPOINTS[nextCheckpointIdx];
      if (Math.abs(idx - cp) < 12) {
        nextCheckpointIdx++;
        playTone(440 + nextCheckpointIdx * 80, 0.08, 'sine', 0.05);
      }
    } else {
      // All checkpoints cleared; check finish line crossing (wrapping from end to 0)
      if (prevIdx > NUM_SAMPLES * 0.85 && idx < NUM_SAMPLES * 0.15) {
        const lapTime = now - lapStartTime;
        lastLapTime = lapTime;
        hudLast.textContent = formatTime(lastLapTime);

        if (bestLapTime === null || lapTime < bestLapTime) {
          bestLapTime = lapTime;
          hudBest.textContent = formatTime(bestLapTime);
          playTone(880, 0.18, 'triangle', 0.1);
        } else {
          playTone(660, 0.14, 'triangle', 0.08);
        }

        // Save this run as the new Echo!
        if (currentRunFrames.length > 10) {
          echoFrames = currentRunFrames;
        }
        currentRunFrames = [];
        lap++;
        lapStartTime = now;
        nextCheckpointIdx = 0;
        hudLap.textContent = lap;
      }
    }

    // Record frame for Echo
    const elapsed = now - lapStartTime;
    currentRunFrames.push({
      t: elapsed,
      x: car.x,
      y: car.y,
      angle: car.angle,
      progressIdx: car.progressIdx,
    });

    // Update live HUD
    hudTime.textContent = formatTime(elapsed);
    updateDelta(elapsed, car.progressIdx);
  }

  function updateDelta(elapsed, playerIdx) {
    if (!echoFrames || echoFrames.length === 0) {
      hudDelta.textContent = '--';
      hudDelta.className = 'value mono';
      return;
    }

    // Find Echo frame at closest progressIdx
    let bestFrame = echoFrames[0];
    let minDiff = Infinity;
    for (let i = 0; i < echoFrames.length; i++) {
      const diff = Math.abs(echoFrames[i].progressIdx - playerIdx);
      if (diff < minDiff) {
        minDiff = diff;
        bestFrame = echoFrames[i];
      }
    }

    const deltaSec = (elapsed - bestFrame.t) / 1000;
    const sign = deltaSec <= 0 ? '-' : '+';
    hudDelta.textContent = `${sign}${Math.abs(deltaSec).toFixed(2)}s`;
    hudDelta.className = `value mono ${deltaSec <= 0 ? 'good' : 'bad'}`;
  }

  function getEchoState(elapsed) {
    if (!echoFrames || echoFrames.length === 0) return null;
    if (elapsed <= echoFrames[0].t) return echoFrames[0];
    const last = echoFrames[echoFrames.length - 1];
    if (elapsed >= last.t) return last;

    // Binary search for frame
    let lo = 0;
    let hi = echoFrames.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (echoFrames[mid].t <= elapsed) lo = mid;
      else hi = mid;
    }
    const f0 = echoFrames[lo];
    const f1 = echoFrames[hi];
    const alpha = (elapsed - f0.t) / Math.max(1, f1.t - f0.t);

    // Shortest angle interpolation
    let da = f1.angle - f0.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;

    return {
      x: f0.x + (f1.x - f0.x) * alpha,
      y: f0.y + (f1.y - f0.y) * alpha,
      angle: f0.angle + da * alpha,
    };
  }

  function drawTrack() {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Outer curb
    ctx.beginPath();
    trackSamples.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.strokeStyle = '#2a3548';
    ctx.lineWidth = TRACK_WIDTH + 12;
    ctx.stroke();

    // Asphalt surface
    ctx.strokeStyle = '#1b2230';
    ctx.lineWidth = TRACK_WIDTH;
    ctx.stroke();

    // Center dashed racing line
    ctx.setLineDash([14, 16]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);

    // Start / Finish line
    const p0 = trackSamples[0];
    const nx = -Math.sin(startAngle);
    const ny = Math.cos(startAngle);
    ctx.save();
    ctx.translate(p0.x, p0.y);
    ctx.rotate(startAngle);
    const squares = 8;
    const sqSize = TRACK_WIDTH / squares;
    for (let i = 0; i < squares; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#11151d';
      ctx.fillRect(-4, -HALF_TRACK + i * sqSize, 8, sqSize);
    }
    ctx.restore();

    ctx.restore();
  }

  function drawCar(x, y, angle, color, glow, isEcho = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    if (isEcho) {
      ctx.globalAlpha = 0.55;
    }

    ctx.shadowColor = glow;
    ctx.shadowBlur = isEcho ? 14 : 10;

    // Car body
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(-14, -8, 28, 16, 4);
    ctx.fill();

    // Windshield
    ctx.shadowBlur = 0;
    ctx.fillStyle = isEcho ? 'rgba(255,255,255,0.45)' : '#0b0e14';
    ctx.fillRect(1, -5.5, 7, 11);

    // Headlights
    ctx.fillStyle = isEcho ? '#e0c3ff' : '#ffffff';
    ctx.fillRect(12, -6, 2, 3);
    ctx.fillRect(12, 3, 2, 3);

    ctx.restore();
  }

  let lastFrameTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    if (running) {
      updatePhysics(dt, now);
    }

    // Clear
    ctx.fillStyle = '#0e131b';
    ctx.fillRect(0, 0, W, H);

    drawTrack();

    // Skid marks
    for (let i = skidMarks.length - 1; i >= 0; i--) {
      const s = skidMarks[i];
      ctx.fillStyle = `rgba(10, 12, 16, ${s.alpha})`;
      ctx.fillRect(s.x - 2, s.y - 2, 4, 4);
      s.alpha -= dt * 0.06;
      if (s.alpha <= 0) skidMarks.splice(i, 1);
    }

    // Exhaust particles
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.fillStyle = `rgba(0, 229, 255, ${(p.life / p.maxLife) * 0.5})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Draw Echo (ghost of previous run)
    if (running && echoFrames) {
      const elapsed = now - lapStartTime;
      const echo = getEchoState(elapsed);
      if (echo) {
        drawCar(echo.x, echo.y, echo.angle, '#b388ff', '#b388ff', true);
      }
    }

    // Draw Player
    drawCar(car.x, car.y, car.angle, '#00e5ff', '#00e5ff', false);

    requestAnimationFrame(loop);
  }

  requestAnimationFrame(loop);
})();
