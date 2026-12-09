let currentStudent = null;
let cart = [];
let faceModelsLoaded = false;
let knownDescriptors = [];
let faceVideo = null;
let faceCanvas = null;
let barcodeVideo = null;
let barcodeReader = null;
let faceInterval = null;
let barcodeScanning = false;
let activeStream = null;
let lastScannedCode = '';
let lastScanAt = 0;
const SCAN_COOLDOWN_MS = 2000;

const FACE_THRESHOLD = 0.5;

async function loadFaceModels() {
  const MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/model';
  await Promise.all([
    faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL),
    faceapi.nets.tinyFaceDetector.loadFromUri(MODEL_URL),
    faceapi.nets.faceLandmark68Net.loadFromUri(MODEL_URL),
    faceapi.nets.faceRecognitionNet.loadFromUri(MODEL_URL),
  ]);
  faceModelsLoaded = true;
}

async function detectFaceOnVideo(video) {
  const ssd = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 });
  let detection = await faceapi
    .detectSingleFace(video, ssd)
    .withFaceLandmarks()
    .withFaceDescriptor();
  if (!detection) {
    const tiny = new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.35 });
    detection = await faceapi
      .detectSingleFace(video, tiny)
      .withFaceLandmarks()
      .withFaceDescriptor();
  }
  return detection;
}

async function loadDescriptors() {
  const students = await api('/api/students/descriptors');
  knownDescriptors = students.map(s => {
    const raw = s.face_descriptor;
    const list = !raw?.length
      ? []
      : (typeof raw[0] === 'number' ? [raw] : raw);
    return {
      ...s,
      descriptors: list.map(d => new Float32Array(d)),
    };
  }).filter(s => s.descriptors.length > 0);
}

function setStep(step) {
  document.querySelectorAll('.step').forEach((el, i) => {
    el.classList.remove('active', 'done');
    if (i + 1 < step) el.classList.add('done');
    if (i + 1 === step) el.classList.add('active');
  });
  document.getElementById('step-login').classList.toggle('hidden', step !== 1);
  document.getElementById('step-shop').classList.toggle('hidden', step !== 2);
  document.getElementById('step-done').classList.toggle('hidden', step !== 3);
}

// ─── Face Login ─────────────────────────────────────────────────────────────

async function startFaceLogin() {
  setStep(1);
  const statusDot = document.getElementById('face-status-dot');
  const statusText = document.getElementById('face-status-text');

  try {
    statusText.textContent = 'Đang tải mô hình nhận diện...';
    if (!faceModelsLoaded) await loadFaceModels();
    await loadDescriptors();

    if (knownDescriptors.length === 0) {
      statusText.textContent = 'Chưa có học sinh nào đăng ký khuôn mặt';
      toast('Admin cần đăng ký khuôn mặt học sinh trước', 'error');
      return;
    }

    faceVideo = document.getElementById('face-video');
    faceCanvas = document.getElementById('face-canvas');

    await releaseActiveStream();
    activeStream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
    faceVideo.srcObject = activeStream;
    await faceVideo.play();

    statusDot.classList.add('active');
    statusText.textContent = 'Nhìn vào camera để đăng nhập...';

    faceInterval = setInterval(detectFace, 500);
  } catch (err) {
    statusText.textContent = 'Không thể truy cập camera';
    toast(err.message, 'error');
  }
}

async function detectFace() {
  if (!faceVideo || faceVideo.readyState < 2) return;

  const detection = await detectFaceOnVideo(faceVideo);

  const ctx = faceCanvas.getContext('2d');
  faceCanvas.width = faceVideo.videoWidth;
  faceCanvas.height = faceVideo.videoHeight;
  ctx.clearRect(0, 0, faceCanvas.width, faceCanvas.height);

  if (!detection) return;

  const resized = faceapi.resizeResults(detection, {
    width: faceCanvas.width,
    height: faceCanvas.height,
  });
  faceapi.draw.drawDetections(faceCanvas, resized);

  let bestMatch = null;
  let bestDistance = Infinity;

  for (const known of knownDescriptors) {
    for (const descriptor of known.descriptors) {
      const distance = faceapi.euclideanDistance(detection.descriptor, descriptor);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestMatch = known;
      }
    }
  }

  if (bestMatch && bestDistance < FACE_THRESHOLD) {
    onStudentLogin(bestMatch);
  }
}

