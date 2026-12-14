/* Monitor Dashboard Script */
let monTimer = null;
let resourceChart = null;
let networkChart = null;
let pm2Chart = null;
let trafficChart = null;
let trafficDonutChart = null;
let trafficChartType = 'line';
let lastTrafficSeries = [];
let lastTrafficLabels = [];
const TRAFFIC_PALETTE = ['#3DD6B3', '#60A5FA', '#F2B45C', '#F07167', '#A78BFA', '#34D399', '#FB7185', '#38BDF8', '#FBBF24', '#C084FC', '#2DD4BF', '#818CF8'];

let MAX_POINTS = 30;
const histLabels = [];
const histCpu = [];
const histRam = [];
const histRx = [];
const histTx = [];

function fmtBytes(bytes) {
  const b = Number(bytes || 0);
  if (b < 1024) return `${b.toFixed(0)} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`;
  return `${(b / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function fmtUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec || 0)));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}h ${h}j ${m}m`;
  if (h > 0) return `${h}j ${m}m`;
  return `${m}m`;
}

function initCharts() {
  if (typeof Chart === 'undefined') return;
  Chart.defaults.color = '#8B99A7';
  Chart.defaults.font.family = "'JetBrains Mono', monospace";
  Chart.defaults.font.size = 11;

  const commonOpts = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { labels: { boxWidth: 10, color: '#C9D5E1' } }
    },
    scales: {
      x: { grid: { color: 'rgba(42,52,64,0.35)' }, ticks: { maxTicksLimit: 6 } },
      y: { grid: { color: 'rgba(42,52,64,0.35)' }, beginAtZero: true }
    }
  };

  const resCtx = document.getElementById('mon-chart-resource');
  if (resCtx) {
    resourceChart = new Chart(resCtx, {
      type: 'line',
      data: {
        labels: histLabels,
        datasets: [
          {
            label: 'CPU %',
            data: histCpu,
            borderColor: '#3DD6B3',
            backgroundColor: 'rgba(61,214,179,0.12)',
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            pointRadius: 0
          },
          {
            label: 'RAM %',
            data: histRam,
            borderColor: '#60A5FA',
            backgroundColor: 'rgba(96,165,250,0.10)',
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            pointRadius: 0
          }
        ]
      },
      options: {
        ...commonOpts,
        scales: {
          ...commonOpts.scales,
          y: { ...commonOpts.scales.y, max: 100 }
        }
      }
    });
  }

  const netCtx = document.getElementById('mon-chart-network');
  if (netCtx) {
    networkChart = new Chart(netCtx, {
      type: 'line',
      data: {
        labels: histLabels,
        datasets: [
          {
            label: 'Download (KB/s)',
            data: histRx,
            borderColor: '#3DD6B3',
            backgroundColor: 'rgba(61,214,179,0.10)',
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            pointRadius: 0
          },
          {
            label: 'Upload (KB/s)',
            data: histTx,
            borderColor: '#F2B45C',
            backgroundColor: 'rgba(242,180,92,0.08)',
            borderWidth: 2,
            tension: 0.3,
            fill: true,
            pointRadius: 0
          }
        ]
      },
      options: commonOpts
    });
  }

  const pm2Ctx = document.getElementById('mon-chart-pm2');
  if (pm2Ctx) {
    pm2Chart = new Chart(pm2Ctx, {
      type: 'bar',
      data: {
        labels: [],
        datasets: [{
          label: 'RAM (MB)',
          data: [],
          backgroundColor: 'rgba(61,214,179,0.75)',
          borderColor: '#3DD6B3',
          borderWidth: 1,
          borderRadius: 6
        }]
      },
      options: {
        ...commonOpts,
        plugins: { legend: { display: false } }
      }
    });
  }

  buildTrafficTrendChart(trafficChartType);

  const trDonutCtx = document.getElementById('mon-chart-traffic-donut');
  if (trDonutCtx) {
    trafficDonutChart = new Chart(trDonutCtx, {
      type: 'doughnut',
      data: {
        labels: ['Luar (Eksternal)', 'Lokal'],
        datasets: [{
          data: [0, 0],
          backgroundColor: ['rgba(61,214,179,0.85)', 'rgba(96,165,250,0.85)'],
          borderColor: ['#3DD6B3', '#60A5FA'],
          borderWidth: 1.5,
          hoverOffset: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        cutout: '64%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: { boxWidth: 10, padding: 12, color: '#C9D5E1' }
          }
        }
      }
    });
  }
}

