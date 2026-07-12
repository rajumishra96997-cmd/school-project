/* ========== Study Manager App (app.js) ========== */

/* ---- Utility helpers ---- */
const Utils = {
  today() { return new Date().toISOString().split('T')[0]; },
  now() { return new Date().toISOString(); },
  fmtDuration(ms) {
    const s = Math.floor(ms / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return `${h}h ${m}m`;
  },
  fmtTimer(ms) {
    const s = Math.max(0, Math.floor(ms / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${String(h).padStart(2,'0')}:${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
    return `${String(m).padStart(2,'0')}:${String(sec).padStart(2,'0')}`;
  },
  fmtDate(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  },
  fmtTime(iso) {
    if (!iso) return '';
    return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
  },
  daysBetween(a, b) {
    return Math.floor((new Date(b) - new Date(a)) / 86400000);
  },
  downloadFile(name, content, type = 'application/json') {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  },
  escHtml(str) {
    const d = document.createElement('div');
    d.textContent = str || '';
    return d.innerHTML;
  }
};

/* ========== MAIN APP CONTROLLER ========== */
const App = {
  currentScreen: 'dashboard',
  _deferredPrompt: null,
  _wakeLock: null,
  _screenHistory: [],

  async init() {
    await DB.open();
    // Apply theme before rendering
    const dark = await DB.getSetting('darkMode', false);
    if (dark) document.documentElement.setAttribute('data-theme', 'dark');
    await Settings.load();

    // Handle hash-based deep links
    const hash = window.location.hash.replace('#', '');
    const validScreens = ['dashboard','sessions','pomodoro','subjects','backlogs','analytics','backup','settings'];
    this.navigate(validScreens.includes(hash) ? hash : 'dashboard');

    // PWA install prompt
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this._deferredPrompt = e;
      const dismissed = localStorage.getItem('pwa-install-dismissed');
      if (!dismissed || Date.now() - parseInt(dismissed) > 86400000 * 7) {
        document.getElementById('install-banner').classList.remove('hidden');
      }
    });

    // Android back button handling
    window.addEventListener('popstate', () => this._handleBack());
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this._handleBack();
    });

    // Prevent pull-to-refresh on Android
    document.body.addEventListener('touchmove', (e) => {
      if (e.touches.length > 1) e.preventDefault();
    }, { passive: false });

    // Close more menu on outside click
    document.addEventListener('click', (e) => {
      const moreMenu = document.getElementById('more-menu');
      if (!moreMenu.classList.contains('hidden') && !e.target.closest('#more-menu') && !e.target.closest('[data-screen="more"]')) {
        moreMenu.classList.add('hidden');
      }
    });

    // Handle shared files (PWA share target)
    if (window.location.search.includes('share')) {
      this.navigate('backup');
    }

    // Update status bar color for Android
    this._updateStatusBarColor();
  },

  navigate(screen) {
    document.getElementById('more-menu').classList.add('hidden');
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    const el = document.getElementById(`screen-${screen}`);
    if (el) el.classList.add('active');

    document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
    const navBtn = document.querySelector(`.nav-btn[data-screen="${screen}"]`);
    if (navBtn) navBtn.classList.add('active');

    const titles = {
      dashboard: 'Dashboard', sessions: 'Study Sessions', pomodoro: 'Pomodoro Timer',
      subjects: 'Subjects & Chapters', backlogs: 'Backlog Manager',
      analytics: 'Analytics & Reports', backup: 'Import / Export & Backup', settings: 'Settings'
    };
    document.getElementById('screen-title').textContent = titles[screen] || 'Study Manager';
    this._screenHistory.push(this.currentScreen);
    this.currentScreen = screen;
    window.location.hash = screen;

    // Haptic feedback on Android
    this._haptic();

    // Refresh screen data
    if (screen === 'dashboard') Dashboard.refresh();
    else if (screen === 'sessions') Sessions.refresh();
    else if (screen === 'pomodoro') Pomodoro.refresh();
    else if (screen === 'subjects') Subjects.render();
    else if (screen === 'backlogs') Backlogs.render();
    else if (screen === 'analytics') Analytics.refresh();
    else if (screen === 'settings') Settings.load();
  },

  _handleBack() {
    // Close modal first
    const modal = document.getElementById('modal-overlay');
    if (!modal.classList.contains('hidden')) { this.hideModal(); return; }
    // Close more menu
    const moreMenu = document.getElementById('more-menu');
    if (!moreMenu.classList.contains('hidden')) { moreMenu.classList.add('hidden'); return; }
    // Navigate back
    if (this._screenHistory.length > 0 && this.currentScreen !== 'dashboard') {
      const prev = this._screenHistory.pop();
      this.currentScreen = '';
      this.navigate(prev);
    }
  },

  // Haptic feedback (Android vibration)
  _haptic(pattern) {
    if (navigator.vibrate) {
      navigator.vibrate(pattern || 10);
    }
  },

  // Wake Lock - keep screen on during study/pomodoro
  async requestWakeLock() {
    try {
      if ('wakeLock' in navigator) {
        this._wakeLock = await navigator.wakeLock.request('screen');
        this._wakeLock.addEventListener('release', () => { this._wakeLock = null; });
      }
    } catch (e) { /* Wake lock not available */ }
  },

  releaseWakeLock() {
    if (this._wakeLock) {
      this._wakeLock.release();
      this._wakeLock = null;
    }
  },

  // Re-acquire wake lock when page becomes visible again
  _setupWakeLockReacquire() {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && (Sessions._running || Pomodoro._running)) {
        this.requestWakeLock();
      }
    });
  },

  // PWA install
  async installPWA() {
    if (!this._deferredPrompt) return;
    this._deferredPrompt.prompt();
    const { outcome } = await this._deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      this.toast('App installed! Check your home screen.');
    }
    this._deferredPrompt = null;
    document.getElementById('install-banner').classList.add('hidden');
  },

  dismissInstall() {
    document.getElementById('install-banner').classList.add('hidden');
    localStorage.setItem('pwa-install-dismissed', Date.now().toString());
  },

  _updateStatusBarColor() {
    const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
    const color = isDark ? '#0f1117' : '#6366f1';
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', color);
  },

  toggleMoreMenu() {
    document.getElementById('more-menu').classList.toggle('hidden');
  },

  showModal(title, bodyHtml) {
    document.getElementById('modal-title').textContent = title;
    document.getElementById('modal-body').innerHTML = bodyHtml;
    document.getElementById('modal-overlay').classList.remove('hidden');
  },

  hideModal() {
    document.getElementById('modal-overlay').classList.add('hidden');
  },

  closeModal(e) {
    if (e.target === document.getElementById('modal-overlay')) this.hideModal();
  },

  toast(msg, duration = 2500) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.remove('hidden');
    setTimeout(() => t.classList.add('hidden'), duration);
  }
};

