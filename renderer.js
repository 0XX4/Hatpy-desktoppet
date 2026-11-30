const { ipcRenderer } = require('electron');
const fs = require('fs');
const path = require('path');

const stage = document.querySelector('.stage');
const pet = document.getElementById('pet');
const bubble = document.getElementById('bubble');
const prop = document.getElementById('prop');
const zzz = document.getElementById('zzz');

const IMG = {
  hatFront: 'assets/hat-front.png',
  noHatFront: 'assets/nohat-front.png',
  hatSide: 'assets/hat-side.png',
  sleep: 'assets/sleep.png'
};

const BASE_PET_SIZE = 240;
const MIN_SCALE = 0.25;
const MAX_SCALE = 1.25;

let hasHat = true;
let actionLock = false;
let bubbleTimer = null;
let propTimer = null;
let actionIndex = 0;
let scale = 0.5;
let sleeping = false;
let hobbyActive = false;
let hobbyType = null;

const clickActions = ['wave', 'jump', 'spin'];
const actionDuration = {
  wave: 900,
  jump: 900,
  walk: 1200,
  spin: 1200,
  handstand: 3200,
  shake: 2200,
  guitar: 6000,
  switch: 6000
};

const alphaMaps = {};
let ignoreMouse = true;
let lastLocalPoint = null;

function loadAlphaMap(key, file, sampleW, sampleH) {
  try {
    const buf = fs.readFileSync(path.join(__dirname, 'assets', file));
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = sampleW;
      canvas.height = sampleH;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, sampleW, sampleH);
      const pixels = ctx.getImageData(0, 0, sampleW, sampleH).data;
      const map = new Uint8Array(sampleW * sampleH);
      for (let i = 0; i < map.length; i += 1) {
        map[i] = pixels[i * 4 + 3] > 40 ? 1 : 0;
      }
      alphaMaps[key] = { w: sampleW, h: sampleH, map };
    };
    img.src = `data:image/png;base64,${buf.toString('base64')}`;
  } catch (err) {
    // If the alpha map cannot be built, treat the whole pet rectangle as opaque.
  }
}

function currentImageKey() {
  if (pet.src.includes('sleep.png')) return 'sleep';
  if (pet.src.includes('nohat-front.png')) return 'noHatFront';
  if (pet.src.includes('hat-side.png')) return 'hatSide';
  return 'hatFront';
}

function isOpaqueAt(x, y) {
  const rect = pet.getBoundingClientRect();
  if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) return false;
  const alpha = alphaMaps[currentImageKey()];
  if (!alpha) return true;
  const u = (x - rect.left) / rect.width;
  const v = (y - rect.top) / rect.height;
  const px = Math.min(alpha.w - 1, Math.max(0, Math.floor(u * alpha.w)));
  const py = Math.min(alpha.h - 1, Math.max(0, Math.floor(v * alpha.h)));
  return alpha.map[py * alpha.w + px] === 1;
}

function setIgnoreMouse(ignore) {
  if (ignore === ignoreMouse) return;
  ignoreMouse = ignore;
  ipcRenderer.send('set-ignore-mouse', ignore);
}

function refreshIgnoreMouse() {
  if (dragging) {
    setIgnoreMouse(false);
    return;
  }
  if (!lastLocalPoint) return;
  setIgnoreMouse(!isOpaqueAt(lastLocalPoint.x, lastLocalPoint.y));
}

function clampScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0.5;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
}

function applyScale(value, notify = false) {
  scale = clampScale(value);
  const size = Math.round(BASE_PET_SIZE * scale);
  stage.style.width = `${size + 40}px`;
  stage.style.height = `${size + 60}px`;
  pet.style.width = `${size}px`;
  pet.style.height = sleeping ? 'auto' : `${size}px`;
  stage.style.setProperty('--pet-size', `${size}px`);
  if (sleeping) positionZzz();
  if (notify) ipcRenderer.send('set-scale', scale);
}

function positionZzz() {
  if (!sleeping) return;
  const top = Math.max(2, pet.offsetTop - 22);
  zzz.style.top = `${top}px`;
  zzz.style.right = '18px';
}

