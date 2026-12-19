// =========================================================
// LEONIDA INTERACTIVE MAP — HIGH-RES TILE & MARKER ENGINE
// =========================================================

const MAP_SIZE = 4096; // 4096 x 4096 high-resolution coordinate space
const STORAGE_KEY = 'leonida_map_state_v1';

const CATEGORIES = {
  landmarks:    { name: 'Landmarks & POIs',     color: '#00e5ff', icon: '★' },
  safehouses:   { name: 'Safehouses & Garages', color: '#22c55e', icon: '⌂' },
  collectibles: { name: 'Collectibles',         color: '#eab308', icon: '◆' },
  stunt_jumps:  { name: 'Stunt Jumps',          color: '#f97316', icon: '⚡' },
  activities:   { name: 'Side Activities',      color: '#a855f7', icon: '◎' },
  weapons:      { name: 'Weapons & Gear',       color: '#ef4444', icon: '✚' },
  shops:        { name: 'Shops & Services',     color: '#3b82f6', icon: '$' },
  custom:       { name: 'Custom Pins',          color: '#ff4fa3', icon: '●' }
};

let state = {
  found: {},
  hiddenCategories: {},
  customPins: []
};

let allLocations = [];
let markerLayers = {};
let addPinMode = false;

// Load saved state
function loadState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (saved) state = { ...state, ...saved };
  } catch (e) {
    console.warn('Could not load saved state:', e);
  }
}

function saveState() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

// Initialize Leaflet with CRS.Simple (pixel-accurate game map space)
loadState();

const map = L.map('map', {
  crs: L.CRS.Simple,
  minZoom: -2,
  maxZoom: 3,
  zoomSnap: 0.25,
  zoomControl: true,
  attributionControl: false
});

const bounds = [[0, 0], [MAP_SIZE, MAP_SIZE]];
map.fitBounds(bounds);