function stopFaceLogin(keepCamera = false) {
  if (faceInterval) { clearInterval(faceInterval); faceInterval = null; }
  if (faceVideo) faceVideo.srcObject = null;
  if (!keepCamera) releaseActiveStream();
}

function releaseActiveStream() {
  if (activeStream) {
    activeStream.getTracks().forEach(t => t.stop());
    activeStream = null;
  }
}

function waitForNextPaint() {
  return new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

function onStudentLogin(student) {
  stopFaceLogin(true);
  currentStudent = student;
  toast(`Xin chào, ${student.full_name}!`, 'success');

  document.getElementById('student-name').textContent = student.full_name;
  document.getElementById('student-code').textContent = student.student_code;
  document.getElementById('student-balance').textContent = formatMoney(student.balance);

  setStep(2);
  waitForNextPaint().then(() => startBarcodeScan());
}

// ─── Barcode Scanning ───────────────────────────────────────────────────────

function normalizeBarcode(raw) {
  const text = String(raw || '').trim();
  const digits = text.replace(/\D/g, '');
  if (!digits) return text;
  // UPC-A 12 chữ số → chuẩn EAN-13 (thêm số 0 đầu)
  if (digits.length === 12) return '0' + digits;
  return digits;
}

function createBarcodeReader() {
  if (typeof ZXingBrowser === 'undefined') {
    throw new Error('Thư viện quét mã chưa tải. Nhấn Ctrl+F5 để tải lại trang.');
  }
  try {
    const { BrowserMultiFormatReader, BarcodeFormat, DecodeHintType } = ZXingBrowser;
    const hints = new Map();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
    ]);
    hints.set(DecodeHintType.TRY_HARDER, true);
    return new BrowserMultiFormatReader(hints);
  } catch {
    return new ZXingBrowser.BrowserMultiFormatReader();
  }
}

async function openBarcodeCamera() {
  if (activeStream?.active) {
    return activeStream;
  }

  await releaseActiveStream();
  await new Promise(r => setTimeout(r, 300));

  const constraints = [
    { video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } } },
    { video: { width: { ideal: 1280 }, height: { ideal: 720 } } },
  ];
  for (const c of constraints) {
    try {
      return await navigator.mediaDevices.getUserMedia(c);
    } catch {
      // thử constraint tiếp theo
    }
  }
  throw new Error('Không mở được camera. Kiểm tra quyền truy cập camera.');
}

async function handleBarcodeDetected(raw) {
  const barcode = normalizeBarcode(raw);
  const now = Date.now();
  if (barcode === lastScannedCode && now - lastScanAt < SCAN_COOLDOWN_MS) return;

  lastScannedCode = barcode;
  lastScanAt = now;

  const statusText = document.getElementById('barcode-status-text');
  statusText.textContent = `Đã quét mã: ${barcode} — đang tìm sản phẩm...`;

  await addToCart(barcode);
  if (barcodeScanning) {
    statusText.textContent = 'Đưa mã vạch EAN-13 vào khung quét...';
  }
}

async function startBarcodeScan() {
  barcodeVideo = document.getElementById('barcode-video');
  const statusDot = document.getElementById('barcode-status-dot');
  const statusText = document.getElementById('barcode-status-text');

  statusText.textContent = 'Đang mở camera quét mã...';
  statusDot.classList.remove('scanning', 'active');

  try {
    if (barcodeReader) {
      try { barcodeReader.reset(); } catch { /* ignore */ }
      barcodeReader = null;
    }
    barcodeReader = createBarcodeReader();

    if (!activeStream?.active) {
      activeStream = await openBarcodeCamera();
    }

    barcodeVideo.srcObject = activeStream;
    barcodeVideo.setAttribute('playsinline', '');
    barcodeVideo.muted = true;
    await barcodeVideo.play();

    statusDot.classList.add('scanning');
    statusText.textContent = 'Đưa mã vạch EAN-13 vào khung quét...';
    barcodeScanning = true;
    lastScannedCode = '';
    lastScanAt = 0;

    barcodeReader.decodeFromVideoElement(barcodeVideo, (result, err) => {
      if (!barcodeScanning) return;
      if (result) {
        handleBarcodeDetected(result.getText());
      }
      if (err && !String(err).includes('NotFoundException')) {
        console.debug('barcode scan:', err);
      }
    });
  } catch (err) {
    barcodeScanning = false;
    statusText.textContent = 'Không thể mở camera quét mã';
    toast(err.message || 'Thử nhập mã thủ công', 'error');
  }
}