function showBubble(text, duration = 2200) {
  bubble.textContent = text;
  bubble.classList.add('show');
  clearTimeout(bubbleTimer);
  bubbleTimer = setTimeout(() => bubble.classList.remove('show'), duration);
}

function notifyHobbyState() {
  ipcRenderer.send('hobby-state', { active: hobbyActive, type: hobbyType });
}

// Each guitar / gaming session lasts a random 30 minutes to 2 hours.
function hobbyDurationMs() {
  return Math.round(30 + Math.random() * 90) * 60 * 1000;
}

function stopHobby(restoreIdle = true) {
  if (!hobbyActive) return;
  hobbyActive = false;
  hobbyType = null;
  clearTimeout(propTimer);
  propTimer = null;
  prop.className = 'prop';
  prop.classList.remove('show');
  pet.classList.remove('guitarist', 'gamer');
  if (restoreIdle && !sleeping) pet.classList.add('idle');
  notifyHobbyState();
}

function playHobby(type) {
  if (sleeping) return;
  stopHobby(false);
  const hobbyClass = type === 'guitar' ? 'guitarist' : 'gamer';
  hobbyActive = true;
  hobbyType = type;
  prop.className = `prop ${type}`;
  prop.innerHTML = props[type] || '';
  prop.classList.add('show');
  pet.classList.remove('idle', 'wave', 'jump', 'walk', 'spin', 'handstand', 'shake', 'guitarist', 'gamer');
  void pet.offsetWidth;
  pet.classList.add(hobbyClass);
  propTimer = setTimeout(() => stopHobby(), hobbyDurationMs());
  notifyHobbyState();
}

function playAction(name, manual = false) {
  if (sleeping || !name) return;
  // Automatic actions must never cut a long hobby session short.
  if (hobbyActive && !manual) return;
  if (name === 'guitar' || name === 'switch') {
    playHobby(name);
    return;
  }
  // An explicitly chosen ordinary action ends the current hobby session.
  if (hobbyActive) stopHobby();
  if (actionLock) return;
  actionLock = true;
  pet.classList.remove('idle', 'wave', 'jump', 'walk', 'spin', 'handstand', 'shake', 'guitarist', 'gamer', 'sleep');
  void pet.offsetWidth;
  pet.classList.add(name);
  setTimeout(() => {
    pet.classList.remove(name);
    if (!sleeping) pet.classList.add('idle');
    actionLock = false;
  }, actionDuration[name] || 1000);
}

const pawSvg = (className) => `<g class="paw ${className}">
    <ellipse rx="12" ry="10" fill="#fff" stroke="#d7e9ef" stroke-width="2"/>
    <ellipse cy="2" rx="5.5" ry="4.5" fill="#ffcedd"/>
    <circle cx="-4.5" cy="-4" r="2" fill="#ffcedd"/>
    <circle cx="0" cy="-6" r="2" fill="#ffcedd"/>
    <circle cx="4.5" cy="-4" r="2" fill="#ffcedd"/>
  </g>`;