function pushChartPoint(cpuPct, ramPct, rxRate, txRate) {
  const nowLabel = new Date().toLocaleTimeString('id-ID', { hour12: false });
  histLabels.push(nowLabel);
  histCpu.push(cpuPct);
  histRam.push(ramPct);
  histRx.push(Number((rxRate / 1024).toFixed(1)));
  histTx.push(Number((txRate / 1024).toFixed(1)));

  if (histLabels.length > MAX_POINTS) {
    histLabels.shift();
    histCpu.shift();
    histRam.shift();
    histRx.shift();
    histTx.shift();
  }

  if (resourceChart) resourceChart.update('none');
  if (networkChart) networkChart.update('none');
}

function barColor(pct) {
  if (pct >= 85) return '#F07167';
  if (pct >= 65) return '#F2B45C';
  return '#3DD6B3';
}

async function restartPm2App(name) {
  showLoading(`Me-restart ${name}...`);
  try {
    const res = await fetch(`/api/pm2/${encodeURIComponent(name)}/restart`, { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal restart app', 'error');
    uiToast(`${name} direstart`, 'success');
    await fetchMonitorData();
  } finally {
    hideLoading();
  }
}

async function fetchMonitorData() {
  try {
    const res = await fetch('/api/monitor/overview');
    const data = await res.json();
    if (!res.ok || data.error) return;

    const srv = data.server || {};
    const mem = srv.memory || {};
    const disk = srv.disk || {};
    const net = srv.network || {};

    document.getElementById('mon-server-meta').textContent =
      `${srv.hostname || '-'} • ${srv.os || '-'} (${srv.arch || '-'}) • Kernel ${srv.kernel || '-'}`;

    // KPIs
    document.getElementById('mon-cpu-cores').textContent = `${srv.cpuCores || 1} cores`;
    document.getElementById('mon-cpu-pct').textContent = `${srv.cpuPercent ?? 0}%`;
    document.getElementById('mon-load-avg').textContent = `Load: ${(srv.loadAvg || []).join(' / ')}`;
    const cpuBar = document.getElementById('mon-cpu-bar');
    cpuBar.style.width = `${srv.cpuPercent ?? 0}%`;
    cpuBar.style.backgroundColor = barColor(srv.cpuPercent ?? 0);

    document.getElementById('mon-ram-pct').textContent = `${mem.percent ?? 0}%`;
    document.getElementById('mon-ram-detail').textContent = `${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}`;
    document.getElementById('mon-ram-swap').textContent = mem.swapTotal ? `Swap: ${mem.swapPercent}%` : 'Swap: 0%';
    const ramBar = document.getElementById('mon-ram-bar');
    ramBar.style.width = `${mem.percent ?? 0}%`;
    ramBar.style.backgroundColor = barColor(mem.percent ?? 0);

    document.getElementById('mon-disk-pct').textContent = `${disk.percent ?? 0}%`;
    document.getElementById('mon-disk-detail').textContent = `${fmtBytes(disk.used)} / ${fmtBytes(disk.total)}`;
    document.getElementById('mon-disk-avail').textContent = `Free: ${fmtBytes(disk.avail)}`;
    const diskBar = document.getElementById('mon-disk-bar');
    diskBar.style.width = `${disk.percent ?? 0}%`;
    diskBar.style.backgroundColor = barColor(disk.percent ?? 0);

    document.getElementById('mon-uptime').textContent = `Up: ${fmtUptime(srv.uptime)}`;
    document.getElementById('mon-net-rx').textContent = `↓ ${fmtBytes(net.rxRate)}/s`;
    document.getElementById('mon-net-tx').textContent = `↑ ${fmtBytes(net.txRate)}/s`;
    document.getElementById('mon-net-total').textContent = `Total RX: ${fmtBytes(net.rxBytes)} | TX: ${fmtBytes(net.txBytes)}`;

    pushChartPoint(srv.cpuPercent ?? 0, mem.percent ?? 0, net.rxRate ?? 0, net.txRate ?? 0);

    // Services
    const svc = data.services || {};
    const svcList = [
      { label: 'Nginx', href: '/nginx', ...svc.nginx },
      { label: 'MariaDB', href: '/mariadb', ...svc.mariadb },
      { label: 'Cloudflare Tunnel', href: '/cloudflare', ...svc.cloudflared },
      ...(svc.phpFpm || []).map((p) => ({ label: `PHP ${p.version}-FPM`, href: '/php', ...p }))
    ];
    document.getElementById('mon-services-grid').innerHTML = svcList.map((s) => `
      <a href="${s.href}" class="panel-row !py-2.5 !px-3 no-underline">
        <div class="min-w-0">
          <div class="text-xs font-semibold text-[#E7EDF2] truncate">${escapeHtml(s.label)}</div>
          <div class="text-[11px] text-[#7E8D9C] mono">${escapeHtml(s.unit || '')}</div>
        </div>
        <span class="badge ${s.active ? 'badge-on' : 'badge-off'}">${escapeHtml(s.status || 'inactive')}</span>
      </a>`).join('');

    // Node.js Apps
    const nodeApps = data.nodeApps || [];
    const onlineNode = nodeApps.filter((a) => a.status === 'online').length;
    const totalNodeMem = nodeApps.reduce((acc, a) => acc + (a.memory || 0), 0);
    document.getElementById('mon-node-summary').textContent =
      `${nodeApps.length} proses (${onlineNode} online) • Total RAM: ${fmtBytes(totalNodeMem)}`;

    const nodeListEl = document.getElementById('mon-node-list');
    nodeListEl.innerHTML = nodeApps.length ? nodeApps.map((a) => `
      <div class="panel-row">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold text-[#E7EDF2] mono text-xs">${escapeHtml(a.name)}</span>
            <span class="badge ${a.status === 'online' ? 'badge-on' : 'badge-err'}">${escapeHtml(a.status)}</span>
          </div>
          <div class="text-[11px] text-[#8B99A7] mono mt-1">
            CPU: ${a.cpu}% • RAM: ${fmtBytes(a.memory)} • Restart: ${a.restarts}
          </div>
        </div>
        <button type="button" onclick="restartPm2App('${escapeJs(a.name)}')" class="btn btn-secondary btn-sm !px-2.5">Restart</button>
      </div>`).join('') : '<div class="text-xs text-[#7E8D9C] py-3">Belum ada proses Node.js di PM2.</div>';

    if (pm2Chart) {
      pm2Chart.data.labels = nodeApps.map((a) => a.name);
      pm2Chart.data.datasets[0].data = nodeApps.map((a) => Number(((a.memory || 0) / (1024 * 1024)).toFixed(1)));
      pm2Chart.update('none');
    }

    // PHP Projects
    const phpProjects = data.phpProjects || [];
    const enabledPhp = phpProjects.filter((p) => p.enabled).length;
    document.getElementById('mon-php-summary').textContent =
      `${phpProjects.length} projek (${enabledPhp} aktif)`;

    const phpListEl = document.getElementById('mon-php-list');
    phpListEl.innerHTML = phpProjects.length ? phpProjects.map((p) => `
      <div class="panel-row">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold text-[#E7EDF2] mono text-xs">${escapeHtml(p.name)}</span>
            <span class="badge ${p.enabled ? 'badge-on' : 'badge-off'}">${p.enabled ? 'Enabled' : 'Disabled'}</span>
            ${p.phpVersion ? `<span class="badge ${p.fpmActive ? 'badge-on' : 'badge-warn'}">PHP ${escapeHtml(p.phpVersion)}</span>` : ''}
          </div>
          <div class="text-[11px] text-[#8B99A7] mono mt-1 truncate">
            ${escapeHtml(p.domain)}:${escapeHtml(p.port)} • ${escapeHtml(p.rootPath)}
          </div>
        </div>
        <a href="/php-projects?project=${encodeURIComponent(p.name)}" class="btn btn-secondary btn-sm !px-2.5">Detail</a>
      </div>`).join('') : '<div class="text-xs text-[#7E8D9C] py-3">Belum ada projek PHP terdaftar.</div>';

    // Top Processes
    const procs = data.topProcesses || [];
    document.getElementById('mon-top-procs').innerHTML = procs.map((pr) => `
      <div class="panel-row !py-2 !px-3">
        <div class="min-w-0">
          <div class="mono text-xs text-[#E7EDF2] truncate">${escapeHtml(pr.name)}</div>
          <div class="mono text-[11px] text-[#7E8D9C]">PID ${escapeHtml(pr.pid)}</div>
        </div>
        <div class="mono text-[11px] text-right">
          <div class="text-[#3DD6B3]">CPU ${pr.cpu}%</div>
          <div class="text-[#60A5FA]">MEM ${pr.mem}%</div>
        </div>
      </div>`).join('');
  } catch {}
}

function updateMonitorInterval() {
  if (monTimer) {
    clearInterval(monTimer);
    monTimer = null;
  }
  const ms = Number(document.getElementById('mon-interval')?.value || 0);
  if (ms > 0) {
    monTimer = setInterval(fetchMonitorData, ms);
  }
}


function makeTrafficDatasets(seriesList, type) {
  const isBar = type === 'bar';
  if (!seriesList || !seriesList.length) {
    return [{
      label: 'Belum ada trafik (0)',
      data: lastTrafficLabels.map(() => 0),
      borderColor: '#3DD6B3',
      backgroundColor: isBar ? 'rgba(61,214,179,0.4)' : 'rgba(61,214,179,0.12)',
      borderWidth: isBar ? 1 : 2,
      tension: 0.35,
      fill: !isBar,
      pointRadius: 0
    }];
  }
  const singleProj = seriesList.length === 1;
  return seriesList.map((s, idx) => {
    const color = TRAFFIC_PALETTE[idx % TRAFFIC_PALETTE.length];
    return {
      label: `${s.project} (${Number(s.total || 0).toLocaleString('id-ID')})`,
      data: s.data || [],
      borderColor: color,
      backgroundColor: isBar ? `${color}CC` : (singleProj ? `${color}24` : `${color}14`),
      borderWidth: isBar ? 1 : 2,
      borderRadius: isBar ? 4 : 0,
      tension: 0.35,
      fill: !isBar && singleProj,
      pointRadius: isBar ? 0 : 2.5,
      pointHoverRadius: 5
    };
  });
}

function buildTrafficTrendChart(type) {
  const trCtx = document.getElementById('mon-chart-traffic');
  if (!trCtx || typeof Chart === 'undefined') return;
  if (trafficChart && typeof trafficChart.destroy === 'function') {
    trafficChart.destroy();
  }
  const isBar = type === 'bar';
  trafficChart = new Chart(trCtx, {
    type: isBar ? 'bar' : 'line',
    data: {
      labels: lastTrafficLabels,
      datasets: makeTrafficDatasets(lastTrafficSeries, type)
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { boxWidth: 10, color: '#C9D5E1' } }
      },
      scales: {
        x: { grid: { color: 'rgba(42,52,64,0.35)' }, ticks: { maxTicksLimit: 8 }, stacked: isBar },
        y: { grid: { color: 'rgba(42,52,64,0.35)' }, beginAtZero: true, stacked: isBar }
      }
    }
  });
}

