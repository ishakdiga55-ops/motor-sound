let audioCtx;
let analyser;
let source;
let stream;
let animationId;

let isCalibrating = false;
let isCalibrated = false;
let calibrationData = { rms: [], centroid: [] };

// نموذج الصوت السليم (Healthy-sound model)
let baseline = {
    rmsMean: 0, rmsStd: 0.001,
    centMean: 0, centStd: 0.001
};

let smoothScore = 0;
const emaAlpha = 0.2; // لتنعيم النتيجة (EMA)
const threshold = 2.5; // حد العطل (Threshold)
let isAlertActive = false;
let scoreHistory = new Array(100).fill(0);

// عناصر الواجهة
const startBtn = document.getElementById('startBtn');
const calibrateBtn = document.getElementById('calibrateBtn');
const stopBtn = document.getElementById('stopBtn');
const alertBanner = document.getElementById('alertBanner');
const scoreVal = document.getElementById('scoreVal');
const ratioVal = document.getElementById('ratioVal');
const eventLogs = document.getElementById('eventLogs');

const waveCanvas = document.getElementById('waveformCanvas');
const waveCtx = waveCanvas.getContext('2d');
const scoreCanvas = document.getElementById('scoreCanvas');
const scoreCtx = scoreCanvas.getContext('2d');

function addLog(msg) {
    const li = document.createElement('li');
    const time = new Date().toLocaleTimeString('ar-DZ');
    li.textContent = `[${time}] ${msg}`;
    eventLogs.prepend(li);
}

startBtn.addEventListener('click', async () => {
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioCtx.createAnalyser();
        analyser.fftSize = 1024;
        
        source = audioCtx.createMediaStreamSource(stream);
        source.connect(analyser);

        startBtn.disabled = true;
        calibrateBtn.disabled = false;
        stopBtn.disabled = false;

        addLog("تم تشغيل الميكروفون. اضغط على 'تسجيل الصوت السليم' للمعايرة.");
        processAudio();
    } catch (err) {
        alert("يرجى السماح بالوصول إلى الميكروفون!");
        console.error(err);
    }
});

calibrateBtn.addEventListener('click', () => {
    isCalibrating = true;
    isCalibrated = false;
    calibrationData = { rms: [], centroid: [] };
    calibrateBtn.disabled = true;

    alertBanner.className = 'alert-banner calibrating';
    alertBanner.textContent = 'جاري التعلم من الصوت السليم (5 ثوانٍ)...';
    addLog("بدأت معايرة الصوت السليم للمحرك...");

    setTimeout(() => {
        isCalibrating = false;
        if (calibrationData.rms.length > 0) {
            baseline.rmsMean = mean(calibrationData.rms);
            baseline.rmsStd = Math.max(std(calibrationData.rms, baseline.rmsMean), 0.005);
            
            baseline.centMean = mean(calibrationData.centroid);
            baseline.centStd = Math.max(std(calibrationData.centroid, baseline.centMean), 0.05);

            isCalibrated = true;
            alertBanner.className = 'alert-banner normal';
            alertBanner.textContent = 'تمت المعايرة! جاري مراقبة المحرك الآن...';
            addLog("اكتملت المعايرة بنجاح. النظام الآن يراقب الأعطال.");
        }
        calibrateBtn.disabled = false;
    }, 5000);
});

stopBtn.addEventListener('click', () => {
    cancelAnimationFrame(animationId);
    if (stream) stream.getTracks().forEach(t => t.stop());
    if (audioCtx) audioCtx.close();

    startBtn.disabled = false;
    calibrateBtn.disabled = true;
    stopBtn.disabled = true;
    alertBanner.className = 'alert-banner normal';
    alertBanner.textContent = 'تم الإيقاف.';
    addLog("تم إيقاف المراقبة.");
});

function mean(arr) {
    return arr.reduce((a, b) => a + b, 0) / arr.length;
}

function std(arr, m) {
    return Math.sqrt(arr.reduce((a, b) => a + Math.pow(b - m, 2), 0) / arr.length);
}