const props = {
  guitar: `<div class="prop-art">
    <svg viewBox="0 0 180 130" xmlns="http://www.w3.org/2000/svg">
      <line x1="118" y1="80" x2="40" y2="24" stroke="#8a5518" stroke-width="17" stroke-linecap="round"/>
      <line x1="118" y1="80" x2="40" y2="24" stroke="#cf8b36" stroke-width="13" stroke-linecap="round"/>
      <g transform="rotate(-36 40 24)">
        <rect x="16" y="16" width="28" height="16" rx="4" fill="#e0a24a" stroke="#8a5518" stroke-width="2.5"/>
        <circle cx="21" cy="11" r="3" fill="#b8731f"/><circle cx="31" cy="11" r="3" fill="#b8731f"/>
        <circle cx="21" cy="37" r="3" fill="#b8731f"/><circle cx="31" cy="37" r="3" fill="#b8731f"/>
      </g>
      <ellipse cx="126" cy="88" rx="37" ry="30" fill="#f0a93c" stroke="#a86a1c" stroke-width="3"/>
      <ellipse cx="126" cy="88" rx="29" ry="23" fill="#ffd07a" opacity=".55"/>
      <circle cx="120" cy="84" r="10" fill="#6f4212"/><circle cx="120" cy="84" r="6" fill="#392109"/>
      <g class="strings" stroke="#fff9e8" stroke-width="1.3" opacity=".95">
        <line x1="30" y1="20" x2="116" y2="82"/><line x1="32" y1="23" x2="118" y2="85"/>
        <line x1="34" y1="26" x2="120" y2="88"/><line x1="36" y1="29" x2="122" y2="91"/>
      </g>
      <rect x="112" y="98" width="24" height="5" rx="2" fill="#8a5518" transform="rotate(-36 124 100)"/>
    </svg>
  </div>
  <svg class="paw-layer" viewBox="0 0 180 130" xmlns="http://www.w3.org/2000/svg">
    <g transform="translate(70,50)">${pawSvg('paw-fret')}</g>
    <g transform="translate(120,84)">${pawSvg('paw-strum')}</g>
  </svg>
  <span class="note n1">♪</span><span class="note n2">♫</span>`,
  switch: `<div class="prop-art">
    <svg viewBox="0 0 180 130" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="jpScreen" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="#6ed0ff"/><stop offset="0.5" stop-color="#a58bff"/><stop offset="1" stop-color="#ff8fb1"/>
        </linearGradient>
      </defs>
      <rect x="14" y="40" width="54" height="70" rx="24" fill="#f4f6fa" stroke="#46546b" stroke-width="3"/>
      <rect x="112" y="40" width="54" height="70" rx="24" fill="#f4f6fa" stroke="#46546b" stroke-width="3"/>
      <rect x="54" y="32" width="72" height="56" rx="7" fill="#212a3d" stroke="#46546b" stroke-width="3"/>
      <rect class="screen-glow" x="59" y="37" width="62" height="46" rx="4" fill="url(#jpScreen)"/>
      <circle class="game-dot" cx="80" cy="56" r="5" fill="#fff"/>
      <rect x="96" y="66" width="14" height="6" rx="3" fill="#fff" opacity=".85"/>
      <circle cx="42" cy="64" r="10" fill="#3d4a60"/><circle cx="42" cy="62" r="6" fill="#66778f"/>
      <circle cx="138" cy="84" r="10" fill="#3d4a60"/><circle cx="138" cy="82" r="6" fill="#66778f"/>
      <g fill="#e46f8c"><circle cx="148" cy="52" r="4"/><circle cx="140" cy="60" r="4"/></g>
      <g fill="#5aa9e6"><circle cx="156" cy="60" r="4"/><circle cx="148" cy="68" r="4"/></g>
      <g fill="#5b6a80"><rect x="26" y="80" width="8" height="5" rx="1"/><rect x="26" y="88" width="8" height="5" rx="1"/>
        <rect x="24" y="82" width="5" height="8" rx="1"/><rect x="32" y="82" width="5" height="8" rx="1"/></g>
    </svg>
  </div>
  <svg class="paw-layer" viewBox="0 0 180 130" xmlns="http://www.w3.org/2000/svg">
    <g transform="translate(42,98)">${pawSvg('paw-left')}</g>
    <g transform="translate(138,98)">${pawSvg('paw-right')}</g>
  </svg>
  <span class="spark sp1">✦</span><span class="spark sp2">✦</span>`
};

let dragging = false;
let dragMoved = false;
let lastX = 0;
let lastY = 0;

pet.addEventListener('click', (event) => {
  event.stopPropagation();
  if (dragMoved) {
    dragMoved = false;
    return;
  }
  if (sleeping) {
    ipcRenderer.send('wake');
    return;
  }
  const action = clickActions[actionIndex++ % clickActions.length];
  playAction(action);
});

pet.addEventListener('mousedown', (event) => {
  if (event.button !== 0) return;
  dragging = true;
  dragMoved = false;
  lastX = event.screenX;
  lastY = event.screenY;
  lastLocalPoint = { x: event.clientX, y: event.clientY };
  setIgnoreMouse(false);
  pet.style.cursor = 'grabbing';
  if (hasHat && !sleeping) pet.src = IMG.hatSide;
  try {
    pet.setPointerCapture(event.pointerId);
  } catch (err) {
    // Pointer capture is best-effort; window-level mouseup remains as fallback.
  }
  ipcRenderer.send('drag-start', { x: event.screenX, y: event.screenY });
});

