/* Terminal & SSH Route Script */
let term = null;
let fitAddon = null;
let socket = null;

function setTerminalStatus(text, ok) {
  const el = document.getElementById('terminal-status');
  el.textContent = text;
  el.style.color = ok ? '#7BE3C9' : '#8B99A7';
}

function connectTerminal(mode) {
  if (socket) { try { socket.close(); } catch (e) {} }
  const container = document.getElementById('terminal-container');
  container.innerHTML = '';

  term = new Terminal({
    cursorBlink: true,
    fontSize: 13,
    fontFamily: '"JetBrains Mono", ui-monospace, monospace',
    theme: { background: '#0A0F13', foreground: '#D7E2EC', cursor: '#3DD6B3', selectionBackground: '#2A3A46' }
  });
  fitAddon = new FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.open(container);
  fitAddon.fit();

  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  let wsUrl = `${proto}//${window.location.host}/?mode=${mode}`;
  if (mode === 'local') {
    const cwd = new URLSearchParams(window.location.search).get('cwd');
    if (cwd) wsUrl += `&cwd=${encodeURIComponent(cwd)}`;
  } else if (mode === 'ssh') {
    const host = document.getElementById('ssh-host').value;
    const user = document.getElementById('ssh-user').value;
    const port = document.getElementById('ssh-port').value;
    if (!host) return uiToast('Masukkan Host/IP SSH', 'warn');
    wsUrl += `&host=${encodeURIComponent(host)}&user=${encodeURIComponent(user)}&port=${encodeURIComponent(port)}`;
  }

  setTerminalStatus('Menghubungkan...', false);
  socket = new WebSocket(wsUrl);
  socket.onopen = () => {
    setTerminalStatus(mode === 'ssh' ? 'Terhubung (SSH)' : 'Terhubung (lokal)', true);
    socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
  };
  socket.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === 'data') term.write(msg.data);
  };
  socket.onclose = () => { setTerminalStatus('Terputus', false); };
  socket.onerror = () => { setTerminalStatus('Gagal terhubung', false); };

  term.onData((data) => {
    if (socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ type: 'data', data }));
    }
  });

  window.addEventListener('resize', () => {
    if (fitAddon && term) {
      try {
        fitAddon.fit();
        if (socket && socket.readyState === WebSocket.OPEN) {
          socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
        }
      } catch (e) {}
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  connectTerminal('local');
});
