// Local server-selection page. Talks only to the two Rust commands of this app (see src-tauri/src/lib.rs).
const invoke = window.__TAURI__.core.invoke;
const form = document.getElementById('f');
const input = document.getElementById('url');
const err = document.getElementById('err');
const go = document.getElementById('go');

invoke('get_server').then(s => { if (s) input.value = s; });
invoke('app_version').then(v => { document.getElementById('ver').textContent = 'Phiên bản ' + v; });

form.addEventListener('submit', async e => {
  e.preventDefault();
  err.hidden = true;
  go.disabled = true;
  go.textContent = 'Đang kết nối…';
  try {
    await invoke('set_server', { url: input.value }); // navigates the window on success
  } catch (msg) {
    err.textContent = String(msg);
    err.hidden = false;
    go.disabled = false;
    go.textContent = 'Kết nối';
    input.focus();
  }
});