window.addEventListener('mousemove', (event) => {
  lastLocalPoint = { x: event.clientX, y: event.clientY };
  // Do NOT end the drag from button-state heuristics here. When the window is
  // moved programmatically, Chromium can emit synthetic mousemove events with
  // buttons === 0, which used to cancel a drag the user was still holding.
  if (!dragging) {
    refreshIgnoreMouse();
    return;
  }
  if (event.screenX !== lastX || event.screenY !== lastY) {
    dragMoved = true;
    lastX = event.screenX;
    lastY = event.screenY;
  }
});

function endDrag(event) {
  if (!dragging) return;
  dragging = false;
  pet.style.cursor = 'grab';
  if (event && Number.isFinite(event.pointerId)) {
    try {
      if (pet.hasPointerCapture(event.pointerId)) pet.releasePointerCapture(event.pointerId);
    } catch (err) {
      // Ignore capture release failures.
    }
  }
  if (!sleeping) pet.src = hasHat ? IMG.hatFront : IMG.noHatFront;
  ipcRenderer.send('drag-end');
  setTimeout(refreshIgnoreMouse, 0);
}

pet.addEventListener('pointerup', endDrag);
window.addEventListener('mouseup', endDrag);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') {
    endDrag();
    ipcRenderer.send('drag-cancel');
  }
});

pet.addEventListener('dragstart', (event) => event.preventDefault());

pet.addEventListener('contextmenu', (event) => {
  event.preventDefault();
  ipcRenderer.send('show-pet-menu');
});

window.addEventListener('wheel', (event) => {
  event.preventDefault();
  const step = event.deltaY < 0 ? 0.05 : -0.05;
  applyScale(scale + step, true);
}, { passive: false });

ipcRenderer.on('toggle-hat', (event, enabled) => {
  hasHat = enabled;
  if (!sleeping) pet.src = hasHat ? IMG.hatFront : IMG.noHatFront;
});

ipcRenderer.on('init-scale', (event, value) => applyScale(value, false));

ipcRenderer.on('play-action', (event, action) => playAction(action, true));

ipcRenderer.on('random-action', (event, action) => playAction(action, false));

ipcRenderer.on('stop-hobby', () => stopHobby());

// The rest reminder must still shake, even while a long hobby session runs.
function playRestShake() {
  if (sleeping) return;
  if (!hobbyActive) {
    playAction('shake', true);
    return;
  }
  const hobbyClass = hobbyType === 'guitar' ? 'guitarist' : 'gamer';
  pet.classList.remove(hobbyClass);
  void pet.offsetWidth;
  pet.classList.add('shake');
  setTimeout(() => {
    pet.classList.remove('shake');
    if (!sleeping && hobbyActive) pet.classList.add(hobbyClass);
  }, 2100);
}

ipcRenderer.on('rest-reminder', () => {
  playRestShake();
  showBubble('该休息一下了!!!', 6000);
});

ipcRenderer.on('sleep-start', () => {
  sleeping = true;
  stopHobby(false);
  clearTimeout(propTimer);
  prop.className = 'prop';
  pet.classList.remove('idle', 'wave', 'jump', 'walk', 'spin', 'handstand', 'shake', 'guitarist', 'gamer');
  pet.classList.add('sleep');
  pet.style.height = 'auto';
  pet.src = IMG.sleep;
  zzz.classList.add('show');
  positionZzz();
  requestAnimationFrame(positionZzz);
});

ipcRenderer.on('wake', () => {
  sleeping = false;
  pet.classList.remove('sleep', 'guitarist', 'gamer');
  zzz.classList.remove('show');
  applyScale(scale, false);
  pet.src = hasHat ? IMG.hatFront : IMG.noHatFront;
  pet.classList.add('idle');
});

pet.addEventListener('load', () => {
  if (sleeping) positionZzz();
  refreshIgnoreMouse();
});

loadAlphaMap('hatFront', 'hat-front.png', 128, 128);
loadAlphaMap('noHatFront', 'nohat-front.png', 128, 128);
loadAlphaMap('hatSide', 'hat-side.png', 128, 128);
loadAlphaMap('sleep', 'sleep.png', 160, 96);

applyScale(scale, false);
pet.classList.add('idle');
ipcRenderer.send('set-ignore-mouse', true);
