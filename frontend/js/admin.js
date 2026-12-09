let adminToken = localStorage.getItem('adminToken');
let currentEnroller = null;
let enrolledDescriptors = null;

const PAGES = {
  dashboard: loadDashboard,
  students: loadStudents,
  products: loadProducts,
  transactions: loadTransactions,
  topups: loadTopups,
};

// ─── Auth ───────────────────────────────────────────────────────────────────

async function adminLogin(e) {
  e.preventDefault();
  const username = document.getElementById('login-user').value;
  const password = document.getElementById('login-pass').value;
  try {
    const data = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });
    adminToken = data.token;
    localStorage.setItem('adminToken', adminToken);
    showAdminPanel(data.username);
  } catch (err) {
    toast(err.message, 'error');
  }
}

function adminLogout() {
  adminToken = null;
  localStorage.removeItem('adminToken');
  document.getElementById('login-page').classList.remove('hidden');
  document.getElementById('admin-panel').classList.add('hidden');
}

function showAdminPanel(username) {
  document.getElementById('login-page').classList.add('hidden');
  document.getElementById('admin-panel').classList.remove('hidden');
  document.getElementById('admin-name').textContent = username;
  navigate('dashboard');
}

function navigate(page) {
  document.querySelectorAll('.nav-item').forEach(el => {
    el.classList.toggle('active', el.dataset.page === page);
  });
  document.querySelectorAll('.page').forEach(el => el.classList.add('hidden'));
  document.getElementById(`page-${page}`).classList.remove('hidden');
  PAGES[page]?.();
}

function stopCurrentEnroller() {
  if (currentEnroller) {
    currentEnroller.stop();
    currentEnroller = null;
  }
}

// ─── Dashboard ──────────────────────────────────────────────────────────────

