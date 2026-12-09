const FACE_MODEL_URL = 'https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.14/model';

const ENROLL_STEPS = [
  { id: 'center', label: 'Nhìn thẳng vào camera', hint: 'Giữ mặt trong vòng tròn' },
  { id: 'left', label: 'Từ từ quay mặt sang TRÁI', hint: 'Xoay chậm khoảng 30°' },
  { id: 'right', label: 'Từ từ quay mặt sang PHẢI', hint: 'Xoay chậm khoảng 30°' },
  { id: 'up', label: 'Ngẩng đầu lên nhẹ', hint: 'Nhìn hơi lên trên' },
];

const FACE_ENROLL_COUNT = ENROLL_STEPS.length;

const HOLD_MS = 900;

let enrollModelsLoaded = false;

async function loadEnrollmentModels() {
  if (enrollModelsLoaded) return;
  await Promise.all([
    faceapi.nets.ssdMobilenetv1.loadFromUri(FACE_MODEL_URL),
    faceapi.nets.tinyFaceDetector.loadFromUri(FACE_MODEL_URL),
    faceapi.nets.faceLandmark68Net.loadFromUri(FACE_MODEL_URL),
    faceapi.nets.faceRecognitionNet.loadFromUri(FACE_MODEL_URL),
  ]);
  enrollModelsLoaded = true;
}

function getHeadPose(landmarks) {
  const nose = landmarks.getNose();
  const noseTip = nose[3] || nose[Math.floor(nose.length / 2)];
  const jaw = landmarks.getJawOutline();
  const left = jaw[0];
  const right = jaw[16];
  const faceWidth = Math.max(right.x - left.x, 1);
  const centerX = (left.x + right.x) / 2;
  const yaw = (noseTip.x - centerX) / faceWidth;

  const leftEye = landmarks.getLeftEye();
  const rightEye = landmarks.getRightEye();
  const eyeY = (leftEye[1].y + rightEye[4].y) / 2;
  const chinY = jaw[8].y;
  const faceHeight = Math.max(chinY - eyeY, 1);
  const pitch = (noseTip.y - eyeY) / faceHeight;

  return { yaw, pitch };
}

function matchesPose(stepId, pose) {
  switch (stepId) {
    case 'center':
      return Math.abs(pose.yaw) < 0.12 && pose.pitch > 0.28 && pose.pitch < 0.55;
    case 'left':
      return pose.yaw < -0.13;
    case 'right':
      return pose.yaw > 0.13;
    case 'up':
      return pose.pitch < 0.27;
    default:
      return false;
  }
}

async function detectFaceForEnroll(video) {
  const ssd = new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 });
  let detection = await faceapi
    .detectSingleFace(video, ssd)
    .withFaceLandmarks()
    .withFaceDescriptor();

  if (!detection) {
    const tiny = new faceapi.TinyFaceDetectorOptions({ inputSize: 512, scoreThreshold: 0.3 });
    detection = await faceapi
      .detectSingleFace(video, tiny)
      .withFaceLandmarks()
      .withFaceDescriptor();
  }
  return detection;
}

function normalizeDescriptors(raw) {
  if (!raw || !Array.isArray(raw) || raw.length === 0) return [];
  if (typeof raw[0] === 'number') return [raw];
  return raw;
}

class FaceEnroller {
  constructor(elements) {
    this.video = elements.video;
    this.canvas = elements.canvas;
    this.statusEl = elements.status;
    this.hintEl = elements.hint;
    this.progressEl = elements.progress;
    this.ringEl = elements.ring;
    this.stepsEl = elements.steps;
    this.onComplete = elements.onComplete;
    this.stream = null;
    this.running = false;
    this.descriptors = [];
    this.currentStep = 0;
    this.holdStart = null;
    this.loopId = null;
  }

