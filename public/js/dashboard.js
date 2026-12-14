/* Dashboard Script */
let dashTimer = null;
let dashDays = 30;

let dashTrafficChart = null;
let dashAccessChart = null;
let dashTopProjChart = null;
let dashResourceChart = null;
let dashStatusChart = null;
let dashPm2Chart = null;

const DASH_PALETTE = ['#3DD6B3', '#60A5FA', '#F2B45C', '#F07167', '#A78BFA', '#34D399', '#FB7185', '#38BDF8', '#FBBF24', '#C084FC'];
const resLabels = [];
const resCpu = [];
const resRam = [];
const MAX_RES_POINTS = 25;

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

function barColor(pct) {
  if (pct >= 85) return '#F07167';
  if (pct >= 65) return '#F2B45C';
  return '#3DD6B3';
}

function toDateStr(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function initDashCharts() {
  if (typeof Chart === 'undefined') return;
  Chart.defaults.color = '#8B99A7';
  Chart.defaults.font.family = "'JetBrains Mono', monospace";
  Chart.defaults.font.size = 11;

  const gridOpts = {
    x: { grid: { color: 'rgba(42,52,64,0.35)' }, ticks: { maxTicksLimit: 7 } },
    y: { grid: { color: 'rgba(42,52,64,0.35)' }, beginAtZero: true }
  };

  const tCtx = document.getElementById('dash-chart-traffic');
  if (tCtx) {
    dashTrafficChart = new Chart(tCtx, {
      type: 'line',
      data: { labels: [], datasets: [] },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { boxWidth: 10, color: '#C9D5E1' } } },
        scales: gridOpts
      }
    });
  }

  const aCtx = document.getElementById('dash-chart-access');
  if (aCtx) {
    dashAccessChart = new Chart(aCtx, {
      type: 'doughnut',
      data: {
        labels: ['Luar (Eksternal)', 'Lokal'],
        datasets: [{
          data: [0, 0],
          backgroundColor: ['rgba(61,214,179,0.85)', 'rgba(96,165,250,0.85)'],
          borderColor: ['#3DD6B3', '#60A5FA'],
          borderWidth: 1.5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        cutout: '64%',
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, padding: 12, color: '#C9D5E1' } } }
      }
    });
  }

  const tpCtx = document.getElementById('dash-chart-top-projects');
  if (tpCtx) {
    dashTopProjChart = new Chart(tpCtx, {
      type: 'bar',
      data: {
        labels: [],
        datasets: [
          { label: 'Luar', data: [], backgroundColor: 'rgba(61,214,179,0.8)', borderRadius: 4 },
          { label: 'Lokal', data: [], backgroundColor: 'rgba(96,165,250,0.8)', borderRadius: 4 }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: { legend: { labels: { boxWidth: 10, color: '#C9D5E1' } } },
        scales: {
          x: { grid: { color: 'rgba(42,52,64,0.35)' }, beginAtZero: true, stacked: true },
          y: { grid: { color: 'rgba(42,52,64,0.35)' }, stacked: true }
        }
      }
    });
  }

  const rCtx = document.getElementById('dash-chart-resource');
  if (rCtx) {
    dashResourceChart = new Chart(rCtx, {
      type: 'line',
      data: {
        labels: resLabels,
        datasets: [
          { label: 'CPU %', data: resCpu, borderColor: '#3DD6B3', backgroundColor: 'rgba(61,214,179,0.12)', borderWidth: 2, tension: 0.3, fill: true, pointRadius: 0 },
          { label: 'RAM %', data: resRam, borderColor: '#60A5FA', backgroundColor: 'rgba(96,165,250,0.10)', borderWidth: 2, tension: 0.3, fill: true, pointRadius: 0 }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: 'index', intersect: false },
        plugins: { legend: { labels: { boxWidth: 10, color: '#C9D5E1' } } },
        scales: { ...gridOpts, y: { ...gridOpts.y, max: 100 } }
      }
    });
  }

  const sCtx = document.getElementById('dash-chart-status');
  if (sCtx) {
    dashStatusChart = new Chart(sCtx, {
      type: 'doughnut',
      data: {
        labels: ['2xx Sukses', '3xx Redirect', '4xx Client Err', '5xx Server Err'],
        datasets: [{
          data: [0, 0, 0, 0],
          backgroundColor: ['rgba(61,214,179,0.85)', 'rgba(96,165,250,0.85)', 'rgba(242,180,92,0.85)', 'rgba(240,113,103,0.85)'],
          borderColor: ['#3DD6B3', '#60A5FA', '#F2B45C', '#F07167'],
          borderWidth: 1.5
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        cutout: '58%',
        plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, padding: 8, color: '#C9D5E1' } } }
      }
    });
  }

  const pCtx = document.getElementById('dash-chart-pm2');
  if (pCtx) {
    dashPm2Chart = new Chart(pCtx, {
      type: 'bar',
      data: {
        labels: [],
        datasets: [{
          label: 'RAM (MB)',
          data: [],
          backgroundColor: 'rgba(167,139,250,0.75)',
          borderColor: '#A78BFA',
          borderWidth: 1,
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        plugins: { legend: { display: false } },
        scales: gridOpts
      }
    });
  }
}

function setDashRange(days) {
  dashDays = Math.max(1, Number(days || 30));
  document.querySelectorAll('.dash-range-btn').forEach((btn) => {
    const active = Number(btn.dataset.dashDays) === dashDays;
    btn.classList.toggle('btn-primary', active);
    btn.classList.toggle('btn-ghost', !active);
  });
  const labelEl = document.getElementById('dash-range-label');
  if (labelEl) {
    labelEl.textContent = dashDays === 1 ? 'Hari Ini' : `${dashDays} Hari Terakhir`;
  }
  fetchDashTraffic();
}

async function fetchDashTraffic() {
  try {
    const end = new Date();
    const start = new Date();
    start.setDate(end.getDate() - (dashDays - 1));
    const params = new URLSearchParams({
      startDate: toDateStr(start),
      endDate: toDateStr(end)
    });
    const res = await fetch(`/api/monitor/traffic?${params.toString()}`);
    if (res.status === 401) return (window.location.href = '/login');
    const data = await res.json();
    if (!res.ok || data.error) return;

    const s = data.summary || {};
    document.getElementById('dash-traffic-total').textContent = (s.total || 0).toLocaleString('id-ID');
    document.getElementById('dash-traffic-bytes').textContent = fmtBytes(s.bytes || 0);
    document.getElementById('dash-traffic-split').textContent =
      `Luar: ${(s.external || 0).toLocaleString('id-ID')} | Lokal: ${(s.local || 0).toLocaleString('id-ID')}`;

    if (dashTrafficChart) {
      const tl = data.timeline || [];
      const series = data.projectSeries || [];
      dashTrafficChart.data.labels = tl.map((d) => d.date);
      dashTrafficChart.data.datasets = series.length
        ? series.map((ps, idx) => {
            const c = DASH_PALETTE[idx % DASH_PALETTE.length];
            return {
              label: `${ps.project} (${Number(ps.total || 0).toLocaleString('id-ID')})`,
              data: ps.data || [],
              borderColor: c,
              backgroundColor: `${c}20`,
              borderWidth: 2,
              tension: 0.35,
              fill: series.length === 1,
              pointRadius: 2.5,
              pointHoverRadius: 5
            };
          })
        : [{ label: 'Belum ada trafik (0)', data: tl.map(() => 0), borderColor: '#3DD6B3', borderWidth: 2, pointRadius: 0 }];
      dashTrafficChart.update('none');
    }

    if (dashAccessChart) {
      dashAccessChart.data.datasets[0].data = [s.external || 0, s.local || 0];
      dashAccessChart.update('none');
    }

    if (dashTopProjChart) {
      const top = (data.projects || []).slice(0, 7);
      dashTopProjChart.data.labels = top.map((p) => `${p.project} (${p.total || 0})`);
      dashTopProjChart.data.datasets[0].data = top.map((p) => p.external || 0);
      dashTopProjChart.data.datasets[1].data = top.map((p) => p.local || 0);
      dashTopProjChart.update('none');
    }

    if (dashStatusChart) {
      dashStatusChart.data.datasets[0].data = [
        s.status2xx || 0,
        s.status3xx || 0,
        s.status4xx || 0,
        s.status5xx || 0
      ];
      dashStatusChart.update('none');
    }
  } catch {}
}

async function fetchDashOverview() {
  try {
    const res = await fetch('/api/monitor/overview');
    if (res.status === 401) return (window.location.href = '/login');
    const data = await res.json();
    if (!res.ok || data.error) return;

    const srv = data.server || {};
    const mem = srv.memory || {};
    const disk = srv.disk || {};

    document.getElementById('dash-server-meta').textContent =
      `${srv.hostname || '-'} • ${srv.os || '-'} (${srv.arch || '-'}) • Kernel ${srv.kernel || '-'}`;

    document.getElementById('dash-cpu-cores').textContent = `${srv.cpuCores || 1} cores`;
    document.getElementById('dash-cpu-pct').textContent = `${srv.cpuPercent ?? 0}%`;
    document.getElementById('dash-uptime').textContent = `Up: ${fmtUptime(srv.uptime)}`;
    const cpuBar = document.getElementById('dash-cpu-bar');
    cpuBar.style.width = `${srv.cpuPercent ?? 0}%`;
    cpuBar.style.backgroundColor = barColor(srv.cpuPercent ?? 0);

    document.getElementById('dash-ram-pct').textContent = `${mem.percent ?? 0}%`;
    document.getElementById('dash-ram-detail').textContent = `${fmtBytes(mem.used)} / ${fmtBytes(mem.total)}`;
    document.getElementById('dash-ram-swap').textContent = mem.swapTotal ? `Swap: ${mem.swapPercent}%` : 'Swap: 0%';
    const ramBar = document.getElementById('dash-ram-bar');
    ramBar.style.width = `${mem.percent ?? 0}%`;
    ramBar.style.backgroundColor = barColor(mem.percent ?? 0);

    document.getElementById('dash-disk-pct').textContent = `${disk.percent ?? 0}%`;
    document.getElementById('dash-disk-detail').textContent = `${fmtBytes(disk.used)} / ${fmtBytes(disk.total)}`;
    document.getElementById('dash-disk-avail').textContent = `Free: ${fmtBytes(disk.avail)}`;
    const diskBar = document.getElementById('dash-disk-bar');
    diskBar.style.width = `${disk.percent ?? 0}%`;
    diskBar.style.backgroundColor = barColor(disk.percent ?? 0);

    const nodeApps = data.nodeApps || [];
    const phpProjects = data.phpProjects || [];
    document.getElementById('dash-projects-count').textContent =
      `PHP: ${phpProjects.length} projek | Node.js: ${nodeApps.length} app`;

    resLabels.push(new Date().toLocaleTimeString('id-ID', { hour12: false }));
    resCpu.push(srv.cpuPercent ?? 0);
    resRam.push(mem.percent ?? 0);
    if (resLabels.length > MAX_RES_POINTS) {
      resLabels.shift();
      resCpu.shift();
      resRam.shift();
    }
    if (dashResourceChart) dashResourceChart.update('none');

    if (dashPm2Chart) {
      dashPm2Chart.data.labels = nodeApps.map((a) => a.name);
      dashPm2Chart.data.datasets[0].data = nodeApps.map((a) => Number(((a.memory || 0) / (1024 * 1024)).toFixed(1)));
      dashPm2Chart.update('none');
    }

    const svc = data.services || {};
    const svcList = [
      { label: 'Nginx', href: '/nginx', ...svc.nginx },
      { label: 'MariaDB', href: '/mariadb', ...svc.mariadb },
      { label: 'Cloudflare Tunnel', href: '/cloudflare', ...svc.cloudflared },
      ...(svc.phpFpm || []).map((p) => ({ label: `PHP ${p.version}-FPM`, href: '/php', ...p }))
    ];
    document.getElementById('dash-services-list').innerHTML = svcList.map((item) => `
      <a href="${item.href}" class="panel-row !py-2 !px-3 no-underline">
        <span class="text-xs font-medium text-[#E7EDF2]">${escapeHtml(item.label)}</span>
        <span class="badge ${item.active ? 'badge-on' : 'badge-off'}">${escapeHtml(item.status || 'inactive')}</span>
      </a>`).join('');
  } catch {}
}

document.addEventListener('DOMContentLoaded', async () => {
  initDashCharts();
  setDashRange(30);
  await Promise.all([fetchDashOverview(), fetchDashUptime()]);
  dashTimer = setInterval(fetchDashOverview, 3000);
  setInterval(fetchDashUptime, 60000);
});

async function fetchDashUptime() {
  const el = document.getElementById('dash-uptime-list');
  if (!el) return;
  try {
    const res = await fetch('/api/monitor/uptime');
    const data = await res.json();
    const list = data.domains || [];
    if (!list.length) {
      el.innerHTML = '<div class="text-[#7E8D9C] col-span-full">Belum ada domain vhost Nginx aktif yang terdeteksi.</div>';
      return;
    }
    el.innerHTML = list.map((d) => {
      const dotCls = d.up ? 'bg-[#3DD6B3]' : 'bg-[#F07167]';
      const statusText = d.up ? `${d.statusCode || 200} (${d.latencyMs}ms)` : (d.error || `HTTP ${d.statusCode || 'ERR'}`);
      return `<a href="${escapeHtml(d.url)}" target="_blank" rel="noopener noreferrer" class="panel-row !py-2.5 !px-3 no-underline">
        <div class="flex items-center gap-2.5 min-w-0">
          <span class="w-2.5 h-2.5 rounded-full shrink-0 ${dotCls}"></span>
          <span class="mono text-[#E7EDF2] truncate">${escapeHtml(d.domain)}</span>
        </div>
        <span class="mono text-[11px] shrink-0 ${d.up ? 'text-[#7BE3C9]' : 'text-[#F07167]'}">${escapeHtml(statusText)}</span>
      </a>`;
    }).join('');
  } catch {}
}

async function checkDashUptimeNow() {
  const el = document.getElementById('dash-uptime-list');
  if (el) el.innerHTML = '<div class="text-[#9AA8B6] col-span-full">Memeriksa uptime semua domain...</div>';
  try {
    await fetch('/api/monitor/uptime/check-now', { method: 'POST' });
    await fetchDashUptime();
    if (typeof uiToast === 'function') uiToast('Pengecekan uptime domain selesai', 'success');
  } catch {}
}