/* ========== DASHBOARD ========== */
const Dashboard = {
  async refresh() {
    const [sessions, chapters, backlogs, pomodoros, subjects] = await Promise.all([
      DB.getAll(DB.STORES.sessions), DB.getAll(DB.STORES.chapters),
      DB.getAll(DB.STORES.backlogs), DB.getAll(DB.STORES.pomodoro),
      DB.getAll(DB.STORES.subjects)
    ]);
    const today = Utils.today();
    const dailyGoal = await DB.getSetting('dailyGoal', 4);

    // Today's study time
    const todayMs = sessions.filter(s => s.date === today).reduce((sum, s) => sum + (s.duration || 0), 0);
    document.getElementById('dash-study-time').textContent = Utils.fmtDuration(todayMs);

    // Goal progress
    const goalMs = dailyGoal * 3600000;
    const pct = goalMs > 0 ? Math.min(100, Math.round((todayMs / goalMs) * 100)) : 0;
    document.getElementById('dash-goal-progress').textContent = pct + '%';

    // Active pomodoro
    const activePomo = pomodoros.find(p => p.date === today && p.active);
    document.getElementById('dash-pomodoro').textContent = activePomo ? 'Running' : 'No session';

    // Pending backlogs
    const pending = backlogs.filter(b => b.status === 'pending' || b.status === 'in-progress').length;
    document.getElementById('dash-backlogs').textContent = pending;

    // Chapters completed
    const done = chapters.filter(c => c.completed).length;
    document.getElementById('dash-chapters').textContent = `${done}/${chapters.length}`;

    // Study streak
    const streak = this._calcStreak(sessions);
    document.getElementById('dash-streak').textContent = `${streak} day${streak !== 1 ? 's' : ''}`;

    // Recent activity
    const recent = [...sessions].sort((a, b) => new Date(b.startTime) - new Date(a.startTime)).slice(0, 5);
    const actEl = document.getElementById('dash-recent-activity');
    if (recent.length === 0) {
      actEl.innerHTML = '<p class="empty-state">No recent activity yet. Start studying!</p>';
    } else {
      actEl.innerHTML = recent.map(s => {
        const subj = subjects.find(sb => sb.id === s.subjectId);
        return `<div class="activity-item">
          <span class="activity-icon">📚</span>
          <div class="activity-text">
            <strong>${Utils.escHtml(subj ? subj.name : 'Unknown')}</strong>
            ${s.chapterName ? ' — ' + Utils.escHtml(s.chapterName) : ''}
          </div>
          <span class="activity-time">${Utils.fmtDuration(s.duration)}</span>
        </div>`;
      }).join('');
    }
  },

  _calcStreak(sessions) {
    if (sessions.length === 0) return 0;
    const dates = [...new Set(sessions.map(s => s.date))].sort().reverse();
    let streak = 0;
    let checkDate = new Date();
    checkDate.setHours(0, 0, 0, 0);
    for (const d of dates) {
      const dd = new Date(d);
      dd.setHours(0, 0, 0, 0);
      const diff = Math.round((checkDate - dd) / 86400000);
      if (diff === 0 || diff === 1) {
        streak++;
        checkDate = dd;
      } else break;
    }
    return streak;
  }
};

/* ========== STUDY SESSIONS ========== */
const Sessions = {
  _timer: null, _startTime: null, _elapsed: 0, _paused: false, _running: false,

  async refresh() {
    await this._populateSelects();
    this.renderHistory();
  },

  async _populateSelects() {
    const subjects = await DB.getAll(DB.STORES.subjects);
    const subjSel = document.getElementById('session-subject');
    const histFilter = document.getElementById('session-history-filter');
    const opts = subjects.map(s => `<option value="${s.id}">${Utils.escHtml(s.name)}</option>`).join('');
    subjSel.innerHTML = '<option value="">Select Subject</option>' + opts;
    histFilter.innerHTML = '<option value="all">All Subjects</option>' + opts;
  },

  async onSubjectChange() {
    const subjectId = document.getElementById('session-subject').value;
    const chapSel = document.getElementById('session-chapter');
    if (!subjectId) { chapSel.innerHTML = '<option value="">Select Chapter</option>'; return; }
    const chapters = (await DB.getAll(DB.STORES.chapters)).filter(c => c.subjectId === subjectId && !c.completed);
    chapSel.innerHTML = '<option value="">Select Chapter</option>' +
      chapters.map(c => `<option value="${c.id}">${Utils.escHtml(c.name)}</option>`).join('');
  },

  toggleTimer() {
    if (!this._running) this._startTimer();
    else this._resumeTimer();
  },

  _startTimer() {
    this._running = true; this._paused = false; this._elapsed = 0;
    this._startTime = Date.now();
    document.getElementById('session-start-btn').textContent = 'Resume';
    document.getElementById('session-start-btn').disabled = true;
    document.getElementById('session-pause-btn').disabled = false;
    document.getElementById('session-stop-btn').disabled = false;
    App.requestWakeLock(); // Keep screen on during study
    App._setupWakeLockReacquire();
    this._tick();
  },

  _resumeTimer() {
    this._paused = false;
    this._startTime = Date.now() - this._elapsed;
    document.getElementById('session-start-btn').disabled = true;
    document.getElementById('session-pause-btn').disabled = false;
    this._tick();
  },

  pauseTimer() {
    this._paused = true;
    this._elapsed = Date.now() - this._startTime;
    clearInterval(this._timer);
    document.getElementById('session-start-btn').disabled = false;
    document.getElementById('session-start-btn').textContent = 'Resume';
    document.getElementById('session-pause-btn').disabled = true;
  },

  async stopTimer() {
    clearInterval(this._timer);
    const duration = Date.now() - this._startTime;
    if (duration < 1000) { this._resetTimer(); return; }

    const subjectId = document.getElementById('session-subject').value;
    const chapterId = document.getElementById('session-chapter').value;
    const notes = document.getElementById('session-notes').value;
    const subjects = await DB.getAll(DB.STORES.subjects);
    const chapters = await DB.getAll(DB.STORES.chapters);
    const subj = subjects.find(s => s.id === subjectId);
    const chap = chapters.find(c => c.id === chapterId);

    const session = {
      id: DB.uid(), date: Utils.today(),
      startTime: new Date(this._startTime).toISOString(),
      duration, subjectId, subjectName: subj ? subj.name : '',
      chapterId, chapterName: chap ? chap.name : '',
      notes
    };
    await DB.add(DB.STORES.sessions, session);
    App.toast(`Session saved: ${Utils.fmtDuration(duration)}`);
    App.releaseWakeLock(); // Release screen lock
    App._haptic(50); // Haptic feedback on session complete
    document.getElementById('session-notes').value = '';
    this._resetTimer();
    this.renderHistory();
  },

  _resetTimer() {
    this._running = false; this._paused = false; this._elapsed = 0;
    clearInterval(this._timer);
    document.getElementById('session-timer').textContent = '00:00:00';
    document.getElementById('session-start-btn').textContent = 'Start';
    document.getElementById('session-start-btn').disabled = false;
    document.getElementById('session-pause-btn').disabled = true;
    document.getElementById('session-stop-btn').disabled = true;
  },

  _tick() {
    this._timer = setInterval(() => {
      this._elapsed = Date.now() - this._startTime;
      document.getElementById('session-timer').textContent = Utils.fmtTimer(this._elapsed);
    }, 1000);
  },

  async renderHistory() {
    const filter = document.getElementById('session-history-filter').value;
    let sessions = await DB.getAll(DB.STORES.sessions);
    if (filter !== 'all') sessions = sessions.filter(s => s.subjectId === filter);
    sessions.sort((a, b) => new Date(b.startTime) - new Date(a.startTime));

    const total = sessions.reduce((sum, s) => sum + (s.duration || 0), 0);
    document.getElementById('session-total-time').textContent = `Total: ${Utils.fmtDuration(total)}`;

    const el = document.getElementById('session-history-list');
    if (sessions.length === 0) { el.innerHTML = '<p class="empty-state">No study sessions yet.</p>'; return; }
    el.innerHTML = sessions.slice(0, 30).map(s => `
      <div class="list-item">
        <div class="item-content">
          <div class="item-title">${Utils.escHtml(s.subjectName || 'No Subject')}</div>
          <div class="item-sub">${s.chapterName ? Utils.escHtml(s.chapterName) + ' · ' : ''}${Utils.fmtDate(s.startTime)} · ${Utils.fmtDuration(s.duration)}</div>
          ${s.notes ? `<div class="item-sub" style="margin-top:4px;font-style:italic">${Utils.escHtml(s.notes)}</div>` : ''}
        </div>
        <div class="item-actions">
          <button class="icon-btn" onclick="Sessions.deleteSession('${s.id}')" title="Delete">🗑️</button>
        </div>
      </div>`).join('');

    // Subject stats
    const subjects = await DB.getAll(DB.STORES.subjects);
    const allSessions = await DB.getAll(DB.STORES.sessions);
    const statsEl = document.getElementById('session-subject-bars');
    if (subjects.length === 0 || allSessions.length === 0) { statsEl.innerHTML = ''; return; }
    const subjectTimes = {};
    allSessions.forEach(s => { subjectTimes[s.subjectId] = (subjectTimes[s.subjectId] || 0) + (s.duration || 0); });
    const maxTime = Math.max(...Object.values(subjectTimes), 1);
    statsEl.innerHTML = subjects.map(s => {
      const t = subjectTimes[s.id] || 0;
      const pct = (t / maxTime) * 100;
      return `<div class="bar-row">
        <span class="bar-label">${Utils.escHtml(s.name)}</span>
        <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
        <span class="bar-value">${Utils.fmtDuration(t)}</span>
      </div>`;
    }).join('');
  },

  async deleteSession(id) {
    if (!confirm('Delete this session?')) return;
    await DB.remove(DB.STORES.sessions, id);
    App.toast('Session deleted');
    this.renderHistory();
  }
};

