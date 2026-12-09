const API = '';

function toast(message, type = 'info') {
  let container = document.querySelector('.toast-container');
  if (!container) {
    container = document.createElement('div');
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3500);
}

function formatMoney(amount) {
  return new Intl.NumberFormat('vi-VN').format(amount) + ' đ';
}

function formatDate(dateStr) {
  const d = new Date(dateStr);
  return d.toLocaleString('vi-VN');
}

async function api(url, options = {}) {
  const token = localStorage.getItem('adminToken');
  const headers = { 'Content-Type': 'application/json', ...options.headers };
  if (token) headers['X-Admin-Token'] = token;

  const res = await fetch(API + url, { ...options, headers });
  const data = await res.json();
  if (res.status === 401 && !url.includes('/api/admin/login')) {
    localStorage.removeItem('adminToken');
    const loginPage = document.getElementById('login-page');
    const adminPanel = document.getElementById('admin-panel');
    if (loginPage && adminPanel) {
      loginPage.classList.remove('hidden');
      adminPanel.classList.add('hidden');
    }
    throw new Error(data.error || 'Phiên đăng nhập hết hạn. Vui lòng đăng nhập lại.');
  }
  if (!res.ok) throw new Error(data.error || 'Lỗi không xác định');
  return data;
}

function showModal(title, content, actions, wide = false) {
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal${wide ? ' modal-wide' : ''}">
      <h3>${title}</h3>
      <div class="modal-body">${content}</div>
      <div class="modal-actions">${actions}</div>
    </div>`;
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });
  document.body.appendChild(overlay);
  return overlay;
}

function closeModal(overlay) {
  if (overlay) overlay.remove();
}
