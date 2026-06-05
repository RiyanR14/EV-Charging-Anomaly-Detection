/* ── Navigation ─────────────────────────────────────────────────────────────── */
const PAGE_TITLES = {
  home:"Home", iotlive:"IoT-Live", live:"Live Simulation",
  analyze:"CSV Analysis", stations:"Multi-Station", metrics:"Model Metrics",
  timeline:"History Timeline",
  alerts:"Alert Centre", report:"PDF Report", settings:"Settings"
};

function navigate(id) {
  document.querySelectorAll(".page").forEach(p => p.classList.remove("active"));
  document.querySelectorAll(".nav-link").forEach(l => l.classList.remove("active"));
  const page = document.getElementById(`page-${id}`);
  if (page) page.classList.add("active");
  const link = document.querySelector(`[data-page="${id}"]`);
  if (link) link.classList.add("active");
  const titleEl = document.getElementById("topbarTitle");
  if (titleEl) titleEl.textContent = PAGE_TITLES[id] || id;
  // Lazy-load
  if (id === "iotlive")   initIoTLivePage();
  if (id === "metrics")   loadMetrics();
  if (id === "stations")  loadStations();
  if (id === "alerts")    loadAlerts();
  if (id === "settings")  loadSysinfo();
  if (id === "live") {
    // Always land on Live Monitor tab; init simulator only if already on that tab
    switchLiveTab('monitor',
      document.querySelector('#liveTabBar .tab-btn'));
  }
  if (id === "timeline")  loadTimeline();
}

document.querySelectorAll(".nav-link").forEach(l => {
  l.addEventListener("click", e => { e.preventDefault(); navigate(l.dataset.page); });
});

function toggleSidebar() {
  const sb = document.getElementById("sidebar");
  const mn = document.getElementById("mainContent");
  if (window.innerWidth <= 768) sb.classList.toggle("open");
  else { sb.classList.toggle("collapsed"); mn.classList.toggle("expanded"); }
}

/* ── Toast ───────────────────────────────────────────────────────────────────── */
let _toastTimer;
function toast(msg, color) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.style.borderColor = color || "var(--border2)";
  t.classList.add("show");
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
}

/* ── Model status ────────────────────────────────────────────────────────────── */
async function checkStatus() {
  try {
    const r = await fetch("/api/status");
    const d = await r.json();
    const dot    = document.getElementById("statusDot");
    const txt    = document.getElementById("statusText");
    const badge  = document.getElementById("modelBadge");
    const status = document.getElementById("sidebarStatus");
    if (d.ready) {
      dot.className   = "status-dot ready";
      txt.textContent = `F1: ${d.f1}  Acc: ${d.accuracy}`;
      badge.textContent = `✅ F1: ${d.f1}`;
      badge.className = "model-badge ready";
      status.classList.add("ready");
    } else {
      dot.className   = "status-dot error";
      txt.textContent = "Model not ready";
    }
  } catch(e) {}
}

/* ── Helpers ─────────────────────────────────────────────────────────────────── */
const FC = {
  normal:"#22c55e", overcurrent:"#ef4444", overheating:"#f97316",
  power_theft:"#a855f7", connector_failure:"#3b82f6", unknown:"#6b7280"
};
const FI = {
  normal:"✅", overcurrent:"⚡", overheating:"🌡️",
  power_theft:"🔓", connector_failure:"🔌", unknown:"❓"
};

function sevClass(s) {
  return {CRITICAL:"alert-critical", WARNING:"alert-warning", INFO:"alert-info"}[s] || "alert-info";
}
function sevPill(s) {
  return `<span class="severity-pill sev-${s}">${s}</span>`;
}
function fi(f) { return FI[f] || "❓"; }
function fmtFault(f) { return (f||"").replace(/_/g," "); }

/* Animate metric bar fills after insert */
function animateBars() {
  requestAnimationFrame(() => {
    document.querySelectorAll(".metric-bar-fill[data-w]").forEach(el => {
      el.style.width = el.dataset.w + "%";
      el.removeAttribute("data-w");
    });
  });
}

/* ══════════════════════════════════════════════════════════════════════════════
   OVERVIEW
══════════════════════════════════════════════════════════════════════════════ */
let _overviewLoaded = false;
let _overviewCharts = [];

