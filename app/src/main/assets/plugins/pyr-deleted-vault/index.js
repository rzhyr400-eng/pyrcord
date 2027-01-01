// PyrDeletedVault — يحفظ الرسائل المحذوفة ويعرضها حمراء مع ترويسة "محذوف"
// يعمل داخل القناة وخارج الديسكورد (background listener)

const PLUGIN_ID = "com.pyrcord.deletedvault";
const DEFAULT_CONFIG = {
  color: "#dc2626",
  deletedLabel: "🗑️ محذوف",
  strike: false,
  persistAcrossRestart: true,
  catchWhenOffline: true,
  maxCache: 50000,
  warnOnLocalDelete: true,
  soundOnCatch: false
};

const memoryStore = new Map();   // msgId -> {msg, caughtAt}
let config = { ...DEFAULT_CONFIG };
let bgTimer = null;
let wsRef = null;
let loaded = false;

function loadConfig(ctx) {
  try {
    const saved = ctx.storage?.get?.("config");
    if (saved) config = { ...DEFAULT_CONFIG, ...JSON.parse(saved) };
  } catch (e) { console.log("[vault] config load failed", e); }
}

function saveConfig(ctx) {
  try { ctx.storage?.set?.("config", JSON.stringify(config)); } catch (e) {}
}

function ensureCache(ctx) {
  if (loaded) return;
  try {
    const raw = ctx.storage?.get?.("cache");
    if (raw) {
      const arr = JSON.parse(raw);
      for (const entry of arr) memoryStore.set(entry.id, entry);
    }
  } catch (e) {}
  loaded = true;
}

function flushCache(ctx) {
  if (!config.persistAcrossRestart) return;
  try {
    const arr = Array.from(memoryStore.values()).slice(-config.maxCache);
    ctx.storage?.set?.("cache", JSON.stringify(arr));
  } catch (e) {}
}

function isDeleted(msg, ctx) {
  if (!msg) return false;
  if (msg.deleted === true) return true;
  if (msg.state === "deleted") return true;
  if (!msg.content && !msg.attachments?.length) return true;
  return false;
}

function decorate(msg, ctx) {
  return {
    ...msg,
    __deleted: true,
    __deletedAt: Date.now(),
    __originalContent: msg.content,
    __style: {
      color: config.color,
      textDecoration: config.strike ? "line-through" : "none",
      borderLeft: `3px solid ${config.color}`,
      opacity: 0.85,
      background: "rgba(220,38,38,0.08)"
    },
    __label: config.deletedLabel
  };
}

function onMessageCreate(msg, ctx) {
  if (!msg || !msg.id) return;
  if (isDeleted(msg, ctx)) return;
  memoryStore.set(msg.id, { id: msg.id, msg, caughtAt: Date.now() });
  if (memoryStore.size % 200 === 0) flushCache(ctx);
}

function onMessageDelete(event, ctx) {
  const id = event?.id || event?.messageId;
  if (!id) return;
  const entry = memoryStore.get(id);
  if (!entry) return;
  entry.msg.deleted = true;
  entry.msg.__deleted = true;
  entry.msg.__deletedAt = Date.now();
  entry.msg.__label = config.deletedLabel;
  entry.msg.__style = {
    color: config.color,
    textDecoration: config.strike ? "line-through" : "none",
    borderLeft: `3px solid ${config.color}`,
    opacity: 0.85,
    background: "rgba(220,38,38,0.08)"
  };
  if (config.warnOnLocalDelete) {
    try { ctx.ui?.toast?.("رسالة محذوفة تم حفظها: " + (entry.msg.content || "[ملف]")); } catch (e) {}
  }
  if (config.soundOnCatch) {
    try { ctx.ui?.beep?.(); } catch (e) {}
  }
  flushCache(ctx);
  // Inject rendered red version back to chat (logic handled by UI adapter)
  try { ctx.chat?.injectDeleted?.({ id, original: entry.msg, style: entry.msg.__style, label: entry.msg.__label }); } catch (e) {}
}

function onMessageUpdate(oldMsg, newMsg, ctx) {
  // keep original if edited-then-deleted later
  const entry = memoryStore.get(oldMsg?.id);
  if (entry && oldMsg?.content) entry.msg.content = oldMsg.content;
}

