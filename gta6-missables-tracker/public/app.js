(function () {
  'use strict';

  const DATA = window.GTA6_DATA;
  const STORAGE_KEY = 'gta6_missables_state_v1';
  const SESSION_KEY = 'gta6_missables_session_v1';
  const RING_CIRCUMFERENCE = 2 * Math.PI * 44; // r=44

  const CATEGORY_META = {
    mission: { label: 'Mission', icon: '🎯' },
    weapon: { label: 'Weapon', icon: '🔫' },
    clothing: { label: 'Gear', icon: '🕶️' },
    vehicle: { label: 'Vehicle', icon: '🏎️' },
    collectible: { label: 'Collectible', icon: '🃏' },
    alert: { label: 'Alert', icon: '⚠️' },
  };

  const RISK_META = {
    hard: { label: 'Hard Missable', cls: 'badge-hard' },
    timed: { label: 'Timed / Cutoff', cls: 'badge-timed' },
    choice: { label: 'Choice Lock', cls: 'badge-choice' },
    reminder: { label: 'Reminder', cls: 'badge-reminder' },
  };

  const ALL_ITEMS = DATA.chapters.flatMap((ch) => ch.items);

  // App UI state
  let activeTab = 'all'; // 'all' | '1'..'5' | 'saves'
  let searchQuery = '';
  let filterCategory = 'all';
  let filterRisk = 'all';
  let filterCharacter = 'all';
  let hideCompleted = false;
  let spoilerSafe = true;
  let expandedIds = new Set();
  let revealedSpoilers = new Set();
  let authMode = 'login';
  let syncTimer = null;
  let lastSyncedAt = null;

  // Persistent tracker state
  function getDefaultState() {
    return {
      completed: {}, // { [itemId]: true }
      notes: {}, // { [itemId]: "string" }
      saves: {}, // { [saveId]: { done: boolean, slot: "Slot 1", note: "" } }
      updatedAt: Date.now(),
    };
  }

  function loadLocalState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return getDefaultState();
      const parsed = JSON.parse(raw);
      return {
        completed: parsed.completed && typeof parsed.completed === 'object' ? parsed.completed : {},
        notes: parsed.notes && typeof parsed.notes === 'object' ? parsed.notes : {},
        saves: parsed.saves && typeof parsed.saves === 'object' ? parsed.saves : {},
        updatedAt: parsed.updatedAt || Date.now(),
      };
    } catch {
      return getDefaultState();
    }
  }

  function loadSession() {
    try {
      const raw = localStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.token && parsed.username ? parsed : null;
    } catch {
      return null;
    }
  }

  let state = loadLocalState();
  let session = loadSession();

  function saveSession(nextSession) {
    session = nextSession;
    if (session) {
      localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } else {
      localStorage.removeItem(SESSION_KEY);
    }
    updateSyncHeader();
  }

  function persistState(pushCloud = true) {
    state.updatedAt = Date.now();
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore quota errors
    }
    if (pushCloud && session) {
      scheduleCloudPush();
    }
  }

  // Toast helper
  let toastTimer = null;
  function showToast(message) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }

  // HTML Escape
  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // PWA Neon VI App Icon Generator
  function generateNeonAppIcon() {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      // Deep Vice background
      const bg = ctx.createLinearGradient(0, 0, 512, 512);
      bg.addColorStop(0, '#190a32');
      bg.addColorStop(0.55, '#0c061b');
      bg.addColorStop(1, '#06030e');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, 512, 512);

      // Sunset neon glow behind VI
      const sun = ctx.createRadialGradient(256, 240, 30, 256, 240, 210);
      sun.addColorStop(0, 'rgba(255, 209, 102, 0.85)');
      sun.addColorStop(0.42, 'rgba(255, 122, 69, 0.7)');
      sun.addColorStop(0.75, 'rgba(255, 46, 151, 0.45)');
      sun.addColorStop(1, 'rgba(255, 46, 151, 0)');
      ctx.fillStyle = sun;
      ctx.fillRect(0, 0, 512, 512);

      // Neon Cyan border frame
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 14;
      ctx.strokeRect(24, 24, 464, 464);

      // Bold VI text
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 260px Impact, Arial Black, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.shadowColor = '#ff2e97';
      ctx.shadowBlur = 28;
      ctx.fillText('VI', 256, 268);

      const dataUrl = canvas.toDataURL('image/png');
      const appleIcon = document.getElementById('apple-touch-icon');
      const favIcon = document.getElementById('favicon-icon');
      if (appleIcon) appleIcon.href = dataUrl;
      if (favIcon) favIcon.href = dataUrl;

      const manifest = {
        name: 'GTA VI Missables Tracker',
        short_name: 'GTA VI Guide',
        start_url: '/',
        display: 'standalone',
        background_color: '#070510',
        theme_color: '#090514',
        icons: [{ src: dataUrl, sizes: '512x512', type: 'image/png' }],
      };
      const manifestBlob = new Blob([JSON.stringify(manifest)], { type: 'application/json' });
      const manifestEl = document.getElementById('web-manifest');
      if (manifestEl) manifestEl.href = URL.createObjectURL(manifestBlob);
    } catch {
      // Non-critical
    }
  }

  // Cloud Sync Engine (Cloudflare Workers + KV)
  function updateSyncHeader(status = null) {
    const dot = document.getElementById('sync-dot');
    const label = document.getElementById('sync-label');
    const pill = document.getElementById('user-pill');

    dot.className = 'sync-dot';
    if (!session) {
      label.textContent = 'Cloud Sync';
      pill.style.display = 'none';
      return;
    }

    pill.style.display = 'inline-block';
    pill.textContent = '@' + session.username;

    if (status === 'syncing') {
      dot.classList.add('syncing');
      label.textContent = 'Syncing...';
    } else {
      dot.classList.add('online');
      label.textContent = 'Synced';
    }
  }

  function scheduleCloudPush() {
    if (!session) return;
    updateSyncHeader('syncing');
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => cloudPush(false), 750);
  }

  async function cloudPush(announce = false) {
    if (!session) return;
    updateSyncHeader('syncing');
    try {
      const res = await fetch('/api/state', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.token}`,
        },
        body: JSON.stringify({ state }),
      });
      if (res.status === 401) {
        saveSession(null);
        showToast('Session expired — please sign in again');
        return;
      }
      if (!res.ok) throw new Error('Sync push failed');
      const data = await res.json();
      lastSyncedAt = data.updatedAt || Date.now();
      updateSyncHeader('online');
      updateAuthModalView();
      if (announce) showToast('Synced to Cloudflare Cloud');
    } catch {
      updateSyncHeader('online');
      if (announce) showToast('Saved locally (cloud offline)');
    }
  }

  async function cloudPull(silent = true) {
    if (!session) return;
    updateSyncHeader('syncing');
    try {
      const res = await fetch('/api/state', {
        headers: { Authorization: `Bearer ${session.token}` },
      });
      if (res.status === 401) {
        saveSession(null);
        if (!silent) showToast('Session expired — please sign in again');
        return;
      }
      if (!res.ok) throw new Error('Sync pull failed');
      const data = await res.json();
      const remoteState = data.state;

      if (remoteState && typeof remoteState === 'object') {
        const remoteTs = remoteState.updatedAt || data.updatedAt || 0;
        const localTs = state.updatedAt || 0;
        const localHasData =
          Object.keys(state.completed).length > 0 ||
          Object.keys(state.notes).length > 0 ||
          Object.keys(state.saves).length > 0;

        if (remoteTs >= localTs || !localHasData) {
          state = {
            completed: remoteState.completed || {},
            notes: remoteState.notes || {},
            saves: remoteState.saves || {},
            updatedAt: remoteTs || Date.now(),
          };
          persistState(false);
          renderAll();
        } else {
          // Local is newer, push up
          await cloudPush(false);
        }
      } else {
        await cloudPush(false);
      }

      lastSyncedAt = Date.now();
      updateSyncHeader('online');
      updateAuthModalView();
      if (!silent) showToast('Cloud progress synced!');
    } catch {
      updateSyncHeader('online');
      if (!silent) showToast('Could not reach cloud — using local data');
    }
  }

  // Stats Calculations
  function getChapterStats(chapter) {
    const total = chapter.items.length;
    const done = chapter.items.filter((item) => Boolean(state.completed[item.id])).length;
    const pct = total ? Math.round((done / total) * 100) : 0;
    return { total, done, pct };
  }

  function updateHudStats() {
    const total = ALL_ITEMS.length;
    const done = ALL_ITEMS.filter((it) => Boolean(state.completed[it.id])).length;
    const pct = total ? Math.round((done / total) * 100) : 0;

    const hardItems = ALL_ITEMS.filter((it) => it.risk === 'hard');
    const hardDone = hardItems.filter((it) => Boolean(state.completed[it.id])).length;

    const savesDone = DATA.saveCheckpoints.filter((s) => Boolean(state.saves[s.id]?.done)).length;

    document.getElementById('overall-pct').textContent = `${pct}%`;
    document.getElementById('overall-count').textContent = `${done} / ${total}`;
    document.getElementById('stat-hard').textContent = `${hardDone}/${hardItems.length}`;
    document.getElementById('stat-saves').textContent = `${savesDone}/${DATA.saveCheckpoints.length}`;

    const ring = document.getElementById('overall-ring');
    const offset = RING_CIRCUMFERENCE - (pct / 100) * RING_CIRCUMFERENCE;
    ring.style.strokeDashoffset = String(offset);
  }

  // Render Chapter Navigation Tabs
  function renderChapterTabs() {
    const container = document.getElementById('chapter-tabs');
    const totalDone = ALL_ITEMS.filter((it) => Boolean(state.completed[it.id])).length;
    const totalPct = ALL_ITEMS.length ? Math.round((totalDone / ALL_ITEMS.length) * 100) : 0;
    const savesDone = DATA.saveCheckpoints.filter((s) => Boolean(state.saves[s.id]?.done)).length;
    const savesPct = Math.round((savesDone / DATA.saveCheckpoints.length) * 100);

    let html = `
      <button class="ch-tab ${activeTab === 'all' ? 'active' : ''}" data-tab="all" type="button">
        <div class="ch-tab-top">
          <span class="ch-tab-code">ALL 5 CH.</span>
          <span class="ch-tab-pct">${totalDone}/${ALL_ITEMS.length}</span>
        </div>
        <div class="ch-tab-name">Full Checklist</div>
        <div class="ch-mini-bar"><div class="ch-mini-bar-fill" style="width:${totalPct}%"></div></div>
      </button>
    `;

    for (const ch of DATA.chapters) {
      const st = getChapterStats(ch);
      html += `
        <button class="ch-tab ${activeTab === String(ch.id) ? 'active' : ''}" data-tab="${ch.id}" type="button">
          <div class="ch-tab-top">
            <span class="ch-tab-code">${esc(ch.code)}</span>
            <span class="ch-tab-pct">${st.done}/${st.total}</span>
          </div>
          <div class="ch-tab-name">${esc(ch.name)}</div>
          <div class="ch-mini-bar"><div class="ch-mini-bar-fill" style="width:${st.pct}%"></div></div>
        </button>
      `;
    }

    html += `
      <button class="ch-tab ${activeTab === 'saves' ? 'active' : ''}" data-tab="saves" type="button">
        <div class="ch-tab-top">
          <span class="ch-tab-code">SAVES</span>
          <span class="ch-tab-pct">${savesDone}/${DATA.saveCheckpoints.length}</span>
        </div>
        <div class="ch-tab-name">Manual Save Slots</div>
        <div class="ch-mini-bar"><div class="ch-mini-bar-fill" style="width:${savesPct}%"></div></div>
      </button>
    `;

    container.innerHTML = html;
  }

  // Filter logic
  function matchesFilters(item) {
    if (hideCompleted && state.completed[item.id]) return false;
    if (filterCategory !== 'all' && item.category !== filterCategory) return false;
    if (filterRisk !== 'all' && item.risk !== filterRisk) return false;
    if (filterCharacter !== 'all') {
      if (filterCharacter === 'Both' && item.character !== 'Both') return false;
      if (filterCharacter !== 'Both' && item.character !== filterCharacter && item.character !== 'Both') {
        return false;
      }
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const hay = [
        item.title,
        item.summary,
        item.guide,
        item.location,
        item.deadline,
        item.reward,
        item.character,
        state.notes[item.id] || '',
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  }

  // Render Individual Missable Card
  function renderItemCard(item) {
    const isDone = Boolean(state.completed[item.id]);
    const isExpanded = expandedIds.has(item.id);
    const cat = CATEGORY_META[item.category] || { label: item.category, icon: '📌' };
    const risk = RISK_META[item.risk] || { label: item.risk, cls: 'badge-cat' };
    const note = state.notes[item.id] || '';
    const shouldBlur = spoilerSafe && item.hasSpoiler && !revealedSpoilers.has(item.id);

    return `
      <article class="missable-card vice-glass ${isDone ? 'completed' : ''}" data-item-id="${esc(item.id)}">
        <div class="card-top">
          <button
            class="neon-check ${isDone ? 'checked' : ''}"
            type="button"
            data-toggle-item="${esc(item.id)}"
            aria-label="Mark ${esc(item.title)} as ${isDone ? 'incomplete' : 'complete'}"
            aria-pressed="${isDone}"
          >
            ${isDone ? '✓' : ''}
          </button>

          <div class="card-head-content">
            <div class="badges-row">
              <span class="badge ${risk.cls}">${esc(risk.label)}</span>
              <span class="badge badge-cat">${cat.icon} ${esc(cat.label)}</span>
              <span class="badge badge-char">👤 ${esc(item.character)}</span>
            </div>
            <h4 class="card-title" data-toggle-item="${esc(item.id)}">${esc(item.title)}</h4>
          </div>
        </div>

        <p class="card-summary">${esc(item.summary)}</p>

        <div class="card-meta-pills">
          <div class="meta-row">
            <span class="meta-key">Cutoff</span>
            <span class="meta-val deadline">${esc(item.deadline)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-key">Location</span>
            <span class="meta-val">${esc(item.location)}</span>
          </div>
          <div class="meta-row">
            <span class="meta-key">Reward</span>
            <span class="meta-val reward">${esc(item.reward)}</span>
          </div>
        </div>

        <button class="card-expand-btn" type="button" data-expand-item="${esc(item.id)}">
          <span>${isExpanded ? 'Hide IGN Walkthrough & Note' : 'IGN Walkthrough Tip'}${note ? ' • 📝 Note saved' : ''}</span>
          <span>${isExpanded ? '▲' : '▼'}</span>
        </button>

        <div class="card-details ${isExpanded ? 'open' : ''}">
          <div class="guide-box">
            ${item.hasSpoiler && spoilerSafe ? '<div class="spoiler-tag">🛡️ Plot detail blurred — hover or tap text to reveal</div>' : ''}
            <div
              class="${shouldBlur ? 'spoiler-blur' : ''}"
              data-reveal-spoiler="${esc(item.id)}"
            >${esc(item.guide)}</div>
          </div>
          <input
            class="note-input"
            type="text"
            data-note-item="${esc(item.id)}"
            value="${esc(note)}"
            placeholder="Add personal note (e.g. 'Grabbed on Slot 2', 'Spared Felipe')..."
          />
        </div>
      </article>
    `;
  }

  // Render Save Slots View
  function renderSaveSlotsView() {
    const cards = DATA.saveCheckpoints
      .map((cp) => {
        const saved = state.saves[cp.id] || { done: false, slot: cp.slotHint, note: '' };
        return `
          <article class="save-card vice-glass ${saved.done ? 'saved' : ''}">
            <div class="card-top">
              <button
                class="neon-check ${saved.done ? 'checked' : ''}"
                type="button"
                data-toggle-save="${esc(cp.id)}"
                aria-label="Mark manual save ${esc(cp.title)} created"
              >${saved.done ? '✓' : ''}</button>
              <div class="card-head-content">
                <div class="badges-row">
                  <span class="badge badge-hard">CH. 0${cp.chapter} CHECKPOINT</span>
                  <span class="badge badge-char">${saved.done ? '💾 SAVE SECURED' : '⏳ PENDING'}</span>
                </div>
                <h4 class="card-title" data-toggle-save="${esc(cp.id)}">${esc(cp.title)}</h4>
              </div>
            </div>

            <div class="card-meta-pills">
              <div class="meta-row">
                <span class="meta-key">When</span>
                <span class="meta-val deadline">${esc(cp.trigger)}</span>
              </div>
              <div class="meta-row">
                <span class="meta-key">Protects</span>
                <span class="meta-val">${esc(cp.why)}</span>
              </div>
            </div>

            <div class="save-slot-row">
              <input
                class="slot-input"
                type="text"
                data-save-slot="${esc(cp.id)}"
                value="${esc(saved.slot || cp.slotHint)}"
                placeholder="Slot #"
                aria-label="Console Save Slot Number"
              />
              <input
                class="note-input"
                type="text"
                data-save-note="${esc(cp.id)}"
                value="${esc(saved.note || '')}"
                placeholder="Notes (cash balance, date saved)..."
                aria-label="Save Checkpoint Notes"
              />
            </div>
          </article>
        `;
      })
      .join('');

    return `
      <div class="chapter-section">
        <div class="chapter-banner vice-glass" data-accent="cyan">
          <div class="chapter-banner-head">
            <div>
              <div class="chapter-title-row">
                <span class="chapter-tag">💾 ROTATING MANUAL SAVES</span>
                <h3 class="chapter-heading">IGN RECOMMENDED SAVE CHECKPOINTS</h3>
              </div>
              <p class="chapter-meta-line">
                GTA VI autosaves overwrite after every mission and there is <span>no mission replay</span>. Keep 6+ dedicated manual slots before these exact cutoffs.
              </p>
            </div>
          </div>
        </div>
        <div class="saves-grid">${cards}</div>
      </div>
    `;
  }

  // Render Main Content Area
  function renderContent() {
    const root = document.getElementById('content-root');
    const filterBar = document.getElementById('filter-bar');

    if (activeTab === 'saves') {
      filterBar.style.display = 'none';
      root.innerHTML = renderSaveSlotsView();
      return;
    }

    filterBar.style.display = 'flex';
    const targetChapters =
      activeTab === 'all'
        ? DATA.chapters
        : DATA.chapters.filter((ch) => String(ch.id) === activeTab);

    let html = '';
    let totalRendered = 0;

    for (const ch of targetChapters) {
      const filteredItems = ch.items.filter(matchesFilters);
      if (activeTab === 'all' && filteredItems.length === 0) continue;

      const st = getChapterStats(ch);
      const saveRec = state.saves[ch.saveCheckpointId] || { done: false };
      totalRendered += filteredItems.length;

      html += `
        <div class="chapter-section">
          <div class="chapter-banner vice-glass" data-accent="${esc(ch.accent)}">
            <div class="chapter-banner-head">
              <div>
                <div class="chapter-title-row">
                  <span class="chapter-tag">${esc(ch.code)}</span>
                  <h3 class="chapter-heading">${esc(ch.name)}</h3>
                  <span class="badge badge-cat">${st.done} / ${st.total} DONE (${st.pct}%)</span>
                </div>
                <p class="chapter-meta-line">
                  📍 ${esc(ch.region)} &nbsp;•&nbsp; Safehouse: <span>${esc(ch.safehouse)}</span>
                </p>
              </div>
              <a class="btn btn-neon-cyan" href="${esc(ch.ignUrl)}" target="_blank" rel="noopener noreferrer">
                IGN Guide ↗
              </a>
            </div>

            <div class="ponr-box">
              <div class="ponr-text">
                <div class="ponr-label">🚨 ${esc(ch.ponrTitle)}</div>
                <p class="ponr-desc">${esc(ch.ponrDesc)}</p>
              </div>
              <button
                class="btn ${saveRec.done ? 'btn-neon-cyan' : 'btn-neon-pink'}"
                type="button"
                data-toggle-save="${esc(ch.saveCheckpointId)}"
              >
                ${saveRec.done ? '💾 Manual Save Secured ✓' : '💾 Mark Manual Save Done'}
              </button>
            </div>
          </div>

          ${
            filteredItems.length > 0
              ? `<div class="cards-grid">${filteredItems.map(renderItemCard).join('')}</div>`
              : `<div class="empty-state vice-glass"><h3>NO MATCHING MISSABLES</h3><p>Try clearing your search or turning off "Hide Completed".</p></div>`
          }
        </div>
      `;
    }

    if (totalRendered === 0 && !html) {
      html = `
        <div class="chapter-section">
          <div class="empty-state vice-glass">
            <h3>NO MISSABLES MATCH YOUR FILTERS</h3>
            <p>All caught up, or try resetting your active search and category filters.</p>
          </div>
        </div>
      `;
    }

    root.innerHTML = html;
  }

  function renderAll() {
    updateHudStats();
    renderChapterTabs();
    renderContent();
  }

  // Actions
  function toggleItem(itemId) {
    const wasDone = Boolean(state.completed[itemId]);
    if (wasDone) {
      delete state.completed[itemId];
    } else {
      state.completed[itemId] = true;
    }
    persistState(true);
    renderAll();

    if (!wasDone) {
      const item = ALL_ITEMS.find((i) => i.id === itemId);
      if (item) {
        const ch = DATA.chapters.find((c) => c.id === item.chapter);
        const chSt = ch ? getChapterStats(ch) : null;
        if (chSt && chSt.done === chSt.total) {
          showToast(`🌴 ${ch.code} "${ch.name}" 100% CLEARED!`);
        } else {
          showToast(`✓ Checked off: ${item.title}`);
        }
      }
    }
  }

  function toggleSaveCheckpoint(saveId) {
    const cp = DATA.saveCheckpoints.find((s) => s.id === saveId);
    const existing = state.saves[saveId] || { done: false, slot: cp ? cp.slotHint : 'Slot', note: '' };
    existing.done = !existing.done;
    state.saves[saveId] = existing;
    persistState(true);
    renderAll();
    showToast(existing.done ? '💾 Manual save checkpoint secured!' : 'Manual save unmarked');
  }

  // Modals
  function openModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.add('open');
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (el) el.classList.remove('open');
  }

  function updateAuthModalView() {
    const loggedOut = document.getElementById('auth-logged-out');
    const loggedIn = document.getElementById('auth-logged-in');
    if (session) {
      loggedOut.style.display = 'none';
      loggedIn.style.display = 'block';
      document.getElementById('auth-connected-user').textContent = '@' + session.username;
      const syncText = lastSyncedAt
        ? `Last synced: ${new Date(lastSyncedAt).toLocaleTimeString()}`
        : 'Connected to Cloudflare KV';
      document.getElementById('auth-last-sync').textContent = syncText;
    } else {
      loggedOut.style.display = 'block';
      loggedIn.style.display = 'none';
    }
  }

  function setAuthError(msg) {
    const el = document.getElementById('auth-error');
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
    } else {
      el.style.display = 'block';
      el.textContent = msg;
    }
  }

  // Event Wiring
  function bindEvents() {
    // Chapter tabs delegation
    document.getElementById('chapter-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn) return;
      activeTab = btn.getAttribute('data-tab');
      renderAll();
    });

    // Main content delegation (clicks)
    document.getElementById('content-root').addEventListener('click', (e) => {
      const toggleItemEl = e.target.closest('[data-toggle-item]');
      if (toggleItemEl) {
        toggleItem(toggleItemEl.getAttribute('data-toggle-item'));
        return;
      }

      const expandEl = e.target.closest('[data-expand-item]');
      if (expandEl) {
        const id = expandEl.getAttribute('data-expand-item');
        if (expandedIds.has(id)) expandedIds.delete(id);
        else expandedIds.add(id);
        renderContent();
        return;
      }

      const spoilerEl = e.target.closest('[data-reveal-spoiler]');
      if (spoilerEl && spoilerEl.classList.contains('spoiler-blur')) {
        const id = spoilerEl.getAttribute('data-reveal-spoiler');
        revealedSpoilers.add(id);
        spoilerEl.classList.add('revealed');
        return;
      }

      const toggleSaveEl = e.target.closest('[data-toggle-save]');
      if (toggleSaveEl) {
        toggleSaveCheckpoint(toggleSaveEl.getAttribute('data-toggle-save'));
        return;
      }
    });

    // Personal note & save slot input delegation
    let noteDebounce = null;
    document.getElementById('content-root').addEventListener('input', (e) => {
      const noteId = e.target.getAttribute('data-note-item');
      if (noteId) {
        const val = e.target.value;
        if (val.trim()) state.notes[noteId] = val;
        else delete state.notes[noteId];
        clearTimeout(noteDebounce);
        noteDebounce = setTimeout(() => persistState(true), 400);
        return;
      }

      const saveSlotId = e.target.getAttribute('data-save-slot');
      if (saveSlotId) {
        const existing = state.saves[saveSlotId] || { done: false, slot: '', note: '' };
        existing.slot = e.target.value;
        state.saves[saveSlotId] = existing;
        clearTimeout(noteDebounce);
        noteDebounce = setTimeout(() => persistState(true), 400);
        return;
      }

      const saveNoteId = e.target.getAttribute('data-save-note');
      if (saveNoteId) {
        const existing = state.saves[saveNoteId] || { done: false, slot: '', note: '' };
        existing.note = e.target.value;
        state.saves[saveNoteId] = existing;
        clearTimeout(noteDebounce);
        noteDebounce = setTimeout(() => persistState(true), 400);
      }
    });

    // Filter controls
    document.getElementById('search-input').addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderContent();
    });

    document.getElementById('filter-category').addEventListener('change', (e) => {
      filterCategory = e.target.value;
      renderContent();
    });

    document.getElementById('filter-risk').addEventListener('change', (e) => {
      filterRisk = e.target.value;
      renderContent();
    });

    document.getElementById('filter-character').addEventListener('change', (e) => {
      filterCharacter = e.target.value;
      renderContent();
    });

    document.getElementById('btn-hide-done').addEventListener('click', (e) => {
      hideCompleted = !hideCompleted;
      e.currentTarget.classList.toggle('active-cyan', hideCompleted);
      renderContent();
    });

    document.getElementById('btn-spoiler-safe').addEventListener('click', (e) => {
      spoilerSafe = !spoilerSafe;
      e.currentTarget.classList.toggle('active', spoilerSafe);
      renderContent();
      showToast(spoilerSafe ? '🛡️ Spoiler-Safe blur enabled' : '👀 Full walkthrough details visible');
    });

    // Header buttons
    document.getElementById('btn-cloud-sync').addEventListener('click', () => {
      setAuthError('');
      updateAuthModalView();
      openModal('modal-auth');
    });

    document.getElementById('btn-install-app').addEventListener('click', () => openModal('modal-pwa'));
    document.getElementById('btn-settings').addEventListener('click', () => openModal('modal-settings'));

    // Modal close buttons & backdrop clicks
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.getAttribute('data-close-modal')));
    });

    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.remove('open');
      });
    });

    // Auth mode tabs
    document.getElementById('tab-login').addEventListener('click', () => {
      authMode = 'login';
      document.getElementById('tab-login').classList.add('active');
      document.getElementById('tab-register').classList.remove('active');
      document.getElementById('auth-submit-btn').textContent = 'Sign In & Sync';
      setAuthError('');
    });

    document.getElementById('tab-register').addEventListener('click', () => {
      authMode = 'register';
      document.getElementById('tab-register').classList.add('active');
      document.getElementById('tab-login').classList.remove('active');
      document.getElementById('auth-submit-btn').textContent = 'Create Sync Profile';
      setAuthError('');
    });

    // Auth form submit
    document.getElementById('auth-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      setAuthError('');
      const username = document.getElementById('auth-username').value.trim();
      const pin = document.getElementById('auth-pin').value.trim();
      const btn = document.getElementById('auth-submit-btn');
      const prevText = btn.textContent;
      btn.disabled = true;
      btn.textContent = 'Connecting...';

      try {
        const endpoint = authMode === 'register' ? '/api/auth/register' : '/api/auth/login';
        const payload = authMode === 'register' ? { username, pin, state } : { username, pin };
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          setAuthError(data.error || 'Authentication failed.');
          return;
        }

        saveSession({ username: data.username, token: data.token });
        if (data.state && typeof data.state === 'object' && authMode === 'login') {
          state = {
            completed: data.state.completed || {},
            notes: data.state.notes || {},
            saves: data.state.saves || {},
            updatedAt: data.state.updatedAt || data.updatedAt || Date.now(),
          };
          persistState(false);
          renderAll();
        }
        lastSyncedAt = Date.now();
        updateAuthModalView();
        closeModal('modal-auth');
        document.getElementById('auth-pin').value = '';
        showToast(authMode === 'register' ? `🌴 Profile @${data.username} created!` : `🌴 Welcome back, @${data.username}!`);
      } catch {
        setAuthError('Network error reaching Cloudflare Sync API.');
      } finally {
        btn.disabled = false;
        btn.textContent = prevText;
      }
    });

    // Force Sync & Logout
    document.getElementById('btn-force-sync').addEventListener('click', () => cloudPull(false));

    document.getElementById('btn-logout').addEventListener('click', async () => {
      if (session) {
        try {
          await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { Authorization: `Bearer ${session.token}` },
          });
        } catch {
          // ignore
        }
      }
      saveSession(null);
      updateAuthModalView();
      closeModal('modal-auth');
      showToast('Signed out (local progress kept)');
    });

    // Settings Actions: Export, Import, Expand All, Reset
    document.getElementById('btn-export-json').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `gta6-missables-${session ? session.username : 'backup'}-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      showToast('Backup JSON downloaded');
    });

    document.getElementById('input-import-json').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = (ev) => {
        try {
          const parsed = JSON.parse(String(ev.target.result));
          if (!parsed || typeof parsed.completed !== 'object') {
            throw new Error('Invalid format');
          }
          state = {
            completed: parsed.completed || {},
            notes: parsed.notes || {},
            saves: parsed.saves || {},
            updatedAt: Date.now(),
          };
          persistState(true);
          renderAll();
          closeModal('modal-settings');
          showToast('Backup restored successfully!');
        } catch {
          showToast('Invalid JSON backup file');
        }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    document.getElementById('btn-expand-all').addEventListener('click', () => {
      if (expandedIds.size > 0) {
        expandedIds.clear();
      } else {
        ALL_ITEMS.forEach((it) => expandedIds.add(it.id));
      }
      renderContent();
      closeModal('modal-settings');
    });

    document.getElementById('btn-reset-progress').addEventListener('click', () => {
      if (!confirm('Reset all GTA VI checkmarks, notes, and save checkpoints?')) return;
      state = getDefaultState();
      persistState(true);
      renderAll();
      closeModal('modal-settings');
      showToast('Tracker progress reset');
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && session) {
        cloudPull(true);
      }
    });
  }

  // Boot
  generateNeonAppIcon();
  bindEvents();
  updateSyncHeader();
  renderAll();
  if (session) {
    cloudPull(true);
  }
})();
