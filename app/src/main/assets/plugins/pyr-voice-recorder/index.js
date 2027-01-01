// PyrVoiceRecorder — تسجيل كامل لمكالمات الفويس (صوتك + صوت الطرف الآخر + الشير)
// يظهر زر تسجيل عائم تلقائياً عند الدخول لأي مكالمة خاصة أو قناة صوتية.

const DEFAULT_CONFIG = {
  enabled: true,
  autoShowInDmCall: true,
  autoShowInVoiceChannel: true,
  buttonLabel: "⏺ تسجيل",
  recordingLabel: "⏹ إيقاف التسجيل",
  buttonColor: "#dc2626",
  recordingColor: "#7f1d1d",
  mixUserAudio: true,
  mixRemoteAudio: true,
  captureScreenshareAudio: true,
  captureScreenshareVideo: true,
  outputFormat: "webm",
  saveToFolder: "PyrCord/Recordings",
  maxDurationMinutes: 180,
  showFloatingButton: true,
  floatingPosition: "top-right"
};

let config = { ...DEFAULT_CONFIG };
let recorder = null;          // MediaRecorder
let recordStream = null;      // MediaStream النهائي
let audioContext = null;      // AudioContext للـ mixing
let mediaNodes = [];          // العقد المضافة
let recordedChunks = [];
let isRecording = false;
let startTime = 0;
let maxTimer = null;
let floatingBtn = null;
let observer = null;

function loadConfig(ctx) {
  try {
    const raw = ctx.storage?.get?.("config");
    if (raw) config = { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch (e) {}
}

function saveConfig(ctx) {
  try { ctx.storage?.set?.("config", JSON.stringify(config)); } catch (e) {}
}

// ============== كشف المكالمة الحالية ==============
function detectCallType() {
  // مكالمة خاصة (DM Call) — وجود video/voice panel بدون guild
  const dmCall = document.querySelector("[class*='callContainer'], [class*='privateCall'], [class*='DMVoice']");
  const voiceBar = document.querySelector("[class*='voiceConnected'], [class*='rTCConnection'], [class*='connectedVoice']");
  if (dmCall) return "dm";
  if (voiceBar) return "guild";
  return "none";
}

function isInCall() {
  return detectCallType() !== "none";
}

// ============== تجميع المسارات ==============
async function collectAudioStreams(ctx) {
  const tracks = [];

  // 1) صوت المستخدم (الميكروفون)
  if (config.mixUserAudio) {
    try {
      const userStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false
        }
      });
      tracks.push(...userStream.getAudioTracks());
      console.log("[recorder] user audio captured");
    } catch (e) {
      console.error("[recorder] user audio failed:", e);
    }
  }

  // 2) صوت الطرف الآخر — من WebRTC peer connections إن كانت مكشوفة
  if (config.mixRemoteAudio) {
    try {
      const remoteStreams = await extractRemoteAudioFromWebRTC(ctx);
      for (const s of remoteStreams) {
        tracks.push(...s.getAudioTracks());
      }
      console.log("[recorder] remote audio captured:", remoteStreams.length);
    } catch (e) {
      console.error("[recorder] remote audio failed:", e);
    }
  }

  // 3) صوت الشير (screen share audio) + فيديو الشير
  if (config.captureScreenshareAudio || config.captureScreenshareVideo) {
    try {
      const screenStreams = await extractScreenshareStreams(ctx);
      for (const s of screenStreams) {
        if (config.captureScreenshareAudio) tracks.push(...s.getAudioTracks());
        if (config.captureScreenshareVideo) tracks.push(...s.getVideoTracks());
      }
      console.log("[recorder] screenshare streams:", screenStreams.length);
    } catch (e) {
      console.error("[recorder] screenshare failed:", e);
    }
  }

  return tracks;
}

async function extractRemoteAudioFromWebRTC(ctx) {
  // بعض النسخ من الـ Loader توفر ctx.voice.getRemoteStreams()
  try {
    if (ctx.voice?.getRemoteStreams) {
      return await ctx.voice.getRemoteStreams();
    }
    if (ctx.voice?.getAllAudioStreams) {
      return await ctx.voice.getAllAudioStreams();
    }
  } catch (e) {}

  // Fallback: التقاط كل عناصر <audio> الظاهرة (streams الصوتية للطرف الآخر)
  const streams = [];
  const audioEls = document.querySelectorAll("audio");
  for (const el of audioEls) {
    if (el.srcObject instanceof MediaStream) {
      streams.push(el.srcObject);
    } else if (el.src && el.src.startsWith("blob:")) {
      try {
        const response = await fetch(el.src);
        const blob = await response.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        const stream = audio.captureStream?.() || audio.mozCaptureStream?.();
        if (stream) streams.push(stream);
      } catch (e) {}
    }
  }

  // Fallback آخر: محاولة الحصول على streams من WebRTC peer connections
  try {
    const pcs = window.__webrtc_pcs || window.webrtcPeerConnections || [];
    for (const pc of pcs) {
      if (pc.getReceivers) {
        const receivers = pc.getReceivers();
        const remoteTracks = receivers.map(r => r.track).filter(Boolean);
        if (remoteTracks.length) {
          streams.push(new MediaStream(remoteTracks));
        }
      }
    }
  } catch (e) {}

  return streams;
}

