(() => {
  const canvas = document.getElementById('gameCanvas');
  const ctx = canvas.getContext('2d');

  const hudLevel = document.getElementById('hud-level');
  const hudStatus = document.getElementById('hud-status');
  const hudTime = document.getElementById('hud-time');
  const hudDelta = document.getElementById('hud-delta');
  const hudEchoPos = document.getElementById('hud-echo-pos');
  const hudTarget = document.getElementById('hud-target');
  const hudBest = document.getElementById('hud-best');
  const hudScore = document.getElementById('hud-score');

  const overlay = document.getElementById('overlay');
  const startBtn = document.getElementById('startBtn');
  const resultOverlay = document.getElementById('resultOverlay');
  const resultTitle = document.getElementById('resultTitle');
  const resultSubtitle = document.getElementById('resultSubtitle');
  const resTime = document.getElementById('res-time');
  const resTargetLabel = document.getElementById('res-target-label');
  const resTarget = document.getElementById('res-target');
  const resDelta = document.getElementById('res-delta');
  const resScore = document.getElementById('res-score');
  const retryBtn = document.getElementById('retryBtn');
  const nextLevelBtn = document.getElementById('nextLevelBtn');
  const restartBtn = document.getElementById('restartBtn');
  const soundStatus = document.getElementById('sound-status');

  const W = canvas.width;
  const H = canvas.height;
  const TRACK_WIDTH = 92;
  const HALF_TRACK = TRACK_WIDTH / 2;

  const LEVELS = [
    {
      name: 'Practice Straight',
      parTime: 8500, // ms - generous par for learning controls & creating first Echo
      points: [
        { x: 110, y: 460 }, // START
        { x: 320, y: 460 },
        { x: 540, y: 440 },
        { x: 740, y: 360 },
        { x: 860, y: 210 }, // Gentle sweeping curve to FINISH
      ],
      obstacles: [
        { x: 260, y: 438, r: 10 },
        { x: 450, y: 466, r: 10 },
        { x: 650, y: 392, r: 10 },
      ],
    },
    {
      name: 'Cyber Chicane',
      parTime: 11500,
      timeLimit: 14000, // 14s countdown constraint
      points: [
        { x: 100, y: 140 }, // START
        { x: 300, y: 140 },
        { x: 360, y: 320 },
        { x: 200, y: 450 },
        { x: 420, y: 530 },
        { x: 640, y: 410 },
        { x: 580, y: 210 },
        { x: 780, y: 130 },
        { x: 890, y: 290 },
        { x: 860, y: 520 }, // FINISH
      ],
      movingGates: [
        // { x1, y1, x2, y2, length, periodMs, phase }
        { x1: 315, y1: 270, x2: 405, y2: 270, len: 36, periodMs: 2600, phase: 0 },
        { x1: 590, y1: 420, x2: 685, y2: 420, len: 38, periodMs: 2400, phase: 1.2 },
        { x1: 735, y1: 165, x2: 825, y2: 165, len: 36, periodMs: 2200, phase: 2.4 },
      ],
    },
    {
      name: 'Echo Gauntlet',
      parTime: 13500,
      points: [
        { x: 110, y: 540 }, // START
        { x: 130, y: 300 },
        { x: 280, y: 130 },
        { x: 460, y: 260 },
        { x: 390, y: 470 },
        { x: 590, y: 530 },
        { x: 700, y: 330 },
        { x: 640, y: 120 },
        { x: 860, y: 140 },
        { x: 890, y: 380 },
        { x: 840, y: 540 }, // FINISH
      ],
    },
  ];

  // Catmull-Rom spline interpolation for open point-to-point track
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

  function buildOpenTrackSamples(points, samplesPerSeg = 24) {
    const samples = [];
    const n = points.length;
    for (let i = 0; i < n - 1; i++) {
      const p0 = points[Math.max(0, i - 1)];
      const p1 = points[i];
      const p2 = points[i + 1];
      const p3 = points[Math.min(n - 1, i + 2)];
      for (let s = 0; s < samplesPerSeg; s++) {
        samples.push(catmullRom(p0, p1, p2, p3, s / samplesPerSeg));
      }
    }
    samples.push(points[n - 1]);
    return samples;
  }

  // Input state
  const keys = {};
  window.addEventListener('keydown', (e) => {
    keys[e.code] = true;
    if (e.code === 'KeyR' && overlay.classList.contains('hidden')) {
      startLevel(currentLevelIdx);
    }
    if (e.code === 'Enter' && !resultOverlay.classList.contains('hidden')) {
      retryBtn.click();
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

  // Simple Web Audio synth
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

  // Per-level state
  let currentLevelIdx = 0;
  let trackSamples = [];
  let startPt = null;
  let finishPt = null;
  let startAngle = 0;
  let finishAngle = 0;

  const levelEchoes = LEVELS.map(() => null);
  const levelBestTimes = LEVELS.map(() => null);
  let totalScore = 0;

  let running = false;
  let raceStartTime = 0;
  let currentRunFrames = [];
  let skidMarks = [];
  let particles = [];

  const car = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    angle: 0,
    speed: 0,
    drifting: false,
    progressIdx: 0,
  };

  function formatTime(ms) {
    if (ms === null || ms === undefined) return '--.--';
    return (ms / 1000).toFixed(3).padStart(6, '0');
  }

  function loadLevelGeometry(idx) {
    const lvl = LEVELS[idx];
    trackSamples = buildOpenTrackSamples(lvl.points, 24);
    startPt = trackSamples[0];
    const nextPt = trackSamples[1];
    startAngle = Math.atan2(nextPt.y - startPt.y, nextPt.x - startPt.x);

    const lastIdx = trackSamples.length - 1;
    finishPt = trackSamples[lastIdx];
    const prevPt = trackSamples[lastIdx - 1];
    finishAngle = Math.atan2(finishPt.y - prevPt.y, finishPt.x - prevPt.x);
  }

  function startLevel(idx) {
    currentLevelIdx = idx;
    loadLevelGeometry(idx);

    car.x = startPt.x;
    car.y = startPt.y;
    car.vx = 0;
    car.vy = 0;
    car.angle = startAngle;
    car.speed = 0;
    car.drifting = false;
    car.progressIdx = 0;

    currentRunFrames = [];
    skidMarks = [];
    particles = [];
    raceStartTime = performance.now();
    running = true;

    resultOverlay.classList.add('hidden');
    hudLevel.textContent = `${idx + 1} / ${LEVELS.length}`;
    hudStatus.textContent = 'RACING';
    hudStatus.className = 'value';
    const limit = LEVELS[idx].timeLimit;
    hudTime.textContent = limit ? formatTime(limit) : '00.000';
    hudTime.className = 'value mono';
    hudDelta.textContent = '--';
    hudDelta.className = 'value mono';
    hudEchoPos.textContent = levelEchoes[idx] ? '0%' : '--';

    const echo = levelEchoes[idx];
    const targetMs = echo ? echo[echo.length - 1].t : LEVELS[idx].parTime;
    hudTarget.textContent = formatTime(targetMs);
    hudBest.textContent = formatTime(levelBestTimes[idx]);
  }

  startBtn.addEventListener('click', () => {
    overlay.classList.add('hidden');
    startLevel(0);
    playTone(523.25, 0.12, 'triangle', 0.1);
  });

  retryBtn.addEventListener('click', () => {
    startLevel(currentLevelIdx);
    playTone(523.25, 0.1, 'triangle', 0.08);
  });

  restartBtn.addEventListener('click', () => {
    if (overlay.classList.contains('hidden')) {
      startLevel(currentLevelIdx);
      playTone(523.25, 0.1, 'triangle', 0.08);
    }
  });

  nextLevelBtn.addEventListener('click', () => {
    const nextIdx = (currentLevelIdx + 1) % LEVELS.length;
    startLevel(nextIdx);
    playTone(659.25, 0.12, 'triangle', 0.1);
  });

  function closestTrackIndex(x, y) {
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < trackSamples.length; i++) {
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

  function finishRace(finishTimeMs, timedOut = false) {
    running = false;
    const echo = levelEchoes[currentLevelIdx];
    const targetMs = echo ? echo[echo.length - 1].t : LEVELS[currentLevelIdx].parTime;
    const won = !timedOut && finishTimeMs <= targetMs;

    const isNewBest =
      levelBestTimes[currentLevelIdx] === null || finishTimeMs < levelBestTimes[currentLevelIdx];

    if (isNewBest) {
      levelBestTimes[currentLevelIdx] = finishTimeMs;
      hudBest.textContent = formatTime(finishTimeMs);
      // Keep the best recorded run as the Echo for future attempts
      if (currentRunFrames.length > 5) {
        levelEchoes[currentLevelIdx] = currentRunFrames;
      }
    }

    // Populate Win/Lose overlay
    hudStatus.textContent = won ? 'WIN' : timedOut ? "TIME'S UP" : 'LOSE';
    hudStatus.className = `value ${won ? 'good' : 'bad'}`;
    resultTitle.textContent = won ? 'YOU WIN!' : timedOut ? "TIME'S UP!" : 'YOU LOSE';
    resultTitle.className = `result-title ${won ? 'win' : 'lose'}`;
    resultSubtitle.textContent = timedOut
      ? 'You ran out of time before reaching the finish line.'
      : echo
      ? won
        ? 'You beat your Echo to the finish line!'
        : 'Your Echo reached the finish line first.'
      : won
      ? 'You beat the Par Time! Now race your Echo.'
      : 'Slower than Par Time. Try to beat your Echo!';

    resTime.textContent = `${formatTime(finishTimeMs)}s`;
    resTargetLabel.textContent = echo ? 'Echo Time' : 'Par Time';
    resTarget.textContent = `${formatTime(targetMs)}s`;

    const diffSec = (finishTimeMs - targetMs) / 1000;
    const sign = diffSec <= 0 ? '-' : '+';
    resDelta.textContent = `${sign}${Math.abs(diffSec).toFixed(3)}s`;
    resDelta.className = `mono ${won ? 'good' : 'bad'}`;

    // Performance score: base + speed bonus + Echo victory bonus
    const parMs = LEVELS[currentLevelIdx].parTime;
    const speedBonus = Math.max(0, Math.round((parMs - finishTimeMs) / 10));
    const echoBonus = echo && won ? 500 : 0;
    const raceScore = (won ? 300 : 100) + speedBonus + echoBonus;
    totalScore += raceScore;
    hudScore.textContent = totalScore;
    resScore.textContent = `+${raceScore} (Total: ${totalScore})`;

    nextLevelBtn.textContent =
      currentLevelIdx === LEVELS.length - 1 ? 'PLAY LEVEL 1' : 'NEXT LEVEL';

    resultOverlay.classList.remove('hidden');
    playTone(won ? 880 : 220, 0.25, 'triangle', 0.12);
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

    const maxSpeed = onTrack ? 360 : 170;
    const accelRate = onTrack ? 520 : 220;
    const drag = onTrack ? (handbrake ? 1.7 : 1.05) : 3.4;

    const fx = Math.cos(car.angle);
    const fy = Math.sin(car.angle);

    if (accelInput !== 0) {
      const thrust = accelInput > 0 ? accelRate : accelRate * 0.65;
      car.vx += fx * accelInput * thrust * dt;
      car.vy += fy * accelInput * thrust * dt;
    }

    const forwardVel = car.vx * fx + car.vy * fy;
    const rx = -fy;
    const ry = fx;
    const lateralVel = car.vx * rx + car.vy * ry;

    const lateralGrip = handbrake ? 2.6 : onTrack ? 9.5 : 5.5;
    const dampedLateral = lateralVel * Math.exp(-lateralGrip * dt);

    car.vx = fx * forwardVel + rx * dampedLateral;
    car.vy = fy * forwardVel + ry * dampedLateral;

    car.vx *= Math.exp(-drag * dt);
    car.vy *= Math.exp(-drag * dt);

    car.speed = Math.hypot(car.vx, car.vy);
    if (car.speed > maxSpeed) {
      const scale = maxSpeed / car.speed;
      car.vx *= scale;
      car.vy *= scale;
      car.speed = maxSpeed;
    }

    const speedFactor = Math.min(1, car.speed / 50);
    const dirSign = forwardVel >= -10 ? 1 : -1;
    const turnRate = handbrake ? 4.0 : 3.35;
    car.angle += steerInput * turnRate * speedFactor * dirSign * dt;

    car.x += car.vx * dt;
    car.y += car.vy * dt;

    car.x = Math.max(18, Math.min(W - 18, car.x));
    car.y = Math.max(18, Math.min(H - 18, car.y));

    // Track boundary collision: keep player inside track walls
    const nearestPt = trackSamples[idx];
    const bdx = car.x - nearestPt.x;
    const bdy = car.y - nearestPt.y;
    const bDist = Math.hypot(bdx, bdy);
    const maxTrackOffset = HALF_TRACK - 10;
    if (bDist > maxTrackOffset && bDist > 0.001) {
      const bnx = bdx / bDist;
      const bny = bdy / bDist;
      car.x = nearestPt.x + bnx * maxTrackOffset;
      car.y = nearestPt.y + bny * maxTrackOffset;
      car.vx *= 0.75;
      car.vy *= 0.75;
      particles.push({
        x: car.x + bnx * 8,
        y: car.y + bny * 8,
        vx: -bnx * 40 + (Math.random() - 0.5) * 25,
        vy: -bny * 40 + (Math.random() - 0.5) * 25,
        life: 0.25,
        maxLife: 0.25,
        color: '140, 175, 230',
      });
      playTone(130, 0.04, 'triangle', 0.03);
    }

    // Low-hazard obstacle collision (soft nudge + speed penalty)
    const obstacles = LEVELS[currentLevelIdx].obstacles || [];
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const dx = car.x - obs.x;
      const dy = car.y - obs.y;
      const distObs = Math.hypot(dx, dy);
      const minDist = obs.r + 11;
      if (distObs < minDist && distObs > 0.001) {
        const nx = dx / distObs;
        const ny = dy / distObs;
        car.x = obs.x + nx * minDist;
        car.y = obs.y + ny * minDist;
        car.vx *= 0.65;
        car.vy *= 0.65;
        obs.hitFlash = 0.25;
        for (let p = 0; p < 8; p++) {
          const ang = Math.random() * Math.PI * 2;
          const spd = 60 + Math.random() * 90;
          particles.push({
            x: obs.x + nx * obs.r,
            y: obs.y + ny * obs.r,
            vx: Math.cos(ang) * spd,
            vy: Math.sin(ang) * spd,
            life: 0.35,
            maxLife: 0.35,
            color: '255, 180, 50',
          });
        }
        playTone(180, 0.06, 'sine', 0.04);
      }
    }

    car.drifting = Math.abs(lateralVel) > 55 && car.speed > 110;
    car.progressIdx = idx;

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

    const elapsed = now - raceStartTime;

    // Shifting stage geometry (moving gates) collision
    const gates = LEVELS[currentLevelIdx].movingGates || [];
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      const t = 0.5 + 0.5 * Math.sin((elapsed / g.periodMs) * Math.PI * 2 + g.phase);
      const cx = g.x1 + (g.x2 - g.x1) * t;
      const cy = g.y1 + (g.y2 - g.y1) * t;
      const dx = car.x - cx;
      const dy = car.y - cy;
      const halfW = g.len * 0.5 + 10;
      const halfH = 14;
      if (Math.abs(dx) < halfW && Math.abs(dy) < halfH) {
        if (Math.abs(dx) / halfW > Math.abs(dy) / halfH) {
          car.x = cx + (dx >= 0 ? halfW : -halfW);
        } else {
          car.y = cy + (dy >= 0 ? halfH : -halfH);
        }
        car.vx *= 0.55;
        car.vy *= 0.55;
        playTone(150, 0.08, 'sawtooth', 0.05);
      }
    }

    currentRunFrames.push({
      t: elapsed,
      x: car.x,
      y: car.y,
      angle: car.angle,
      progressIdx: car.progressIdx,
    });

    const timeLimit = LEVELS[currentLevelIdx].timeLimit;
    if (timeLimit) {
      const remaining = Math.max(0, timeLimit - elapsed);
      hudTime.textContent = formatTime(remaining);
      hudTime.className = `value mono ${remaining <= 3000 ? 'bad' : ''}`;
      if (remaining <= 0) {
        finishRace(elapsed, true);
        return;
      }
    } else {
      hudTime.textContent = formatTime(elapsed);
      hudTime.className = 'value mono';
    }
    updateDelta(elapsed, car.progressIdx);

    const echoState = getEchoState(elapsed);
    if (echoState && levelEchoes[currentLevelIdx]) {
      const echoIdx = closestTrackIndex(echoState.x, echoState.y).idx;
      const pct = Math.round((echoIdx / Math.max(1, trackSamples.length - 1)) * 100);
      hudEchoPos.textContent = `${pct}%`;
    } else {
      hudEchoPos.textContent = '--';
    }

    // Check if player reached the Finish Line
    const distToFinish = Math.hypot(car.x - finishPt.x, car.y - finishPt.y);
    if (distToFinish <= HALF_TRACK && idx >= trackSamples.length - 18) {
      finishRace(elapsed);
    }
  }

  function updateDelta(elapsed, playerIdx) {
    const echo = levelEchoes[currentLevelIdx];
    if (!echo || echo.length === 0) {
      hudDelta.textContent = '--';
      hudDelta.className = 'value mono';
      return;
    }

    let bestFrame = echo[0];
    let minDiff = Infinity;
    for (let i = 0; i < echo.length; i++) {
      const diff = Math.abs(echo[i].progressIdx - playerIdx);
      if (diff < minDiff) {
        minDiff = diff;
        bestFrame = echo[i];
      }
    }

    const deltaSec = (elapsed - bestFrame.t) / 1000;
    const isAhead = deltaSec <= 0;
    const status = isAhead ? 'AHEAD' : 'BEHIND';
    const sign = isAhead ? '-' : '+';
    hudDelta.textContent = `${status} ${sign}${Math.abs(deltaSec).toFixed(2)}s`;
    hudDelta.className = `value mono ${isAhead ? 'good' : 'bad'}`;
  }

  function getEchoState(elapsed) {
    const echo = levelEchoes[currentLevelIdx];
    if (!echo || echo.length === 0) return null;
    if (elapsed <= echo[0].t) return echo[0];
    const last = echo[echo.length - 1];
    if (elapsed >= last.t) return last;

    let lo = 0;
    let hi = echo.length - 1;
    while (lo < hi - 1) {
      const mid = (lo + hi) >> 1;
      if (echo[mid].t <= elapsed) lo = mid;
      else hi = mid;
    }
    const f0 = echo[lo];
    const f1 = echo[hi];
    const alpha = (elapsed - f0.t) / Math.max(1, f1.t - f0.t);

    let da = f1.angle - f0.angle;
    while (da > Math.PI) da -= Math.PI * 2;
    while (da < -Math.PI) da += Math.PI * 2;

    return {
      x: f0.x + (f1.x - f0.x) * alpha,
      y: f0.y + (f1.y - f0.y) * alpha,
      angle: f0.angle + da * alpha,
    };
  }

  function drawGate(pt, angle, label, color, checkered = false) {
    ctx.save();
    ctx.translate(pt.x, pt.y);
    ctx.rotate(angle);

    if (checkered) {
      const squares = 8;
      const sqSize = TRACK_WIDTH / squares;
      for (let i = 0; i < squares; i++) {
        ctx.fillStyle = i % 2 === 0 ? '#ffffff' : '#11151d';
        ctx.fillRect(-5, -HALF_TRACK + i * sqSize, 10, sqSize);
      }
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(-3, -HALF_TRACK, 6, TRACK_WIDTH);
    }

    // Label badge
    ctx.rotate(-angle);
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = color;
    ctx.fillText(label, 0, -HALF_TRACK - 10);

    // Draw shifting stage geometry (moving gates) with telegraphed guide rails
    const gates = LEVELS[currentLevelIdx].movingGates || [];
    const gateElapsed = running ? performance.now() - raceStartTime : 0;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      // Guide rail showing full travel path beforehand
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(255, 92, 124, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(g.x1 - g.len * 0.5, g.y1);
      ctx.lineTo(g.x2 + g.len * 0.5, g.y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Active sliding barrier
      const t = 0.5 + 0.5 * Math.sin((gateElapsed / g.periodMs) * Math.PI * 2 + g.phase);
      const cx = g.x1 + (g.x2 - g.x1) * t;
      const cy = g.y1 + (g.y2 - g.y1) * t;
      ctx.shadowColor = '#ff5c7c';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ff5c7c';
      ctx.beginPath();
      ctx.roundRect(cx - g.len * 0.5, cy - 5, g.len, 10, 4);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawTrack() {
    if (trackSamples.length === 0) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.beginPath();
    trackSamples.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));

    // High-contrast outer boundary
    ctx.strokeStyle = '#4c6288';
    ctx.lineWidth = TRACK_WIDTH + 10;
    ctx.stroke();

    // Inner track shoulder
    ctx.strokeStyle = '#253147';
    ctx.lineWidth = TRACK_WIDTH + 4;
    ctx.stroke();

    // Asphalt surface
    ctx.strokeStyle = '#161d29';
    ctx.lineWidth = TRACK_WIDTH - 4;
    ctx.stroke();

    // Center dashed racing line
    ctx.setLineDash([14, 16]);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.setLineDash([]);

    drawGate(startPt, startAngle, 'START', '#00e5ff', false);
    drawGate(finishPt, finishAngle, 'FINISH', '#2ee59d', true);

    // Draw low-hazard obstacles (cones)
    const obstacles = LEVELS[currentLevelIdx].obstacles || [];
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      const flashing = obs.hitFlash && obs.hitFlash > 0;
      ctx.beginPath();
      ctx.arc(obs.x, obs.y, obs.r + (flashing ? 2 : 0), 0, Math.PI * 2);
      ctx.fillStyle = flashing ? '#ffffff' : '#ff9f43';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = flashing ? '#ff5c7c' : '#ffd32a';
      ctx.stroke();
    }

    // Draw shifting stage geometry (moving gates) with telegraphed guide rails
    const gates = LEVELS[currentLevelIdx].movingGates || [];
    const gateElapsed = running ? performance.now() - raceStartTime : 0;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      // Guide rail showing full travel path beforehand
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(255, 92, 124, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(g.x1 - g.len * 0.5, g.y1);
      ctx.lineTo(g.x2 + g.len * 0.5, g.y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Active sliding barrier
      const t = 0.5 + 0.5 * Math.sin((gateElapsed / g.periodMs) * Math.PI * 2 + g.phase);
      const cx = g.x1 + (g.x2 - g.x1) * t;
      const cy = g.y1 + (g.y2 - g.y1) * t;
      ctx.shadowColor = '#ff5c7c';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ff5c7c';
      ctx.beginPath();
      ctx.roundRect(cx - g.len * 0.5, cy - 5, g.len, 10, 4);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawEchoFullRoute() {
    const echo = levelEchoes[currentLevelIdx];
    if (!echo || echo.length < 2) return;

    ctx.save();
    ctx.setLineDash([6, 8]);
    ctx.strokeStyle = 'rgba(179, 136, 255, 0.25)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(echo[0].x, echo[0].y);
    for (let i = 2; i < echo.length; i += 2) {
      ctx.lineTo(echo[i].x, echo[i].y);
    }
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  function drawEchoTrail(elapsed) {
    const echo = levelEchoes[currentLevelIdx];
    if (!echo || echo.length < 2) return;

    const trailWindowMs = 650;
    const minT = Math.max(0, elapsed - trailWindowMs);
    const pts = [];
    for (let i = 0; i < echo.length; i++) {
      if (echo[i].t >= minT && echo[i].t <= elapsed) {
        pts.push(echo[i]);
      }
    }
    if (pts.length < 2) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 1];
      const p1 = pts[i];
      const alpha = (i / pts.length) * 0.45;
      ctx.strokeStyle = `rgba(179, 136, 255, ${alpha})`;
      ctx.lineWidth = 2 + (i / pts.length) * 6;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
    // Draw shifting stage geometry (moving gates) with telegraphed guide rails
    const gates = LEVELS[currentLevelIdx].movingGates || [];
    const gateElapsed = running ? performance.now() - raceStartTime : 0;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      // Guide rail showing full travel path beforehand
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(255, 92, 124, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(g.x1 - g.len * 0.5, g.y1);
      ctx.lineTo(g.x2 + g.len * 0.5, g.y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Active sliding barrier
      const t = 0.5 + 0.5 * Math.sin((gateElapsed / g.periodMs) * Math.PI * 2 + g.phase);
      const cx = g.x1 + (g.x2 - g.x1) * t;
      const cy = g.y1 + (g.y2 - g.y1) * t;
      ctx.shadowColor = '#ff5c7c';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ff5c7c';
      ctx.beginPath();
      ctx.roundRect(cx - g.len * 0.5, cy - 5, g.len, 10, 4);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function drawCar(x, y, angle, color, glow, isEcho = false) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);

    if (isEcho) {
      ctx.globalAlpha = 0.65;
    }

    ctx.shadowColor = glow;
    ctx.shadowBlur = isEcho ? 16 : 10;

    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.roundRect(-14, -8, 28, 16, 4);
    ctx.fill();

    if (isEcho) {
      // Distinct hologram outline so Echo remains visible even when overlapping
      ctx.shadowBlur = 0;
      ctx.strokeStyle = '#e0c3ff';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.shadowBlur = 0;
    ctx.fillStyle = isEcho ? 'rgba(255,255,255,0.45)' : '#0b0e14';
    ctx.fillRect(1, -5.5, 7, 11);

    ctx.fillStyle = isEcho ? '#e0c3ff' : '#ffffff';
    ctx.fillRect(12, -6, 2, 3);
    ctx.fillRect(12, 3, 2, 3);

    // Draw shifting stage geometry (moving gates) with telegraphed guide rails
    const gates = LEVELS[currentLevelIdx].movingGates || [];
    const gateElapsed = running ? performance.now() - raceStartTime : 0;
    for (let i = 0; i < gates.length; i++) {
      const g = gates[i];
      // Guide rail showing full travel path beforehand
      ctx.save();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = 'rgba(255, 92, 124, 0.35)';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(g.x1 - g.len * 0.5, g.y1);
      ctx.lineTo(g.x2 + g.len * 0.5, g.y2);
      ctx.stroke();
      ctx.setLineDash([]);

      // Active sliding barrier
      const t = 0.5 + 0.5 * Math.sin((gateElapsed / g.periodMs) * Math.PI * 2 + g.phase);
      const cx = g.x1 + (g.x2 - g.x1) * t;
      const cy = g.y1 + (g.y2 - g.y1) * t;
      ctx.shadowColor = '#ff5c7c';
      ctx.shadowBlur = 12;
      ctx.fillStyle = '#ff5c7c';
      ctx.beginPath();
      ctx.roundRect(cx - g.len * 0.5, cy - 5, g.len, 10, 4);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  // Initialize level 1 geometry for background preview
  loadLevelGeometry(0);

  let lastFrameTime = performance.now();
  function loop(now) {
    const dt = Math.min(0.05, (now - lastFrameTime) / 1000);
    lastFrameTime = now;

    if (running) {
      updatePhysics(dt, now);
    }

    ctx.fillStyle = '#0e131b';
    ctx.fillRect(0, 0, W, H);

    drawTrack();

    for (let i = skidMarks.length - 1; i >= 0; i--) {
      const s = skidMarks[i];
      ctx.fillStyle = `rgba(10, 12, 16, ${s.alpha})`;
      ctx.fillRect(s.x - 2, s.y - 2, 4, 4);
      s.alpha -= dt * 0.06;
      if (s.alpha <= 0) skidMarks.splice(i, 1);
    }

    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.life -= dt;
      if (p.life <= 0) {
        particles.splice(i, 1);
        continue;
      }
      ctx.fillStyle = `rgba(${p.color || '0, 229, 255'}, ${(p.life / p.maxLife) * 0.65})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Decay obstacle hit flashes
    const obsList = LEVELS[currentLevelIdx].obstacles || [];
    for (let i = 0; i < obsList.length; i++) {
      if (obsList[i].hitFlash > 0) obsList[i].hitFlash = Math.max(0, obsList[i].hitFlash - dt);
    }

    if (running) {
      drawCar(car.x, car.y, car.angle, '#00e5ff', '#00e5ff', false);
    }

    if (running && levelEchoes[currentLevelIdx]) {
      const elapsed = now - raceStartTime;
      drawEchoFullRoute();
      const echo = getEchoState(elapsed);
      if (echo) {
        drawEchoTrail(elapsed);
        drawCar(echo.x, echo.y, echo.angle, '#b388ff', '#b388ff', true);
      }
    }

    requestAnimationFrame(loop);
  }

  requestAnimationFrame(loop);
})();
