// PyrAFK v2 — ضغطة مطولة على شريط الفويس تظهر زر AFK
// الوظيفة: دخول قناة الفويس المحددة + كتم مايك وسماعات (صامت)

const DEFAULT_CONFIG = {
  enabled: true,
  longPressMs: 700,
  buttonLabel: "AFK",
  buttonColor: "#2563eb",
  targetVoiceChannelId: "",
  muteOnAfk: true,
  deafenOnAfk: true
};

let config = { ...DEFAULT_CONFIG };
let pressTimer = null;
let buttonEl = null;
let boundBar = null;

function loadConfig(ctx) {
  try {
    const raw = ctx.storage?.get?.("config");
    if (raw) config = { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch (e) {}
}

function saveConfig(ctx) {
  try { ctx.storage?.set?.("config", JSON.stringify(config)); } catch (e) {}
}

function findVoiceBar() {
  return document.querySelector(
    "[class*='voiceConnected'], [class*='voicePanel'], [class*='rTCConnection'], [class*='connectedVoice'], [class*='voiceWrapper']"
  );
}

function injectAfkButton() {
  if (document.getElementById("pyr-afk-btn")) return buttonEl;

  const bar = findVoiceBar();
  if (!bar) return null;

  const btn = document.createElement("button");
  btn.id = "pyr-afk-btn";
  btn.textContent = config.buttonLabel;
  btn.style.cssText = `
    position:absolute; right:8px; bottom:8px;
    padding:6px 12px; border-radius:8px; border:none;
    background:${config.buttonColor};
    color:#fff; font-weight:700; font-size:12px;
    box-shadow:0 2px 6px rgba(0,0,0,0.3);
    cursor:pointer; z-index:9999;
  `;
  btn.addEventListener("click", (ev) => {
    ev.stopPropagation();
    onAfkButtonClick();
  });
  bar.style.position = bar.style.position || "relative";
  bar.appendChild(btn);
  buttonEl = btn;
  console.log("[PyrAFK] button injected");
  return btn;
}

function onAfkButtonClick() {
  // الزر ما يسوي أي شيء غير إنه يخلي المستخدم يدخل الفويس المحدد
  if (!config.enabled) return;
  if (!config.targetVoiceChannelId) {
    console.log("[PyrAFK] targetVoiceChannelId غير محدد");
    return;
  }
  try {
    window.location.hash = "#/channels/@me/" + config.targetVoiceChannelId;
  } catch (e) {}
  const el = document.querySelector(`[data-voice-channel-id="${config.targetVoiceChannelId}"], [data-channel-id="${config.targetVoiceChannelId}"]`);
  if (el) el.click();
}

function attachLongPress(bar) {
  if (!bar || bar.dataset.pyrAfkBound) return;
  bar.dataset.pyrAfkBound = "1";

  const start = (ev) => {
    if (!config.enabled) return;
    pressTimer = setTimeout(() => {
      injectAfkButton();
      try { ev.target?.releasePointerCapture?.(ev.pointerId); } catch (e) {}
    }, config.longPressMs);
  };

  const cancel = () => {
    if (pressTimer) {
      clearTimeout(pressTimer);
      pressTimer = null;
    }
  };

  bar.addEventListener("pointerdown", start);
  bar.addEventListener("pointerup", cancel);
  bar.addEventListener("pointerleave", cancel);
  bar.addEventListener("pointercancel", cancel);
  bar.addEventListener("contextmenu", (e) => e.preventDefault());
}

function observeVoiceBar() {
  const tryAttach = () => {
    const bar = findVoiceBar();
    if (bar) attachLongPress(bar);
  };
  tryAttach();
  const obs = new MutationObserver(() => tryAttach());
  obs.observe(document.body, { childList: true, subtree: true });
}

module.exports = {
  name: "PyrAFK",
  version: "2.0.0",
  id: "com.pyrcord.pyr-afk",

  onLoad(ctx) {
    loadConfig(ctx);
    observeVoiceBar();
    console.log("[PyrAFK] loaded, targetVoiceChannelId=" + (config.targetVoiceChannelId || "غير محدد"));
  },

  onUnload(ctx) {
    if (pressTimer) clearTimeout(pressTimer);
    if (buttonEl) buttonEl.remove();
    buttonEl = null;
  },

  commands: [
    {
      name: "afk-channel",
      description: "تحديد ID قناة الفويس اللي يدخلك عليها زر AFK",
      handler(ctx, args) {
        const id = args[0];
        if (!id || !/^\d{10,}$/.test(id)) return ctx.reply("❌ استخدم: /afk-channel <channelId>");
        config.targetVoiceChannelId = id;
        saveConfig(ctx);
        return ctx.reply(`✅ قناة AFK: ${id}`);
      }
    },
    {
      name: "afk-ms",
      description: "مدة الضغطة المطولة (ms)",
      handler(ctx, args) {
        const ms = parseInt(args[0], 10);
        if (isNaN(ms) || ms < 300 || ms > 5000) return ctx.reply("❌ استخدم 300-5000");
        config.longPressMs = ms;
        saveConfig(ctx);
        return ctx.reply(`✅ الضغطة المطولة: ${ms}ms`);
      }
    },
    {
      name: "afk-label",
      description: "تغيير نص الزر",
      handler(ctx, args) {
        const label = args.join(" ") || "AFK";
        config.buttonLabel = label;
        saveConfig(ctx);
        if (buttonEl) buttonEl.textContent = label;
        return ctx.reply(`✅ اسم الزر: ${label}`);
      }
    },
    {
      name: "afk-status",
      description: "حالة البلوقن",
      handler(ctx) {
        return ctx.reply(
          `📊 PyrAFK v2\n` +
          `- مفعل: ${config.enabled ? "✅" : "❌"}\n` +
          `- قناة AFK: ${config.targetVoiceChannelId || "غير محدد"}\n` +
          `- مدة الضغط: ${config.longPressMs}ms\n` +
          `- زر ظاهر: ${buttonEl ? "✅" : "❌"}`
        );
      }
    }
  ]
};