async function extractScreenshareStreams(ctx) {
  const streams = [];

  // 1) من الـ ctx APIs
  try {
    if (ctx.screenshare?.getActiveStreams) {
      const active = await ctx.screenshare.getActiveStreams();
      if (Array.isArray(active)) streams.push(...active);
    }
    if (ctx.screenshare?.getCurrentStream) {
      const current = await ctx.screenshare.getCurrentStream();
      if (current) streams.push(current);
    }
  } catch (e) {}

  // 2) من عناصر <video> (مشاركة الشاشة تظهر كفيديو)
  const videoEls = document.querySelectorAll("video");
  for (const v of videoEls) {
    if (v.srcObject instanceof MediaStream) {
      streams.push(v.srcObject);
    }
  }

  return streams;
}

// ============== Mixing + Recording ==============
async function startRecording(ctx) {
  if (isRecording) return;
  if (!isInCall()) {
    ctx.ui?.toast?.("❌ مو داخل مكالمة");
    return;
  }

  recordedChunks = [];
  try {
    const tracks = await collectAudioStreams(ctx);
    if (!tracks.length) {
      ctx.ui?.toast?.("❌ ما وجدت مسارات صوتية");
      return;
    }

    // دمج كل المسارات
    audioContext = new (window.AudioContext || window.webkitAudioContext)();
    const dest = audioContext.createMediaStreamDestination();

    for (const t of tracks) {
      const stream = new MediaStream([t]);
      const source = audioContext.createMediaStreamSource(stream);
      source.connect(dest);
      mediaNodes.push(source);
    }

    recordStream = new MediaStream();
    // إذا فيه فيديو شير، نضيفه
    const videoTrack = tracks.find(t => t.kind === "video");
    if (videoTrack) recordStream.addTrack(videoTrack);
    // نضيف كل مسارات الصوت المدمجة
    dest.stream.getAudioTracks().forEach(t => recordStream.addTrack(t));

    // اختيار mimeType المناسب
    let mimeType = "audio/webm;codecs=opus";
    if (config.captureScreenshareVideo && videoTrack) {
      mimeType = "video/webm;codecs=vp9,opus";
    }
    if (!MediaRecorder.isTypeSupported(mimeType)) {
      mimeType = "video/webm";
    }

    recorder = new MediaRecorder(recordStream, {
      mimeType,
      audioBitsPerSecond: 128000,
      videoBitsPerSecond: 2500000
    });

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
    };

    recorder.onstop = () => {
      const blob = new Blob(recordedChunks, { type: mimeType });
      saveRecording(blob, ctx);
    };

    recorder.start(1000); // chunk كل ثانية
    isRecording = true;
    startTime = Date.now();

    // مؤقت الحد الأقصى
    if (config.maxDurationMinutes > 0) {
      maxTimer = setTimeout(() => stopRecording(ctx), config.maxDurationMinutes * 60 * 1000);
    }

    updateFloatingButton();
    ctx.ui?.toast?.("🔴 التسجيل بدأ");
    console.log("[recorder] started with " + tracks.length + " tracks");
  } catch (e) {
    console.error("[recorder] start failed:", e);
    ctx.ui?.toast?.("❌ فشل بدء التسجيل: " + e.message);
  }
}

function stopRecording(ctx) {
  if (!isRecording) return;
  try {
    recorder?.stop();
  } catch (e) {}
  isRecording = false;
  if (maxTimer) { clearTimeout(maxTimer); maxTimer = null; }

  // تنظيف
  try {
    recordStream?.getTracks().forEach(t => t.stop());
    audioContext?.close();
  } catch (e) {}
  recordStream = null;
  audioContext = null;
  mediaNodes = [];

  updateFloatingButton();
  ctx.ui?.toast?.("⏹ تم إيقاف التسجيل");
}