async function loadDashboard() {
  try {
    const stats = await api('/api/stats');
    document.getElementById('stat-students').textContent = stats.total_students;
    document.getElementById('stat-products').textContent = stats.total_products;
    document.getElementById('stat-lowstock').textContent = stats.low_stock;
    document.getElementById('stat-revenue').textContent = formatMoney(stats.today_revenue);
    document.getElementById('stat-balance').textContent = formatMoney(stats.total_balance);
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ─── Students ───────────────────────────────────────────────────────────────

async function loadStudents() {
  try {
    const students = await api('/api/students');
    const tbody = document.getElementById('students-tbody');
    tbody.innerHTML = students.map(s => `
      <tr>
        <td><strong>${s.student_code}</strong></td>
        <td>${s.full_name}</td>
        <td>${s.class_name || '—'}</td>
        <td style="font-weight:700;color:#16a34a">${formatMoney(s.balance)}</td>
        <td>${s.is_active ? '<span class="badge badge-success">Hoạt động</span>' : '<span class="badge badge-danger">Vô hiệu</span>'}</td>
        <td>
          <button class="btn btn-sm btn-primary" onclick="showTopupModal(${s.id}, '${s.full_name}')">💰 Nạp tiền</button>
          <button class="btn btn-sm btn-outline" onclick="showUpdateFaceModal(${s.id}, '${s.full_name}')">📷 Cập nhật mặt</button>
          <button class="btn btn-sm btn-warning" onclick="showEditStudentModal(${s.id}, '${s.student_code}', '${s.full_name}', '${s.class_name || ''}')" title="Chỉnh sửa">✏️</button>
          ${s.is_active
            ? `<button class="btn btn-sm btn-secondary" onclick="deactivateStudent(${s.id})" title="Vô hiệu hóa">🚫</button>`
            : `<button class="btn btn-sm btn-success" onclick="reactivateStudent(${s.id})" title="Kích hoạt lại">✅</button>`
          }
          <button class="btn btn-sm btn-danger" onclick="hardDeleteStudent(${s.id})" title="Xóa vĩnh viễn">🗑️</button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function showAddStudentModal() {
  enrolledDescriptors = null;
  const overlay = showModal('Thêm học sinh mới', `
    <div class="form-group"><label>Mã học sinh *</label><input id="new-code" placeholder="VD: HS001"></div>
    <div class="form-group"><label>Họ và tên *</label><input id="new-name" placeholder="Nguyễn Văn A"></div>
    <div class="form-group"><label>Lớp</label><input id="new-class" placeholder="VD: 10A1"></div>
    <div class="form-group"><label>Số dư ban đầu</label><input id="new-balance" type="number" value="0" min="0"></div>
    <div class="form-group">
      <label>Đăng ký Face ID (quét 4 góc mặt)</label>
      ${faceEnrollHtml('add')}
    </div>
  `, `
    <button class="btn btn-outline" onclick="closeEnrollModal(this.closest('.modal-overlay'))">Hủy</button>
    <button class="btn btn-warning" id="btn-start-enroll" onclick="beginAddFaceEnroll()">▶ Bắt đầu quét</button>
    <button class="btn btn-primary" id="btn-save-student" onclick="captureAndSaveStudent(this.closest('.modal-overlay'))" disabled>Lưu học sinh</button>
  `, true);
  overlay._onClose = () => stopCurrentEnroller();
}

function closeEnrollModal(overlay) {
  stopCurrentEnroller();
  closeModal(overlay);
}

async function beginAddFaceEnroll() {
  stopCurrentEnroller();
  enrolledDescriptors = null;
  const saveBtn = document.getElementById('btn-save-student');
  if (saveBtn) saveBtn.disabled = true;

  currentEnroller = startFaceEnroller('add', (descriptors) => {
    enrolledDescriptors = descriptors;
    if (saveBtn) saveBtn.disabled = false;
    toast('Đã quét xong Face ID! Nhấn Lưu học sinh.', 'success');
  });

  try {
    await currentEnroller.start();
    document.getElementById('btn-start-enroll').textContent = '🔄 Quét lại';
  } catch (err) {
    toast(err.message || 'Không mở được camera', 'error');
  }
}

async function captureAndSaveStudent(overlay) {
  const code = document.getElementById('new-code').value.trim();
  const name = document.getElementById('new-name').value.trim();
  if (!code || !name) { toast('Vui lòng nhập mã và tên học sinh', 'error'); return; }

  const descriptors = enrolledDescriptors || currentEnroller?.getDescriptors();
  if (!descriptors || descriptors.length < FACE_ENROLL_COUNT) {
    toast('Chưa quét đủ Face ID. Nhấn "Bắt đầu quét" và xoay mặt theo hướng dẫn.', 'error');
    return;
  }

  try {
    await api('/api/students', {
      method: 'POST',
      body: JSON.stringify({
        student_code: code,
        full_name: name,
        class_name: document.getElementById('new-class').value.trim(),
        balance: parseFloat(document.getElementById('new-balance').value) || 0,
        face_descriptor: descriptors,
      }),
    });
    stopCurrentEnroller();
    closeModal(overlay);
    toast('Đã thêm học sinh thành công', 'success');
    loadStudents();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function showTopupModal(sid, name) {
  const overlay = showModal(`Nạp tiền — ${name}`, `
    <div class="form-group"><label>Số tiền nạp (VNĐ) *</label><input id="topup-amount" type="number" min="1000" step="1000" placeholder="50000"></div>
    <div class="form-group"><label>Ghi chú</label><input id="topup-note" placeholder="Nạp tiền tháng 6"></div>
  `, `
    <button class="btn btn-outline" onclick="this.closest('.modal-overlay').remove()">Hủy</button>
    <button class="btn btn-success" onclick="doTopup(${sid}, this.closest('.modal-overlay'))">Nạp tiền</button>
  `);
}

async function doTopup(sid, overlay) {
  const amount = parseFloat(document.getElementById('topup-amount').value);
  if (!amount || amount <= 0) { toast('Nhập số tiền hợp lệ', 'error'); return; }
  try {
    await api(`/api/students/${sid}/topup`, {
      method: 'POST',
      body: JSON.stringify({
        amount,
        note: document.getElementById('topup-note').value,
      }),
    });
    closeModal(overlay);
    toast(`Đã nạp ${formatMoney(amount)}`, 'success');
    loadStudents();
  } catch (err) {
    toast(err.message, 'error');
  }
}

let updateFaceSid = null;
let updateDescriptors = null;

function showUpdateFaceModal(sid, name) {
  updateFaceSid = sid;
  updateDescriptors = null;
  const overlay = showModal(`Cập nhật Face ID — ${name}`, `
    ${faceEnrollHtml('update')}
  `, `
    <button class="btn btn-outline" onclick="closeEnrollModal(this.closest('.modal-overlay'))">Hủy</button>
    <button class="btn btn-warning" onclick="beginUpdateFaceEnroll()">▶ Bắt đầu quét</button>
    <button class="btn btn-primary" id="btn-save-face" onclick="saveUpdatedFace(this.closest('.modal-overlay'))" disabled>Lưu Face ID</button>
  `, true);
}

async function beginUpdateFaceEnroll() {
  stopCurrentEnroller();
  updateDescriptors = null;
  const saveBtn = document.getElementById('btn-save-face');
  if (saveBtn) saveBtn.disabled = true;

  currentEnroller = startFaceEnroller('update', (descriptors) => {
    updateDescriptors = descriptors;
    if (saveBtn) saveBtn.disabled = false;
    toast('Đã quét xong! Nhấn Lưu Face ID.', 'success');
  });

  try {
    await currentEnroller.start();
  } catch (err) {
    toast(err.message || 'Không mở được camera', 'error');
  }
}

async function saveUpdatedFace(overlay) {
  const descriptors = updateDescriptors || currentEnroller?.getDescriptors();
  if (!descriptors || descriptors.length < FACE_ENROLL_COUNT) {
    toast(`Chưa quét đủ ${FACE_ENROLL_COUNT} góc mặt. Nhấn "Bắt đầu quét" trước.`, 'error');
    return;
  }

  try {
    await api(`/api/students/${updateFaceSid}`, {
      method: 'PUT',
      body: JSON.stringify({ face_descriptor: descriptors }),
    });
    stopCurrentEnroller();
    closeModal(overlay);
    toast('Đã cập nhật Face ID', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function hardDeleteStudent(sid) {
  if (!confirm('XÓA VĨNH VIỄN học sinh này? Hành động không thể hoàn tác!')) return;
  try {
    await api(`/api/students/${sid}/permanent`, { method: 'DELETE' });
    toast('Đã xóa học sinh', 'success');
    loadStudents();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function deactivateStudent(sid) {
  if (!confirm('Vô hiệu hóa học sinh này?')) return;
  try {
    await api(`/api/students/${sid}`, { method: 'DELETE' });
    toast('Đã vô hiệu hóa', 'success');
    loadStudents();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function reactivateStudent(sid) {
  if (!confirm('Kích hoạt lại học sinh này?')) return;
  try {
    await api(`/api/students/${sid}`, {
      method: 'PUT',
      body: JSON.stringify({ is_active: 1 }),
    });
    toast('Đã kích hoạt lại học sinh', 'success');
    loadStudents();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ─── Products ───────────────────────────────────────────────────────────────

async function loadProducts() {
  try {
    const products = await api('/api/products');
    const tbody = document.getElementById('products-tbody');
    tbody.innerHTML = products.map(p => `
      <tr>
        <td><code>${p.barcode}</code></td>
        <td>${p.name}</td>
        <td>${formatMoney(p.price)}</td>
        <td>
          <span class="badge ${p.stock <= 10 ? 'badge-danger' : 'badge-success'}">${p.stock}</span>
        </td>
        <td>
          <button class="btn btn-sm btn-outline" onclick="showEditProductModal(${p.id}, '${p.name}', ${p.price}, ${p.stock})">✏️</button>
          <button class="btn btn-sm btn-danger" onclick="deleteProduct(${p.id})">✕</button>
        </td>
      </tr>
    `).join('');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function showAddProductModal() {
  const overlay = showModal('Thêm sản phẩm', `
    <div class="form-group"><label>Mã vạch *</label><input id="prod-barcode" placeholder="8930000000001"></div>
    <div class="form-group"><label>Tên sản phẩm *</label><input id="prod-name" placeholder="Sữa tươi"></div>
    <div class="form-group"><label>Giá (VNĐ) *</label><input id="prod-price" type="number" min="1000"></div>
    <div class="form-group"><label>Tồn kho</label><input id="prod-stock" type="number" min="0" value="0"></div>
  `, `
    <button class="btn btn-outline" onclick="this.closest('.modal-overlay').remove()">Hủy</button>
    <button class="btn btn-primary" onclick="saveProduct(this.closest('.modal-overlay'))">Lưu</button>
  `);
}

async function saveProduct(overlay) {
  const barcode = document.getElementById('prod-barcode').value.trim();
  const name = document.getElementById('prod-name').value.trim();
  const price = parseFloat(document.getElementById('prod-price').value);
  const stock = parseInt(document.getElementById('prod-stock').value) || 0;
  if (!barcode || !name || !price) { toast('Điền đầy đủ thông tin', 'error'); return; }

  try {
    await api('/api/products', {
      method: 'POST',
      body: JSON.stringify({ barcode, name, price, stock }),
    });
    closeModal(overlay);
    toast('Đã thêm sản phẩm', 'success');
    loadProducts();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function showEditProductModal(id, name, price, stock) {
  const overlay = showModal(`Sửa — ${name}`, `
    <div class="form-group"><label>Giá (VNĐ)</label><input id="edit-price" type="number" value="${price}"></div>
    <div class="form-group"><label>Tồn kho</label><input id="edit-stock" type="number" value="${stock}"></div>
  `, `
    <button class="btn btn-outline" onclick="this.closest('.modal-overlay').remove()">Hủy</button>
    <button class="btn btn-primary" onclick="updateProduct(${id}, this.closest('.modal-overlay'))">Cập nhật</button>
  `);
}

async function updateProduct(id, overlay) {
  try {
    await api(`/api/products/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        price: parseFloat(document.getElementById('edit-price').value),
        stock: parseInt(document.getElementById('edit-stock').value),
      }),
    });
    closeModal(overlay);
    toast('Đã cập nhật', 'success');
    loadProducts();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function showEditStudentModal(id, code, name, className) {
  const overlay = showModal(`Chỉnh sửa — ${name}`, `
    <div class="form-group"><label>Mã học sinh</label><input value="${code}" disabled></div>
    <div class="form-group"><label>Họ và tên *</label><input id="edit-name" value="${name}"></div>
    <div class="form-group"><label>Lớp</label><input id="edit-class" value="${className}"></div>
  `, `
    <button class="btn btn-outline" onclick="this.closest('.modal-overlay').remove()">Hủy</button>
    <button class="btn btn-primary" onclick="updateStudent(${id}, this.closest('.modal-overlay'))">Lưu</button>
  `);
}

async function updateStudent(id, overlay) {
  const name = document.getElementById('edit-name').value.trim();
  if (!name) { toast('Họ tên không được để trống', 'error'); return; }
  try {
    await api(`/api/students/${id}`, {
      method: 'PUT',
      body: JSON.stringify({
        full_name: name,
        class_name: document.getElementById('edit-class').value.trim(),
      }),
    });
    closeModal(overlay);
    toast('Đã cập nhật học sinh', 'success');
    loadStudents();
  } catch (err) {
    toast(err.message, 'error');
  }
}

async function deleteProduct(id) {
  if (!confirm('Xóa sản phẩm này?')) return;
  try {
    await api(`/api/products/${id}`, { method: 'DELETE' });
    toast('Đã xóa', 'success');
    loadProducts();
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ─── Transactions ───────────────────────────────────────────────────────────

async function loadTransactions() {
  try {
    const txs = await api('/api/transactions');
    const tbody = document.getElementById('transactions-tbody');
    tbody.innerHTML = txs.map(t => `
      <tr>
        <td>${formatDate(t.created_at)}</td>
        <td>${t.full_name} <small style="color:#94a3b8">(${t.student_code})</small></td>
        <td>${t.items.map(i => `${i.name} x${i.quantity}`).join(', ')}</td>
        <td style="font-weight:700">${formatMoney(t.total_amount)}</td>
      </tr>
    `).join('') || '<tr><td colspan="4" style="text-align:center;color:#94a3b8">Chưa có giao dịch</td></tr>';
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ─── Topups ─────────────────────────────────────────────────────────────────

async function loadTopups() {
  try {
    const topups = await api('/api/topups');
    const tbody = document.getElementById('topups-tbody');
    tbody.innerHTML = topups.map(t => `
      <tr>
        <td>${formatDate(t.created_at)}</td>
        <td>${t.full_name} <small style="color:#94a3b8">(${t.student_code})</small></td>
        <td style="font-weight:700;color:#16a34a">+${formatMoney(t.amount)}</td>
        <td>${t.note || '—'}</td>
      </tr>
    `).join('') || '<tr><td colspan="4" style="text-align:center;color:#94a3b8">Chưa có lịch sử nạp tiền</td></tr>';
  } catch (err) {
    toast(err.message, 'error');
  }
}

// ─── Init ───────────────────────────────────────────────────────────────────

document.addEventListener('DOMContentLoaded', () => {
  if (adminToken) {
    showAdminPanel('admin');
  }
});