/* ========== POMODORO TIMER ========== */
const Pomodoro = {
  _timer: null, _running: false, _timeLeft: 0, _totalTime: 0, _session: 0,
  _phase: 'focus', // focus | break | longBreak
  _sessionsBeforeLong: 4,

  async refresh() {
    const focus = await DB.getSetting('pomoFocus', 25);
    const brk = await DB.getSetting('pomoBreak', 5);
    const longBrk = await DB.getSetting('pomoLong', 15);
    document.getElementById('pomo-focus-time').value = focus;
    document.getElementById('pomo-break-time').value = brk;
    document.getElementById('pomo-long-break').value = longBrk;
    if (!this._running) {
      this._timeLeft = focus * 60 * 1000;
      this._totalTime = this._timeLeft;
      this._updateDisplay();
    }
    this.renderHistory();
  },

  toggle() {
    if (this._running) this._pause();
    else this._start();
  },

  _start() {
    if (this._timeLeft <= 0) {
      const focus = parseInt(document.getElementById('pomo-focus-time').value) || 25;
      this._timeLeft = focus * 60 * 1000;
      this._totalTime = this._timeLeft;
      this._phase = 'focus';
      this._session = 1;
    }
    this._running = true;
    const startMs = Date.now();
    const startLeft = this._timeLeft;
    document.getElementById('pomo-start-btn').textContent = 'Pause';
    App.requestWakeLock(); // Keep screen on during pomodoro
    App._setupWakeLockReacquire();
    this._timer = setInterval(() => {
      this._timeLeft = startLeft - (Date.now() - startMs);
      if (this._timeLeft <= 0) { this._phaseComplete(); return; }
      this._updateDisplay();
    }, 200);
    this._updateDisplay();
  },

  _pause() {
    this._running = false;
    clearInterval(this._timer);
    document.getElementById('pomo-start-btn').textContent = 'Resume';
  },

  reset() {
    this._running = false;
    clearInterval(this._timer);
    const focus = parseInt(document.getElementById('pomo-focus-time').value) || 25;
    this._timeLeft = focus * 60 * 1000;
    this._totalTime = this._timeLeft;
    this._phase = 'focus'; this._session = 0;
    document.getElementById('pomo-start-btn').textContent = 'Start';
    document.getElementById('pomodoro-phase-label').textContent = 'Focus';
    document.getElementById('pomodoro-circle').classList.remove('break-mode');
    this._updateDisplay();
  },

  skip() {
    clearInterval(this._timer);
    this._running = false;
    this._phaseComplete();
  },

  async _phaseComplete() {
    clearInterval(this._timer);
    this._running = false;
    const soundEnabled = document.getElementById('pomo-sound').checked;
    if (soundEnabled) this._beep();

    if (this._phase === 'focus') {
      this._session++;
      await DB.add(DB.STORES.pomodoro, {
        id: DB.uid(), date: Utils.today(),
        duration: parseInt(document.getElementById('pomo-focus-time').value) || 25,
        type: 'focus', completedAt: Utils.now()
      });
      // Determine next break
      if (this._session % this._sessionsBeforeLong === 0) {
        this._phase = 'longBreak';
        this._timeLeft = (parseInt(document.getElementById('pomo-long-break').value) || 15) * 60 * 1000;
      } else {
        this._phase = 'break';
        this._timeLeft = (parseInt(document.getElementById('pomo-break-time').value) || 5) * 60 * 1000;
      }
    } else {
      this._phase = 'focus';
      this._timeLeft = (parseInt(document.getElementById('pomo-focus-time').value) || 25) * 60 * 1000;
    }
    this._totalTime = this._timeLeft;
    this._updateDisplay();
    this.renderHistory();
    App.toast(this._phase === 'focus' ? 'Break over! Time to focus.' : 'Focus session complete! Take a break.');

    const autoNext = document.getElementById('pomo-auto-next').checked;
    if (autoNext) this._start();
    else document.getElementById('pomo-start-btn').textContent = 'Start';
  },

  _updateDisplay() {
    document.getElementById('pomodoro-time').textContent = Utils.fmtTimer(this._timeLeft);
    document.getElementById('pomodoro-session-count').textContent = `Session ${this._session + (this._phase === 'focus' ? 1 : 0)}`;
    const circle = document.getElementById('pomodoro-circle');
    if (this._phase === 'focus') {
      document.getElementById('pomodoro-phase-label').textContent = 'Focus';
      circle.classList.remove('break-mode');
    } else {
      document.getElementById('pomodoro-phase-label').textContent = this._phase === 'longBreak' ? 'Long Break' : 'Break';
      circle.classList.add('break-mode');
    }
  },

  _beep() {
    // Vibrate on Android
    if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 200]);
    // Audio beep
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain); gain.connect(ctx.destination);
      osc.frequency.value = 800; gain.gain.value = 0.3;
      osc.start(); osc.stop(ctx.currentTime + 0.3);
    } catch (e) {}
    // Android notification
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification('Study Manager', {
        body: this._phase === 'focus' ? 'Focus session complete! Take a break.' : 'Break over! Time to focus.',
        icon: 'icons/icon-192.png',
        vibrate: [200, 100, 200],
        tag: 'pomodoro-complete'
      });
    }
  },

  updateSettings() {
    const f = parseInt(document.getElementById('pomo-focus-time').value) || 25;
    const b = parseInt(document.getElementById('pomo-break-time').value) || 5;
    const l = parseInt(document.getElementById('pomo-long-break').value) || 15;
    DB.setSetting('pomoFocus', f);
    DB.setSetting('pomoBreak', b);
    DB.setSetting('pomoLong', l);
    if (!this._running) { this.reset(); }
  },

  async renderHistory() {
    const pomos = (await DB.getAll(DB.STORES.pomodoro)).sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
    const el = document.getElementById('pomodoro-history-list');
    if (pomos.length === 0) { el.innerHTML = '<p class="empty-state">No pomodoro sessions yet.</p>'; return; }
    el.innerHTML = pomos.slice(0, 20).map(p => `
      <div class="list-item">
        <span style="font-size:1.2rem">${p.type === 'focus' ? '🍅' : '☕'}</span>
        <div class="item-content">
          <div class="item-title">${p.type === 'focus' ? 'Focus Session' : 'Break'} — ${p.duration} min</div>
          <div class="item-sub">${Utils.fmtDate(p.completedAt)} · ${Utils.fmtTime(p.completedAt)}</div>
        </div>
      </div>`).join('');
  }
};