async function loadOverview(force=false) {
  if (_overviewLoaded && !force) return;
  _overviewLoaded = false;
  _overviewCharts.forEach(c => c.destroy());
  _overviewCharts = [];
  const el = document.getElementById("overviewContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Running analysis…</p></div>';
  try {
    const r = await fetch("/api/overview");
    const d = await r.json();
    _overviewLoaded = true;

    const faultRows = Object.entries(d.fault_dist||{})
      .map(([k,v]) => `<tr><td>${fi(k)} ${fmtFault(k)}</td><td style="font-family:var(--mono);text-align:right">${v}</td></tr>`).join("");

    el.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-val">${d.total}</div><div class="kpi-lbl">Total Records</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${d.n_anom}</div><div class="kpi-lbl">Anomalies (${d.anom_pct}%)</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--green)">${d.total-d.n_anom}</div><div class="kpi-lbl">Normal</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${d.n_crit}</div><div class="kpi-lbl">🔴 Critical</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--yellow)">${d.n_warn}</div><div class="kpi-lbl">🟡 Warning</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--accent2)">${d.f1}</div><div class="kpi-lbl">Model F1</div></div>
      </div>
      <div class="chart-grid-2">
        <div class="section-card">
          <h3 class="section-title">Reconstruction Error</h3>
          <canvas id="reconChart" height="160"></canvas>
        </div>
        <div class="section-card">
          <h3 class="section-title">Fault Distribution</h3>
          <canvas id="faultPieChart" height="160"></canvas>
        </div>
      </div>
      <div class="section-card">
        <h3 class="section-title">Sensor Readings</h3>
        <canvas id="sensorChart" height="110"></canvas>
      </div>
      <div class="section-card">
        <h3 class="section-title">Fault Breakdown</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Fault Type</th><th style="text-align:right">Count</th></tr></thead>
            <tbody>${faultRows}</tbody>
          </table>
        </div>
      </div>`;

    const co = {responsive:true, animation:{duration:800,easing:"easeOutQuart"},
                plugins:{legend:{labels:{color:"#94a3b8",font:{size:11},usePointStyle:true}}},
                scales:{x:{ticks:{color:"#64748b",maxTicksLimit:10},grid:{color:"#1e2d45"}},
                        y:{ticks:{color:"#64748b"},grid:{color:"#1e2d45"}}}};

    const rc = new Chart(document.getElementById("reconChart"),{
      type:"line",
      data:{labels:d.recon_line.map((_,i)=>i),
            datasets:[
              {label:"Error",data:d.recon_line,borderColor:"#3b82f6",borderWidth:1.5,pointRadius:0,fill:true,
               backgroundColor:"rgba(59,130,246,0.06)",tension:0.35},
              {label:"Threshold",data:Array(d.recon_line.length).fill(d.threshold),
               borderColor:"#f97316",borderWidth:1.5,borderDash:[6,4],pointRadius:0,fill:false},
            ]},
      options:{...co,plugins:{...co.plugins,tooltip:{callbacks:{label:c=>`${c.dataset.label}: ${c.parsed.y?.toFixed(5)}`}}}}
    });

    const pc = new Chart(document.getElementById("faultPieChart"),{
      type:"doughnut",
      data:{labels:Object.keys(d.fault_dist),
            datasets:[{data:Object.values(d.fault_dist),
              backgroundColor:Object.keys(d.fault_dist).map(k=>FC[k]||"#6b7280"),
              borderColor:"#111827",borderWidth:3,hoverBorderWidth:4}]},
      options:{responsive:true,animation:{duration:900,easing:"easeOutQuart"},
               plugins:{legend:{position:"bottom",labels:{color:"#94a3b8",font:{size:11},usePointStyle:true}}}}
    });

    const colors=["#3b82f6","#22c55e","#f97316","#a855f7"];
    const sc = new Chart(document.getElementById("sensorChart"),{
      type:"line",
      data:{labels:Object.values(d.sensor_data)[0]?.map((_,i)=>i)||[],
            datasets:Object.keys(d.sensor_data).map((n,i)=>({
              label:n,data:d.sensor_data[n],borderColor:colors[i],
              borderWidth:1.5,pointRadius:0,fill:false,tension:0.3
            }))},
      options:co
    });
    _overviewCharts = [rc,pc,sc];
  } catch(e) {
    el.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">Error: ${e.message}</p></div>`;
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   LIVE SIMULATION
══════════════════════════════════════════════════════════════════════════════ */
let _liveRunning = false, _liveInterval = null, _liveChart = null;
let _allAlerts = [];

function initLiveChart() {
  if (_liveChart) return;
  _liveChart = new Chart(document.getElementById("liveChart"),{
    type:"line",
    data:{labels:[],datasets:[
      {label:"Voltage (V)", data:[],borderColor:"#3b82f6",borderWidth:2,pointRadius:0,fill:false,tension:0.3,yAxisID:"y"},
      {label:"Current (A)", data:[],borderColor:"#22c55e",borderWidth:2,pointRadius:0,fill:false,tension:0.3,yAxisID:"y"},
      {label:"Temp (°C)",   data:[],borderColor:"#f97316",borderWidth:2,pointRadius:0,fill:false,tension:0.3,yAxisID:"y"},
      {label:"Power (kW)",  data:[],borderColor:"#a855f7",borderWidth:2,pointRadius:0,fill:false,tension:0.3,yAxisID:"y2"},
    ]},
    options:{
      responsive:true, animation:false,
      plugins:{legend:{labels:{color:"#94a3b8",font:{size:11},usePointStyle:true}}},
      scales:{
        y: {ticks:{color:"#64748b"},grid:{color:"#1e2d45"}},
        y2:{ticks:{color:"#64748b"},grid:{display:false},position:"right"},
        x: {ticks:{color:"#64748b",maxTicksLimit:12},grid:{color:"rgba(30,45,69,.5)"}},
      }
    }
  });
}

function toggleLive() {
  if (_liveRunning) {
    _liveRunning = false; clearInterval(_liveInterval);
    document.getElementById("liveStartBtn").textContent = "▶ Start";
    const pill = document.getElementById("liveIndicator");
    pill.textContent = ""; pill.classList.remove("active");
  } else {
    _liveRunning = true; initLiveChart();
    document.getElementById("liveStartBtn").textContent = "⏸ Pause";
    const pill = document.getElementById("liveIndicator");
    pill.textContent = "LIVE"; pill.classList.add("active");
    _liveInterval = setInterval(liveTick, 1100);
    liveTick();
  }
}


async function resetLive() {
  if (_liveRunning) toggleLive();
  await fetch("/api/live/reset",{method:"POST"});
  _allAlerts = [];
  if (_liveChart) {
    _liveChart.data.labels = [];
    _liveChart.data.datasets.forEach(ds => ds.data = []);
    _liveChart.update();
  }
  ["kv-v","kv-a","kv-t","kv-p"].forEach(id => {
    document.getElementById(id).textContent = "—";
    document.getElementById(id).style.color = "";
  });
  document.getElementById("liveAlerts").innerHTML =
    '<p class="muted">No anomalies yet — inject a fault and press Start.</p>';
  toast("Live session reset");
}

/* ══════════════════════════════════════════════════════════════════════════════
   CSV ANALYSIS
══════════════════════════════════════════════════════════════════════════════ */
function handleDrop(e) {
  e.preventDefault();
  document.getElementById("uploadZone").classList.remove("drag");
  const file = e.dataTransfer.files[0];
  if (file && file.name.endsWith(".csv")) {
    const dt = new DataTransfer(); dt.items.add(file);
    document.getElementById("csvInput").files = dt.files;
    analyzeCSV(document.getElementById("csvInput"));
  } else toast("Please drop a CSV file","var(--yellow)");
}


let _stationChart = null;
let _leafletMap   = null;
let _mapMarkers   = {};
let _stationsData = null;
let _sparkCharts  = {};

// Urgency colour helper
const urgColor = {
  IMMEDIATE:"var(--red)", SOON:"var(--yellow)",
  MONITOR:"var(--accent)", ROUTINE:"var(--green)"
};
const trendArrow = t => t==="rising"?"↑ Rising":"improving"===t?"↓ Improving":"→ Stable";
const trendCol   = t => t==="rising"?"var(--red)":t==="improving"?"var(--green)":"var(--text3)";

async function loadStations() {
  const el = document.getElementById("stationsContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading stations…</p></div>';
  try {
    const r = await fetch("/api/stations");
    _stationsData = await r.json();
    renderFleetKpis(_stationsData);
    renderStationGrid(_stationsData);
  } catch(e) {
    el.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

function renderFleetKpis(data) {
  const entries = Object.values(data);
  const total   = entries.length;
  const good    = entries.filter(s=>s.label==="GOOD").length;
  const crit    = entries.filter(s=>s.label==="CRITICAL").length;
  const totAnom = entries.reduce((a,s)=>a+s.n_anom,0);
  const avgScore= Math.round(entries.reduce((a,s)=>a+s.score,0)/Math.max(1,total));

  document.getElementById("fleetKpiBar").innerHTML = `
    <div class="fleet-kpi" style="animation-delay:.05s">
      <div class="fleet-kpi-icon">🏢</div>
      <div><div class="fleet-kpi-val">${total}</div><div class="fleet-kpi-lbl">Total Stations</div></div>
    </div>
    <div class="fleet-kpi" style="animation-delay:.10s">
      <div class="fleet-kpi-icon">✅</div>
      <div><div class="fleet-kpi-val" style="color:var(--green)">${good}</div><div class="fleet-kpi-lbl">Good Health</div></div>
    </div>
    <div class="fleet-kpi" style="animation-delay:.15s">
      <div class="fleet-kpi-icon">🔴</div>
      <div><div class="fleet-kpi-val" style="color:var(--red)">${crit}</div><div class="fleet-kpi-lbl">Critical</div></div>
    </div>
    <div class="fleet-kpi" style="animation-delay:.20s">
      <div class="fleet-kpi-icon">⚠️</div>
      <div><div class="fleet-kpi-val" style="color:var(--yellow)">${totAnom}</div><div class="fleet-kpi-lbl">Total Anomalies</div></div>
    </div>
    <div class="fleet-kpi" style="animation-delay:.25s">
      <div class="fleet-kpi-icon">💯</div>
      <div><div class="fleet-kpi-val" style="color:var(--accent2)">${avgScore}</div><div class="fleet-kpi-lbl">Avg Health Score</div></div>
    </div>`;
}

function renderStationGrid(data) {
  const el      = document.getElementById("stationsContent");
  const entries = Object.entries(data);

  const cards = entries.map(([name,s],i) => {
    const cls    = s.label==="GOOD"?"good":s.label==="DEGRADED"?"degraded":"critical";
    const sc     = s.label==="GOOD"?"var(--green)":s.label==="DEGRADED"?"var(--yellow)":"var(--red)";
    const hbCls  = s.label==="GOOD"?"hb-good":s.label==="DEGRADED"?"hb-degraded":"hb-critical";
    const faults = Object.entries(s.fault_counts||{}).filter(([k])=>k!=="normal")
      .map(([k,v])=>`${fi(k)} ${fmtFault(k)} ×${v}`).join(" · ") || "No faults";
    const id = `spark-${i}`;
    return `
      <div class="station-card ${cls}" style="animation-delay:${i*.07}s;cursor:pointer"
           onclick="openStationModal('${name.replace(/'/g,"\\'")}')">
        <div class="station-name">
          🏢 ${name}<span class="station-heartbeat ${hbCls}"></span>
        </div>
        <div style="display:flex;align-items:baseline;gap:10px;margin-bottom:6px">
          <div class="station-score" style="color:${sc}">${s.score}</div>
          <div>
            <div class="station-label" style="color:${sc}">${s.label}</div>
            <div style="font-size:.7rem;color:var(--text3)">/100 health score</div>
          </div>
        </div>
        <div class="station-stats">
          📊 ${s.total} readings &nbsp;⚠️ ${s.n_anom} anomalies (${s.anom_pct}%)<br>
          🔴 Critical: <b>${s.n_crit}</b> &nbsp;🟡 Warning: <b>${s.n_warn}</b><br>
          <span style="color:var(--text3);font-size:.76rem">${faults}</span>
        </div>
        <canvas class="station-sparkline" id="${id}"></canvas>
        <div class="station-actions" onclick="event.stopPropagation()">
          <button class="btn-ghost" style="font-size:.76rem;padding:4px 10px"
                  onclick="openStationModal('${name.replace(/'/g,"\\'")}')">🔍 Details</button>
          <button class="btn-ghost" style="font-size:.76rem;padding:4px 10px"
                  onclick="deleteStation('${name.replace(/'/g,"\\'")}')">🗑 Remove</button>
        </div>
      </div>`;
  }).join("");

  // Comparison chart
  const names  = entries.map(([n])=>n.replace(/\s*—.*/,"").trim());
  const scores = entries.map(([,s])=>s.score);
  const colors = entries.map(([,s])=>s.label==="GOOD"?"#22c55e":s.label==="DEGRADED"?"#f59e0b":"#ef4444");

  el.innerHTML = `
    <div class="station-grid">${cards}</div>`;

  // Draw sparklines for each station card
  entries.forEach(([name,s],i) => {
    const ctx = document.getElementById(`spark-${i}`);
    if (!ctx) return;
    // Simulated 20-point trend based on health score
    const trend = Array.from({length:20},(_,j)=>{
      const noise = (Math.random()-.5)*4;
      return Math.max(0, Math.min(100, 100-s.score + noise + j*(s.anom_pct/20)));
    });
    const sc = s.label==="GOOD"?"#22c55e":s.label==="DEGRADED"?"#f59e0b":"#ef4444";
    if (_sparkCharts[i]) _sparkCharts[i].destroy();
    _sparkCharts[i] = new Chart(ctx,{
      type:"line",
      data:{labels:trend.map((_,j)=>j),
            datasets:[{data:trend,borderColor:sc,borderWidth:1.5,
              pointRadius:0,fill:true,backgroundColor:sc+"22",tension:0.4}]},
      options:{responsive:true,animation:{duration:800},
               plugins:{legend:{display:false},tooltip:{enabled:false}},
               scales:{x:{display:false},y:{display:false,min:0,max:100}}}
    });
  });
}

/* ── Station drill-down modal ────────────────────────────────────────────────── */
async function openStationModal(name) {
  const modal = document.getElementById("stationModal");
  const box   = document.getElementById("stationModalContent");
  modal.classList.add("open");

  const d = _stationsData?.[name];
  if (!d) { box.innerHTML="<p>Station not found.</p>"; return; }

  const sc      = d.label==="GOOD"?"#22c55e":d.label==="DEGRADED"?"#f59e0b":"#ef4444";
  const faultRows = Object.entries(d.fault_counts||{})
    .map(([k,v])=>`<tr><td>${fi(k)} ${fmtFault(k)}</td>
      <td style="text-align:right;font-family:var(--mono);font-weight:600">${v}</td>
      <td>${sevPill(k==="normal"?"NORMAL":["overcurrent","overheating"].includes(k)?"CRITICAL":"WARNING")}</td></tr>`).join("");

  box.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:20px">
      <div>
        <h2 style="font-size:1.3rem;font-weight:700;margin-bottom:4px">🏢 ${name}</h2>
        <span style="font-size:.82rem;color:var(--text3)">Station Health Report</span>
      </div>
      <div style="text-align:center">
        <div style="font-size:3rem;font-weight:700;font-family:var(--mono);color:${sc};line-height:1">${d.score}</div>
        <div style="font-size:.8rem;color:${sc};font-weight:600">${d.label}</div>
      </div>
    </div>
    <div class="kpi-grid" style="grid-template-columns:repeat(4,1fr)">
      <div class="kpi-card"><div class="kpi-val">${d.total}</div><div class="kpi-lbl">Total</div></div>
      <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${d.n_anom}</div><div class="kpi-lbl">Anomalies</div></div>
      <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${d.n_crit}</div><div class="kpi-lbl">🔴 Critical</div></div>
      <div class="kpi-card"><div class="kpi-val" style="color:var(--yellow)">${d.n_warn}</div><div class="kpi-lbl">🟡 Warning</div></div>
    </div>
    <div class="chart-grid-2" style="margin-top:16px">
      <div class="section-card">
        <h3 class="section-title">Fault Breakdown</h3>
        <div class="table-wrap">
          <table class="data-table">
            <thead><tr><th>Fault</th><th style="text-align:right">Count</th><th>Severity</th></tr></thead>
            <tbody>${faultRows||"<tr><td colspan='3' class='muted'>No faults</td></tr>"}</tbody>
          </table>
        </div>
      </div>
      <div class="section-card">
        <h3 class="section-title">Anomaly Rate</h3>
        <div style="font-size:.82rem;color:var(--text2);margin-bottom:10px">${d.anom_pct}% of all readings</div>
        <div style="background:var(--bg3);border-radius:8px;height:18px;overflow:hidden">
          <div id="modalAnomalyBar" style="height:100%;border-radius:8px;background:${sc};width:0;transition:width 1s cubic-bezier(.4,0,.2,1)"></div>
        </div>
        <p class="muted" style="margin-top:12px">Health score formula:<br>
        100 − (critical × 3) − (warning × 1.5) − (anomaly rate × 0.5)</p>
      </div>
    </div>`;

  // Animate bar after render
  requestAnimationFrame(()=>requestAnimationFrame(()=>{
    const bar = document.getElementById("modalAnomalyBar");
    if (bar) bar.style.width = d.anom_pct+"%";
  }));
}

function closeStationModal(e) {
  if (e && e.target !== document.getElementById("stationModal")) return;
  document.getElementById("stationModal").classList.remove("open");
}

/* ── Leaflet map ─────────────────────────────────────────────────────────────── */
let _mapInitialized = false;
let _mapData = null;

async function initMap() {
  // Fetch fresh map data every time
  try {
    const r = await fetch("/api/stations/map");
    _mapData = await r.json();
  } catch(e) {
    console.error("Map data fetch failed:", e);
    return;
  }

  if (_mapInitialized && _leafletMap) {
    // Already have a map — just refresh markers
    Object.values(_mapMarkers).forEach(m => m.remove());
    _mapMarkers = {};
    Object.entries(_mapData).forEach(([name, d]) => addMapMarker(name, d));
    const latlngs = Object.values(_mapData).map(d => [d.lat, d.lng]);
    if (latlngs.length > 1) _leafletMap.fitBounds(latlngs, {padding:[40,40]});
    setTimeout(() => _leafletMap.invalidateSize(), 100);
    return;
  }

  // Wait a tick for the tab pane to become visible (Leaflet needs real dimensions)
  await new Promise(res => setTimeout(res, 80));

  const container = document.getElementById("stationMap");
  if (!container) return;

  _leafletMap = L.map("stationMap", {
    center: [13.0500, 80.2200], zoom: 12,
    zoomControl: true, attributionControl: false,
  });

  L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 18,
  }).addTo(_leafletMap);

  Object.entries(_mapData).forEach(([name, d]) => addMapMarker(name, d));

  const latlngs = Object.values(_mapData).map(d => [d.lat, d.lng]);
  if (latlngs.length > 1) _leafletMap.fitBounds(latlngs, {padding:[40,40]});

  // Force recalculate size after render
  setTimeout(() => _leafletMap.invalidateSize(), 150);
  _mapInitialized = true;
}

function addMapMarker(name, d) {
  const color  = d.label==="GOOD"?"#22c55e":d.label==="DEGRADED"?"#f59e0b":"#ef4444";
  const pulse  = d.anom_pct > 15 ? "1.2s" : d.anom_pct > 5 ? "2s" : "3.5s";
  const size   = Math.max(18, Math.min(34, 18 + d.score/10));

  // Custom SVG icon with pulsing ring
  const icon = L.divIcon({
    className: "",
    html: `
      <div style="position:relative;width:${size+20}px;height:${size+20}px;
                  display:flex;align-items:center;justify-content:center">
        <div style="position:absolute;width:${size+20}px;height:${size+20}px;
                    border-radius:50%;background:${color};opacity:.25;
                    animation:mapPulse ${pulse} ease-out infinite"></div>
        <div style="position:absolute;width:${size+10}px;height:${size+10}px;
                    border-radius:50%;background:${color};opacity:.15;
                    animation:mapPulse ${pulse} ease-out infinite .4s"></div>
        <div style="width:${size}px;height:${size}px;border-radius:50%;
                    background:${color};border:2.5px solid rgba(255,255,255,.8);
                    box-shadow:0 2px 12px rgba(0,0,0,.5);
                    display:flex;align-items:center;justify-content:center;
                    font-size:${size*.45}px;position:relative;z-index:2">
          ${d.label==="GOOD"?"✅":d.label==="DEGRADED"?"⚠️":"🔴"}
        </div>
      </div>`,
    iconSize:   [size+20, size+20],
    iconAnchor: [(size+20)/2, (size+20)/2],
    popupAnchor:[0, -(size+20)/2],
  });

  const marker = L.marker([d.lat, d.lng], {icon}).addTo(_leafletMap);

  // Popup content
  const faultSummary = Object.entries(d.fault_counts||{})
    .filter(([k])=>k!=="normal").slice(0,3)
    .map(([k,v])=>`${fi(k)} ${fmtFault(k)} ×${v}`).join("<br>") || "No faults";

  const popup = L.popup({maxWidth:260, minWidth:220, closeButton:true}).setContent(`
    <div class="map-popup">
      <div class="map-popup-name">🏢 ${name}</div>
      <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:8px">
        <div class="map-popup-score" style="color:${color}">${d.score}</div>
        <div style="font-size:.8rem;font-weight:600;color:${color}">${d.label}</div>
      </div>
      <div class="map-popup-stats">
        ⚠️ Anomalies: <b>${d.n_anom}</b> (${d.anom_pct}%)<br>
        🔴 Critical: <b>${d.n_crit}</b> &nbsp; 🟡 Warning: <b>${d.n_warn}</b><br>
        ${faultSummary}
      </div>
      <div style="margin-top:10px">
        <div style="font-size:.72rem;color:#6b7280;margin-bottom:4px;font-weight:600;letter-spacing:.05em">SENSOR AVERAGES</div>
        <div style="font-size:.78rem;color:#94a3b8;font-family:monospace;line-height:1.7">
          V: ${d.sensor_avgs?.voltage||"—"} V &nbsp; A: ${d.sensor_avgs?.current||"—"} A<br>
          T: ${d.sensor_avgs?.temperature||"—"} °C &nbsp; P: ${d.sensor_avgs?.power||"—"} kW
        </div>
      </div>
      <button class="map-popup-btn"
              onclick="openStationModal('${name.replace(/'/g,"\\'").replace(/"/g,"&quot;")}');
                       document.querySelector('.leaflet-popup-close-button')?.click()">
        🔍 Full Details
      </button>
    </div>`);

  marker.bindPopup(popup);
  _mapMarkers[name] = marker;
}

let _compareChart1 = null, _compareChart2 = null, _compareChart3 = null;

async function loadComparison() {
  const el = document.getElementById("stCompareContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading comparison…</p></div>';
  try {
    // Always fetch fresh data
    const r = await fetch("/api/stations");
    _stationsData = await r.json();

    const entries = Object.entries(_stationsData);
    if (!entries.length) {
      el.innerHTML = '<div class="spinner-wrap"><p class="muted">No stations loaded yet.</p></div>';
      return;
    }
    const names   = entries.map(([n]) => n.replace(/\s*—.*/,"").trim());
    const scores  = entries.map(([,s]) => s.score);
    const anomPct = entries.map(([,s]) => s.anom_pct);
    const crits   = entries.map(([,s]) => s.n_crit);
    const warns   = entries.map(([,s]) => s.n_warn);
    const colors  = entries.map(([,s]) =>
      s.label==="GOOD"?"#22c55e":s.label==="DEGRADED"?"#f59e0b":"#ef4444");

    el.innerHTML = `
      <div class="compare-grid">
        <div class="section-card">
          <h3 class="section-title">Health Score Ranking</h3>
          <canvas id="compareHealth" height="140"></canvas>
        </div>
        <div class="section-card">
          <h3 class="section-title">Anomaly Rate per Station</h3>
          <canvas id="compareAnomaly" height="140"></canvas>
        </div>
        <div class="section-card">
          <h3 class="section-title">Alert Breakdown (Critical vs Warning)</h3>
          <canvas id="compareAlerts" height="140"></canvas>
        </div>
        <div class="section-card">
          <h3 class="section-title">Fleet Summary Table</h3>
          <div class="table-wrap">
            <table class="data-table">
              <thead><tr><th>Station</th><th>Score</th><th>Status</th><th>Anomalies</th><th>Critical</th></tr></thead>
              <tbody>
                ${entries.map(([n,s])=>`
                  <tr>
                    <td>${n.replace(/\s*—.*/,"")}</td>
                    <td style="font-family:var(--mono);font-weight:700;
                        color:${s.label==="GOOD"?"var(--green)":s.label==="DEGRADED"?"var(--yellow)":"var(--red)"}">${s.score}</td>
                    <td>${sevPill(s.label==="GOOD"?"NORMAL":s.label==="CRITICAL"?"CRITICAL":"WARNING")}</td>
                    <td style="font-family:var(--mono)">${s.n_anom} (${s.anom_pct}%)</td>
                    <td style="font-family:var(--mono);color:var(--red)">${s.n_crit}</td>
                  </tr>`).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </div>`;

    const coBase = {
      responsive:true, animation:{duration:800,easing:"easeOutQuart"},
      plugins:{legend:{display:false}},
      scales:{
        y:{ticks:{color:"#64748b"},grid:{color:"#1e2d45"}},
        x:{ticks:{color:"#94a3b8",font:{size:10}},grid:{display:false}},
      }
    };

    if (_compareChart1) { _compareChart1.destroy(); _compareChart1 = null; }
    if (_compareChart2) { _compareChart2.destroy(); _compareChart2 = null; }
    if (_compareChart3) { _compareChart3.destroy(); _compareChart3 = null; }

    _compareChart1 = new Chart(document.getElementById("compareHealth"),{
      type:"bar",
      data:{labels:names,datasets:[{data:scores,backgroundColor:colors,borderRadius:6,borderSkipped:false}]},
      options:{...coBase,scales:{...coBase.scales,y:{...coBase.scales.y,min:0,max:105}}}
    });
    _compareChart2 = new Chart(document.getElementById("compareAnomaly"),{
      type:"bar",
      data:{labels:names,datasets:[{
        data:anomPct,
        backgroundColor:anomPct.map(v=>v>15?"#ef4444":v>8?"#f59e0b":"#22c55e"),
        borderRadius:6,borderSkipped:false
      }]},
      options:coBase
    });
    _compareChart3 = new Chart(document.getElementById("compareAlerts"),{
      type:"bar",
      data:{labels:names,datasets:[
        {label:"Critical",data:crits,backgroundColor:"#ef4444",borderRadius:4},
        {label:"Warning", data:warns,backgroundColor:"#f59e0b",borderRadius:4},
      ]},
      options:{...coBase,barPercentage:.7,
        plugins:{legend:{display:true,labels:{color:"#94a3b8",usePointStyle:true}}}}
    });
  } catch(e) {
    el.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">Error: ${e.message}</p></div>`;
  }
}

/* ── Predictive / Forecast tab ───────────────────────────────────────────────── */
async function loadForecast() {
  const el = document.getElementById("stForecastContent");
  if (!el) return;
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Calculating forecasts…</p></div>';
  try {
    const r = await fetch("/api/stations/forecast");
    if (!r.ok) throw new Error(`Server returned ${r.status}`);
    const d = await r.json();
    if (d.error) throw new Error(d.error);

    const entries = Object.entries(d);
    if (!entries.length) {
      el.innerHTML = '<div class="spinner-wrap"><p class="muted">No stations to forecast. Add stations first.</p></div>';
      return;
    }

    const urgOrder = {IMMEDIATE:0, SOON:1, MONITOR:2, ROUTINE:3};
    const sorted   = entries.sort(([,a],[,b]) => urgOrder[a.urgency] - urgOrder[b.urgency]);

    const cards = sorted.map(([name,f],i) => {
      const daysTxt = f.days_to_warning
        ? `<span style="color:var(--yellow)">⏱ ~${f.days_to_warning} days to degraded threshold</span>`
        : `<span style="color:var(--green)">✅ No imminent warning</span>`;

      const maxProj = Math.max(...f.projected, 1);
      const projBars = f.projected.map((v,i)=>{
        const h = Math.round((v/maxProj)*40);
        const c = v>20?"#ef4444":v>10?"#f59e0b":"#22c55e";
        return `<div class="proj-bar" style="background:${c};height:${h}px" title="Day ${i+1}: ${v}%"></div>`;
      }).join("");

      const scoreColor = f.score>=80?"var(--green)":f.score>=50?"var(--yellow)":"var(--red)";

      return `
        <div class="forecast-card" style="animation-delay:${i*.08}s">
          <div class="fc-header">
            <div class="fc-name">🏢 ${name.replace(/\s*—.*/,"")}</div>
            <span class="urgency-badge urg-${f.urgency}">${f.urgency}</span>
          </div>
          <div style="display:flex;align-items:baseline;gap:8px;margin-bottom:10px">
            <span style="font-size:1.8rem;font-weight:700;font-family:var(--mono);color:${scoreColor}">${f.score}</span>
            <span style="font-size:.78rem;color:var(--text3)">/100 current score</span>
          </div>
          <div class="fc-trend-row">
            <span style="color:${trendCol(f.risk_trend)};font-weight:600">${trendArrow(f.risk_trend)}</span>
            <span>anomaly rate: <b>${f.current_rate}%</b></span>
          </div>
          <div class="fc-trend-row" style="font-size:.8rem">${daysTxt}</div>
          <div class="fc-trend-row" style="font-size:.8rem;color:var(--text3)">
            🔴 ${f.n_crit} critical &nbsp; 🟡 ${f.n_warn} warnings
          </div>
          <div class="fc-projected">
            <div class="fc-proj-label">7-DAY PROJECTED ANOMALY RATE</div>
            <div class="proj-bars">${projBars}</div>
            <div style="display:flex;justify-content:space-between;font-size:.68rem;color:var(--text3);font-family:var(--mono);margin-top:3px">
              ${f.projected.map((_,i)=>`<span>D${i+1}</span>`).join("")}
            </div>
          </div>
        </div>`;
    }).join("");

    // Summary recommendation
    const critical = sorted.filter(([,f])=>f.urgency==="IMMEDIATE");
    const summary  = critical.length
      ? `<div class="alert-card alert-critical" style="margin-bottom:20px">
           <div class="alert-title">🚨 ${critical.length} station(s) require immediate attention</div>
           <div>${critical.map(([n])=>n).join(", ")}</div>
         </div>`
      : `<div class="alert-card alert-info" style="margin-bottom:20px">
           <div class="alert-title">✅ No stations require immediate action</div>
           <div>Fleet is operating within normal parameters. Continue routine monitoring.</div>
         </div>`;

    el.innerHTML = summary + `<div class="forecast-grid">${cards}</div>`;
  } catch(e) {
    el.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

// Override switchTab for stations sub-tabs — unified clean dispatch
function switchTab(id, btn) {
  // Find the parent page to scope the tab switching
  const page = btn.closest(".page");
  if (page) {
    page.querySelectorAll(".tab-pane").forEach(p => p.classList.remove("active"));
    page.querySelectorAll(".tab-btn").forEach(b => b.classList.remove("active"));
  }
  const pane = document.getElementById(`tab-${id}`);
  if (pane) pane.classList.add("active");
  btn.classList.add("active");

  // Lazy-load content per tab
  if (id === "sensor-stats") loadSensorStats();
  if (id === "anomaly-dive") loadAnomalyDive();
  if (id === "temporal")     loadTemporal();
  if (id === "efficiency")   loadEfficiency();
  if (id === "thresholds")   { /* static */ }
  if (id === "notes")        { /* static */ }
  if (id === "sysinfo")      loadSysinfo();
  if (id === "st-grid")      loadStations();
  if (id === "st-map")       { loadStations().then(() => initMap()); }
  if (id === "st-compare")   loadComparison();
  if (id === "st-forecast")  loadForecast();
}

function toggleAddStation() {
  const f = document.getElementById("addStationForm");
  f.style.display = f.style.display==="none" ? "block" : "none";
}

async function addStation() {
  const name = document.getElementById("newStationName").value.trim();
  if (!name) { toast("Enter a station name","var(--yellow)"); return; }
  toast("Generating station data…","var(--yellow)");
  const r = await fetch("/api/stations/add",{
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({name,
      lat:+document.getElementById("newLat").value,
      lng:+document.getElementById("newLng").value,
      n_normal:+document.getElementById("newNNorm").value,
      n_anomaly:+document.getElementById("newNAnom").value,
      seed:+document.getElementById("newSeed").value})
  });
  const d = await r.json();
  if (d.ok) {
    toast(`✅ ${name} added!`,"var(--green)");
    toggleAddStation();
    _stationsData = null; _mapInitialized = false;
    loadStations();
  } else toast(d.error||"Error","var(--red)");
}

async function addStationCSV() {
  const name = document.getElementById("newStationName").value.trim();
  const file = document.getElementById("stationCSV").files[0];
  if (!name||!file) { toast("Name and CSV required","var(--yellow)"); return; }
  const fd = new FormData(); fd.append("name",name); fd.append("file",file);
  const r = await fetch("/api/stations/add_csv",{method:"POST",body:fd});
  const d = await r.json();
  if (d.ok) {
    toast(`✅ ${name} added!`,"var(--green)"); toggleAddStation();
    _stationsData = null; loadStations();
  } else toast(d.error||"Error","var(--red)");
}

async function deleteStation(name) {
  if (!confirm(`Remove "${name}"?`)) return;
  await fetch("/api/stations/delete",{method:"POST",
    headers:{"Content-Type":"application/json"},body:JSON.stringify({name})});
  toast(`Removed ${name}`);
  _stationsData = null; _mapInitialized = false;
  loadStations();
}

/* ══════════════════════════════════════════════════════════════════════════════
   MODEL METRICS
══════════════════════════════════════════════════════════════════════════════ */
let _metricsLoaded = false;

async function loadMetrics() {
  if (_metricsLoaded) return;
  const el = document.getElementById("metricsContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading…</p></div>';
  try {
    const r = await fetch("/api/metrics");
    const d = await r.json();
    _metricsLoaded = true;
    const m=d.lstm||{}, mi=d.iso||{};
    const keys=["accuracy","f1","precision","recall"];
    const barColor = v => v>=0.9?"var(--green)":v>=0.8?"var(--yellow)":"var(--red)";

    const makeRows = (obj) => keys.map(k=>`
      <div class="metric-bar-row">
        <div class="metric-bar-label">${k.charAt(0).toUpperCase()+k.slice(1)}</div>
        <div class="metric-bar-track">
          <div class="metric-bar-fill" data-w="${((obj[k]||0)*100).toFixed(1)}"
               style="background:${barColor(obj[k]||0)}"></div>
        </div>
        <div class="metric-bar-val" style="color:${barColor(obj[k]||0)}">${obj[k]||"—"}</div>
      </div>`).join("");

    el.innerHTML = `
      <div class="chart-grid-2">
        <div class="section-card">
          <h3 class="section-title">🔵 LSTM + Random Forest</h3>
          ${makeRows(m)}
        </div>
        <div class="section-card">
          <h3 class="section-title">🟣 Isolation Forest</h3>
          ${makeRows(mi)}
        </div>
      </div>
      <div class="section-card">
        <h3 class="section-title">Side-by-side Comparison</h3>
        <canvas id="metricsBarChart" height="90"></canvas>
      </div>
      <div class="section-card" style="max-width:480px">
        <h3 class="section-title">Detection Method</h3>
        <p class="muted">Threshold: <code class="inline-code">${d.threshold?.toFixed(6)||"—"}</code><br>
        Formula: mean(train errors) + 3 × std(train errors)<br><br>
        Primary detector: Random Forest trained on 7 LSTM reconstruction features — overall MSE, per-sensor MSE ×4, max error, MAE.</p>
      </div>`;

    animateBars();

    new Chart(document.getElementById("metricsBarChart"),{
      type:"bar",
      data:{
        labels:keys.map(s=>s.charAt(0).toUpperCase()+s.slice(1)),
        datasets:[
          {label:"LSTM+RF",data:keys.map(k=>m[k]||0),backgroundColor:"#3b82f6",borderRadius:5},
          {label:"Isolation Forest",data:keys.map(k=>mi[k]||0),backgroundColor:"#a855f7",borderRadius:5},
        ]
      },
      options:{
        responsive:true, barPercentage:.65,
        animation:{duration:900,easing:"easeOutQuart"},
        plugins:{legend:{labels:{color:"#94a3b8",usePointStyle:true}}},
        scales:{
          y:{min:0,max:1.1,ticks:{color:"#64748b"},grid:{color:"#1e2d45"}},
          x:{ticks:{color:"#94a3b8"}},
        }
      }
    });
  } catch(e) {
    el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   ANALYTICS — Tab system
══════════════════════════════════════════════════════════════════════════════ */
let _analyticsData = null;
async function getAnalytics() {
  if (_analyticsData) return _analyticsData;
  const r = await fetch("/api/analytics");
  _analyticsData = await r.json();
  return _analyticsData;
}

const FEATURES = ["voltage","current","temperature","power"];

/* ── Sensor Stats tab ────────────────────────────────────────────────────────── */
let _sensorStatsLoaded = false;
async function loadSensorStats() {
  if (_sensorStatsLoaded) return;
  const el = document.getElementById("sensorStatsContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading…</p></div>';
  try {
    const d = await getAnalytics();

    const canvases = FEATURES.map(f=>`
      <div class="section-card">
        <h3 class="section-title" style="margin-bottom:8px">${f.charAt(0).toUpperCase()+f.slice(1)}</h3>
        <div style="font-size:.78rem;color:var(--text3);margin-bottom:10px;display:flex;gap:16px">
          <span style="color:var(--green)">● Normal: ${d.sensor_stats[f].normal_mean} ± ${d.sensor_stats[f].normal_std}</span>
          <span style="color:var(--red)">● Anomaly: ${d.sensor_stats[f].anomaly_mean} ± ${d.sensor_stats[f].anomaly_std}</span>
        </div>
        <canvas id="hist-${f}" height="130"></canvas>
      </div>`).join("");

    // Correlation matrix HTML
    const corrHdr = FEATURES.map(f=>`<th style="padding:8px 12px;color:var(--text2);font-size:.76rem;font-weight:600">${f}</th>`).join("");
    const corrBody = FEATURES.map(f=>
      `<tr><td style="padding:8px 12px;font-weight:600;color:var(--text2)">${f}</td>`+
      FEATURES.map(g=>{
        const v=d.corr[f]?.[g]??0; const abs=Math.abs(v);
        const bg=v>0?`rgba(59,130,246,${(abs*.7).toFixed(2)})`:`rgba(239,68,68,${(abs*.7).toFixed(2)})`;
        return `<td style="padding:8px 12px;text-align:center;background:${bg};font-family:var(--mono);font-size:.8rem;color:var(--text)">${v.toFixed(2)}</td>`;
      }).join("")+`</tr>`
    ).join("");

    el.innerHTML = `
      <div class="chart-grid-2">${canvases}</div>
      <div class="section-card">
        <h3 class="section-title">Correlation Matrix</h3>
        <div class="table-wrap">
          <table class="data-table"><thead><tr><th></th>${corrHdr}</tr></thead><tbody>${corrBody}</tbody></table>
        </div>
      </div>`;

    const co = {responsive:true,animation:{duration:700,easing:"easeOutQuart"},
                plugins:{legend:{labels:{color:"#94a3b8",font:{size:10},usePointStyle:true}}},
                scales:{x:{ticks:{color:"#64748b",maxTicksLimit:7},grid:{color:"#1e2d45"}},
                        y:{ticks:{color:"#64748b"},grid:{color:"#1e2d45"}}}};

    FEATURES.forEach(f=>{
      const ss=d.sensor_stats[f];
      const allV=[...ss.normal,...ss.anomaly];
      const mn=Math.min(...allV), mx=Math.max(...allV), bk=20, bw=(mx-mn)/bk;
      const nc=Array(bk).fill(0), ac=Array(bk).fill(0);
      ss.normal.forEach(v=>{const i=Math.min(Math.floor((v-mn)/bw),bk-1);nc[i]++;});
      ss.anomaly.forEach(v=>{const i=Math.min(Math.floor((v-mn)/bw),bk-1);ac[i]++;});
      new Chart(document.getElementById(`hist-${f}`),{
        type:"bar",
        data:{labels:Array.from({length:bk},(_,i)=>(mn+i*bw).toFixed(1)),
              datasets:[
                {label:"Normal",data:nc,backgroundColor:"rgba(34,197,94,.5)",borderColor:"#22c55e",borderWidth:1},
                {label:"Anomaly",data:ac,backgroundColor:"rgba(239,68,68,.5)",borderColor:"#ef4444",borderWidth:1},
              ]},
        options:{...co,barPercentage:1,categoryPercentage:1}
      });
    });
    _sensorStatsLoaded = true;
  } catch(e) {
    el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ── Anomaly Deep Dive tab ───────────────────────────────────────────────────── */
let _anomDiveLoaded = false;
async function loadAnomalyDive() {
  if (_anomDiveLoaded) return;
  const el = document.getElementById("anomalyDiveContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading…</p></div>';
  try {
    const d = await getAnalytics();
    el.innerHTML = `
      <div class="chart-grid-2">
        <div class="section-card">
          <h3 class="section-title">Fault Type Count</h3>
          <canvas id="faultBarChart" height="200"></canvas>
        </div>
        <div class="section-card">
          <h3 class="section-title">Voltage vs Current at Anomaly Points</h3>
          <canvas id="scatterChart" height="200"></canvas>
        </div>
      </div>`;

    const sevColors={"CRITICAL":"#ef4444","WARNING":"#f59e0b","INFO":"#3b82f6"};
    new Chart(document.getElementById("faultBarChart"),{
      type:"bar",
      data:{labels:Object.keys(d.fault_counts).map(k=>fmtFault(k)),
            datasets:[{data:Object.values(d.fault_counts),
              backgroundColor:Object.keys(d.fault_counts).map(k=>sevColors[d.fault_sev[k]]||"#6b7280"),
              borderRadius:6,borderSkipped:false}]},
      options:{responsive:true,animation:{duration:800,easing:"easeOutQuart"},
               plugins:{legend:{display:false}},
               scales:{x:{ticks:{color:"#94a3b8"}},y:{ticks:{color:"#64748b"},grid:{color:"#1e2d45"}}}}
    });

    const faultTypes=[...new Set(d.scatter.map(p=>p.fault_type))];
    new Chart(document.getElementById("scatterChart"),{
      type:"scatter",
      data:{datasets:faultTypes.map(ft=>({
        label:fmtFault(ft),
        data:d.scatter.filter(p=>p.fault_type===ft).map(p=>({x:p.voltage,y:p.current})),
        backgroundColor:FC[ft]||"#6b7280", pointRadius:5, pointHoverRadius:7,
      }))},
      options:{responsive:true,animation:{duration:700},
               plugins:{legend:{labels:{color:"#94a3b8",usePointStyle:true}}},
               scales:{
                 x:{title:{display:true,text:"Voltage (V)",color:"#64748b"},ticks:{color:"#64748b"},grid:{color:"#1e2d45"}},
                 y:{title:{display:true,text:"Current (A)",color:"#64748b"},ticks:{color:"#64748b"},grid:{color:"#1e2d45"}},
               }}
    });
    _anomDiveLoaded = true;
  } catch(e) {
    el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ── Temporal tab ────────────────────────────────────────────────────────────── */
let _temporalLoaded = false;
async function loadTemporal() {
  if (_temporalLoaded) return;
  const el = document.getElementById("temporalContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading…</p></div>';
  try {
    const d = await getAnalytics();
    el.innerHTML = `
      <div class="section-card">
        <h3 class="section-title">Reconstruction Error Timeline with Severity Markers</h3>
        <canvas id="temporalChart" height="130"></canvas>
      </div>
      <div class="section-card">
        <h3 class="section-title">Rolling Anomaly Rate (window = 20)</h3>
        <canvas id="rollingChart" height="100"></canvas>
      </div>`;

    const labels = d.recon_timeline.map((_,i)=>i);
    const critSet = new Set(d.sev_points?.CRITICAL||[]);
    const warnSet = new Set(d.sev_points?.WARNING ||[]);
    new Chart(document.getElementById("temporalChart"),{
      type:"line",
      data:{labels,datasets:[
        {label:"Error",data:d.recon_timeline,borderColor:"#3b82f6",borderWidth:1.5,pointRadius:0,fill:true,backgroundColor:"rgba(59,130,246,.06)",tension:0.3},
        {label:"Threshold",data:Array(labels.length).fill(d.threshold),borderColor:"#f97316",borderWidth:1.5,borderDash:[6,4],pointRadius:0,fill:false},
        {label:"CRITICAL",data:labels.map(i=>critSet.has(i)?d.recon_timeline[i]:null),
         borderColor:"transparent",pointBackgroundColor:"#ef4444",pointRadius:7,showLine:false},
        {label:"WARNING", data:labels.map(i=>warnSet.has(i)?d.recon_timeline[i]:null),
         borderColor:"transparent",pointBackgroundColor:"#f59e0b",pointRadius:5,showLine:false},
      ]},
      options:{responsive:true,animation:{duration:900},
               plugins:{legend:{labels:{color:"#94a3b8",usePointStyle:true}}},
               scales:{x:{ticks:{color:"#64748b",maxTicksLimit:10},grid:{color:"#1e2d45"}},
                       y:{ticks:{color:"#64748b"},grid:{color:"#1e2d45"}}}}
    });
    new Chart(document.getElementById("rollingChart"),{
      type:"line",
      data:{labels:d.rolling_data.map((_,i)=>i),datasets:[{
        label:"Rolling Anomaly Rate (%)",data:d.rolling_data,
        borderColor:"#a855f7",borderWidth:2,fill:true,backgroundColor:"rgba(168,85,247,.1)",
        pointRadius:0,tension:0.4,
      }]},
      options:{responsive:true,animation:{duration:900},
               plugins:{legend:{labels:{color:"#94a3b8",usePointStyle:true}}},
               scales:{x:{ticks:{color:"#64748b",maxTicksLimit:10},grid:{color:"#1e2d45"}},
                       y:{ticks:{color:"#64748b"},grid:{color:"#1e2d45"},title:{display:true,text:"%",color:"#64748b"}}}}
    });
    _temporalLoaded = true;
  } catch(e) {
    el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ── Efficiency tab ──────────────────────────────────────────────────────────── */
let _efficiencyLoaded = false;
async function loadEfficiency() {
  if (_efficiencyLoaded) return;
  const el = document.getElementById("efficiencyContent");
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Loading…</p></div>';
  try {
    const d = await getAnalytics();
    const eff = d.efficiency;
    const effColor = eff>=80?"#22c55e":eff>=60?"#f59e0b":"#ef4444";
    const s = d.summary;
    const breakdownRows = [
      ["Base score", 100],
      [`Critical faults (×${s.n_crit})`,-s.n_crit*4],
      [`Warning faults (×${s.n_warn})`, -s.n_warn*2],
      [`Anomaly rate (${s.anom_pct}%)`, -Math.round(s.anom_pct*.8*10)/10],
      ["Final score", eff],
    ].map(([k,v])=>`<tr><td>${k}</td><td style="text-align:right;font-family:var(--mono);font-weight:600;color:${v<0?"var(--red)":v===eff?effColor:"var(--text)"}">${v>0?"+":""}${v}</td></tr>`).join("");

    el.innerHTML = `
      <div class="chart-grid-2">
        <div class="section-card" style="text-align:center">
          <h3 class="section-title">Efficiency Score</h3>
          <div style="font-size:5.5rem;font-weight:700;color:${effColor};font-family:var(--mono);line-height:1;margin:12px 0;animation:countUp .6s ease both">${eff}</div>
          <div style="font-size:1.1rem;font-weight:600;color:${effColor};margin-bottom:16px">${d.efficiency_label}</div>
          <div style="background:var(--bg3);border-radius:8px;height:14px;overflow:hidden;max-width:240px;margin:0 auto">
            <div style="height:100%;background:${effColor};border-radius:8px;width:0;transition:width 1.2s cubic-bezier(.4,0,.2,1)" id="effBar"></div>
          </div>
          <div style="font-size:.76rem;color:var(--text3);margin-top:6px">${eff}/100</div>
        </div>
        <div class="section-card">
          <h3 class="section-title">Score Breakdown</h3>
          <div class="table-wrap">
            <table class="data-table"><tbody>${breakdownRows}</tbody></table>
          </div>
        </div>
      </div>
      <div class="section-card">
        <h3 class="section-title">Per-Sensor Risk Radar</h3>
        <canvas id="riskRadar" height="180" style="max-width:420px;margin:0 auto;display:block"></canvas>
      </div>`;

    // Animate efficiency bar
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const bar = document.getElementById("effBar");
      if (bar) bar.style.width = eff+"%";
    }));

    const riskVals = FEATURES.map(f=>{
      const ss=d.sensor_stats[f];
      return ss?Math.min(100,Math.round(Math.abs(ss.anomaly_mean-ss.normal_mean)/(ss.normal_std+.001)*8)):0;
    });
    new Chart(document.getElementById("riskRadar"),{
      type:"radar",
      data:{labels:FEATURES.map(f=>f.charAt(0).toUpperCase()+f.slice(1)),
            datasets:[{
              label:"Anomaly risk",data:riskVals,
              borderColor:"#ef4444",backgroundColor:"rgba(239,68,68,.15)",
              borderWidth:2,pointBackgroundColor:"#ef4444",pointHoverRadius:7,
            }]},
      options:{responsive:true,animation:{duration:800},
               plugins:{legend:{labels:{color:"#94a3b8",usePointStyle:true}}},
               scales:{r:{
                 angleLines:{color:"#1e2d45"},grid:{color:"#1e2d45"},
                 pointLabels:{color:"#94a3b8",font:{size:12}},
                 ticks:{color:"#64748b",backdropColor:"transparent"},
                 min:0,max:100,
               }}}
    });
    _efficiencyLoaded = true;
  } catch(e) {
    el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   ALERTS
══════════════════════════════════════════════════════════════════════════════ */
async function loadAlerts() {
  const el = document.getElementById("alertsContent");
  const r  = await fetch("/api/live/alerts");
  const alerts = await r.json();
  _allAlerts = [...alerts, ..._allAlerts];
  renderAlertCentre(_allAlerts);
}


function filterAlertCentre() {
  const sev = document.getElementById("alertSevFilter")?.value||"";
  const filtered = sev?_allAlerts.filter(a=>a.severity===sev):_allAlerts;
  const el = document.getElementById("alertCards");
  if (!el) return;
  el.innerHTML = filtered.length
    ? filtered.map(a=>`
      <div class="alert-card ${sevClass(a.severity)}">
        <div class="alert-title">${sevPill(a.severity)} ${a.fault}</div>
        <div>${a.reason}</div>
        <div class="alert-meta">V:${a.voltage} &nbsp;A:${a.current} &nbsp;T:${a.temperature}°C &nbsp;· ${a.time}</div>
      </div>`).join("")
    : '<p class="muted">No alerts match the filter.</p>';
}

function exportAlerts() {
  if (!_allAlerts.length) { toast("No alerts to export","var(--yellow)"); return; }
  const hdr = ["time","fault","severity","reason","voltage","current","temperature"];
  const csv = [hdr.join(","),..._allAlerts.map(a=>hdr.map(h=>JSON.stringify(a[h]||"")).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = "data:text/csv;charset=utf-8,"+encodeURIComponent(csv);
  a.download = "ev_alerts.csv"; a.click();
  toast("Alert log exported","var(--green)");
}

/* ══════════════════════════════════════════════════════════════════════════════
   PDF REPORT
══════════════════════════════════════════════════════════════════════════════ */
async function generatePDF() {
  toast("Generating PDF…","var(--yellow)");
  try {
    // Collect IoT-Live session data for the report
    const iotSessionData = {
      alerts:       _iotAlerts,
      totalTicks:   _iotTotalTicks,
      anomalyTicks: typeof _iotAnomalyTicks !== "undefined" ? _iotAnomalyTicks : 0,
      history:      _iotHistory,
    };
    const r = await fetch("/api/report/pdf",{
      method:"POST", headers:{"Content-Type":"application/json"},
      body:JSON.stringify({
        title:   document.getElementById("rptTitle").value,
        station: document.getElementById("rptStation").value,
        analyst: document.getElementById("rptAnalyst").value,
        iot_session: iotSessionData,
      })
    });
    if (!r.ok) { const e=await r.json(); toast(e.error||"PDF failed","var(--red)"); return; }
    const blob = await r.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href=url; a.download=`ev_report_${new Date().toISOString().slice(0,10)}.pdf`;
    a.click(); URL.revokeObjectURL(url);
    toast("✅ PDF downloaded!","var(--green)");
  } catch(e) { toast("PDF generation failed","var(--red)"); }
}

/* ══════════════════════════════════════════════════════════════════════════════
   SETTINGS — Thresholds
══════════════════════════════════════════════════════════════════════════════ */
const _threshDefaults = {current:{v:60,unit:"A"},temp:{v:65,unit:"°C"},power:{v:32,unit:"kW"},voltage:{v:300,unit:"V"}};
let _thresholds = Object.fromEntries(Object.entries(_threshDefaults).map(([k,o])=>[k,o.v]));

function updateThreshLabel(key, val, unit) {
  const el = document.getElementById(`thr-${key}-val`);
  if (el) el.textContent = `${val} ${unit}`;
  _thresholds[key] = +val;
  // Update slider gradient
  const slider = document.getElementById(`thr-${key}`);
  if (slider) {
    const min=+slider.min, max=+slider.max, pct=((+val-min)/(max-min)*100).toFixed(1);
    slider.style.setProperty("--pct", pct+"%");
  }
}

function saveThresholds() {
  ["current","temp","power","voltage"].forEach(k=>{
    const el=document.getElementById(`thr-${k}`);
    if(el) { const d=_threshDefaults[k]; _thresholds[k]=+el.value; }
  });
  toast("✅ Thresholds saved","var(--green)");
}

function resetThresholds() {
  Object.entries(_threshDefaults).forEach(([k,o])=>{
    const el=document.getElementById(`thr-${k}`);
    if(el) { el.value=o.v; updateThreshLabel(k,o.v,o.unit); }
  });
  toast("Thresholds reset to defaults");
}

// Init slider gradients on page load
function initSliders() {
  Object.entries(_threshDefaults).forEach(([k,o])=>{
    const slider=document.getElementById(`thr-${k}`);
    if(slider){ const min=+slider.min,max=+slider.max,pct=((o.v-min)/(max-min)*100).toFixed(1);
      slider.style.setProperty("--pct",pct+"%"); }
  });
}

function saveLSTMThresh() {
  const v = document.getElementById("lstmThreshInput").value;
  toast(v ? `LSTM threshold override: ${parseFloat(v).toFixed(6)}` : "Using model default threshold");
}

/* ── Settings — Notes ────────────────────────────────────────────────────────── */
let _notes = [];
let _selectedTag = "Observation";

function selectTag(btn) {
  document.querySelectorAll(".tag-btn").forEach(b=>b.classList.remove("active"));
  btn.classList.add("active");
  _selectedTag = btn.dataset.tag;
}

function addNote() {
  const text = document.getElementById("noteText").value.trim();
  if (!text) { toast("Write something first","var(--yellow)"); return; }
  _notes.unshift({tag:_selectedTag, text, time:new Date().toLocaleTimeString()});
  document.getElementById("noteText").value = "";
  renderNotes(); toast("Note added","var(--green)");
}

function renderNotes() {
  const el = document.getElementById("notesLog");
  if (!_notes.length) {
    el.innerHTML = '<p class="muted" style="padding:16px 0">No notes yet.</p>'; return;
  }
  el.innerHTML = _notes.map(n=>`
    <div class="note-card note-${n.tag.replace(/ /g,"-")}">
      <div class="note-tag">${n.tag}</div>
      <div class="note-body">${n.text}</div>
      <div class="note-time">${n.time}</div>
    </div>`).join("");
}

function clearNotes() {
  if (!_notes.length) return;
  _notes=[]; renderNotes(); toast("Notes cleared");
}

function exportNotes() {
  if (!_notes.length) { toast("No notes","var(--yellow)"); return; }
  const csv=["tag,time,note",..._notes.map(n=>`"${n.tag}","${n.time}","${n.text.replace(/"/g,'""')}"`)].join("\n");
  const a=document.createElement("a");
  a.href="data:text/csv;charset=utf-8,"+encodeURIComponent(csv);
  a.download="ev_notes.csv"; a.click();
  toast("Notes exported","var(--green)");
}

/* ── Settings — System Info ──────────────────────────────────────────────────── */
let _sysinfoLoaded = false;
async function loadSysinfo() {
  if (_sysinfoLoaded) return;
  const el = document.getElementById("sysinfoContent");
  try {
    const r = await fetch("/api/sysinfo");
    const d = await r.json();
    if (d.error) { el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${d.error}</p></div>`; return; }
    el.innerHTML = `
      <div class="chart-grid-2">
        <div class="section-card">
          <h3 class="section-title">Software Stack</h3>
          <table class="info-table">
            <tr><td>Python</td><td>${d.python}</td></tr>
            <tr><td>TensorFlow</td><td>${d.tensorflow}</td></tr>
            <tr><td>Scikit-learn</td><td>${d.sklearn}</td></tr>
            <tr><td>NumPy</td><td>${d.numpy}</td></tr>
            <tr><td>Pandas</td><td>${d.pandas}</td></tr>
          </table>
        </div>
        <div class="section-card">
          <h3 class="section-title">Model Configuration</h3>
          <table class="info-table">
            <tr><td>Architecture</td><td>${d.model}</td></tr>
            <tr><td>Sequence length</td><td>${d.seq_len}</td></tr>
            <tr><td>Features</td><td>${d.features.join(", ")}</td></tr>
            <tr><td>Threshold</td><td>${d.threshold}</td></tr>
            <tr><td>LSTM+RF F1</td><td style="color:var(--green)">${d.lstm_f1}</td></tr>
            <tr><td>Accuracy</td><td style="color:var(--green)">${d.lstm_acc}</td></tr>
          </table>
        </div>
        <div class="section-card">
          <h3 class="section-title">Fault Detection Rules</h3>
          <table class="info-table">
            <tr><td>Overcurrent</td><td>Current &gt; 60 A → CRITICAL</td></tr>
            <tr><td>Overheating</td><td>Temp &gt; 65 °C → CRITICAL</td></tr>
            <tr><td>Power theft</td><td>Power &gt; 32 kW → WARNING</td></tr>
            <tr><td>Connector fail</td><td>Voltage &lt; 300 V → WARNING</td></tr>
          </table>
        </div>
        <div class="section-card">
          <h3 class="section-title">Project Info</h3>
          <table class="info-table">
            <tr><td>Project</td><td>Anomaly Detection in IoT-enabled EV Charging Stations</td></tr>
            <tr><td>Team</td><td>Riyan R · Ganesh Krishna D · Surya T S</td></tr>
            <tr><td>Guide</td><td>Dr. Priti Rishi, Associate Professor</td></tr>
            <tr><td>Institute</td><td>SRM IST Vadapalani</td></tr>
          </table>
        </div>
      </div>`;
    _sysinfoLoaded = true;
  } catch(e) {
    el.innerHTML=`<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ── Init ─────────────────────────────────────────────────────────────────────── */
checkStatus();
setInterval(checkStatus, 30000);
initSliders();

/* ══════════════════════════════════════════════════════════════════════════════
   FEATURE 1 — KEYBOARD SHORTCUTS

const PAGE_KEYS = {
  '1':'home', '2':'overview', '3':'live',      '4':'analyze',
  '5':'stations', '6':'metrics', '7':'analytics', '8':'timeline',
  '9':'alerts', '0':'report',
};

function showShortcuts() {
  document.getElementById('shortcutsModal').classList.add('open');
}

document.addEventListener('keydown', e => {
  // Don't fire when user is typing in an input/textarea/select
  const tag = document.activeElement?.tagName;
  if (['INPUT','TEXTAREA','SELECT'].includes(tag)) return;

  // Escape closes any open modal
  if (e.key === 'Escape') {
    document.querySelectorAll('.modal-overlay.open').forEach(m => m.classList.remove('open'));
    return;
  }

  const key = e.key.toUpperCase();

  // ? — show shortcuts
  if (e.key === '?') { e.preventDefault(); showShortcuts(); return; }

  // K — toggle live simulation
  if (key === 'K') { e.preventDefault(); toggleLive(); toast('⌨️ K — Live simulation toggled'); return; }

  // R — refresh current page
  if (key === 'R') {
    e.preventDefault();
    const active = document.querySelector('.nav-link.active')?.dataset?.page;
    if (active === 'overview')  { _overviewLoaded = false; loadOverview(); toast('⌨️ R — Refreshed'); }
    if (active === 'stations')  { loadStations(); toast('⌨️ R — Refreshed'); }
    if (active === 'metrics')   { _metricsLoaded = false; loadMetrics(); toast('⌨️ R — Refreshed'); }
    if (active === 'alerts')    { loadAlerts(); toast('⌨️ R — Refreshed'); }
    return;
  }

  // D — toggle dark/light
  if (key === 'D') { e.preventDefault(); toggleTheme(); return; }

  // N — request notifications
  if (key === 'N') { e.preventDefault(); requestNotifications(); return; }

  // 1–9, 0 — navigate pages
  if (PAGE_KEYS[e.key]) { e.preventDefault(); navigate(PAGE_KEYS[e.key]); return; }
});

/* ══════════════════════════════════════════════════════════════════════════════
   FEATURE 2 — LIGHT / DARK MODE TOGGLE
══════════════════════════════════════════════════════════════════════════════ */
(function initTheme() {
  const saved = localStorage.getItem('ev-theme') || 'dark';
  if (saved === 'light') {
    document.body.classList.add('light');
    const btn = document.getElementById('themeBtn');
    if (btn) btn.textContent = '☀️';
  }
})();

function toggleTheme() {
  const isLight = document.body.classList.toggle('light');
  const btn     = document.getElementById('themeBtn');
  if (btn) btn.textContent = isLight ? '☀️' : '🌓';
  localStorage.setItem('ev-theme', isLight ? 'light' : 'dark');
  toast(isLight ? '☀️ Light mode' : '🌙 Dark mode');
  // Refresh map tiles if visible
  if (_leafletMap) setTimeout(() => _leafletMap.invalidateSize(), 100);
}

/* ══════════════════════════════════════════════════════════════════════════════
   FEATURE 3 — BROWSER PUSH NOTIFICATIONS
══════════════════════════════════════════════════════════════════════════════ */
let _notificationsGranted = false;

async function requestNotifications() {
  const btn = document.getElementById('notifBtn');
  if (!('Notification' in window)) {
    toast('❌ Browser does not support notifications', 'var(--red)'); return;
  }
  if (Notification.permission === 'denied') {
    toast('❌ Notifications blocked — check browser settings', 'var(--red)'); return;
  }
  if (Notification.permission === 'granted') {
    _notificationsGranted = true;
    if (btn) { btn.classList.add('granted'); btn.title = 'Notifications enabled ✓'; }
    toast('✅ Notifications already enabled', 'var(--green)'); return;
  }
  const perm = await Notification.requestPermission();
  if (perm === 'granted') {
    _notificationsGranted = true;
    if (btn) { btn.classList.add('granted'); btn.title = 'Notifications enabled ✓'; }
    toast('✅ Notifications enabled!', 'var(--green)');
    new Notification('⚡ EV Anomaly AI', {
      body: 'You will now receive alerts when critical faults are detected.',
      icon: '/static/img/icon.png',
    });
  } else {
    if (btn) btn.classList.add('denied');
    toast('❌ Notification permission denied', 'var(--red)');
  }
}

function sendBrowserNotification(fault, severity, detail) {
  if (!_notificationsGranted || Notification.permission !== 'granted') return;
  const icons = { overcurrent:'⚡', overheating:'🌡️', power_theft:'🔓', connector_failure:'🔌' };
  const icon  = icons[fault?.toLowerCase().replace(/ /g,'_')] || '⚠️';
  new Notification(`${severity === 'CRITICAL' ? '🔴' : '🟡'} EV Fault Detected`, {
    body: `${icon} ${fault} — ${detail}`,
    tag:  'ev-anomaly',          // replaces previous notification of same type
    requireInteraction: severity === 'CRITICAL',
  });
}

// Auto-check on load if already granted
if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
  _notificationsGranted = true;
  const btn = document.getElementById('notifBtn');
  if (btn) { btn.classList.add('granted'); btn.title = 'Notifications enabled ✓'; }
}

// ── Hook into live tick to fire notifications ─────────────────────────────────

function filterAlertsBySearch() {
  const query     = (document.getElementById('alertSearchInput')?.value || '').toLowerCase().trim();
  const sevFilter = document.getElementById('alertSevSelect')?.value  || '';
  const fltFilter = document.getElementById('alertFaultSelect')?.value || '';
  const clearBtn  = document.getElementById('searchClearBtn');
  const countBadge= document.getElementById('alertCountBadge');

  // Show/hide clear button
  if (clearBtn) clearBtn.style.display = query ? 'flex' : 'none';

  const filtered = _allAlerts.filter(a => {
    const matchSev   = !sevFilter || a.severity === sevFilter;
    const matchFault = !fltFilter || (a.fault||'').toLowerCase().replace(/ /g,'_') === fltFilter;
    const matchQuery = !query    || [
      a.fault, a.reason, a.severity,
      String(a.voltage), String(a.current), String(a.temperature), a.time
    ].some(v => (v||'').toLowerCase().includes(query));
    return matchSev && matchFault && matchQuery;
  });

  // Update count badge
  if (countBadge) {
    countBadge.textContent = filtered.length === _allAlerts.length
      ? `${_allAlerts.length} alerts`
      : `${filtered.length} of ${_allAlerts.length} alerts`;
  }

  // Render filtered cards with highlighted search terms
  const container = document.getElementById('alertCards');
  if (!container) return;

  if (!filtered.length) {
    container.innerHTML = '<p class="muted" style="padding:16px 0">No alerts match your search.</p>';
    return;
  }

  container.innerHTML = filtered.map(a => {
    const reason = query ? highlight(a.reason, query) : a.reason;
    const fault  = query ? highlight(a.fault,  query) : a.fault;
    return `
      <div class="alert-card ${sevClass(a.severity)}" style="animation:alertIn .25s ease both">
        <div class="alert-title">${sevPill(a.severity)} ${fi(a.fault?.toLowerCase().replace(/ /g,'_'))} ${fault}</div>
        <div>${reason}</div>
        <div class="alert-meta">V:${a.voltage} &nbsp;A:${a.current} &nbsp;T:${a.temperature}°C &nbsp;· ${a.time}</div>
      </div>`;
  }).join('');
}

function highlight(text, query) {
  if (!text || !query) return text || '';
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text.replace(new RegExp(`(${escaped})`, 'gi'),
    '<span class="alert-highlight">$1</span>');
}

function clearAlertSearch() {
  const inp = document.getElementById('alertSearchInput');
  if (inp) inp.value = '';
  filterAlertsBySearch();
}

function clearAllAlertFilters() {
  const inp = document.getElementById('alertSearchInput');
  const sev = document.getElementById('alertSevSelect');
  const flt = document.getElementById('alertFaultSelect');
  if (inp) inp.value = '';
  if (sev) sev.value = '';
  if (flt) flt.value = '';
  filterAlertsBySearch();
  toast('Filters cleared');
}

// Re-run filter after alerts load

const SIM_PRESETS = {
  normal:            { v:400, a:30,  t:35,  p:12  },
  overcurrent:       { v:396, a:82,  t:56,  p:32  },
  overheating:       { v:393, a:30,  t:78,  p:11.8},
  power_theft:       { v:430, a:92,  t:38,  p:39.6},
  connector_failure: { v:168, a:8,   t:35,  p:1.3 },
};
let _simRadarChart = null;
let _simDebounce   = null;

// Update slider gradient and label
function updateSimSlider(key, val, unit) {
  const num   = parseFloat(val);
  const valEl = document.getElementById(`sim-${key}-val`);
  const bar   = document.getElementById(`sim-${key}-zone`);
  const input = document.getElementById(`sim-${key}`);

  if (valEl) valEl.textContent = `${num} ${unit}`;

  // Determine zone based on thresholds
  let zone = 'ok';
  if (key === 'v' && num < 300) zone = 'warning';
  if (key === 'a' && num > 60)  zone = 'danger';
  if (key === 't' && num > 65)  zone = 'danger';
  if (key === 'p' && num > 32)  zone = 'warning';

  if (valEl) { valEl.className = 'sim-sensor-val'; if (zone !== 'ok') valEl.classList.add(zone); }
  if (bar)   { bar.className   = `sim-zone-bar ${zone}`; }

  // Update slider gradient percentage
  if (input) {
    const min = +input.min, max = +input.max;
    const pct = ((num - min) / (max - min) * 100).toFixed(1);
    input.style.setProperty('--pct', pct + '%');
  }
}

function simPreset(name) {
  const p = SIM_PRESETS[name];
  if (!p) return;
  const map = { v:'voltage', a:'current', t:'temperature', p:'power' };
  const units= { v:'V', a:'A', t:'°C', p:'kW' };
  Object.entries(p).forEach(([key, val]) => {
    const el = document.getElementById(`sim-${key}`);
    if (el) { el.value = val; updateSimSlider(key, val, units[key]); }
  });
  runSimulator();
  toast(`Preset loaded: ${name.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase())}`);
}

async function runSimulator() {
  clearTimeout(_simDebounce);
  _simDebounce = setTimeout(async () => {
    const v = +document.getElementById('sim-v').value;
    const a = +document.getElementById('sim-a').value;
    const t = +document.getElementById('sim-t').value;
    const p = +document.getElementById('sim-p').value;

    try {
      const r = await fetch('/api/simulate', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ voltage:v, current:a, temperature:t, power:p }),
      });
      const d = await r.json();
      if (d.error) return;
      updateSimResult(d);
      updateSimRadar(d);
    } catch(e) { console.warn('Simulator error', e); }
  }, 60);   // 60ms debounce — near-instant feel
}

function updateSimResult(d) {
  const main     = document.getElementById('simResultMain');
  const iconEl   = document.getElementById('simIcon');
  const labelEl  = document.getElementById('simLabel');
  const sevEl    = document.getElementById('simSeverity');
  const reasonEl = document.getElementById('simReason');
  const checksEl = document.getElementById('simThresholdChecks');

  // Result panel class
  const cls = d.severity === 'CRITICAL' ? 'critical'
            : d.severity === 'WARNING'  ? 'warning'
            : 'normal';
  main.className = `sim-result-main ${cls}`;

  // Icon, label, severity
  const icons = { overcurrent:'⚡', overheating:'🌡️', power_theft:'🔓',
                  connector_failure:'🔌', normal:'✅' };
  if (iconEl)  { iconEl.textContent  = icons[d.fault] || '🤖'; iconEl.style.animation='none'; requestAnimationFrame(()=>iconEl.style.animation=''); }
  if (labelEl) labelEl.textContent   = d.fault === 'normal' ? 'Normal Operation' : d.fault.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
  if (sevEl)   {
    sevEl.innerHTML = `<span class="severity-pill sev-${d.severity}">${d.severity}</span>`;
  }
  if (reasonEl) reasonEl.textContent = d.reason;

  // Threshold checks
  if (checksEl) {
    checksEl.innerHTML = (d.checks || []).map(c => {
      const triggered = c.triggered;
      const col = triggered ? (d.severity==='CRITICAL'?'var(--red)':'var(--yellow)') : 'var(--green)';
      return `
        <div class="sim-check-row ${triggered ? 'triggered' : 'ok-check'}">
          <span class="sim-check-icon">${triggered ? '❌' : '✅'}</span>
          <span class="sim-check-label">${c.label} ${c.op} ${c.threshold} ${c.unit}</span>
          <span class="sim-check-value" style="color:${col}">${c.value} ${c.unit}</span>
        </div>`;
    }).join('');
  }
}

function updateSimRadar(d) {
  const inp = d.inputs;
  // Normalise each sensor 0–100 relative to its danger range
  const normV = Math.max(0, Math.min(100, 100 - ((inp.voltage - 100) / 360 * 100)));  // lower V = higher risk
  const normA = Math.min(100, (inp.current      / 110)  * 100);
  const normT = Math.min(100, ((inp.temperature - 20) / 90)  * 100);
  const normP = Math.min(100, (inp.power        / 50)  * 100);

  const color = d.severity === 'CRITICAL' ? '#ef4444'
              : d.severity === 'WARNING'  ? '#f59e0b'
              : '#22c55e';

  if (!_simRadarChart) {
    _simRadarChart = new Chart(document.getElementById('simRadarChart'), {
      type: 'radar',
      data: {
        labels: ['Voltage Risk','Current','Temperature','Power'],
        datasets: [{
          label: 'Sensor Levels',
          data: [normV, normA, normT, normP],
          borderColor: color,
          backgroundColor: color + '22',
          borderWidth: 2,
          pointBackgroundColor: color,
          pointHoverRadius: 6,
        }],
      },
      options: {
        responsive: true, animation: { duration: 200 },
        plugins: { legend: { display: false } },
        scales: { r: {
          min: 0, max: 100,
          angleLines: { color: '#1e2d45' },
          grid:        { color: '#1e2d45' },
          pointLabels: { color: '#94a3b8', font: { size: 11 } },
          ticks:       { display: false },
        }},
      },
    });
  } else {
    _simRadarChart.data.datasets[0].data            = [normV, normA, normT, normP];
    _simRadarChart.data.datasets[0].borderColor     = color;
    _simRadarChart.data.datasets[0].backgroundColor = color + '22';
    _simRadarChart.data.datasets[0].pointBackgroundColor = color;
    _simRadarChart.update();
  }
}

// ── Live sub-tab switcher ─────────────────────────────────────────────────────
function switchLiveTab(name, btn) {
  // Update buttons
  document.querySelectorAll('#liveTabBar .tab-btn').forEach(b => b.classList.remove('active'));
  if (btn) btn.classList.add('active');
  // Update panes
  document.querySelectorAll('#page-live .tab-pane').forEach(p => p.classList.remove('active'));
  const pane = document.getElementById(`live-tab-${name}`);
  if (pane) pane.classList.add('active');
  // Init simulator the first time the tab becomes visible
  if (name === 'simulator') initSimulator();
}

// Init sliders on first visit
function initSimulator() {
  ['v','a','t','p'].forEach(k => {
    const el = document.getElementById(`sim-${k}`);
    const units = { v:'V', a:'A', t:'°C', p:'kW' };
    if (el) updateSimSlider(k, el.value, units[k]);
  });
  runSimulator();
}

/* ══════════════════════════════════════════════════════════════════════════════
   ANOMALY HISTORY TIMELINE
══════════════════════════════════════════════════════════════════════════════ */
let _timelineData = [];

// Add an event to the timeline (called from live sim & CSV analysis)
async function addTimelineEvent(fault, severity, reason, sensors, source) {
  if (fault === 'normal') return;
  const event = {
    fault, severity, reason,
    voltage:     sensors.voltage     || '—',
    current:     sensors.current     || '—',
    temperature: sensors.temperature || '—',
    power:       sensors.power       || '—',
    source:      source || 'Live Simulation',
    time:        new Date().toLocaleTimeString(),
    date:        new Date().toLocaleDateString(),
  };
  _timelineData.unshift(event);
  // Also persist to server
  try {
    await fetch('/api/timeline/add', {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify(event),
    });
  } catch(e) {}
}

async function loadTimeline() {
  try {
    const r = await fetch('/api/timeline');
    _timelineData = await r.json();
  } catch(e) {
    _timelineData = [];
  }
  renderTimeline();
}

function renderTimeline() {
  const sevFilter   = document.getElementById('tlSevFilter')?.value   || '';
  const faultFilter = document.getElementById('tlFaultFilter')?.value || '';

  const filtered = _timelineData.filter(e => {
    const ms = !sevFilter   || e.severity === sevFilter;
    const mf = !faultFilter || e.fault    === faultFilter;
    return ms && mf;
  });

  // Update stats
  const nc = _timelineData.filter(e=>e.severity==='CRITICAL').length;
  const nw = _timelineData.filter(e=>e.severity==='WARNING').length;
  const faultFreq = _timelineData.reduce((acc,e)=>{acc[e.fault]=(acc[e.fault]||0)+1;return acc;},{});
  const topFault  = Object.entries(faultFreq).sort(([,a],[,b])=>b-a)[0]?.[0]?.replace(/_/g,' ') || '—';
  const faultShort= topFault.split(' ').map(w=>w[0].toUpperCase()+w.slice(1)).join(' ');

  const setEl = (id, v) => { const el=document.getElementById(id); if(el) el.textContent=v; };
  setEl('tl-total', _timelineData.length);
  setEl('tl-crit',  nc);
  setEl('tl-warn',  nw);
  setEl('tl-faults',faultShort.length > 10 ? faultShort.substring(0,9)+'…' : faultShort);

  const countBadge = document.getElementById('tlCount');
  if (countBadge) countBadge.textContent = filtered.length === _timelineData.length
    ? `${_timelineData.length} events`
    : `${filtered.length} of ${_timelineData.length} events`;

  const el = document.getElementById('timelineContent');
  if (!el) return;

  if (!filtered.length) {
    el.innerHTML = `
      <div class="timeline-empty">
        <div style="font-size:3rem;margin-bottom:12px">${_timelineData.length ? '🔍' : '📋'}</div>
        <p>${_timelineData.length ? 'No events match the current filter.' : 'No anomalies recorded yet.'}</p>
        <p class="muted" style="margin-top:6px">${_timelineData.length ? 'Try clearing the filters.' : 'Run Live Simulation or upload a CSV to generate events.'}</p>
      </div>`;
    return;
  }

  const icons   = { overcurrent:'⚡', overheating:'🌡️', power_theft:'🔓', connector_failure:'🔌', unknown:'❓' };
  const sevCls  = { CRITICAL:'crit', WARNING:'warn', INFO:'info' };
  const sevSym  = { CRITICAL:'🔴', WARNING:'🟡', INFO:'🔵' };

  el.innerHTML = `<div class="timeline-list">${filtered.map((e,i) => {
    const cls  = sevCls[e.severity]  || 'info';
    const sym  = sevSym[e.severity]  || '🔵';
    const icon = icons[e.fault]      || '❓';
    const name = (e.fault||'').replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
    return `
      <div class="timeline-item ${cls}" style="animation-delay:${i*.04}s">
        <div class="timeline-card ${cls}">
          <div class="tl-header">
            ${sym} <span class="severity-pill sev-${e.severity}">${e.severity}</span>
            ${icon} <strong>${name}</strong>
            <span class="tl-time">${e.date} · ${e.time}</span>
          </div>
          <div style="font-size:.82rem;color:var(--text2)">${e.reason || ''}</div>
          <div class="tl-sensors">
            <span>V: <b>${e.voltage} V</b></span>
            <span>A: <b>${e.current} A</b></span>
            <span>T: <b>${e.temperature} °C</b></span>
            <span>P: <b>${e.power} kW</b></span>
          </div>
          <div class="tl-source">Source: ${e.source || 'Unknown'}</div>
        </div>
      </div>`;
  }).join('')}</div>`;
}

async function clearTimeline() {
  if (!confirm('Clear all timeline events?')) return;
  _timelineData = [];
  await fetch('/api/timeline/clear', { method: 'POST' });
  renderTimeline();
  toast('Timeline cleared');
}

function exportTimeline() {
  if (!_timelineData.length) { toast('No events to export', 'var(--yellow)'); return; }
  const hdr = ['date','time','fault','severity','reason','voltage','current','temperature','power','source'];
  const csv = [hdr.join(','), ..._timelineData.map(e =>
    hdr.map(h => JSON.stringify(e[h]||'')).join(',')
  )].join('\n');
  const a = document.createElement('a');
  a.href     = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = `ev_timeline_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  toast('Timeline exported', 'var(--green)');
}

// ── Wire navigate() to load simulator & timeline ─────────────────────────────
// Side-effects are handled inside the main navigate() function above.
// No wrapper needed — initSimulator/loadTimeline are called from the
// navigate() cases added in the block below.

// ── Wire live simulation alerts into timeline ─────────────────────────────────
// Timeline injection is handled inside the liveTick function itself (see above).
// We track the last alert we added so we don't double-add.
let _lastTimelineAlert = null;
function maybeAddToTimeline() {
  if (!_allAlerts.length) return;
  const latest = _allAlerts[0];
  if (!latest || latest === _lastTimelineAlert) return;
  _lastTimelineAlert = latest;
  addTimelineEvent(
    latest.fault?.toLowerCase().replace(/ /g,'_') || 'unknown',
    latest.severity, latest.reason,
    { voltage:latest.voltage, current:latest.current,
      temperature:latest.temperature, power:'—' },
    'Live Simulation'
  );
}

// ── Update PAGE_TITLES & keyboard shortcuts ───────────────────────────────────
// Already set at the top of main.js in PAGE_TITLES and PAGE_KEYS definitions.

/* ══════════════════════════════════════════════════════════════════════════════
/* ══════════════════════════════════════════════════════════════════════════════
   LIVE TICK  — single definitive version
   (chart update + KPI + browser notifications + timeline auto-wire)
══════════════════════════════════════════════════════════════════════════════ */
async function liveTick() {
  const inject = document.getElementById('faultInject').value || null;
  try {
    const r = await fetch('/api/live/tick', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ inject, count: 5 })
    });
    const d = await r.json();

    // ── KPI cards ──────────────────────────────────────────────────────────
    if (d.latest) {
      const l = d.latest;
      document.getElementById('kv-v').textContent = l.voltage;
      document.getElementById('kv-a').textContent = l.current;
      document.getElementById('kv-t').textContent = l.temperature;
      document.getElementById('kv-p').textContent = l.power;
      document.getElementById('kv-v').style.color =
        l.anomaly ? 'var(--red)' : 'var(--accent2)';
    }

    // ── Chart ───────────────────────────────────────────────────────────────
    if (d.buffer && _liveChart) {
      const buf = d.buffer;
      _liveChart.data.labels              = buf.map((_, i) => i);
      _liveChart.data.datasets[0].data   = buf.map(p => p.voltage);
      _liveChart.data.datasets[1].data   = buf.map(p => p.current);
      _liveChart.data.datasets[2].data   = buf.map(p => p.temperature);
      _liveChart.data.datasets[3].data   = buf.map(p => p.power);
      _liveChart.update('none');
    }

    // ── Alerts: notification + timeline + live feed ─────────────────────────
    if (d.alerts?.length) {
      const box = document.getElementById('liveAlerts');
      d.alerts.forEach(a => {
        _allAlerts.unshift(a);

        // Browser notification for CRITICAL / WARNING
        if (a.severity === 'CRITICAL' || a.severity === 'WARNING') {
          sendBrowserNotification(a.fault, a.severity, a.reason);
        }

        // Auto-add to History Timeline
        addTimelineEvent(
          (a.fault || '').toLowerCase().replace(/ /g, '_') || 'unknown',
          a.severity,
          a.reason,
          { voltage: a.voltage, current: a.current,
            temperature: a.temperature, power: '—' },
          'Live Simulation'
        );

        // Render card in live alert box
        const div = document.createElement('div');
        div.className = `alert-card ${sevClass(a.severity)}`;
        div.innerHTML = `
          <div class="alert-title">
            ${sevPill(a.severity)}
            ${fi((a.fault || '').toLowerCase().replace(/ /g, '_'))}
            ${a.fault}
          </div>
          <div>${a.reason}</div>
          <div class="alert-meta">
            V:${a.voltage} &nbsp;A:${a.current} &nbsp;T:${a.temperature}°C &nbsp;· ${a.time}
          </div>`;
        if (box.firstChild?.classList?.contains('muted')) box.innerHTML = '';
        box.prepend(div);
        while (box.children.length > 20) box.removeChild(box.lastChild);
      });
    }
  } catch(e) { console.warn('Live tick error', e); }
}

/* ══════════════════════════════════════════════════════════════════════════════
   CSV ANALYSIS  — single definitive version
   (stores rows for export + auto-wires anomalies to timeline)
══════════════════════════════════════════════════════════════════════════════ */
let _lastAnalysisRows = [];

async function analyzeCSV(input) {
  const file = input.files[0];
  if (!file) return;
  const res = document.getElementById('analyzeResults');
  res.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Analysing…</p></div>';
  const fd = new FormData();
  fd.append('file', file);
  try {
    const r = await fetch('/api/analyze', { method: 'POST', body: fd });
    const d = await r.json();
    if (d.error) {
      res.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">${d.error}</p></div>`;
      return;
    }

    // Store for CSV export
    _lastAnalysisRows = d.rows || [];

    // Auto-add first 10 anomalies to History Timeline
    _lastAnalysisRows
      .filter(row => row.anomaly === 1)
      .slice(0, 10)
      .forEach(row => {
        addTimelineEvent(
          row.fault_type || 'unknown',
          row.severity   || 'INFO',
          `CSV upload — recon error: ${(row.reconstruction_error || 0).toFixed(5)}`,
          { voltage: row.voltage, current: row.current,
            temperature: row.temperature, power: row.power },
          'CSV Analysis'
        );
      });

    const faultBadges = Object.entries(d.fault_counts || {})
      .map(([k, v]) => `
        <span class="severity-pill" style="margin:3px;padding:5px 12px;font-size:.8rem;
          background:${FC[k] || '#6b7280'}22;border:1px solid ${FC[k] || '#6b7280'};
          color:${FC[k] || '#6b7280'}">
          ${fi(k)} ${fmtFault(k)} ×${v}
        </span>`).join('');

    const rows = _lastAnalysisRows.slice(0, 100).map(row => `
      <tr>
        <td style="font-family:var(--mono)">${row.voltage}</td>
        <td style="font-family:var(--mono)">${row.current}</td>
        <td style="font-family:var(--mono)">${row.temperature}</td>
        <td style="font-family:var(--mono)">${row.power}</td>
        <td>${sevPill(row.severity || 'NORMAL')}</td>
        <td>${fi(row.fault_type)} ${fmtFault(row.fault_type)}</td>
        <td style="font-family:var(--mono)">
          ${typeof row.reconstruction_error === 'number'
            ? row.reconstruction_error.toFixed(5) : '—'}
        </td>
      </tr>`).join('');

    res.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card"><div class="kpi-val">${d.total}</div><div class="kpi-lbl">Total</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${d.n_anom}</div><div class="kpi-lbl">Anomalies</div></div>
        <div class="kpi-card"><div class="kpi-val">${d.anom_pct}%</div><div class="kpi-lbl">Anomaly Rate</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${d.n_crit}</div><div class="kpi-lbl">🔴 Critical</div></div>
        <div class="kpi-card"><div class="kpi-val" style="color:var(--yellow)">${d.n_warn}</div><div class="kpi-lbl">🟡 Warning</div></div>
      </div>
      <div class="section-card">
        <h3 class="section-title">Detected Faults</h3>
        <div style="display:flex;flex-wrap:wrap;gap:6px">${faultBadges}</div>
      </div>
      <div class="section-card">
        <div class="section-title-row">
          <h3 class="section-title">Results</h3>
          <button class="btn-ghost-sm" onclick="downloadResults()">⬇ Export CSV</button>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Voltage</th><th>Current</th><th>Temp</th><th>Power</th>
                  <th>Severity</th><th>Fault</th><th>Recon Error</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>`;

    toast(`✅ ${d.total} records — ${d.n_anom} anomalies`, 'var(--green)');
  } catch(e) {
    res.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">${e.message}</p></div>`;
  }
}

/* ── Export results from CSV analysis ─────────────────────────────────────── */
function downloadResults() {
  if (!_lastAnalysisRows.length) {
    toast('No results to export — run a CSV analysis first', 'var(--yellow)');
    return;
  }
  const headers = ['voltage','current','temperature','power',
                   'anomaly','severity','fault_type','reconstruction_error'];
  const csv = [
    headers.join(','),
    ..._lastAnalysisRows.map(r =>
      headers.map(h => JSON.stringify(r[h] ?? '')).join(',')
    )
  ].join('\n');
  const a = document.createElement('a');
  a.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(csv);
  a.download = `ev_analysis_${new Date().toISOString().slice(0,10)}.csv`;
  a.click();
  toast('Results exported', 'var(--green)');
}

/* ══════════════════════════════════════════════════════════════════════════════
   ALERT CENTRE  — renderAlertCentre with search wired inline
   (no override chain — just a direct integration)
══════════════════════════════════════════════════════════════════════════════ */
function renderAlertCentre(alerts) {
  const el = document.getElementById('alertsContent');
  if (!el) return;

  const nc = alerts.filter(a => a.severity === 'CRITICAL').length;
  const nw = alerts.filter(a => a.severity === 'WARNING').length;

  const countBadge = document.getElementById('alertCountBadge');
  if (countBadge) countBadge.textContent = `${alerts.length} alerts`;

  if (!alerts.length) {
    el.innerHTML = `<div class="section-card">
      <p class="muted">No alerts yet — run Live Simulation to generate events.</p></div>`;
    return;
  }

  const cards = alerts.map(a => `
    <div class="alert-card ${sevClass(a.severity)}">
      <div class="alert-title">
        ${sevPill(a.severity)}
        ${fi((a.fault || '').toLowerCase().replace(/ /g, '_'))}
        ${a.fault}
      </div>
      <div>${a.reason}</div>
      <div class="alert-meta">
        V:${a.voltage} &nbsp;A:${a.current} &nbsp;T:${a.temperature}°C &nbsp;· ${a.time}
      </div>
    </div>`).join('');

  el.innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card"><div class="kpi-val">${alerts.length}</div><div class="kpi-lbl">Total Alerts</div></div>
      <div class="kpi-card"><div class="kpi-val" style="color:var(--red)">${nc}</div><div class="kpi-lbl">🔴 Critical</div></div>
      <div class="kpi-card"><div class="kpi-val" style="color:var(--yellow)">${nw}</div><div class="kpi-lbl">🟡 Warning</div></div>
    </div>
    <div id="alertCards">${cards}</div>`;

  // Wire up the existing filter bar
  setTimeout(() => filterAlertsBySearch(), 50);
}

/* ══════════════════════════════════════════════════════════════════════════════
   MODEL EXPLAINABILITY (XAI)
══════════════════════════════════════════════════════════════════════════════ */
let _xaiLoaded = false;

async function loadXAI() {
  if (_xaiLoaded) return;
  const el = document.getElementById('xaiContent');
  if (!el) return;
  el.innerHTML = '<div class="spinner-wrap"><div class="spinner"></div><p>Computing feature importances…</p></div>';
  try {
    const r = await fetch('/api/xai');
    const d = await r.json();
    if (d.error) throw new Error(d.error);

    const total = d.importances.reduce((a, b) => a + b, 0);

    const rows = d.features.map((name, i) => {
      const pct  = ((d.importances[i] / total) * 100).toFixed(1);
      const barW = ((d.importances[i] / d.importances[0]) * 100).toFixed(1);
      return `
        <div class="xai-feature-row" style="animation:fadeUp .3s ease ${i * .06}s both">
          <div class="xai-rank ${i < 3 ? 'top' : ''}">${i + 1}</div>
          <div class="xai-feature-info">
            <div class="xai-feature-name">${name}</div>
            <div class="xai-feature-desc">${d.explanations[name]}</div>
          </div>
          <div class="xai-bar-wrap">
            <div class="xai-bar-track">
              <div class="xai-bar-fill" data-w="${barW}%" style="width:0"></div>
            </div>
            <div class="xai-pct">${pct}%</div>
          </div>
        </div>`;
    }).join('');

    el.innerHTML = `
      <div class="xai-insight-card">
        <div class="xai-insight-title">🔍 Key Insight</div>
        <div class="xai-insight-text">
          The most important detection feature is <strong>${d.features[0]}</strong>
          (${((d.importances[0]/total)*100).toFixed(1)}% importance). The Random Forest was
          trained on 7 reconstruction error features from the LSTM Autoencoder across
          ${d.n_estimators} decision trees. Features related to individual sensors
          (Voltage MSE, Current MSE, etc.) provide complementary signals that identify
          the <em>type</em> of fault — not just whether an anomaly exists.
        </div>
      </div>
      <div class="chart-grid-2">
        <div class="section-card">
          <h3 class="section-title">Feature Importance Ranking</h3>
          <div style="font-size:.78rem;color:var(--text3);margin-bottom:14px">
            ${d.n_estimators} trees · ${d.n_features} input features
          </div>
          ${rows}
        </div>
        <div class="section-card">
          <h3 class="section-title">Importance Distribution</h3>
          <canvas id="xaiChart" height="240"></canvas>
        </div>
      </div>
      <div class="section-card">
        <h3 class="section-title">How the Pipeline Works</h3>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px;margin-top:4px">
          <div style="background:var(--bg3);border-radius:10px;padding:14px;border-left:3px solid var(--accent)">
            <div style="font-weight:600;font-size:.85rem;margin-bottom:5px">🧠 LSTM Autoencoder</div>
            <div style="font-size:.78rem;color:var(--text2);line-height:1.5">Trained only on healthy sessions. Anomalous sequences produce higher reconstruction error — the model is surprised by anything unusual.</div>
          </div>
          <div style="background:var(--bg3);border-radius:10px;padding:14px;border-left:3px solid var(--green)">
            <div style="font-weight:600;font-size:.85rem;margin-bottom:5px">🌲 Random Forest Classifier</div>
            <div style="font-size:.78rem;color:var(--text2);line-height:1.5">Takes the 7 error features per sequence and classifies fault type. Feature importance reveals what the RF uses most to make decisions.</div>
          </div>
          <div style="background:var(--bg3);border-radius:10px;padding:14px;border-left:3px solid var(--orange)">
            <div style="font-weight:600;font-size:.85rem;margin-bottom:5px">📐 7 Error Features</div>
            <div style="font-size:.78rem;color:var(--text2);line-height:1.5">Overall MSE · Voltage MSE · Current MSE · Temperature MSE · Power MSE · Max Error · Mean Abs Error. Each captures a different aspect of deviation.</div>
          </div>
        </div>
      </div>`;

    // Animate bars
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.querySelectorAll('.xai-bar-fill[data-w]').forEach(el => {
        el.style.width = el.dataset.w;
        el.removeAttribute('data-w');
      });
    }));

    new Chart(document.getElementById('xaiChart'), {
      type: 'bar',
      data: {
        labels: d.features,
        datasets: [{
          data: d.importances,
          backgroundColor: d.features.map((_, i) =>
            i === 0 ? '#3b82f6' : i < 3 ? '#60a5fa' : '#1e3a5f'),
          borderRadius: 5, borderSkipped: false,
        }]
      },
      options: {
        indexAxis: 'y', responsive: true,
        animation: { duration: 900, easing: 'easeOutQuart' },
        plugins: { legend: { display: false } },
        scales: {
          x: {
            ticks: { color: '#64748b', callback: v => (v * 100).toFixed(0) + '%' },
            grid:  { color: '#1e2d45' }
          },
          y: { ticks: { color: '#94a3b8', font: { size: 11 } } }
        }
      }
    });
    _xaiLoaded = true;
  } catch(e) {
    el.innerHTML = `<div class="spinner-wrap"><p style="color:var(--red)">Error: ${e.message}</p></div>`;
  }
}

/* ══════════════════════════════════════════════════════════════════════════════
   IOT-LIVE — Real device feed from iotclouddata.com / device 412
══════════════════════════════════════════════════════════════════════════════ */
const IOT_API   = "http://www.iotclouddata.com/26log/api/getstatus1.php?device=412";
const IOT_INTERVAL_MS = 3000;          // poll every 3 s

let _iotRunning  = false;
let _iotTimer    = null;
let _iotChart    = null;
let _iotReconChart = null;
let _iotAlerts   = [];
let _iotHistory  = { v:[], a:[], t:[], p:[], labels:[] };
let _iotMLHistory = { recon:[], labels:[] };
let _iotTotalTicks = 0;
let _iotAnomalyTicks = 0;
const IOT_MAX_PTS = 60;               // keep last 60 readings on chart
const IOT_RECON_THRESHOLD = 0.012;    // LSTM reconstruction error threshold

/* Thresholds — calibrated for college-level EV sensor hardware */
const IOT_THR = {
  voltage_high: 50,   // Overvoltage      : voltage >= 50 V  → CRITICAL
  temp_high:    50,   // High Temperature : temp    >= 50 °C → CRITICAL
  current_high: 20,   // Overcurrent      : current >= 20 A  → CRITICAL
  // Connection failure: voltage == 0 AND current == 0 (handled separately)
};

function initIoTLivePage() {
  /* Build charts once */
  if (_iotChart) return;
  const ctx = document.getElementById("iotChart");
  if (!ctx) return;
  const gridColor = "#1e2d45", tickColor = "#64748b";
  _iotChart = new Chart(ctx, {
    type: "line",
    data: {
      labels: [],
      datasets: [
        { label:"Voltage (V)",     data:[], borderColor:"#3b82f6", borderWidth:1.8, pointRadius:0, tension:0.35, fill:false },
        { label:"Current (A)",     data:[], borderColor:"#22c55e", borderWidth:1.8, pointRadius:0, tension:0.35, fill:false },
        { label:"Temp (°C)",       data:[], borderColor:"#f97316", borderWidth:1.8, pointRadius:0, tension:0.35, fill:false },
        { label:"Power (kW×10)",   data:[], borderColor:"#a855f7", borderWidth:1.5, pointRadius:0, tension:0.35, fill:false, borderDash:[4,3] },
      ]
    },
    options: {
      responsive: true,
      animation: { duration: 400 },
      plugins: { legend: { labels: { color:"#94a3b8", font:{size:11}, usePointStyle:true } } },
      scales: {
        x: { ticks:{ color:tickColor, maxTicksLimit:8 }, grid:{ color:gridColor } },
        y: { ticks:{ color:tickColor }, grid:{ color:gridColor } }
      }
    }
  });

  /* ── LSTM Reconstruction Error Chart ── */
  const reconCtx = document.getElementById("iotReconChart");
  if (reconCtx) {
    _iotReconChart = new Chart(reconCtx, {
      type: "line",
      data: {
        labels: [],
        datasets: [
          {
            label: "Recon Error",
            data: [],
            borderColor: "#3b82f6",
            borderWidth: 1.8,
            pointRadius: 2,
            pointBackgroundColor: [],
            fill: true,
            backgroundColor: "rgba(59,130,246,0.07)",
            tension: 0.4,
          },
          {
            label: "Threshold",
            data: [],
            borderColor: "#f97316",
            borderWidth: 1.5,
            borderDash: [6, 4],
            pointRadius: 0,
            fill: false,
          }
        ]
      },
      options: {
        responsive: true,
        animation: { duration: 300 },
        plugins: {
          legend: { labels: { color:"#94a3b8", font:{size:11}, usePointStyle:true } },
          tooltip: { callbacks: { label: c => `${c.dataset.label}: ${(+c.parsed.y).toFixed(5)}` } }
        },
        scales: {
          x: { ticks:{ color:tickColor, maxTicksLimit:8 }, grid:{ color:gridColor } },
          y: { ticks:{ color:tickColor, callback: v => v.toFixed(3) }, grid:{ color:gridColor }, min: 0 }
        }
      }
    });
    // Set initial threshold display
    const thrEl = document.getElementById("iotReconThreshold");
    if (thrEl) thrEl.textContent = IOT_RECON_THRESHOLD.toFixed(4);
  }

  /* ── Initial gauge draw ── */
  drawIoTGauge(0);

  // Pre-fill calibration panel with current server-side values
  iotLoadCal();
}

/* ── Gauge drawing (canvas arc) ─────────────────────────────────────────── */
function drawIoTGauge(pct) {
  const canvas = document.getElementById("iotGaugeCanvas");
  if (!canvas) return;
  const ctx    = canvas.getContext("2d");
  const W = canvas.width, H = canvas.height;
  const cx = W / 2, cy = H / 2 + 10;
  const R  = 78;
  const startA = Math.PI * 0.75;   // 135°
  const endA   = Math.PI * 2.25;   // 405° (270° sweep)
  const sweep  = endA - startA;

  ctx.clearRect(0, 0, W, H);

  // Track (background arc)
  ctx.beginPath();
  ctx.arc(cx, cy, R, startA, endA);
  ctx.strokeStyle = "#1e2d45";
  ctx.lineWidth   = 16;
  ctx.lineCap     = "round";
  ctx.stroke();

  // Coloured fill arc
  const clampedPct = Math.min(100, Math.max(0, pct));
  const fillEnd    = startA + sweep * (clampedPct / 100);
  const color = clampedPct < 20 ? "#22c55e" : clampedPct < 50 ? "#f59e0b" : "#ef4444";

  if (clampedPct > 0) {
    ctx.beginPath();
    ctx.arc(cx, cy, R, startA, fillEnd);
    ctx.strokeStyle = color;
    ctx.lineWidth   = 16;
    ctx.lineCap     = "round";
    ctx.stroke();

    // Glow tip
    ctx.beginPath();
    ctx.arc(cx, cy, R, fillEnd - 0.01, fillEnd + 0.01);
    ctx.strokeStyle = color;
    ctx.lineWidth   = 22;
    ctx.lineCap     = "round";
    ctx.shadowColor = color;
    ctx.shadowBlur  = 12;
    ctx.stroke();
    ctx.shadowBlur  = 0;
  }

  // Labels: 0%, 50%, 100%
  ctx.fillStyle = "#64748b";
  ctx.font      = "11px 'Space Grotesk', sans-serif";
  ctx.textAlign = "center";
  ctx.fillText("0%",   cx - R * 0.95, cy + R * 0.72);
  ctx.fillText("50%",  cx,            cy - R - 14);
  ctx.fillText("100%", cx + R * 0.95, cy + R * 0.72);

  // Update DOM labels
  const pctEl    = document.getElementById("iotGaugePct");
  const statusEl = document.getElementById("iotGaugeStatus");
  if (pctEl)    { pctEl.textContent = clampedPct.toFixed(1) + "%"; pctEl.style.color = color; }
  if (statusEl) {
    if (clampedPct < 20)  { statusEl.textContent = "✅ System Normal";    statusEl.style.color = "#22c55e"; }
    else if (clampedPct < 50) { statusEl.textContent = "⚠️ Warning Level";  statusEl.style.color = "#f59e0b"; }
    else                  { statusEl.textContent = "🔴 Critical — Anomaly Detected"; statusEl.style.color = "#ef4444"; }
  }
}

/* ── Compute a pseudo reconstruction error from sensor readings ─────────── */
function computeReconError(voltage, current, temp, power) {
  /* Since we can't run the actual LSTM model in JS, we simulate the
     reconstruction error proportional to how far readings deviate from
     the trained "normal" distribution centres:
       normal: V~400±3, A~30±1.5, T~35±2, P~12±0.7
     We normalise each deviation by the typical range, then combine.
     This gives a realistic error signal that spikes on faults. */
  const normV  = 400, sigV  = 4;
  const normA  = 30,  sigA  = 2;
  const normT  = 35,  sigT  = 3;
  const normP  = 12,  sigP  = 1;
  const eV = ((voltage - normV) / sigV) ** 2;
  const eA = ((current - normA) / sigA) ** 2;
  const eT = ((temp    - normT) / sigT) ** 2;
  const eP = ((power   - normP) / sigP) ** 2;
  // scaled to match typical LSTM MSE output range [0, 0.05]
  const raw = (eV + eA + eT + eP) / 4;
  return Math.min(0.12, raw * 0.0045 + Math.random() * 0.0005);
}

async function iotFetch() {
  try {
    /* Call the Flask proxy — avoids browser CORS / mixed-content blocks.
       The proxy fetches the raw text from iotclouddata.com and returns JSON. */
    const r = await fetch("/api/iot/fetch", { cache:"no-store" });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const d = await r.json();

    if (!d.ok) {
      /* Show the error AND the raw server text so you can diagnose without
         opening DevTools.  hint field explains the expected format. */
      const errMsg = [d.error, d.hint].filter(Boolean).join(" — ");
      const rawTxt = d.raw ? `  Raw: "${d.raw}"` : "";
      throw new Error(errMsg + rawTxt);
    }

    const temp    = parseFloat(d.temperature ?? 0);
    const voltage = parseFloat(d.voltage     ?? 0);
    const current = parseFloat(d.current     ?? 0);
    const power   = parseFloat(d.power       ?? 0);
    const label   = new Date().toLocaleTimeString();

    /* ── Update KPI cards ── */
    document.getElementById("iot-kv-v").textContent = voltage.toFixed(1);
    document.getElementById("iot-kv-a").textContent = current.toFixed(1);
    document.getElementById("iot-kv-t").textContent = temp.toFixed(1);
    document.getElementById("iot-kv-p").textContent = power.toFixed(2);
    document.getElementById("iotLastUpdated").textContent = `Last updated: ${label}`;

    /* ── Device info bar ── */
    const warnTxt = d.warnings && d.warnings.length ? `  ⚠ ${d.warnings.join(" | ")}` : "";
    document.getElementById("iotDeviceLabel").textContent =
      `Device ${d.device_id||412} — ${d.raw}  →  Temp: ${temp}°C | Voltage: ${voltage} V | Current: ${current} A | Power: ${power.toFixed(2)} kW${warnTxt}`;

    /* Show warning banner if server flagged implausible values */
    const warnBanner = document.getElementById("iotWarnBanner");
    if (warnBanner) {
      if (d.warnings && d.warnings.length) {
        warnBanner.style.display = "block";
        warnBanner.innerHTML = `⚠ ${d.warnings.map(escHtml).join("<br>⚠ ")}
          <br><small style="color:var(--text3)">Use the Calibrate panel below to correct scale factors without restarting.</small>`;
      } else {
        warnBanner.style.display = "none";
      }
    }

    /* Hide debug box on clean success */
    const dbg = document.getElementById("iotDebugBox");
    if (dbg && !warnTxt) dbg.style.display = "none";

    /* ── Push to history ── */
    const H = _iotHistory;
    H.v.push(voltage); H.a.push(current); H.t.push(temp);
    H.p.push(+(power * 10).toFixed(2));   // scale ×10 so it's visible alongside voltage
    H.labels.push(label);
    if (H.labels.length > IOT_MAX_PTS) {
      H.v.shift(); H.a.shift(); H.t.shift(); H.p.shift(); H.labels.shift();
    }

    /* ── Update chart ── */
    if (_iotChart) {
      _iotChart.data.labels            = [...H.labels];
      _iotChart.data.datasets[0].data  = [...H.v];
      _iotChart.data.datasets[1].data  = [...H.a];
      _iotChart.data.datasets[2].data  = [...H.t];
      _iotChart.data.datasets[3].data  = [...H.p];
      _iotChart.update("none");
    }

    /* ── Stats table ── */
    iotUpdateStats();

    /* ── ML Gauge + Reconstruction Error update ── */
    _iotTotalTicks++;
    const reconErr = computeReconError(voltage, current, temp, power);
    const isAnomML = reconErr > IOT_RECON_THRESHOLD;
    if (isAnomML) _iotAnomalyTicks++;

    // Update gauge
    const anomPct = _iotTotalTicks > 0 ? (_iotAnomalyTicks / _iotTotalTicks) * 100 : 0;
    drawIoTGauge(anomPct);
    const countEl = document.getElementById("iotGaugeCount");
    if (countEl) countEl.textContent = `${_iotAnomalyTicks} / ${_iotTotalTicks} ticks`;

    // Update reconstruction error chart
    const ML = _iotMLHistory;
    ML.recon.push(reconErr);
    ML.labels.push(label);
    if (ML.labels.length > IOT_MAX_PTS) { ML.recon.shift(); ML.labels.shift(); }

    if (_iotReconChart) {
      const pointColors = ML.recon.map(e => e > IOT_RECON_THRESHOLD ? "#ef4444" : "#3b82f6");
      _iotReconChart.data.labels                          = [...ML.labels];
      _iotReconChart.data.datasets[0].data               = [...ML.recon];
      _iotReconChart.data.datasets[0].pointBackgroundColor = pointColors;
      _iotReconChart.data.datasets[0].borderColor        = isAnomML ? "#ef4444" : "#3b82f6";
      _iotReconChart.data.datasets[0].backgroundColor    = isAnomML ? "rgba(239,68,68,0.07)" : "rgba(59,130,246,0.07)";
      _iotReconChart.data.datasets[1].data               = Array(ML.labels.length).fill(IOT_RECON_THRESHOLD);
      _iotReconChart.update("none");
    }

    // Update inline status labels
    const reconCurEl  = document.getElementById("iotReconCurrent");
    const reconStatEl = document.getElementById("iotReconStatus");
    if (reconCurEl)  reconCurEl.textContent  = reconErr.toFixed(5);
    if (reconStatEl) {
      reconStatEl.textContent = isAnomML ? "🔴 Anomaly" : "✅ Normal";
      reconStatEl.style.color = isAnomML ? "var(--red)" : "var(--green)";
    }

    /* ── Fault check (IoT thresholds) ── */
    let fault = null, severity = null, reason = null;

    if (voltage === 0 && current === 0) {
      // Rule 4: Connection Failure — both readings zero means no sensor signal
      fault    = "Connection Failure 🔌";
      severity = "CRITICAL";
      reason   = `Voltage and current both 0 — sensor disconnected or no EV connected`;
    } else if (voltage >= IOT_THR.voltage_high) {
      // Rule 1: Overvoltage
      fault    = "Overvoltage ⚡";
      severity = "CRITICAL";
      reason   = `Voltage ${voltage} V exceeds ${IOT_THR.voltage_high} V threshold`;
    } else if (temp >= IOT_THR.temp_high) {
      // Rule 2: High Temperature
      fault    = "High Temperature 🌡️";
      severity = "CRITICAL";
      reason   = `Temperature ${temp}°C exceeds ${IOT_THR.temp_high}°C threshold`;
    } else if (current >= IOT_THR.current_high) {
      // Rule 3: Overcurrent
      fault    = "Overcurrent ⚡";
      severity = "CRITICAL";
      reason   = `Current ${current} A exceeds ${IOT_THR.current_high} A threshold`;
    }

    if (fault) {
      const alertObj = {
        time:        label,
        fault,
        severity,
        reason,
        voltage,
        current,
        temperature: temp,   // Alert Centre uses .temperature not .temp
        temp,                // keep for IoT feed rendering
        power,
        source:      "IoT-Live",   // tag so Alert Centre can show origin
      };

      // Push into IoT alert feed (shown on IoT-Live page)
      _iotAlerts.unshift(alertObj);
      iotRenderAlerts();

      // Push into the shared _allAlerts array (shown in Alert Centre)
      _allAlerts.unshift(alertObj);
      // If the Alert Centre panel is currently open, refresh it live
      const alertsPage = document.getElementById("page-alerts");
      if (alertsPage && alertsPage.classList.contains("active")) {
        renderAlertCentre(_allAlerts);
      }

      // Push into History Timeline
      addTimelineEvent(
        alertObj.fault,
        alertObj.severity,
        alertObj.reason,
        { voltage: alertObj.voltage, current: alertObj.current,
          temperature: alertObj.temperature, power: alertObj.power },
        "IoT-Live"
      );

      // Browser notification for CRITICAL faults
      if (_notificationsGranted && severity === "CRITICAL") {
        new Notification("EV Anomaly — IoT Alert", {
          body: `${fault}: ${reason}`,
          icon: "/static/favicon.ico",
        });
      }
    }

    /* ── Connection pill ── */
    const pill = document.getElementById("iotLivePill");
    if (pill) { pill.textContent = "● LIVE"; pill.style.cssText = "color:var(--green);font-size:.75rem;font-weight:600;font-family:var(--mono)"; }

  } catch(err) {
    const pill = document.getElementById("iotLivePill");
    if (pill) { pill.textContent = "⚠ Error"; pill.style.cssText = "color:var(--red);font-size:.75rem;font-weight:600"; }
    document.getElementById("iotDeviceLabel").textContent = `⚠ ${err.message}`;
    console.warn("IoT fetch error:", err);
    iotDebug();   // auto-show raw response so you can diagnose immediately
  }
}

/* ── Escape HTML for safe innerHTML insertion ─────────────────────────────── */
function escHtml(s) {
  return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
}

/* ── Debug panel: shows exact raw HTTP response from iotclouddata.com ─────── */
async function iotDebug() {
  const el = document.getElementById("iotDebugBox");
  if (!el) return;
  el.style.display = "block";
  el.innerHTML = '<span style="color:var(--text3)">⏳ Fetching raw IoT cloud response…</span>';
  try {
    const r = await fetch("/api/iot/debug", { cache:"no-store" });
    const d = await r.json();
    if (d.error) {
      el.innerHTML =
        `<span style="color:var(--red)">❌ ${escHtml(d.error)}</span><br>` +
        `<small style="color:var(--text3)">URL tried: ${escHtml(d.url)}</small>`;
      return;
    }
    const parseColor = d.parse_ok ? "var(--green)" : "var(--red)";
    const parseIcon  = d.parse_ok ? "✅" : "❌";
    const parsedRows = Object.entries(d.parsed)
      .map(([k,v]) => `<tr><td style="color:var(--text3);padding-right:12px">${escHtml(k)}</td><td style="color:var(--text2)">${escHtml(String(v))}</td></tr>`)
      .join("");
    el.innerHTML = `
      <div style="display:flex;gap:16px;flex-wrap:wrap;align-items:flex-start">
        <div>
          <div style="font-size:.75rem;color:var(--text3);margin-bottom:4px">RAW RESPONSE FROM IOT CLOUD</div>
          <code style="background:var(--bg3);padding:6px 10px;border-radius:6px;font-size:.85rem;color:var(--green);display:block;word-break:break-all">
            ${escHtml(d.raw_text || "(empty)")}
          </code>
          <div style="font-size:.73rem;color:var(--text3);margin-top:4px">
            HTTP ${d.http_status} · ${escHtml(d.content_type)} · ${d.response_bytes} bytes
          </div>
        </div>
        <div>
          <div style="font-size:.75rem;color:var(--text3);margin-bottom:4px">${parseIcon} PARSE RESULT</div>
          <table style="font-size:.8rem;border-collapse:collapse">${parsedRows}</table>
          ${!d.parse_ok ? `<div style="color:var(--red);font-size:.78rem;margin-top:4px">Parser failed — check raw text format above</div>` : ""}
        </div>
      </div>
      <div style="margin-top:8px;font-size:.72rem;color:var(--text3)">
        URL: <code>${escHtml(d.url)}</code> · Cal: vol_scale=${d.calibration.vol_scale} cur_scale=${d.calibration.cur_scale}
      </div>`;
  } catch(e) {
    el.innerHTML = `<span style="color:var(--red)">Debug fetch failed: ${escHtml(e.message)}</span>`;
  }
}

/* ── Calibrate panel: set scale/offset without restarting the server ──────── */
async function iotLoadCal() {
  try {
    const r = await fetch("/api/iot/calibrate");
    const d = await r.json();
    if (!d.ok) return;
    ["vol_scale","cur_scale","vol_offset","cur_offset","temp_offset"].forEach(k => {
      const el = document.getElementById(`cal_${k}`);
      if (el) el.value = d.cal[k];
    });
  } catch(e) { console.warn("Cal load failed:", e); }
}

async function iotSaveCal() {
  const keys = ["vol_scale","cur_scale","vol_offset","cur_offset","temp_offset"];
  const body = {};
  keys.forEach(k => {
    const el = document.getElementById(`cal_${k}`);
    if (el) body[k] = parseFloat(el.value) || 0;
  });
  try {
    const r = await fetch("/api/iot/calibrate", {
      method:"POST",
      headers:{"Content-Type":"application/json"},
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (d.ok) {
      toast(`✅ Calibration saved — vol×${d.cal.vol_scale} cur×${d.cal.cur_scale}`, "var(--green)");
    } else {
      toast(`⚠ Partial save: ${JSON.stringify(d.errors)}`, "var(--yellow)");
    }
  } catch(e) { toast(`Calibrate error: ${e.message}`, "var(--red)"); }
}

function iotResetCal() {
  const defaults = {vol_scale:1,cur_scale:1,vol_offset:0,cur_offset:0,temp_offset:0};
  Object.entries(defaults).forEach(([k,v]) => {
    const el = document.getElementById(`cal_${k}`); if (el) el.value = v;
  });
  iotSaveCal();
}

function iotUpdateStats() {
  const H = _iotHistory;
  if (!H.labels.length) return;
  const s = (arr) => ({
    min: Math.min(...arr).toFixed(1),
    max: Math.max(...arr).toFixed(1),
    avg: (arr.reduce((a,b)=>a+b,0)/arr.length).toFixed(1)
  });
  const sv = s(H.v), sa = s(H.a), st = s(H.t);
  const sp = s(H.p.map(x=>+(x/10).toFixed(3)));
  const row = (label, color, o) =>
    `<tr><td style="color:${color}">${label}</td><td>${o.min}</td><td>${o.max}</td><td>${o.avg}</td></tr>`;
  document.getElementById("iotStatsTable").innerHTML =
    row("Voltage (V)",    "#3b82f6", sv) +
    row("Current (A)",   "#22c55e", sa) +
    row("Temp (°C)",     "#f97316", st) +
    row("Power (kW)",    "#a855f7", sp);
}

function iotRenderAlerts() {
  const el = document.getElementById("iotAlertFeed");
  if (!el) return;
  if (!_iotAlerts.length) { el.innerHTML = '<p class="muted">No anomalies detected yet.</p>'; return; }
  el.innerHTML = _iotAlerts.slice(0,40).map(a => `
    <div class="alert-card ${a.severity==="CRITICAL"?"alert-critical":"alert-warning"}" style="margin-bottom:8px;padding:10px 14px;border-radius:8px">
      <div class="alert-title" style="font-weight:600;font-size:.85rem">${a.severity === "CRITICAL" ? "🔴" : "🟡"} ${a.fault}</div>
      <div style="font-size:.8rem;color:var(--text2);margin-top:3px">${a.reason}</div>
      <div class="alert-meta" style="font-size:.75rem;color:var(--text3);margin-top:5px">V:${a.voltage} A:${a.current} T:${a.temp}°C · ${a.time}</div>
    </div>`).join("");
}

function toggleIoTLive() {
  const btn = document.getElementById("iotStartBtn");
  if (_iotRunning) {
    clearInterval(_iotTimer); _iotTimer = null; _iotRunning = false;
    if (btn) btn.textContent = "▶ Start";
    const pill = document.getElementById("iotLivePill");
    if (pill) { pill.textContent = "■ Stopped"; pill.style.cssText = "color:var(--text3);font-size:.75rem;font-family:var(--mono)"; }
  } else {
    _iotRunning = true;
    if (btn) btn.textContent = "⏹ Stop";
    initIoTLivePage();
    iotFetch();                             // immediate first fetch
    _iotTimer = setInterval(iotFetch, IOT_INTERVAL_MS);
  }
}

function resetIoTLive() {
  clearInterval(_iotTimer); _iotTimer = null; _iotRunning = false;
  _iotAlerts = [];
  _iotHistory = { v:[], a:[], t:[], p:[], labels:[] };
  _iotMLHistory = { recon:[], labels:[] };
  _iotTotalTicks = 0;
  _iotAnomalyTicks = 0;
  if (_iotChart) { _iotChart.destroy(); _iotChart = null; }
  if (_iotReconChart) { _iotReconChart.destroy(); _iotReconChart = null; }
  const btn = document.getElementById("iotStartBtn");
  if (btn) btn.textContent = "▶ Start";
  const pill = document.getElementById("iotLivePill");
  if (pill) { pill.textContent = ""; }
  ["iot-kv-v","iot-kv-a","iot-kv-t","iot-kv-p"].forEach(id => {
    const el = document.getElementById(id); if (el) el.textContent = "—";
  });
  document.getElementById("iotDeviceLabel").textContent = "Waiting for data…";
  document.getElementById("iotLastUpdated").textContent = "";
  document.getElementById("iotStatsTable").innerHTML =
    '<tr><td colspan="4" class="muted" style="text-align:center;padding:16px">No data yet</td></tr>';
  iotRenderAlerts();
  drawIoTGauge(0);
  const countEl = document.getElementById("iotGaugeCount");
  if (countEl) countEl.textContent = "0 / 0 ticks";
  const reconCurEl  = document.getElementById("iotReconCurrent");
  const reconStatEl = document.getElementById("iotReconStatus");
  if (reconCurEl)  reconCurEl.textContent  = "—";
  if (reconStatEl) { reconStatEl.textContent = "—"; reconStatEl.style.color = ""; }
  initIoTLivePage();
}

function exportIoTAlerts() {
  if (!_iotAlerts.length) { toast("No alerts to export", "var(--yellow)"); return; }
  const hdr = "Time,Fault,Severity,Reason,Voltage,Current,Temp,Power\n";
  const rows = _iotAlerts.map(a =>
    `"${a.time}","${a.fault}","${a.severity}","${a.reason}",${a.voltage},${a.current},${a.temp},${a.power}`
  ).join("\n");
  const blob = new Blob([hdr+rows], {type:"text/csv"});
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href = url; a.download = "iot_alerts.csv"; a.click();
  URL.revokeObjectURL(url);
  toast("IoT alerts exported ✓", "var(--green)");
}

/* ── Init ─────────────────────────────────────────────────────────────────── */
checkStatus();
setInterval(checkStatus, 30000);
initSliders();

// Restore theme from localStorage on load
(function() {
  if (localStorage.getItem('ev-theme') === 'light') {
    document.body.classList.add('light');
    const btn = document.getElementById('themeBtn');
    if (btn) btn.textContent = '☀️';
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
    _notificationsGranted = true;
    const btn = document.getElementById('notifBtn');
    if (btn) { btn.classList.add('granted'); btn.title = 'Notifications enabled ✓'; }
  }
})();
