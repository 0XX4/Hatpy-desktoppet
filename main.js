const { app, BrowserWindow, ipcMain, Menu, Tray, nativeImage, screen, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');

const BASE_PET_SIZE = 240;
const MIN_SCALE = 0.25;
const MAX_SCALE = 1.25;

let win = null;
let tray = null;
let dragTimer = null;
let dragState = null;
const hobbyState = { active: false, type: null };

const defaults = {
  autostart: false,
  hat: true,
  restReminder: true,
  restThresholdMin: 45,
  scale: 0.5
};
let settings = { ...defaults };

const sleepState = {
  sleeping: false,
  kind: null,
  startedAt: 0,
  endsAt: 0,
  nextNapAt: 0,
  awakeUntil: 0
};

function clampScale(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return defaults.scale;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, n));
}

function petSize() {
  const scale = clampScale(settings.scale);
  const pet = Math.round(BASE_PET_SIZE * scale);
  return { pet, scale, winW: pet + 40, winH: pet + 60 };
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'pet-settings.json');
}

function loadSettings() {
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    settings = { ...defaults, ...JSON.parse(raw) };
    settings.scale = clampScale(settings.scale);
  } catch (err) {
    settings = { ...defaults };
  }
}

function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsPath()), { recursive: true });
    fs.writeFileSync(settingsPath(), JSON.stringify(settings, null, 2), 'utf8');
  } catch (err) {
    // Settings are optional; ignore write failures.
  }
}

function createWindow() {
  const { winW, winH } = petSize();
  const area = screen.getPrimaryDisplay().workArea;

  win = new BrowserWindow({
    width: winW,
    height: winH,
    x: area.x + area.width - winW - 40,
    y: area.y + area.height - winH - 40,
    transparent: true,
    frame: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });

  win.setAlwaysOnTop(true, 'floating');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.loadFile(path.join(__dirname, 'index.html'));

  win.webContents.on('did-finish-load', () => {
    win.webContents.send('toggle-hat', settings.hat);
    win.webContents.send('init-scale', petSize().scale);
    if (sleepState.sleeping) {
      win.webContents.send('sleep-start', Math.max(0, sleepState.endsAt - Date.now()));
    }
  });

  win.on('closed', () => {
    stopDrag();
    win = null;
  });
}

function petMenuTemplate() {
  return [
    {
      label: '显示 / 隐藏',
      click: () => {
        if (!win) return;
        if (win.isVisible()) {
          win.hide();
        } else {
          win.show();
          win.setAlwaysOnTop(true, 'floating');
        }
      }
    },
    {
      label: settings.hat ? '摘下水母帽' : '戴回水母帽',
      click: () => {
        settings.hat = !settings.hat;
        saveSettings();
        if (win) win.webContents.send('toggle-hat', settings.hat);
        refreshMenus();
      }
    },
    {
      label: settings.restReminder ? '关闭休息提醒' : '开启休息提醒',
      click: () => {
        settings.restReminder = !settings.restReminder;
        saveSettings();
        refreshMenus();
      }
    },
    { type: 'separator' },
    {
      label: '开机自启动',
      type: 'checkbox',
      checked: settings.autostart,
      click: (item) => setAutostart(item.checked)
    },
    {
      label: sleepState.sleeping ? '唤醒小狗' : '让小狗午睡',
      click: () => {
        if (sleepState.sleeping) {
          wakeUp('manual');
        } else {
          startSleep('nap', 15 * 60 * 1000);
        }
      }
    },
    {
      label: '换个动作',
      click: () => {
        if (win && !sleepState.sleeping) win.webContents.send('play-action', 'wave');
      }
    },
    {
      label: '让它弹吉他（30分钟～2小时）',
      click: () => {
        if (win && !sleepState.sleeping) win.webContents.send('play-action', 'guitar');
      }
    },
    {
      label: '让它打游戏（30分钟～2小时）',
      click: () => {
        if (win && !sleepState.sleeping) win.webContents.send('play-action', 'switch');
      }
    },
    {
      label: '结束弹吉他 / 打游戏',
      enabled: hobbyState.active,
      click: () => {
        if (win) win.webContents.send('stop-hobby');
      }
    },
    { type: 'separator' },
    {
      label: '退出',
      click: () => app.quit()
    }
  ];
}