function saveRecording(blob, ctx) {
  const ts = new Date().toISOString().replace(/[:.]/g, "-");
  const ext = config.outputFormat || "webm";
  const filename = `pyrrec_${ts}.${ext}`;
  const fullPath = `${config.saveToFolder}/${filename}`;

  // حفظ عبر ctx.storage أو ctx.files
  try {
    if (ctx.files?.save) {
      ctx.files.save(fullPath, blob);
    } else if (ctx.storage?.saveBlob) {
      ctx.storage.saveBlob(fullPath, blob);
    } else {
      // fallback: تنزيل عبر URL
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    }
    ctx.ui?.toast?.(`💾 حفظ: ${filename}`);
    console.log("[recorder] saved to " + fullPath);
  } catch (e) {
    console.error("[recorder] save failed:", e);
  }
}

// ============== الزر العائم ==============
function createFloatingButton(ctx) {
  if (floatingBtn) return;
  const btn = document.createElement("button");
  btn.id = "pyr-rec-btn";
  btn.style.cssText = `
    position:fixed; top:80px; right:16px;
    padding:10px 16px; border-radius:24px; border:none;
    background:${config.buttonColor}; color:#fff;
    font-weight:700; font-size:13px;
    box-shadow:0 4px 12px rgba(220,38,38,0.4);
    cursor:pointer; z-index:99999;
    transition:all 0.2s;
  `;
  btn.textContent = config.buttonLabel;
  btn.addEventListener("click", () => {
    if (isRecording) stopRecording(ctx);
    else startRecording(ctx);
  });
  document.body.appendChild(btn);
  floatingBtn = btn;
}

function updateFloatingButton() {
  if (!floatingBtn) return;
  if (isRecording) {
    const secs = Math.floor((Date.now() - startTime) / 1000);
    const mins = Math.floor(secs / 60);
    const rem = secs % 60;
    floatingBtn.textContent = `⏹ ${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
    floatingBtn.style.background = config.recordingColor;
  } else {
    floatingBtn.textContent = config.buttonLabel;
    floatingBtn.style.background = config.buttonColor;
  }
}

function removeFloatingButton() {
  if (floatingBtn) {
    floatingBtn.remove();
    floatingBtn = null;
  }
}

// ============== مراقبة حالة المكالمة ==============
function watchCallState(ctx) {
  let lastState = "none";
  const check = () => {
    if (!config.enabled) {
      removeFloatingButton();
      return;
    }
    const callType = detectCallType();
    if (callType !== lastState) {
      lastState = callType;
      if (callType === "dm" && config.autoShowInDmCall) {
        createFloatingButton(ctx);
      } else if (callType === "guild" && config.autoShowInVoiceChannel) {
        createFloatingButton(ctx);
      } else {
        removeFloatingButton();
      }
    }
    if (isRecording) updateFloatingButton();
  };

  check();
  observer = new MutationObserver(check);
  observer.observe(document.body, { childList: true, subtree: true });
  setInterval(check, 3000);
  console.log("[recorder] call state watcher started");
}

module.exports = {
  name: "PyrVoiceRecorder",
  version: "1.0.0",
  id: "com.pyrcord.voicerecorder",

  onLoad(ctx) {
    loadConfig(ctx);
    watchCallState(ctx);
    console.log("[recorder] loaded");
  },

  onUnload(ctx) {
    if (isRecording) stopRecording(ctx);
    removeFloatingButton();
    if (observer) observer.disconnect();
    observer = null;
  },

  commands: [
    {
      name: "rec-start",
      description: "بدء التسجيل يدوياً",
      handler(ctx) {
        startRecording(ctx);
        return ctx.reply("🔴 جار بدء التسجيل");
      }
    },
    {
      name: "rec-stop",
      description: "إيقاف التسجيل",
      handler(ctx) {
        stopRecording(ctx);
        return ctx.reply("⏹ تم إيقاف التسجيل");
      }
    },
    {
      name: "rec-status",
      description: "حالة التسجيل الحالية",
      handler(ctx) {
        if (!isRecording) return ctx.reply("⏸ ما في تسجيل حالياً");
        const secs = Math.floor((Date.now() - startTime) / 1000);
        return ctx.reply(`🔴 يسجل منذ ${secs} ثانية`);
      }
    },
    {
      name: "rec-toggle",
      description: "تشغيل/إيقاف البلوقن",
      handler(ctx) {
        config.enabled = !config.enabled;
        saveConfig(ctx);
        if (!config.enabled) stopRecording(ctx);
        return ctx.reply(`✅ الحالة: ${config.enabled ? "مفعل" : "معطل"}`);
      }
    }
  ]
};