// Background catch — works when UI not open but QuickJS bridge still alive
function startBackgroundCatch(ctx) {
  if (!config.catchWhenOffline) return;
  try {
    if (!ctx.background?.subscribe) return;
    ctx.background.subscribe("discord:message:create", (msg) => onMessageCreate(msg, ctx));
    ctx.background.subscribe("discord:message:delete", (ev) => onMessageDelete(ev, ctx));
    ctx.background.subscribe("discord:message:update", (o, n) => onMessageUpdate(o, n, ctx));
    console.log("[vault] background listener attached");
  } catch (e) { console.log("[vault] background attach failed", e); }
}

// Main hook — Hook into Discord render layer to keep deleted message visible in red
function hookRenderLayer(ctx) {
  try {
    ctx.hooks?.register?.("message:render", (msg, next) => {
      if (isDeleted(msg, ctx)) {
        const styled = decorate(msg, ctx);
        return next(styled);
      }
      return next(msg);
    });
    ctx.hooks?.register?.("message:delete:block", (id, next) => {
      const entry = memoryStore.get(id);
      if (entry) {
        // Instead of removing message, mark it as deleted and keep visible
        entry.msg.deleted = true;
        entry.msg.__deleted = true;
        ctx.chat?.rerender?.(id, entry.msg);
        return; // block deletion
      }
      return next();
    });
    ctx.hooks?.register?.("message:list:build", (list, next) => {
      const patched = list.map(m => isDeleted(m, ctx) ? decorate(m, ctx) : m);
      return next(patched);
    });
  } catch (e) {
    console.log("[vault] render hook failed", e);
  }
}

module.exports = {
  name: "PyrDeletedVault",
  version: "2.0.0",
  id: PLUGIN_ID,

  onLoad(ctx) {
    loadConfig(ctx);
    ensureCache(ctx);
    hookRenderLayer(ctx);
    startBackgroundCatch(ctx);
    console.log("[vault] loaded with " + memoryStore.size + " cached messages");
  },

  onUnload(ctx) {
    flushCache(ctx);
    if (bgTimer) clearInterval(bgTimer);
    console.log("[vault] unloaded");
  },

  onMessageCreate(msg, ctx) { onMessageCreate(msg, ctx); },
  onMessageDelete(ev, ctx) { onMessageDelete(ev, ctx); },
  onMessageUpdate(o, n, ctx) { onMessageUpdate(o, n, ctx); },

  commands: [
    {
      name: "vault-color",
      description: "تغيير لون الرسائل المحذوفة (hex)",
      handler(ctx, args) {
        const hex = args[0];
        if (!/^#[0-9a-fA-F]{6}$/.test(hex)) return ctx.reply("❌ استخدم hex مثل: #dc2626");
        config.color = hex;
        saveConfig(ctx);
        return ctx.reply(`✅ اللون الجديد: ${hex}`);
      }
    },
    {
      name: "vault-label",
      description: "تغيير نص الترويسة",
      handler(ctx, args) {
        const label = args.join(" ") || "🗑️ محذوف";
        config.deletedLabel = label;
        saveConfig(ctx);
        return ctx.reply(`✅ الترويسة الجديدة: ${label}`);
      }
    },
    {
      name: "vault-strike",
      description: "تفعيل/إلغاء خط الشطب",
      handler(ctx) {
        config.strike = !config.strike;
        saveConfig(ctx);
        return ctx.reply(`✅ خط الشطب: ${config.strike ? "مفعل" : "معطل"}`);
      }
    },
    {
      name: "vault-status",
      description: "حالة البلوقن",
      handler(ctx) {
        return ctx.reply(
          `📊 PyrDeletedVault\n` +
          `- اللون: ${config.color}\n` +
          `- الترويسة: ${config.deletedLabel}\n` +
          `- الشطب: ${config.strike ? "✅" : "❌"}\n` +
          `- الحفظ: ${config.persistAcrossRestart ? "✅" : "❌"}\n` +
          `- الالتقاط خارج الديسكورد: ${config.catchWhenOffline ? "✅" : "❌"}\n` +
          `- عدد المحفوظات: ${memoryStore.size}`
        );
      }
    },
    {
      name: "vault-clear",
      description: "حذف كل الرسائل المحفوظة",
      handler(ctx) {
        memoryStore.clear();
        flushCache(ctx);
        return ctx.reply("🗑️ تم مسح الكاش");
      }
    }
  ]
};
