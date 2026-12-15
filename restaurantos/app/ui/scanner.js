
const params = new URLSearchParams(location.search);
const token = params.get('session');
const video = document.getElementById('v');
let stream = null, facing = 'environment', torchOn = false, track = null;
let detector = null, scanning = true, lastScanned = null, lastTime = 0;

function beep() {
  try {
    const c = new (window.AudioContext || window.webkitAudioContext)();
    const o = c.createOscillator(), g = c.createGain();
    o.connect(g); g.connect(c.destination);
    o.frequency.value = 1200; g.gain.value = 0.15;
    o.start(); o.stop(c.currentTime + 0.12);
  } catch(e) {}
  if (navigator.vibrate) navigator.vibrate(80);
}

async function startCamera() {
  if (stream) { stream.getTracks().forEach(t => t.stop()); }
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    });
    video.srcObject = stream;
    await video.play();
    track = stream.getVideoTracks()[0];
  } catch(err) {
    document.getElementById('conn').textContent = window.isSecureContext ? 'دسترسی دوربین داده نشد؛ از ورود دستی استفاده کنید' : 'دوربین فقط روی HTTPS کار می‌کند؛ از ورود دستی استفاده کنید';
  }
}

async function sendBarcode(code) {
  if (!code || !token) return;
  beep();
  document.getElementById('resBox').hidden = false;
  document.getElementById('lastCode').textContent = code;
  document.getElementById('lastItem').textContent = 'در حال ارسال به کامپیوتر...';
  try {
    const r = await fetch('/api/public/scan/' + encodeURIComponent(token), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ barcode: code })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      document.getElementById('lastItem').textContent = r.status === 404 ? 'اتصال منقضی شده؛ در کامپیوتر QR جدید بسازید و دوباره اسکن کنید' : 'ارسال نشد؛ دوباره تلاش کنید';
    } else if (j.item) {
      document.getElementById('lastItem').textContent = 'شناسایی شد: ' + j.item.name + ' (' + j.item.unit + ')';
    } else {
      document.getElementById('lastItem').textContent = 'ارسال شد (کالای جدید / بدون سابقه بارکد)';
    }
  } catch(e) {
    document.getElementById('lastItem').textContent = 'خطا در شبکه';
  }
}

async function loop() {
  if (scanning && detector && video.readyState >= 2) {
    try {
      const barcodes = await detector.detect(video);
      if (barcodes && barcodes.length > 0) {
        const raw = barcodes[0].rawValue;
        const now = Date.now();
        if (raw && (raw !== lastScanned || now - lastTime > 2500)) {
          lastScanned = raw;
          lastTime = now;
          await sendBarcode(raw);
        }
      }
    } catch(e) {}
  }
  requestAnimationFrame(loop);
}

document.getElementById('manualForm').onsubmit = (e) => {
  e.preventDefault();
  const input = e.target.barcode;
  const val = input.value.trim();
  if (val) {
    sendBarcode(val);
    input.value = '';
  }
};

document.getElementById('torchBtn').onclick = async () => {
  if (!track || !track.getCapabilities || !track.getCapabilities().torch) {
    alert('فلش در این مرورگر یا دستگاه پشتیبانی نمی‌شود');
    return;
  }
  torchOn = !torchOn;
  try {
    await track.applyConstraints({ advanced: [{ torch: torchOn }] });
    document.getElementById('torchBtn').classList.toggle('on', torchOn);
  } catch(e) {}
};

document.getElementById('camBtn').onclick = () => {
  facing = facing === 'environment' ? 'user' : 'environment';
  startCamera();
};

if (!('BarcodeDetector' in window) && window.ZXing) {
  const reader = new ZXing.MultiFormatReader(), hints = new Map();
  hints.set(ZXing.DecodeHintType.TRY_HARDER, true); reader.setHints(hints);
  const cv = document.createElement('canvas'), cx = cv.getContext('2d', { willReadFrequently: true });
  detector = { detect: async (v) => {
    if (!v.videoWidth) return [];
    const k = Math.min(1, 640 / v.videoWidth); cv.width = Math.round(v.videoWidth * k); cv.height = Math.round(v.videoHeight * k); cx.drawImage(v, 0, 0, cv.width, cv.height);
    try { const bmp = new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(new ZXing.HTMLCanvasElementLuminanceSource(cv))); return [{ rawValue: reader.decode(bmp).getText() }]; } catch { return []; }
  } };
} else if ('BarcodeDetector' in window) {
  try {
    detector = new BarcodeDetector({ formats: ['qr_code', 'ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e'] });
  } catch(e) {
    detector = new BarcodeDetector();
  }
}

if (token) {
  fetch('/api/public/scan/info/' + encodeURIComponent(token))
    .then(r => { if (r.status === 404) document.getElementById('conn').textContent = 'اتصال منقضی شده؛ در کامپیوتر QR جدید بسازید'; return r.json(); })
    .then(j => {
      if (j.restaurant_name) document.getElementById('shopName').textContent = 'اسکنر انبار — ' + j.restaurant_name;
    }).catch(()=>{});
}

startCamera().then(() => loop());