  async waitForVideoReady() {
    if (this.video.readyState >= 2 && this.video.videoWidth > 0) return;
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Camera không phản hồi')), 10000);
      const onReady = () => {
        if (this.video.videoWidth > 0) {
          clearTimeout(timeout);
          this.video.removeEventListener('loadedmetadata', onReady);
          this.video.removeEventListener('playing', onReady);
          resolve();
        }
      };
      this.video.addEventListener('loadedmetadata', onReady);
      this.video.addEventListener('playing', onReady);
      onReady();
    });
  }

  async start() {
    this.descriptors = [];
    this.currentStep = 0;
    this.holdStart = null;
    this.running = true;

    if (this.statusEl) this.statusEl.textContent = 'Đang mở camera...';

    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
    });
    this.video.srcObject = this.stream;
    this.video.setAttribute('playsinline', '');
    this.video.setAttribute('webkit-playsinline', '');
    this.video.muted = true;
    this.video.playsInline = true;
    await this.video.play();
    await this.waitForVideoReady();

    if (this.statusEl) this.statusEl.textContent = 'Đang tải mô hình nhận diện...';
    await loadEnrollmentModels();

    if (this.statusEl) this.statusEl.textContent = ENROLL_STEPS[0].label;
    this.renderSteps();
    this.loop();
  }

  stop() {
    this.running = false;
    if (this.loopId) cancelAnimationFrame(this.loopId);
    if (this.stream) {
      this.stream.getTracks().forEach(t => t.stop());
      this.stream = null;
    }
    if (this.video) this.video.srcObject = null;
  }

  isComplete() {
    return this.descriptors.length >= ENROLL_STEPS.length;
  }

  getDescriptors() {
    return this.descriptors;
  }

  renderSteps() {
    if (!this.stepsEl) return;
    this.stepsEl.innerHTML = ENROLL_STEPS.map((s, i) => {
      let cls = 'face-id-step';
      if (i < this.currentStep) cls += ' done';
      if (i === this.currentStep) cls += ' active';
      return `<div class="${cls}" title="${s.label}">${i + 1}</div>`;
    }).join('');
  }

  setProgress(fraction) {
    const pct = Math.min(100, Math.round(fraction * 100));
    if (this.progressEl) this.progressEl.style.width = `${pct}%`;
    if (this.ringEl) {
      const offset = 283 - (283 * pct) / 100;
      this.ringEl.style.strokeDashoffset = String(offset);
    }
  }

  drawOverlay(detection) {
    if (!this.canvas || !this.video || !this.video.videoWidth) return;
    const w = this.video.videoWidth;
    const h = this.video.videoHeight;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;

    const ctx = this.canvas.getContext('2d', { alpha: true });
    ctx.clearRect(0, 0, w, h);
    if (!detection) return;

    const resized = faceapi.resizeResults(detection, { width: w, height: h });
    const box = resized.detection.box;
    ctx.strokeStyle = matchesPose(ENROLL_STEPS[this.currentStep]?.id, getHeadPose(resized.landmarks))
      ? '#22c55e' : '#3b82f6';
    ctx.lineWidth = 3;
    ctx.strokeRect(box.x, box.y, box.width, box.height);
  }

  async loop() {
    if (!this.running) return;

    if (this.currentStep >= ENROLL_STEPS.length) {
      this.setProgress(1);
      if (this.statusEl) this.statusEl.textContent = `Hoàn tất! Đã quét đủ ${FACE_ENROLL_COUNT} góc mặt`;
      if (this.hintEl) this.hintEl.textContent = 'Bạn có thể lưu học sinh ngay bây giờ';
      this.onComplete?.(this.descriptors);
      this.running = false;
      return;
    }

    const step = ENROLL_STEPS[this.currentStep];
    this.renderSteps();

    if (this.video.readyState >= 2) {
      const detection = await detectFaceForEnroll(this.video);
      this.drawOverlay(detection);

      if (detection) {
        const pose = getHeadPose(detection.landmarks);
        const ok = matchesPose(step.id, pose);

        if (ok) {
          if (!this.holdStart) this.holdStart = Date.now();
          const held = Date.now() - this.holdStart;
          const stepProgress = Math.min(1, held / HOLD_MS);
          this.setProgress((this.currentStep + stepProgress) / ENROLL_STEPS.length);

          if (this.statusEl) {
            this.statusEl.textContent = `${step.label} — giữ yên (${Math.ceil((HOLD_MS - held) / 1000) || 1}s)`;
          }
          if (this.hintEl) this.hintEl.textContent = step.hint;

          if (held >= HOLD_MS) {
            this.descriptors.push(Array.from(detection.descriptor));
            this.currentStep++;
            this.holdStart = null;
            if (this.ringEl) this.ringEl.classList.add('face-id-flash');
            setTimeout(() => this.ringEl?.classList.remove('face-id-flash'), 300);
          }
        } else {
          this.holdStart = null;
          this.setProgress(this.currentStep / ENROLL_STEPS.length);
          if (this.statusEl) this.statusEl.textContent = step.label;
          if (this.hintEl) this.hintEl.textContent = step.hint;
        }
      } else {
        this.holdStart = null;
        this.setProgress(this.currentStep / ENROLL_STEPS.length);
        if (this.statusEl) this.statusEl.textContent = 'Đưa khuôn mặt vào giữa vòng tròn';
        if (this.hintEl) this.hintEl.textContent = 'Đảm bảo đủ ánh sáng, không đeo khẩu trang';
        this.drawOverlay(null);
      }
    }

    this.loopId = requestAnimationFrame(() => this.loop());
  }
}

function faceEnrollHtml(prefix = 'enroll') {
  return `
    <div class="face-id-wrap">
      <div class="face-id-scanner">
        <div class="face-id-media">
          <video id="${prefix}-video" autoplay muted playsinline></video>
          <canvas id="${prefix}-canvas"></canvas>
        </div>
        <svg class="face-id-svg" viewBox="0 0 100 100">
          <circle class="face-id-bg" cx="50" cy="50" r="45" />
          <circle class="face-id-ring" id="${prefix}-ring" cx="50" cy="50" r="45"
            stroke-dasharray="283" stroke-dashoffset="283" />
        </svg>
      </div>
      <div class="face-id-steps" id="${prefix}-steps"></div>
      <p class="face-id-status" id="${prefix}-status">Nhấn "Bắt đầu quét" để đăng ký Face ID</p>
      <p class="face-id-hint" id="${prefix}-hint">Xoay mặt chậm theo hướng dẫn như trên iPhone</p>
      <div class="face-id-progress-track">
        <div class="face-id-progress-bar" id="${prefix}-progress" style="width:0%"></div>
      </div>
    </div>
  `;
}

function startFaceEnroller(prefix, onComplete) {
  return new FaceEnroller({
    video: document.getElementById(`${prefix}-video`),
    canvas: document.getElementById(`${prefix}-canvas`),
    status: document.getElementById(`${prefix}-status`),
    hint: document.getElementById(`${prefix}-hint`),
    progress: document.getElementById(`${prefix}-progress`),
    ring: document.getElementById(`${prefix}-ring`),
    steps: document.getElementById(`${prefix}-steps`),
    onComplete,
  });
}