function refreshMenus() {
  if (tray) tray.setContextMenu(Menu.buildFromTemplate(petMenuTemplate()));
}

function setAutostart(enabled) {
  settings.autostart = enabled;
  app.setLoginItemSettings({
    openAtLogin: enabled,
    path: app.isPackaged ? undefined : process.execPath,
    args: app.isPackaged ? [] : [path.join(__dirname, 'main.js')]
  });
  saveSettings();
  refreshMenus();
}

function createTray() {
  let icon = nativeImage.createFromPath(path.join(__dirname, 'build', 'icon.ico'));
  if (icon.isEmpty()) icon = nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.setToolTip('水母狗桌宠');
  refreshMenus();
}

function virtualScreenBounds() {
  return screen.getAllDisplays().reduce((acc, display) => {
    const b = display.bounds;
    return {
      minX: Math.min(acc.minX, b.x),
      minY: Math.min(acc.minY, b.y),
      maxX: Math.max(acc.maxX, b.x + b.width),
      maxY: Math.max(acc.maxY, b.y + b.height)
    };
  }, { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
}

function stopDrag() {
  if (dragTimer) {
    clearInterval(dragTimer);
    dragTimer = null;
  }
  dragState = null;
}

ipcMain.on('drag-start', (event, start) => {
  if (!win) return;
  stopDrag();
  // Windows can snap/maximize a window the moment a drag begins near an edge.
  // Keep the pet in its normal floating state so it can never get "stuck".
  try {
    if (win.isMaximized()) win.unmaximize();
    win.setAlwaysOnTop(true, 'floating');
  } catch (err) {
    // Ignore state-reset failures.
  }
  // Use the main process's own global cursor reading as the single source of
  // truth. Mixing renderer screenX/screenY with getCursorScreenPoint() breaks
  // on scaled / multi-monitor setups and makes the pet appear to freeze.
  const origin = screen.getCursorScreenPoint();
  const [wx, wy] = win.getPosition();
  dragState = { cursorX: origin.x, cursorY: origin.y, winX: wx, winY: wy };
  dragTimer = setInterval(() => {
    if (!win || !dragState) {
      stopDrag();
      return;
    }
    const cursor = screen.getCursorScreenPoint();
    const [w, h] = win.getSize();
    const bounds = virtualScreenBounds();
    // No clamping against a computed "bounds": on some Windows setups this
    // creates an invisible wall half-way across the screen. Let the pet follow
    // the cursor freely; the drag ends on mouse-up (renderer) or Esc.
    const nx = dragState.winX + cursor.x - dragState.cursorX;
    const ny = dragState.winY + cursor.y - dragState.cursorY;
    win.setPosition(Math.round(nx), Math.round(ny));
  }, 16);
});

ipcMain.on('drag-end', () => stopDrag());
ipcMain.on('drag-cancel', () => stopDrag());

ipcMain.on('set-ignore-mouse', (event, ignore) => {
  if (!win) return;
  win.setIgnoreMouseEvents(Boolean(ignore), { forward: true });
});

ipcMain.on('show-pet-menu', () => {
  if (!win) return;
  Menu.buildFromTemplate(petMenuTemplate()).popup({ window: win });
});

ipcMain.on('play-action', (event, action) => {
  if (win && !sleepState.sleeping) win.webContents.send('play-action', action);
});

ipcMain.on('hobby-state', (event, state) => {
  hobbyState.active = Boolean(state && state.active);
  hobbyState.type = state && state.type ? state.type : null;
  refreshMenus();
});

ipcMain.on('set-scale', (event, value) => {
  settings.scale = clampScale(value);
  saveSettings();
  if (!win) return;
  const { winW, winH } = petSize();
  win.setSize(winW, winH);
  const [x, y] = win.getPosition();
  const area = screen.getDisplayNearestPoint({ x, y }).workArea;
  const nx = Math.max(area.x, Math.min(x, area.x + area.width - winW));
  const ny = Math.max(area.y, Math.min(y, area.y + area.height - winH));
  win.setPosition(Math.round(nx), Math.round(ny));
});

ipcMain.on('wake', () => wakeUp('manual'));

// Continuous active time -> rest reminder at 45 minutes.
let continuousActiveMinutes = 0;
function startRestMonitor() {
  setInterval(() => {
    if (!settings.restReminder || !win || sleepState.sleeping) return;
    const idleSeconds = powerMonitor.getSystemIdleTime();
    if (idleSeconds < 60) {
      continuousActiveMinutes += 1;
    } else {
      continuousActiveMinutes = 0;
    }
    if (continuousActiveMinutes >= settings.restThresholdMin) {
      continuousActiveMinutes = 0;
      win.show();
      win.webContents.send('rest-reminder');
    }
  }, 60 * 1000);
}

function scheduleRandomAction() {
  const delay = (2 + Math.random() * 3) * 60 * 1000;
  setTimeout(() => {
    if (win && !sleepState.sleeping) {
      const pool = ['jump', 'walk', 'wave', 'spin', 'handstand', 'guitar', 'switch'];
      win.webContents.send('random-action', pool[Math.floor(Math.random() * pool.length)]);
    }
    scheduleRandomAction();
  }, delay);
}

function isNightTime(now = new Date()) {
  const hour = now.getHours() + now.getMinutes() / 60;
  return hour >= 23 || hour < 7.5;
}

function msUntilMorning(now = new Date()) {
  const end = new Date(now);
  if (now.getHours() >= 23) end.setDate(end.getDate() + 1);
  end.setHours(7, 30, 0, 0);
  return Math.max(60 * 1000, end.getTime() - now.getTime());
}

function nextNapDelay() {
  return (2 + Math.random() * 2) * 60 * 60 * 1000;
}

function startSleep(kind, durationMs) {
  if (!win || sleepState.sleeping) return;
  sleepState.sleeping = true;
  sleepState.kind = kind;
  sleepState.startedAt = Date.now();
  sleepState.endsAt = Date.now() + durationMs;
  win.webContents.send('sleep-start', durationMs);
  if (tray) tray.setToolTip('水母狗桌宠（睡眠中）');
  refreshMenus();
}

function wakeUp(reason) {
  if (!sleepState.sleeping) return;
  const now = Date.now();
  sleepState.sleeping = false;
  sleepState.kind = null;
  sleepState.endsAt = 0;
  if (reason === 'manual') {
    sleepState.awakeUntil = now + 2 * 60 * 1000;
    sleepState.nextNapAt = sleepState.awakeUntil;
  } else {
    sleepState.awakeUntil = 0;
    sleepState.nextNapAt = now + nextNapDelay();
  }
  if (win) win.webContents.send('wake');
  if (tray) tray.setToolTip('水母狗桌宠');
  refreshMenus();
}

function startSleepMonitor() {
  setInterval(() => {
    const now = new Date();
    const stamp = now.getTime();
    if (isNightTime(now)) {
      if (sleepState.sleeping && sleepState.kind !== 'night') {
        wakeUp('night-transition');
        return;
      }
      if (!sleepState.sleeping && stamp >= sleepState.awakeUntil) {
        startSleep('night', msUntilMorning(now));
      }
      return;
    }
    if (sleepState.sleeping && sleepState.kind === 'night') {
      wakeUp('night-end');
      return;
    }
    if (sleepState.sleeping && sleepState.kind === 'nap' && stamp >= sleepState.endsAt) {
      wakeUp('nap-end');
      return;
    }
    if (!sleepState.sleeping && stamp >= sleepState.awakeUntil && stamp >= sleepState.nextNapAt) {
      startSleep('nap', (10 + Math.random() * 15) * 60 * 1000);
    }
  }, 30 * 1000);
}

app.whenReady().then(() => {
  loadSettings();
  createWindow();
  createTray();
  setAutostart(settings.autostart);
  sleepState.nextNapAt = Date.now() + nextNapDelay();
  if (isNightTime()) startSleep('night', msUntilMorning());
  startRestMonitor();
  scheduleRandomAction();
  startSleepMonitor();
});

app.on('window-all-closed', (event) => {
  event.preventDefault();
});

app.on('before-quit', () => {
  stopDrag();
  saveSettings();
});