/* ========== SUBJECTS & CHAPTERS ========== */
const Subjects = {
  async render() {
    const subjects = await DB.getAll(DB.STORES.subjects);
    const chapters = await DB.getAll(DB.STORES.chapters);
    const el = document.getElementById('subjects-list');
    const search = (document.getElementById('subjects-search').value || '').toLowerCase();

    if (subjects.length === 0) {
      el.innerHTML = '<p class="empty-state">No subjects yet. Add your first subject!</p>';
      return;
    }

    el.innerHTML = subjects.map(s => {
      const chs = chapters.filter(c => c.subjectId === s.id);
      const filtered = search ? chs.filter(c => c.name.toLowerCase().includes(search)) : chs;
      const done = chs.filter(c => c.completed).length;
      const pct = chs.length > 0 ? Math.round((done / chs.length) * 100) : 0;

      return `<div class="subject-card">
        <div class="subject-header" onclick="this.parentElement.querySelector('.subject-chapters').classList.toggle('collapsed')">
          <h4>${Utils.escHtml(s.name)} <span style="font-weight:400;font-size:0.78rem;color:var(--text-secondary)">(${done}/${chs.length} — ${pct}%)</span></h4>
          <div style="display:flex;gap:4px">
            <button class="icon-btn" onclick="event.stopPropagation();Subjects.editSubject('${s.id}')" title="Edit">✏️</button>
            <button class="icon-btn" onclick="event.stopPropagation();Subjects.deleteSubject('${s.id}')" title="Delete">🗑️</button>
          </div>
        </div>
        <div class="subject-progress"><div class="subject-progress-bar" style="width:${pct}%"></div></div>
        <div class="subject-chapters">
          ${filtered.length === 0 ? '<p class="empty-state" style="padding:8px">No chapters</p>' :
            filtered.map(c => `
              <div class="chapter-item ${c.completed ? 'completed' : ''}">
                <input type="checkbox" ${c.completed ? 'checked' : ''} onchange="Subjects.toggleChapter('${c.id}')" />
                <span class="chapter-name">${Utils.escHtml(c.name)}</span>
                <div class="chapter-actions">
                  <button class="icon-btn" onclick="Subjects.editChapter('${c.id}')" title="Edit">✏️</button>
                  <button class="icon-btn" onclick="Subjects.deleteChapter('${c.id}')" title="Delete">🗑️</button>
                </div>
              </div>`).join('')}
        </div>
      </div>`;
    }).join('');
  },

  filterChapters() { this.render(); },

  showAddSubject() {
    App.showModal('Add Subject', `
      <div class="form-group">
        <label>Subject Name</label>
        <input type="text" id="modal-subject-name" placeholder="e.g., Mathematics" />
      </div>
      <button class="btn btn-primary" onclick="Subjects.addSubject()">Add Subject</button>
    `);
  },

  async addSubject() {
    const name = document.getElementById('modal-subject-name').value.trim();
    if (!name) { App.toast('Please enter a subject name'); return; }
    await DB.add(DB.STORES.subjects, { id: DB.uid(), name });
    App.hideModal(); App.toast('Subject added');
    this.render();
  },

  async editSubject(id) {
    const s = await DB.get(DB.STORES.subjects, id);
    if (!s) return;
    App.showModal('Edit Subject', `
      <div class="form-group">
        <label>Subject Name</label>
        <input type="text" id="modal-subject-name" value="${Utils.escHtml(s.name)}" />
      </div>
      <button class="btn btn-primary" onclick="Subjects.saveSubject('${id}')">Save</button>
    `);
  },

  async saveSubject(id) {
    const name = document.getElementById('modal-subject-name').value.trim();
    if (!name) return;
    await DB.put(DB.STORES.subjects, { id, name });
    App.hideModal(); App.toast('Subject updated');
    this.render();
  },

  async deleteSubject(id) {
    if (!confirm('Delete this subject and all its chapters?')) return;
    await DB.remove(DB.STORES.subjects, id);
    const chs = (await DB.getAll(DB.STORES.chapters)).filter(c => c.subjectId === id);
    for (const c of chs) await DB.remove(DB.STORES.chapters, c.id);
    App.toast('Subject deleted');
    this.render();
  },

  showAddChapter() {
    DB.getAll(DB.STORES.subjects).then(subjects => {
      if (subjects.length === 0) { App.toast('Add a subject first'); return; }
      App.showModal('Add Chapter', `
        <div class="form-group">
          <label>Subject</label>
          <select id="modal-chapter-subject">
            ${subjects.map(s => `<option value="${s.id}">${Utils.escHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Chapter Name</label>
          <input type="text" id="modal-chapter-name" placeholder="e.g., Chapter 1: Introduction" />
        </div>
        <button class="btn btn-primary" onclick="Subjects.addChapter()">Add Chapter</button>
      `);
    });
  },

  async addChapter() {
    const subjectId = document.getElementById('modal-chapter-subject').value;
    const name = document.getElementById('modal-chapter-name').value.trim();
    if (!name) { App.toast('Please enter a chapter name'); return; }
    await DB.add(DB.STORES.chapters, { id: DB.uid(), subjectId, name, completed: false });
    App.hideModal(); App.toast('Chapter added');
    this.render();
  },

  async editChapter(id) {
    const c = await DB.get(DB.STORES.chapters, id);
    if (!c) return;
    const subjects = await DB.getAll(DB.STORES.subjects);
    App.showModal('Edit Chapter', `
      <div class="form-group">
        <label>Subject</label>
        <select id="modal-chapter-subject">
          ${subjects.map(s => `<option value="${s.id}" ${s.id === c.subjectId ? 'selected' : ''}>${Utils.escHtml(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>Chapter Name</label>
        <input type="text" id="modal-chapter-name" value="${Utils.escHtml(c.name)}" />
      </div>
      <button class="btn btn-primary" onclick="Subjects.saveChapter('${id}')">Save</button>
    `);
  },

  async saveChapter(id) {
    const subjectId = document.getElementById('modal-chapter-subject').value;
    const name = document.getElementById('modal-chapter-name').value.trim();
    if (!name) return;
    const existing = await DB.get(DB.STORES.chapters, id);
    await DB.put(DB.STORES.chapters, { id, subjectId, name, completed: existing.completed });
    App.hideModal(); App.toast('Chapter updated');
    this.render();
  },

  async toggleChapter(id) {
    const c = await DB.get(DB.STORES.chapters, id);
    if (!c) return;
    c.completed = !c.completed;
    await DB.put(DB.STORES.chapters, c);
    this.render();
  },

  async deleteChapter(id) {
    if (!confirm('Delete this chapter?')) return;
    await DB.remove(DB.STORES.chapters, id);
    App.toast('Chapter deleted');
    this.render();
  }
};

/* ========== BACKLOG MANAGER ========== */
const Backlogs = {
  async render() {
    const backlogs = await DB.getAll(DB.STORES.backlogs);
    const statusF = document.getElementById('backlog-filter-status').value;
    const prioF = document.getElementById('backlog-filter-priority').value;
    const search = (document.getElementById('backlog-search').value || '').toLowerCase();

    let filtered = backlogs;
    if (statusF !== 'all') filtered = filtered.filter(b => b.status === statusF);
    if (prioF !== 'all') filtered = filtered.filter(b => b.priority === prioF);
    if (search) filtered = filtered.filter(b =>
      (b.chapterName || '').toLowerCase().includes(search) ||
      (b.subjectName || '').toLowerCase().includes(search)
    );

    filtered.sort((a, b) => {
      const prioOrder = { high: 0, medium: 1, low: 2 };
      return (prioOrder[a.priority] || 1) - (prioOrder[b.priority] || 1);
    });

    const el = document.getElementById('backlogs-list');
    if (filtered.length === 0) { el.innerHTML = '<p class="empty-state">No backlogs found.</p>'; return; }

    el.innerHTML = filtered.map(b => {
      const statusBadge = b.status === 'pending' ? 'badge-pending' : b.status === 'in-progress' ? 'badge-in-progress' : 'badge-completed';
      const nextStatus = b.status === 'pending' ? 'in-progress' : b.status === 'in-progress' ? 'completed' : 'pending';
      return `<div class="list-item backlog-item priority-${b.priority}">
        <div class="item-content">
          <div class="item-title">${Utils.escHtml(b.chapterName)}</div>
          <div class="item-sub">
            ${Utils.escHtml(b.subjectName || '')} ${b.dueDate ? '· Due: ' + Utils.fmtDate(b.dueDate) : ''}
          </div>
          <span class="badge ${statusBadge}">${b.status.replace('-', ' ')}</span>
        </div>
        <div class="item-actions">
          <button class="btn btn-sm btn-secondary" onclick="Backlogs.cycleStatus('${b.id}')">
            ${b.status === 'completed' ? '↩️' : '→'}
          </button>
          <button class="icon-btn" onclick="Backlogs.editBacklog('${b.id}')">✏️</button>
          <button class="icon-btn" onclick="Backlogs.deleteBacklog('${b.id}')">🗑️</button>
        </div>
      </div>`;
    }).join('');
  },

  showAddModal() {
    DB.getAll(DB.STORES.subjects).then(subjects => {
      App.showModal('Add Backlog', `
        <div class="form-group">
          <label>Subject</label>
          <select id="modal-bl-subject" onchange="Backlogs._updateChapterSelect()">
            <option value="">Select Subject</option>
            ${subjects.map(s => `<option value="${s.id}">${Utils.escHtml(s.name)}</option>`).join('')}
          </select>
        </div>
        <div class="form-group">
          <label>Chapter Name</label>
          <input type="text" id="modal-bl-chapter" placeholder="Chapter or task name" />
        </div>
        <div class="form-group">
          <label>Priority</label>
          <select id="modal-bl-priority">
            <option value="low">Low</option>
            <option value="medium" selected>Medium</option>
            <option value="high">High</option>
          </select>
        </div>
        <div class="form-group">
          <label>Due Date</label>
          <input type="date" id="modal-bl-due" />
        </div>
        <div class="form-group">
          <label>Status</label>
          <select id="modal-bl-status">
            <option value="pending">Pending</option>
            <option value="in-progress">In Progress</option>
            <option value="completed">Completed</option>
          </select>
        </div>
        <button class="btn btn-primary" onclick="Backlogs.addBacklog()">Add Backlog</button>
      `);
    });
  },

  async addBacklog() {
    const subjectId = document.getElementById('modal-bl-subject').value;
    const chapterName = document.getElementById('modal-bl-chapter').value.trim();
    const priority = document.getElementById('modal-bl-priority').value;
    const dueDate = document.getElementById('modal-bl-due').value;
    const status = document.getElementById('modal-bl-status').value;
    if (!chapterName) { App.toast('Please enter a chapter name'); return; }
    const subjects = await DB.getAll(DB.STORES.subjects);
    const subj = subjects.find(s => s.id === subjectId);
    await DB.add(DB.STORES.backlogs, {
      id: DB.uid(), subjectId, subjectName: subj ? subj.name : '',
      chapterName, priority, dueDate, status
    });
    App.hideModal(); App.toast('Backlog added');
    this.render();
  },

  async editBacklog(id) {
    const b = await DB.get(DB.STORES.backlogs, id);
    if (!b) return;
    const subjects = await DB.getAll(DB.STORES.subjects);
    App.showModal('Edit Backlog', `
      <div class="form-group">
        <label>Subject</label>
        <select id="modal-bl-subject">
          <option value="">Select Subject</option>
          ${subjects.map(s => `<option value="${s.id}" ${s.id === b.subjectId ? 'selected' : ''}>${Utils.escHtml(s.name)}</option>`).join('')}
        </select>
      </div>
      <div class="form-group">
        <label>Chapter Name</label>
        <input type="text" id="modal-bl-chapter" value="${Utils.escHtml(b.chapterName)}" />
      </div>
      <div class="form-group">
        <label>Priority</label>
        <select id="modal-bl-priority">
          <option value="low" ${b.priority === 'low' ? 'selected' : ''}>Low</option>
          <option value="medium" ${b.priority === 'medium' ? 'selected' : ''}>Medium</option>
          <option value="high" ${b.priority === 'high' ? 'selected' : ''}>High</option>
        </select>
      </div>
      <div class="form-group">
        <label>Due Date</label>
        <input type="date" id="modal-bl-due" value="${b.dueDate || ''}" />
      </div>
      <div class="form-group">
        <label>Status</label>
        <select id="modal-bl-status">
          <option value="pending" ${b.status === 'pending' ? 'selected' : ''}>Pending</option>
          <option value="in-progress" ${b.status === 'in-progress' ? 'selected' : ''}>In Progress</option>
          <option value="completed" ${b.status === 'completed' ? 'selected' : ''}>Completed</option>
        </select>
      </div>
      <button class="btn btn-primary" onclick="Backlogs.saveBacklog('${id}')">Save</button>
    `);
  },

  async saveBacklog(id) {
    const subjectId = document.getElementById('modal-bl-subject').value;
    const chapterName = document.getElementById('modal-bl-chapter').value.trim();
    const priority = document.getElementById('modal-bl-priority').value;
    const dueDate = document.getElementById('modal-bl-due').value;
    const status = document.getElementById('modal-bl-status').value;
    if (!chapterName) return;
    const subjects = await DB.getAll(DB.STORES.subjects);
    const subj = subjects.find(s => s.id === subjectId);
    await DB.put(DB.STORES.backlogs, {
      id, subjectId, subjectName: subj ? subj.name : '',
      chapterName, priority, dueDate, status
    });
    App.hideModal(); App.toast('Backlog updated');
    this.render();
  },

  async cycleStatus(id) {
    const b = await DB.get(DB.STORES.backlogs, id);
    if (!b) return;
    const next = b.status === 'pending' ? 'in-progress' : b.status === 'in-progress' ? 'completed' : 'pending';
    b.status = next;
    await DB.put(DB.STORES.backlogs, b);
    App.toast(`Status: ${next.replace('-', ' ')}`);
    this.render();
  },

  async deleteBacklog(id) {
    if (!confirm('Delete this backlog?')) return;
    await DB.remove(DB.STORES.backlogs, id);
    App.toast('Backlog deleted');
    this.render();
  }
};

/* ========== ANALYTICS & REPORTS ========== */
const Analytics = {
  _tab: 'daily',

  async refresh() { this.switchTab(this._tab); },

  async switchTab(tab) {
    this._tab = tab;
    document.querySelectorAll('.analytics-tabs .tab-btn').forEach(b => b.classList.remove('active'));
    event && event.target && event.target.classList.add('active');
    // Manually activate correct tab
    document.querySelectorAll('.analytics-tabs .tab-btn').forEach(b => {
      b.classList.toggle('active', b.textContent.toLowerCase() === tab);
    });

    const sessions = await DB.getAll(DB.STORES.sessions);
    const chapters = await DB.getAll(DB.STORES.chapters);
    const backlogs = await DB.getAll(DB.STORES.backlogs);
    const pomodoros = await DB.getAll(DB.STORES.pomodoro);
    const subjects = await DB.getAll(DB.STORES.subjects);
    const today = Utils.today();

    // Filter sessions by period
    let filtered = sessions;
    if (tab === 'daily') {
      filtered = sessions.filter(s => s.date === today);
    } else if (tab === 'weekly') {
      const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 7);
      filtered = sessions.filter(s => new Date(s.date) >= weekAgo);
    } else if (tab === 'monthly') {
      const monthAgo = new Date(); monthAgo.setMonth(monthAgo.getMonth() - 1);
      filtered = sessions.filter(s => new Date(s.date) >= monthAgo);
    }

    const totalMs = filtered.reduce((sum, s) => sum + (s.duration || 0), 0);

    // Study time chart (daily breakdown within period)
    const dateMap = {};
    filtered.forEach(s => { dateMap[s.date] = (dateMap[s.date] || 0) + (s.duration || 0); });
    const dates = Object.keys(dateMap).sort();
    const maxMs = Math.max(...Object.values(dateMap), 1);
    document.getElementById('analytics-study-chart').innerHTML = dates.length === 0 ? '<p class="empty-state">No data</p>' :
      dates.slice(-7).map(d => {
        const pct = (dateMap[d] / maxMs) * 100;
        return `<div class="bar-row">
          <span class="bar-label">${new Date(d).toLocaleDateString('en', { month: 'short', day: 'numeric' })}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span class="bar-value">${Utils.fmtDuration(dateMap[d])}</span>
        </div>`;
      }).join('');

    // Subject-wise hours
    const subjMap = {};
    filtered.forEach(s => { subjMap[s.subjectName || 'Unknown'] = (subjMap[s.subjectName || 'Unknown'] || 0) + (s.duration || 0); });
    const maxSubj = Math.max(...Object.values(subjMap), 1);
    document.getElementById('analytics-subject-chart').innerHTML = Object.keys(subjMap).length === 0 ? '<p class="empty-state">No data</p>' :
      Object.entries(subjMap).map(([name, ms]) => {
        const pct = (ms / maxSubj) * 100;
        return `<div class="bar-row">
          <span class="bar-label">${Utils.escHtml(name)}</span>
          <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
          <span class="bar-value">${Utils.fmtDuration(ms)}</span>
        </div>`;
      }).join('');

    // Stats
    document.getElementById('analytics-chapters-done').textContent = chapters.filter(c => c.completed).length;
    document.getElementById('analytics-pending').textContent = backlogs.filter(b => b.status !== 'completed').length;

    let pomoFiltered = pomodoros;
    if (tab === 'daily') pomoFiltered = pomodoros.filter(p => p.date === today);
    else if (tab === 'weekly') { const w = new Date(); w.setDate(w.getDate() - 7); pomoFiltered = pomodoros.filter(p => new Date(p.date) >= w); }
    else if (tab === 'monthly') { const m = new Date(); m.setMonth(m.getMonth() - 1); pomoFiltered = pomodoros.filter(p => new Date(p.date) >= m); }
    document.getElementById('analytics-pomo-count').textContent = pomoFiltered.length;

    // Streak
    const streak = Dashboard._calcStreak(sessions);
    document.getElementById('analytics-streak').textContent = `${streak} day${streak !== 1 ? 's' : ''}`;
  }
};

/* ========== IMPORT / EXPORT & BACKUP ========== */
const Backup = {
  async exportJSON() {
    const data = await DB.exportAll();
    Utils.downloadFile(`study-backup-${Utils.today()}.json`, JSON.stringify(data, null, 2));
    App.toast('JSON exported successfully');
    this._status('JSON exported successfully!', 'success');
  },

  async importJSON(event) {
    const file = event.target.files[0];
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      await DB.importAll(data);
      App.toast('Database imported successfully');
      this._status('Database imported successfully!', 'success');
      App.navigate(App.currentScreen); // refresh current screen
    } catch (e) {
      App.toast('Import failed: Invalid file');
      this._status('Import failed: Invalid JSON file', 'error');
    }
    event.target.value = '';
  },

  async createBackup() {
    const data = await DB.exportAll();
    await DB.add(DB.STORES.backups, {
      id: DB.uid(), createdAt: Utils.now(),
      data: JSON.stringify(data)
    });
    App.toast('Local backup created');
    this._status('Local backup created!', 'success');
  },

  async restoreBackup() {
    const backups = (await DB.getAll(DB.STORES.backups)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    if (backups.length === 0) { App.toast('No backups found'); this._status('No backups found', 'error'); return; }

    App.showModal('Restore Backup', `
      <p style="margin-bottom:12px;font-size:0.85rem">Select a backup to restore:</p>
      ${backups.map(b => `
        <div class="list-item" style="cursor:pointer" onclick="Backup._doRestore('${b.id}')">
          <div class="item-content">
            <div class="item-title">Backup from ${Utils.fmtDate(b.createdAt)} ${Utils.fmtTime(b.createdAt)}</div>
          </div>
        </div>`).join('')}
    `);
  },

  async _doRestore(id) {
    const b = await DB.get(DB.STORES.backups, id);
    if (!b) return;
    try {
      const data = JSON.parse(b.data);
      await DB.importAll(data);
      App.hideModal();
      App.toast('Backup restored');
      this._status('Backup restored successfully!', 'success');
      App.navigate(App.currentScreen);
    } catch (e) {
      App.toast('Restore failed');
      this._status('Restore failed', 'error');
    }
  },

  async exportCSV() {
    const sessions = await DB.getAll(DB.STORES.sessions);
    if (sessions.length === 0) { App.toast('No sessions to export'); return; }
    const headers = 'Date,Subject,Chapter,Duration (min),Notes\n';
    const rows = sessions.map(s =>
      `${s.date},"${(s.subjectName || '').replace(/"/g, '""')}","${(s.chapterName || '').replace(/"/g, '""')}",${Math.round((s.duration || 0) / 60000)},"${(s.notes || '').replace(/"/g, '""')}"`
    ).join('\n');
    Utils.downloadFile(`study-sessions-${Utils.today()}.csv`, headers + rows, 'text/csv');
    App.toast('CSV exported');
    this._status('CSV exported successfully!', 'success');
  },

  async exportReport() {
    const [sessions, chapters, backlogs, pomodoros, subjects] = await Promise.all([
      DB.getAll(DB.STORES.sessions), DB.getAll(DB.STORES.chapters),
      DB.getAll(DB.STORES.backlogs), DB.getAll(DB.STORES.pomodoro),
      DB.getAll(DB.STORES.subjects)
    ]);
    const totalMs = sessions.reduce((s, x) => s + (x.duration || 0), 0);
    const streak = Dashboard._calcStreak(sessions);
    const report = `STUDY REPORT — ${Utils.fmtDate(Utils.now())}
==========================================

SUBJECTS: ${subjects.length}
CHAPTERS: ${chapters.length} (${chapters.filter(c => c.completed).length} completed)
TOTAL STUDY TIME: ${Utils.fmtDuration(totalMs)}
STUDY SESSIONS: ${sessions.length}
POMODORO SESSIONS: ${pomodoros.length}
STUDY STREAK: ${streak} days
PENDING BACKLOGS: ${backlogs.filter(b => b.status !== 'completed').length}

SUBJECT BREAKDOWN:
${subjects.map(s => {
      const chs = chapters.filter(c => c.subjectId === s.id);
      const sTime = sessions.filter(x => x.subjectId === s.id).reduce((a, x) => a + (x.duration || 0), 0);
      return `  ${s.name}: ${chs.filter(c => c.completed).length}/${chs.length} chapters, ${Utils.fmtDuration(sTime)} studied`;
    }).join('\n')}
`;
    Utils.downloadFile(`study-report-${Utils.today()}.txt`, report, 'text/plain');
    App.toast('Report exported');
    this._status('Study report exported!', 'success');
  },

  async exportPDF() {
    if (!window.jspdf || !window.jspdf.jsPDF) {
      App.toast('PDF library not loaded. Check your internet connection.');
      this._status('PDF library failed to load', 'error');
      return;
    }
    App.toast('Generating PDF...');

    const { jsPDF } = window.jspdf;
    const doc = new jsPDF('p', 'mm', 'a4');
    const pageW = doc.internal.pageSize.getWidth();
    const margin = 20;
    const contentW = pageW - margin * 2;
    let y = margin;

    // Color palette
    const PRIMARY = [99, 102, 241];
    const DARK = [26, 29, 46];
    const GRAY = [107, 114, 128];
    const LIGHT_BG = [245, 246, 250];
    const SUCCESS = [16, 185, 129];
    const WARNING = [245, 158, 11];
    const DANGER = [239, 68, 68];

    // Fetch data
    const [sessions, chapters, backlogs, pomodoros, subjects] = await Promise.all([
      DB.getAll(DB.STORES.sessions), DB.getAll(DB.STORES.chapters),
      DB.getAll(DB.STORES.backlogs), DB.getAll(DB.STORES.pomodoro),
      DB.getAll(DB.STORES.subjects)
    ]);
    const today = Utils.today();
    const totalMs = sessions.reduce((sum, s) => sum + (s.duration || 0), 0);
    const streak = Dashboard._calcStreak(sessions);
    const dailyGoal = await DB.getSetting('dailyGoal', 4);

    // Helper: check page break
    const checkPage = (needed) => {
      if (y + needed > 270) { doc.addPage(); y = margin; }
    };

    // ===== HEADER =====
    doc.setFillColor(...PRIMARY);
    doc.roundedRect(margin, y, contentW, 30, 4, 4, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(22); doc.setFont('helvetica', 'bold');
    doc.text('Study Manager Report', pageW / 2, y + 14, { align: 'center' });
    doc.setFontSize(10); doc.setFont('helvetica', 'normal');
    doc.text(`Generated: ${Utils.fmtDate(Utils.now())}`, pageW / 2, y + 24, { align: 'center' });
    y += 40;

    // ===== OVERVIEW STATS =====
    doc.setTextColor(...DARK);
    doc.setFontSize(14); doc.setFont('helvetica', 'bold');
    doc.text('Overview', margin, y); y += 2;
    doc.setDrawColor(...PRIMARY); doc.setLineWidth(0.8);
    doc.line(margin, y, margin + 40, y); y += 8;

    const stats = [
      ['Total Study Time', Utils.fmtDuration(totalMs)],
      ['Study Sessions', String(sessions.length)],
      ['Pomodoro Sessions', String(pomodoros.length)],
      ['Study Streak', `${streak} day${streak !== 1 ? 's' : ''}`],
      ['Daily Goal', `${dailyGoal} hours`],
    ];

    doc.setFontSize(10);
    stats.forEach(([label, value]) => {
      checkPage(10);
      doc.setFont('helvetica', 'normal'); doc.setTextColor(...GRAY);
      doc.text(label + ':', margin, y);
      doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
      doc.text(value, margin + 60, y);
      y += 7;
    });
    y += 6;

    // ===== TODAY'S STATS =====
    checkPage(30);
    const todayMs = sessions.filter(s => s.date === today).reduce((sum, s) => sum + (s.duration || 0), 0);
    const goalPct = dailyGoal > 0 ? Math.min(100, Math.round((todayMs / (dailyGoal * 3600000)) * 100)) : 0;
    const todayPomos = pomodoros.filter(p => p.date === today).length;
    const pendingBacklogs = backlogs.filter(b => b.status !== 'completed').length;

    doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
    doc.text("Today's Stats", margin, y); y += 2;
    doc.line(margin, y, margin + 40, y); y += 8;

    // Stat boxes
    const boxW = (contentW - 10) / 2;
    const todayStats = [
      ['Study Time', Utils.fmtDuration(todayMs), PRIMARY],
      ['Goal Progress', goalPct + '%', SUCCESS],
      ['Pomodoros', String(todayPomos), [236, 72, 153]],
      ['Pending Backlogs', String(pendingBacklogs), WARNING],
    ];
    todayStats.forEach(([label, value, color], i) => {
      const bx = margin + (i % 2) * (boxW + 10);
      const by = y + Math.floor(i / 2) * 28;
      doc.setFillColor(color[0], color[1], color[2]);
      doc.roundedRect(bx, by, boxW, 24, 3, 3, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(9); doc.setFont('helvetica', 'normal');
      doc.text(label, bx + 5, by + 9);
      doc.setFontSize(16); doc.setFont('helvetica', 'bold');
      doc.text(value, bx + 5, by + 19);
    });
    y += 28 * 2 + 10;

    // ===== CHAPTERS =====
    checkPage(20);
    const chaptersDone = chapters.filter(c => c.completed).length;
    doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
    doc.text('Chapters Progress', margin, y); y += 2;
    doc.line(margin, y, margin + 45, y); y += 8;

    doc.setFontSize(10); doc.setFont('helvetica', 'normal'); doc.setTextColor(...GRAY);
    doc.text(`Total: ${chapters.length} chapters  |  Completed: ${chaptersDone}  |  Pending: ${chapters.length - chaptersDone}`, margin, y);
    y += 10;

    // ===== SUBJECTS BREAKDOWN =====
    checkPage(20);
    doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
    doc.text('Subject Breakdown', margin, y); y += 2;
    doc.line(margin, y, margin + 50, y); y += 8;

    // Table header
    doc.setFillColor(...LIGHT_BG);
    doc.rect(margin, y - 4, contentW, 8, 'F');
    doc.setFontSize(8); doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
    doc.text('Subject', margin + 2, y);
    doc.text('Chapters', margin + 55, y, { align: 'center' });
    doc.text('Progress', margin + 85, y, { align: 'center' });
    doc.text('Study Time', margin + contentW - 2, y, { align: 'right' });
    y += 8;

    doc.setFont('helvetica', 'normal');
    subjects.forEach(s => {
      checkPage(12);
      const chs = chapters.filter(c => c.subjectId === s.id);
      const done = chs.filter(c => c.completed).length;
      const pct = chs.length > 0 ? Math.round((done / chs.length) * 100) : 0;
      const sTime = sessions.filter(x => x.subjectId === s.id).reduce((a, x) => a + (x.duration || 0), 0);

      doc.setFontSize(9); doc.setTextColor(...DARK);
      doc.text(s.name, margin + 2, y);
      doc.setTextColor(...GRAY);
      doc.text(`${done}/${chs.length}`, margin + 55, y, { align: 'center' });

      // Progress bar
      const barX = margin + 70; const barW = 30; const barH = 3;
      doc.setFillColor(...LIGHT_BG);
      doc.roundedRect(barX, y - 2.5, barW, barH, 1.5, 1.5, 'F');
      if (pct > 0) {
        doc.setFillColor(pct === 100 ? SUCCESS[0] : PRIMARY[0], pct === 100 ? SUCCESS[1] : PRIMARY[1], pct === 100 ? SUCCESS[2] : PRIMARY[2]);
        doc.roundedRect(barX, y - 2.5, barW * (pct / 100), barH, 1.5, 1.5, 'F');
      }
      doc.text(`${pct}%`, margin + 103, y, { align: 'center' });
      doc.text(Utils.fmtDuration(sTime), margin + contentW - 2, y, { align: 'right' });
      y += 8;
    });
    y += 8;

    // ===== BACKLOGS SUMMARY =====
    checkPage(20);
    doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
    doc.text('Backlogs', margin, y); y += 2;
    doc.line(margin, y, margin + 25, y); y += 8;

    const blPending = backlogs.filter(b => b.status === 'pending').length;
    const blProgress = backlogs.filter(b => b.status === 'in-progress').length;
    const blDone = backlogs.filter(b => b.status === 'completed').length;
    const blHigh = backlogs.filter(b => b.priority === 'high' && b.status !== 'completed').length;
    const blMed = backlogs.filter(b => b.priority === 'medium' && b.status !== 'completed').length;
    const blLow = backlogs.filter(b => b.priority === 'low' && b.status !== 'completed').length;

    doc.setFontSize(9); doc.setFont('helvetica', 'normal');
    const blStats = [
      ['Pending', blPending, WARNING], ['In Progress', blProgress, PRIMARY],
      ['Completed', blDone, SUCCESS],
    ];
    blStats.forEach(([label, count, color]) => {
      doc.setTextColor(...color); doc.setFont('helvetica', 'bold');
      doc.text(String(count), margin, y);
      doc.setTextColor(...GRAY); doc.setFont('helvetica', 'normal');
      doc.text(' ' + label, margin + doc.getTextWidth(String(count)), y);
      margin;
    });
    y += 8;
    doc.setTextColor(...GRAY); doc.setFontSize(8);
    doc.text(`Priority: ${blHigh} High  |  ${blMed} Medium  |  ${blLow} Low`, margin, y);
    y += 12;

    // ===== RECENT SESSIONS =====
    checkPage(20);
    const recentSessions = [...sessions].sort((a, b) => new Date(b.startTime) - new Date(a.startTime)).slice(0, 15);
    if (recentSessions.length > 0) {
      doc.setFontSize(14); doc.setFont('helvetica', 'bold'); doc.setTextColor(...DARK);
      doc.text('Recent Study Sessions', margin, y); y += 2;
      doc.line(margin, y, margin + 55, y); y += 8;

      doc.setFillColor(...LIGHT_BG);
      doc.rect(margin, y - 4, contentW, 8, 'F');
      doc.setFontSize(8); doc.setFont('helvetica', 'bold');
      doc.text('Date', margin + 2, y);
      doc.text('Subject', margin + 35, y);
      doc.text('Chapter', margin + 80, y);
      doc.text('Duration', margin + contentW - 2, y, { align: 'right' });
      y += 8;

      doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      recentSessions.forEach(s => {
        checkPage(8);
        doc.setTextColor(...DARK);
        doc.text(Utils.fmtDate(s.startTime), margin + 2, y);
        doc.text((s.subjectName || 'N/A').substring(0, 20), margin + 35, y);
        doc.setTextColor(...GRAY);
        doc.text((s.chapterName || '—').substring(0, 25), margin + 80, y);
        doc.text(Utils.fmtDuration(s.duration), margin + contentW - 2, y, { align: 'right' });
        y += 6;
      });
    }

    // ===== FOOTER on each page =====
    const totalPages = doc.internal.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
      doc.setPage(i);
      doc.setFontSize(7); doc.setTextColor(...GRAY);
      doc.text(`Study Manager Report  •  Page ${i} of ${totalPages}`, pageW / 2, 287, { align: 'center' });
    }

    // Save
    doc.save(`Study-Report-${Utils.today()}.pdf`);
    App.toast('PDF exported successfully!');
    this._status('PDF report exported!', 'success');
  },

  async shareBackup() {
    const data = await DB.exportAll();
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    if (navigator.share && navigator.canShare) {
      const file = new File([blob], `study-backup-${Utils.today()}.json`, { type: 'application/json' });
      if (navigator.canShare({ files: [file] })) {
        try { await navigator.share({ files: [file], title: 'Study Manager Backup' }); return; }
        catch (e) {}
      }
    }
    // Fallback: download
    Utils.downloadFile(`study-backup-${Utils.today()}.json`, JSON.stringify(data, null, 2));
    App.toast('Backup downloaded (share not supported in this browser)');
    this._status('Backup file downloaded!', 'success');
  },

  _status(msg, type) {
    const el = document.getElementById('backup-status');
    el.textContent = msg;
    el.className = `status-bar show ${type}`;
    setTimeout(() => el.classList.remove('show'), 4000);
  }
};

/* ========== SETTINGS ========== */
const Settings = {
  async load() {
    document.getElementById('setting-focus').value = await DB.getSetting('pomoFocus', 25);
    document.getElementById('setting-break').value = await DB.getSetting('pomoBreak', 5);
    document.getElementById('setting-long-break').value = await DB.getSetting('pomoLong', 15);
    document.getElementById('setting-daily-goal').value = await DB.getSetting('dailyGoal', 4);
    document.getElementById('setting-notifications').checked = await DB.getSetting('notifications', false);
    document.getElementById('setting-dark-mode').checked = await DB.getSetting('darkMode', false);
    document.getElementById('setting-storage').textContent = await DB.getStorageEstimate();
  },

  async save() {
    await DB.setSetting('pomoFocus', parseInt(document.getElementById('setting-focus').value) || 25);
    await DB.setSetting('pomoBreak', parseInt(document.getElementById('setting-break').value) || 5);
    await DB.setSetting('pomoLong', parseInt(document.getElementById('setting-long-break').value) || 15);
    await DB.setSetting('dailyGoal', parseInt(document.getElementById('setting-daily-goal').value) || 4);
    App.toast('Settings saved');
  },

  async toggleNotifications() {
    const enabled = document.getElementById('setting-notifications').checked;
    await DB.setSetting('notifications', enabled);
    if (enabled && 'Notification' in window) {
      Notification.requestPermission();
    }
    App.toast(enabled ? 'Notifications enabled' : 'Notifications disabled');
  },

  async toggleTheme() {
    const dark = document.getElementById('setting-dark-mode').checked;
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
    await DB.setSetting('darkMode', dark);
    App._updateStatusBarColor();
  },

  async resetAll() {
    if (!confirm('Are you sure? This will delete ALL data permanently!')) return;
    if (!confirm('This cannot be undone. Proceed?')) return;
    await DB.clearAll();
    App.toast('All data has been reset');
    App.navigate('dashboard');
  }
};

/* ========== INIT ========== */
document.addEventListener('DOMContentLoaded', () => App.init());