function stopBarcodeScan() {
  barcodeScanning = false;
  if (barcodeReader) {
    try { barcodeReader.reset(); } catch { /* ignore */ }
    barcodeReader = null;
  }
  if (barcodeVideo) barcodeVideo.srcObject = null;
  releaseActiveStream();
}

async function addToCart(barcode) {
  try {
    const product = await api(`/api/products/barcode/${encodeURIComponent(barcode)}`);

    const existing = cart.find(c => c.barcode === barcode);
    if (existing) {
      if (existing.quantity >= product.stock) {
        toast(`${product.name} chỉ còn ${product.stock} sản phẩm`, 'error');
        return;
      }
      existing.quantity++;
    } else {
      if (product.stock < 1) {
        toast(`${product.name} đã hết hàng`, 'error');
        return;
      }
      cart.push({
        barcode: product.barcode,
        name: product.name,
        price: product.price,
        quantity: 1,
      });
    }

    renderCart();
    toast(`Đã thêm: ${product.name}`, 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function renderCart() {
  const list = document.getElementById('cart-list');
  if (cart.length === 0) {
    list.innerHTML = '<li style="color:#94a3b8;text-align:center;padding:20px">Giỏ hàng trống — quét mã vạch sản phẩm</li>';
    document.getElementById('cart-total').textContent = formatMoney(0);
    document.getElementById('btn-pay').disabled = true;
    return;
  }

  list.innerHTML = cart.map((item, i) => `
    <li>
      <div>
        <div class="item-name">${item.name}</div>
        <div style="font-size:0.8rem;color:#64748b">${formatMoney(item.price)} x ${item.quantity}</div>
      </div>
      <div style="display:flex;align-items:center;gap:8px">
        <span class="item-price">${formatMoney(item.price * item.quantity)}</span>
        <button class="btn btn-sm btn-danger" onclick="removeFromCart(${i})">✕</button>
      </div>
    </li>
  `).join('');

  const total = cart.reduce((s, i) => s + i.price * i.quantity, 0);
  document.getElementById('cart-total').textContent = formatMoney(total);
  document.getElementById('btn-pay').disabled = false;
}

function removeFromCart(index) {
  cart.splice(index, 1);
  renderCart();
}

async function checkout() {
  if (!currentStudent || cart.length === 0) return;

  const total = cart.reduce((s, i) => s + i.price * i.quantity, 0);
  if (currentStudent.balance < total) {
    toast(`Số dư không đủ! Cần ${formatMoney(total)}`, 'error');
    return;
  }

  try {
    const result = await api('/api/purchase', {
      method: 'POST',
      body: JSON.stringify({ student_id: currentStudent.id, items: cart }),
    });

    stopBarcodeScan();
    document.getElementById('done-message').textContent =
      `Thanh toán ${formatMoney(result.total)} thành công!`;
    document.getElementById('done-balance').textContent =
      `Số dư còn lại: ${formatMoney(result.new_balance)}`;

    setStep(3);
    toast('Thanh toán thành công!', 'success');
  } catch (err) {
    toast(err.message, 'error');
  }
}

function resetKiosk() {
  stopBarcodeScan();
  stopFaceLogin(false);
  releaseActiveStream();
  currentStudent = null;
  cart = [];
  renderCart();
  startFaceLogin();
}

async function manualBarcode() {
  const code = prompt('Nhập mã vạch EAN-13:');
  if (code) await addToCart(normalizeBarcode(code.trim()));
}

document.addEventListener('DOMContentLoaded', () => {
  renderCart();
  startFaceLogin();
});