// =========================================================
// HIGH-RES PROCEDURAL TILE LAYER (Canvas)
// To use your own exported map tiles from GitHub/Photoshop:
// replace this layer with:
// L.tileLayer('tiles/{z}/{x}/{y}.png', { noWrap: true, bounds }).addTo(map);
// =========================================================
const HighResAtlasLayer = L.GridLayer.extend({
  createTile: function (coords) {
    const tile = document.createElement('canvas');
    const size = this.getTileSize();
    tile.width = size.x;
    tile.height = size.y;
    const ctx = tile.getContext('2d');

    const scale = Math.pow(2, coords.z);
    const tileOriginX = coords.x * size.x;
    const tileOriginY = coords.y * size.y;

    // Deep ocean base
    ctx.fillStyle = '#0b1e2e';
    ctx.fillRect(0, 0, size.x, size.y);

    // Subtle nautical grid
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.06)';
    ctx.lineWidth = 1;
    const gridStep = 128 * scale;
    if (gridStep >= 16) {
      const startX = -(tileOriginX % gridStep);
      const startY = -(tileOriginY % gridStep);
      ctx.beginPath();
      for (let x = startX; x < size.x; x += gridStep) {
        ctx.moveTo(x, 0); ctx.lineTo(x, size.y);
      }
      for (let y = startY; y < size.y; y += gridStep) {
        ctx.moveTo(0, y); ctx.lineTo(size.x, y);
      }
      ctx.stroke();
    }

    // Helper: convert world (0..4096, y-up) to tile pixel space
    const wx = (x) => (x * scale) - tileOriginX;
    const wy = (y) => ((MAP_SIZE - y) * scale) - tileOriginY;

    // Draw landmass polygon (Leonida mainland)
    ctx.fillStyle = '#182430';
    ctx.strokeStyle = '#2d4b5e';
    ctx.lineWidth = Math.max(1.5, 4 * scale);
    ctx.beginPath();
    const mainland = [
      [500, 3800], [1800, 3900], [2900, 3700], [3450, 3200],
      [3550, 2300], [3350, 1550], [3000, 1150], [2600, 1200],
      [2100, 1100], [1500, 1200], [900, 1450], [500, 2200],
      [380, 3000]
    ];
    mainland.forEach(([x, y], i) => {
      if (i === 0) ctx.moveTo(wx(x), wy(y));
      else ctx.lineTo(wx(x), wy(y));
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Vice City Beach barrier island
    ctx.fillStyle = '#21303f';
    ctx.beginPath();
    const beach = [[3480, 2900], [3680, 2850], [3720, 1950], [3520, 1900]];
    beach.forEach(([x, y], i) => i === 0 ? ctx.moveTo(wx(x), wy(y)) : ctx.lineTo(wx(x), wy(y)));
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Leonida Keys chain
    const keys = [
      [2850, 950, 90], [2600, 820, 110], [2300, 740, 120],
      [1980, 650, 100], [1680, 560, 140]
    ];
    keys.forEach(([x, y, r]) => {
      ctx.beginPath();
      ctx.ellipse(wx(x), wy(y), r * scale, (r * 0.42) * scale, -0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });

    // Lake Leonida
    ctx.fillStyle = '#0e283d';
    ctx.beginPath();
    ctx.ellipse(wx(1850), wy(2550), 420 * scale, 260 * scale, 0.15, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#1f455c';
    ctx.stroke();

    // Highway network
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = Math.max(1, 3 * scale);
    ctx.beginPath();
    // East-West highway
    ctx.moveTo(wx(600), wy(2300));
    ctx.lineTo(wx(3450), wy(2300));
    // North-South highway
    ctx.moveTo(wx(3050), wy(3500));
    ctx.lineTo(wx(3050), wy(1200));
    // Overseas causeway to Keys
    ctx.moveTo(wx(2900), wy(1180));
    ctx.lineTo(wx(1680), wy(560));
    ctx.stroke();

    return tile;
  }
});

new HighResAtlasLayer({ tileSize: 256, maxNativeZoom: 3 }).addTo(map);

// =========================================================
// LOAD DATA & RENDER MARKERS
// =========================================================
async function initData() {
  try {
    const res = await fetch('data/locations.json');
    allLocations = await res.json();
  } catch {
    // Fallback sample if opened locally without a server
    allLocations = [
      { id: 'vc-downtown', name: 'Downtown Vice City', category: 'landmarks', region: 'Vice City', x: 3250, y: 2450, desc: 'Financial skyline and neon waterfront core.' },
      { id: 'ocean-beach', name: 'Ocean Beach Strip', category: 'landmarks', region: 'Vice Beach', x: 3600, y: 2350, desc: 'Art Deco hotels and boardwalk along the Atlantic.' },
      { id: 'starfish-house', name: 'Starfish Safehouse', category: 'safehouses', region: 'Vice City', x: 3420, y: 2220, desc: 'Starter safehouse with garage and save point.' },
      { id: 'mount-kalaga', name: 'Mount Kalaga Peak', category: 'landmarks', region: 'North Leonida', x: 1350, y: 3450, desc: 'Highest elevation point with scenic overlook.' },
      { id: 'port-gellhorn', name: 'Port Gellhorn Docks', category: 'shops', region: 'Kelly County', x: 820, y: 2150, desc: 'Industrial port town and black market hub.' },
      { id: 'grassrivers-camp', name: 'Grassrivers Airboat Dock', category: 'activities', region: 'Grassrivers', x: 2150, y: 1550, desc: 'Airboat races and wetland wildlife spotting.' },
      { id: 'keys-bridge-jump', name: 'Seven-Mile Bridge Jump', category: 'stunt_jumps', region: 'Leonida Keys', x: 2300, y: 760, desc: 'Ramp over the damaged causeway span.' }
    ];
  }

  Object.keys(CATEGORIES).forEach(cat => {
    markerLayers[cat] = L.layerGroup().addTo(map);
  });

  renderMarkers();
  renderSidebar();
  updateProgress();
}

function createMarkerIcon(category, isFound) {
  const cat = CATEGORIES[category] || CATEGORIES.custom;
  return L.divIcon({
    className: '',
    html: `<div class="custom-marker ${isFound ? 'found' : ''}" style="width:26px;height:26px;background:${cat.color};color:#000;font-size:13px;font-weight:bold;">${cat.icon}</div>`,
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    popupAnchor: [0, -14]
  });
}

function renderMarkers(searchQuery = '') {
  Object.values(markerLayers).forEach(layer => layer.clearLayers());
  const q = searchQuery.trim().toLowerCase();

  const combined = [...allLocations, ...state.customPins];

  combined.forEach(loc => {
    if (state.hiddenCategories[loc.category]) return;
    if (q && !loc.name.toLowerCase().includes(q) && !(loc.region || '').toLowerCase().includes(q)) return;

    const isFound = !!state.found[loc.id];
    const marker = L.marker([loc.y, loc.x], { icon: createMarkerIcon(loc.category, isFound) });

    const isCustom = loc.category === 'custom';
    marker.bindPopup(`
      <div class="popup-title">${loc.name}</div>
      <div class="popup-meta">${CATEGORIES[loc.category]?.name || 'Location'} • ${loc.region || 'Leonida'} (${Math.round(loc.x)}, ${Math.round(loc.y)})</div>
      <div class="popup-desc">${loc.desc || 'No description provided.'}</div>
      <div class="popup-actions">
        <button class="btn-sm ${isFound ? '' : 'btn-accent'}" onclick="toggleFound('${loc.id}')">
          ${isFound ? 'Mark Unfound' : 'Mark Found'}
        </button>
        ${isCustom ? `<button class="btn-sm btn-danger" onclick="deleteCustomPin('${loc.id}')">Delete</button>` : ''}
      </div>
    `);

    marker.addTo(markerLayers[loc.category]);
  });
}

window.toggleFound = function (id) {
  state.found[id] = !state.found[id];
  saveState();
  renderMarkers(document.getElementById('search-input').value);
  renderSidebar(document.getElementById('search-input').value);
  updateProgress();
};

window.deleteCustomPin = function (id) {
  state.customPins = state.customPins.filter(p => p.id !== id);
  delete state.found[id];
  saveState();
  renderMarkers(document.getElementById('search-input').value);
  renderSidebar(document.getElementById('search-input').value);
  updateProgress();
};

function updateProgress() {
  const total = allLocations.length;
  const foundCount = allLocations.filter(l => state.found[l.id]).length;
  const pct = total ? Math.round((foundCount / total) * 100) : 0;
  document.getElementById('progress-text').textContent = `${foundCount} / ${total} (${pct}%)`;
  document.getElementById('progress-bar-fill').style.width = `${pct}%`;
}

// =========================================================
// SIDEBAR UI
// =========================================================
function renderSidebar(searchQuery = '') {
  const container = document.getElementById('category-list');
  container.innerHTML = '';
  const q = searchQuery.trim().toLowerCase();
  const combined = [...allLocations, ...state.customPins];

  Object.entries(CATEGORIES).forEach(([key, cat]) => {
    const items = combined.filter(l =>
      l.category === key &&
      (!q || l.name.toLowerCase().includes(q) || (l.region || '').toLowerCase().includes(q))
    );
    if (key === 'custom' && items.length === 0) return;

    const foundInCat = items.filter(i => state.found[i.id]).length;
    const isHidden = !!state.hiddenCategories[key];

    const group = document.createElement('div');
    group.className = 'category-group' + (q ? ' expanded' : '');

    group.innerHTML = `
      <div class="category-header">
        <div class="cat-left">
          <span class="cat-dot" style="background:${cat.color}; opacity:${isHidden ? 0.3 : 1}"></span>
          <span style="opacity:${isHidden ? 0.5 : 1}">${cat.name}</span>
        </div>
        <div class="cat-right">
          <span>${foundInCat}/${items.length}</span>
          <button class="btn-sm" data-toggle="${key}">${isHidden ? 'Show' : 'Hide'}</button>
        </div>
      </div>
      <div class="category-items"></div>
    `;

    group.querySelector('.category-header').addEventListener('click', (e) => {
      if (e.target.dataset.toggle) {
        state.hiddenCategories[key] = !state.hiddenCategories[key];
        saveState();
        renderMarkers(document.getElementById('search-input').value);
        renderSidebar(document.getElementById('search-input').value);
        return;
      }
      group.classList.toggle('expanded');
    });

    const itemsBox = group.querySelector('.category-items');
    items.forEach(loc => {
      const row = document.createElement('div');
      row.className = 'loc-item' + (state.found[loc.id] ? ' found' : '');
      row.innerHTML = `<span class="loc-name">${loc.name}</span><span>${loc.region || ''}</span>`;
      row.addEventListener('click', () => {
        map.setView([loc.y, loc.x], 1.5, { animate: true });
      });
      itemsBox.appendChild(row);
    });

    container.appendChild(group);
  });
}

// =========================================================
// EVENTS: SEARCH, PINNING, SIDEBAR, EXPORT
// =========================================================
map.on('mousemove', (e) => {
  document.getElementById('coords-display').textContent =
    `X: ${Math.round(e.latlng.lng)} | Y: ${Math.round(e.latlng.lat)}`;
});

function promptAddPin(latlng) {
  const name = prompt('Enter custom pin name:');
  if (!name) return;
  const desc = prompt('Enter optional description:') || '';
  const newPin = {
    id: 'pin-' + Date.now(),
    name,
    desc,
    category: 'custom',
    region: 'Custom Pin',
    x: Math.round(latlng.lng),
    y: Math.round(latlng.lat)
  };
  state.customPins.push(newPin);
  saveState();
  renderMarkers(document.getElementById('search-input').value);
  renderSidebar(document.getElementById('search-input').value);
}

map.on('contextmenu', (e) => promptAddPin(e.latlng));
map.on('click', (e) => {
  if (addPinMode) {
    promptAddPin(e.latlng);
    addPinMode = false;
    document.getElementById('btn-add-pin').classList.remove('active');
  }
});

document.getElementById('btn-add-pin').addEventListener('click', (e) => {
  addPinMode = !addPinMode;
  e.target.classList.toggle('active', addPinMode);
});

document.getElementById('search-input').addEventListener('input', (e) => {
  renderMarkers(e.target.value);
  renderSidebar(e.target.value);
});

document.getElementById('btn-show-all').addEventListener('click', () => {
  state.hiddenCategories = {};
  saveState();
  renderMarkers(document.getElementById('search-input').value);
  renderSidebar(document.getElementById('search-input').value);
});

document.getElementById('btn-hide-all').addEventListener('click', () => {
  Object.keys(CATEGORIES).forEach(k => state.hiddenCategories[k] = true);
  saveState();
  renderMarkers(document.getElementById('search-input').value);
  renderSidebar(document.getElementById('search-input').value);
});

document.getElementById('btn-reset').addEventListener('click', () => {
  if (!confirm('Reset all found progress and custom pins?')) return;
  state = { found: {}, hiddenCategories: {}, customPins: [] };
  saveState();
  renderMarkers();
  renderSidebar();
  updateProgress();
});

document.getElementById('btn-export').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'leonida-map-backup.json';
  a.click();
});

document.getElementById('toggle-sidebar').addEventListener('click', () => {
  document.getElementById('sidebar').classList.add('collapsed');
  document.getElementById('open-sidebar-btn').classList.remove('hidden');
});

document.getElementById('open-sidebar-btn').addEventListener('click', () => {
  document.getElementById('sidebar').classList.remove('collapsed');
  document.getElementById('open-sidebar-btn').classList.add('hidden');
});

initData();