function processAudio() {
    const timeData = new Float32Array(analyser.fftSize);
    const freqData = new Uint8Array(analyser.frequencyBinCount);

    analyser.getFloatTimeDomainData(timeData);
    analyser.getByteFrequencyData(freqData);

    // 1. حساب RMS (شدة الصوت)
    let sumSq = 0;
    for (let i = 0; i < timeData.length; i++) {
        sumSq += timeData[i] * timeData[i];
    }
    const rms = Math.sqrt(sumSq / timeData.length);

    // 2. حساب Spectral Centroid (حدة التردد الصوتي)
    let num = 0, den = 0;
    for (let i = 0; i < freqData.length; i++) {
        num += i * freqData[i];
        den += freqData[i];
    }
    const centroid = den === 0 ? 0 : (num / den) / freqData.length;

    // المعايرة أو الفحص
    if (isCalibrating) {
        calibrationData.rms.push(rms);
        calibrationData.centroid.push(centroid);
    } else if (isCalibrated) {
        // حساب Z-Score
        const zRms = Math.abs(rms - baseline.rmsMean) / baseline.rmsStd;
        const zCent = Math.abs(centroid - baseline.centMean) / baseline.centStd;
        const rawScore = (zRms + zCent) / 2;

        // تنعيم النتيجة (EMA)
        smoothScore = emaAlpha * rawScore + (1 - emaAlpha) * smoothScore;
        const ratio = smoothScore / threshold;

        scoreVal.textContent = smoothScore.toFixed(2);
        ratioVal.textContent = ratio.toFixed(1) + "x";

        scoreHistory.push(smoothScore);
        scoreHistory.shift();

        // منطق الإنذار (Hysteresis)
        if (smoothScore > threshold && !isAlertActive) {
            isAlertActive = true;
            alertBanner.className = 'alert-banner fault';
            alertBanner.textContent = `تحذير: صوت محرك غير طبيعي! (${ratio.toFixed(1)}x)`;
            addLog(`⚠️ تم اكتشاف عطل/صوت شاذ! (Score: ${smoothScore.toFixed(2)})`);
        } else if (smoothScore < threshold * 0.7 && isAlertActive) {
            isAlertActive = false;
            alertBanner.className = 'alert-banner normal';
            alertBanner.textContent = 'الحالة: عاد المحرك للوضع الطبيعي.';
            addLog("✅ عاد الصوت إلى المعدل الطبيعي.");
        }
    }

    drawWaveform(timeData);
    drawScoreHistory();

    animationId = requestAnimationFrame(processAudio);
}

function drawWaveform(data) {
    waveCtx.clearRect(0, 0, waveCanvas.width, waveCanvas.height);
    waveCtx.strokeStyle = '#38bdf8';
    waveCtx.lineWidth = 2;
    waveCtx.beginPath();

    const sliceWidth = waveCanvas.width / data.length;
    let x = 0;
    for (let i = 0; i < data.length; i++) {
        const v = data[i] * 2;
        const y = (v * waveCanvas.height / 2) + waveCanvas.height / 2;
        if (i === 0) waveCtx.moveTo(x, y);
        else waveCtx.lineTo(x, y);
        x += sliceWidth;
    }
    waveCtx.stroke();
}

function drawScoreHistory() {
    scoreCtx.clearRect(0, 0, scoreCanvas.width, scoreCanvas.height);
    
    // رسم خط الحد (Threshold Line)
    const maxScore = 6;
    const thrY = scoreCanvas.height - (threshold / maxScore) * scoreCanvas.height;
    scoreCtx.strokeStyle = '#ef4444';
    scoreCtx.setLineDash([5, 5]);
    scoreCtx.beginPath();
    scoreCtx.moveTo(0, thrY);
    scoreCtx.lineTo(scoreCanvas.width, thrY);
    scoreCtx.stroke();
    scoreCtx.setLineDash([]);

    // رسم خط النتيجة (Score Line)
    scoreCtx.strokeStyle = isAlertActive ? '#ef4444' : '#10b981';
    scoreCtx.lineWidth = 2;
    scoreCtx.beginPath();
    const step = scoreCanvas.width / scoreHistory.length;
    for (let i = 0; i < scoreHistory.length; i++) {
        const val = Math.min(scoreHistory[i], maxScore);
        const y = scoreCanvas.height - (val / maxScore) * scoreCanvas.height;
        if (i === 0) scoreCtx.moveTo(i * step, y);
        else scoreCtx.lineTo(i * step, y);
    }
    scoreCtx.stroke();
}