function setTrafficChartType(type) {
  trafficChartType = type === 'bar' ? 'bar' : 'line';
  document.querySelectorAll('.tr-chart-btn').forEach((btn) => {
    const active = btn.dataset.trChart === trafficChartType;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-ghost', !active);
  });
  buildTrafficTrendChart(trafficChartType);
}

function toDateInputVal(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function setTrafficPreset(days) {
  const end = new Date();
  const start = new Date();
  start.setDate(end.getDate() - (Math.max(1, Number(days)) - 1));
  const startEl = document.getElementById('traffic-start-date');
  const endEl = document.getElementById('traffic-end-date');
  if (startEl) startEl.value = toDateInputVal(start);
  if (endEl) endEl.value = toDateInputVal(end);

  document.querySelectorAll('.traffic-preset-btn').forEach((btn) => {
    const active = Number(btn.dataset.trafficPreset) === Number(days);
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-ghost', !active);
  });
  fetchTrafficData();
}

function applyCustomTrafficRange() {
  document.querySelectorAll('.traffic-preset-btn').forEach((btn) => {
    btn.classList.remove('btn-primary');
    btn.classList.add('btn-ghost');
  });
  fetchTrafficData();
}

function retentionLabel(days) {
  const d = Number(days || 180);
  if (d === 7) return '1 Minggu';
  if (d === 30) return '1 Bulan';
  if (d === 365) return '1 Tahun';
  return '6 Bulan';
}

async function setupNginxTraffic() {
  showLoading('Mengaktifkan pencatat trafik Nginx...');
  try {
    const res = await fetch('/api/monitor/traffic/setup-nginx', { method: 'POST' });
    const data = await res.json();
    if (!res.ok || data.error) return uiToast(data.error || 'Gagal mengaktifkan pencatat Nginx', 'error');
    uiToast('Pencatat trafik Nginx aktif', 'success');
    await fetchTrafficData();
  } finally {
    hideLoading();
  }
}

async function fetchTrafficData() {
  try {
    const start = document.getElementById('traffic-start-date')?.value || '';
    const end = document.getElementById('traffic-end-date')?.value || '';
    const projectType = document.getElementById('traffic-type-filter')?.value || 'all';
    const project = document.getElementById('traffic-project-filter')?.value || 'all';
    const accessType = document.getElementById('traffic-access-filter')?.value || 'all';

    const params = new URLSearchParams();
    if (start) params.set('startDate', start);
    if (end) params.set('endDate', end);
    if (projectType) params.set('projectType', projectType);
    if (project) params.set('project', project);
    if (accessType) params.set('accessType', accessType);

    const res = await fetch(`/api/monitor/traffic?${params.toString()}`);
    const data = await res.json();
    if (!res.ok || data.error) return;

    const nginxBadge = document.getElementById('traffic-nginx-badge');
    const setupBtn = document.getElementById('traffic-setup-btn');
    if (nginxBadge) {
      nginxBadge.textContent = data.nginxConfigured ? 'Nginx Logger Aktif' : 'Fallback Access Log';
      nginxBadge.className = `badge ${data.nginxConfigured ? 'badge-on' : 'badge-warn'}`;
    }
    if (setupBtn) {
      setupBtn.classList.toggle('hidden', Boolean(data.nginxConfigured));
    }

    const retBadge = document.getElementById('traffic-retention-badge');
    if (retBadge) {
      retBadge.textContent = `Retensi: ${retentionLabel(data.retentionDays)}`;
    }

    const projSelect = document.getElementById('traffic-project-filter');
    if (projSelect && Array.isArray(data.availableProjects)) {
      const currentVal = projSelect.value || 'all';
      projSelect.innerHTML = '<option value="all">Semua Projek</option>' +
        data.availableProjects.map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`).join('');
      if (data.availableProjects.includes(currentVal) || currentVal === 'all') {
        projSelect.value = currentVal;
      }
    }

    const s = data.summary || {};
    const total = s.total || 0;
    const extPct = total ? ((s.external / total) * 100).toFixed(1) : '0';
    const locPct = total ? ((s.local / total) * 100).toFixed(1) : '0';

    document.getElementById('traffic-kpi-total').textContent = total.toLocaleString('id-ID');
    document.getElementById('traffic-kpi-external').textContent = `${(s.external || 0).toLocaleString('id-ID')} (${extPct}%)`;
    document.getElementById('traffic-kpi-local').textContent = `${(s.local || 0).toLocaleString('id-ID')} (${locPct}%)`;
    document.getElementById('traffic-kpi-bytes').textContent = fmtBytes(s.bytes || 0);

    if (trafficChart) {
      const tl = data.timeline || [];
      lastTrafficLabels = tl.map((d) => d.date);
      lastTrafficSeries = data.projectSeries || [];
      trafficChart.data.labels = lastTrafficLabels;
      trafficChart.data.datasets = makeTrafficDatasets(lastTrafficSeries, trafficChartType);
      trafficChart.update('none');
    }
    if (trafficDonutChart) {
      trafficDonutChart.data.datasets[0].data = [s.external || 0, s.local || 0];
      trafficDonutChart.update('none');
    }

    const listEl = document.getElementById('traffic-project-list');
    const projs = data.projects || [];
    listEl.innerHTML = projs.length ? projs.map((p) => {
      const pLast = p.lastAccess ? p.lastAccess.replace('T', ' ').slice(0, 19) : '-';
      return `
      <div class="panel-row">
        <div class="min-w-0">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="font-semibold text-[#E7EDF2] mono text-xs">${escapeHtml(p.project)}</span>
            <span class="badge badge-off uppercase">${escapeHtml(p.type || 'other')}</span>
            <span class="text-[11px] text-[#7E8D9C] mono">${escapeHtml(p.domain || '-')}</span>
          </div>
          <div class="text-[11px] text-[#8B99A7] mono mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
            <span>2xx: ${p.status2xx || 0}</span>
            <span>4xx: ${p.status4xx || 0}</span>
            <span>5xx: ${p.status5xx || 0}</span>
            <span>Bandwidth: ${fmtBytes(p.bytes || 0)}</span>
            <span>Terakhir: ${escapeHtml(pLast)}</span>
          </div>
        </div>
        <div class="flex items-center gap-2 flex-wrap mono text-xs">
          <span class="badge badge-on">Luar: ${(p.external || 0).toLocaleString('id-ID')}</span>
          <span class="badge" style="background:rgba(96,165,250,0.12);color:#93C5FD;border-color:rgba(96,165,250,0.28);">Lokal: ${(p.local || 0).toLocaleString('id-ID')}</span>
          <span class="font-bold text-[#F1F5F8] px-2">Total: ${(p.total || 0).toLocaleString('id-ID')}</span>
        </div>
      </div>`;
    }).join('') : '<div class="text-xs text-[#7E8D9C] py-3">Belum ada catatan trafik pada rentang tanggal ini.</div>';
  } catch {}
}

document.addEventListener('DOMContentLoaded', async () => {
  initCharts();
  setTrafficPreset(30);
  await fetchMonitorData();
  updateMonitorInterval();
});

async function scanTopDiskFolders() {
  const el = document.getElementById('mon-disk-top-list');
  if (!el) return;
  el.innerHTML = '<div class="text-[#9AA8B6] py-2">Memindai direktori server (du)...</div>';
  try {
    const res = await fetch('/api/monitor/disk-top');
    const data = await res.json();
    const list = data.folders || [];
    if (!list.length) {
      el.innerHTML = '<div class="text-[#7E8D9C] py-2">Tidak ada data folder ditemukan.</div>';
      return;
    }
    const maxSize = Math.max(...list.map(x => x.size || 0), 1);
    el.innerHTML = list.map((item, idx) => {
      const pct = Math.max(4, Math.round(((item.size || 0) / maxSize) * 100));
      return `<div class="panel-row !py-2 !px-3 flex-col items-stretch gap-1.5">
        <div class="flex items-center justify-between gap-2">
          <span class="mono text-[#E7EDF2] truncate">${idx + 1}. ${escapeHtml(item.path)}</span>
          <span class="mono font-semibold text-[#F2B45C] shrink-0">${fmtBytes(item.size)}</span>
        </div>
        <div class="w-full h-1.5 bg-[#1B242D] rounded-full overflow-hidden">
          <div class="h-full bg-[#3DD6B3] rounded-full" style="width:${pct}%"></div>
        </div>
      </div>`;
    }).join('');
  } catch {
    el.innerHTML = '<div class="text-[#F07167] py-2">Gagal memindai disk.</div>';
  }
}
