// PyrMsgTranslator — يزرع زر ترجمة فوق الرسائل الأجنبية + يترجم عند الضغط
// يدعم الاختصارات الشبابية مثل idc, tbh, ngl, brb...

const DEFAULT_CONFIG = {
  enabled: true,
  autoDetect: true,
  targetLang: "ar",
  buttonText: "🌐 ترجمة",
  buttonPosition: "above",
  cacheTranslations: true,
  expandAbbreviations: true,
  minLength: 2,
  skipArabic: true,
  translateOwnMessages: false
};

let config = { ...DEFAULT_CONFIG };
let abbreviations = {};
let translationCache = new Map();
let processed = new WeakSet();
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

function loadAbbreviations(ctx) {
  try {
    const raw = ctx.storage?.get?.("abbr");
    if (raw) abbreviations = JSON.parse(raw);
  } catch (e) {}
}

// ============== كشف اللغة ==============
const ARABIC_RE = /[\u0600-\u06FF]/;
const LATIN_RE = /[A-Za-z]/;

function detectLanguage(text) {
  if (!text || text.length < config.minLength) return "unknown";
  if (ARABIC_RE.test(text)) {
    // إذا نص عربي + إنجليزي مختلط، نعتبره أجنبي للترجمة
    const arabicChars = (text.match(/[\u0600-\u06FF]/g) || []).length;
    const latinChars = (text.match(/[A-Za-z]/g) || []).length;
    if (config.skipArabic && arabicChars > latinChars) return "ar";
    return "mixed";
  }
  if (LATIN_RE.test(text)) return "en";
  return "unknown";
}

function shouldTranslate(text) {
  if (!config.enabled) return false;
  const lang = detectLanguage(text);
  if (lang === "ar") return false;
  if (lang === "unknown") return false;
  return true;
}

// ============== الترجمة ==============
async function translateText(text, ctx) {
  if (!text) return "";

  // 1) كاش
  if (config.cacheTranslations && translationCache.has(text)) {
    return translationCache.get(text);
  }

  // 2) توسيع الاختصارات أولاً
  let expanded = text;
  if (config.expandAbbreviations) {
    expanded = expandAbbreviations(text);
  }

  // 3) محاولة استخدام API الترجمة في الـ ctx
  let translated = expanded;
  try {
    if (ctx.translate?.text) {
      translated = await ctx.translate.text(expanded, {
        from: detectLanguage(text) === "mixed" ? "auto" : "en",
        to: config.targetLang
      });
    } else if (ctx.network?.translate) {
      translated = await ctx.network.translate(expanded, config.targetLang);
    } else {
      // ترجمة محلية: توسيع الاختصارات + ترجمة كلمات من القاموس لو متوفر
      translated = expandAbbreviations(text);
    }
  } catch (e) {
    console.error("[translator] API failed:", e);
    translated = expandAbbreviations(text);
  }

  if (config.cacheTranslations) translationCache.set(text, translated);
  return translated;
}

function expandAbbreviations(text) {
  let out = text;
  // رتّب الاختصارات من الأطول للأقصر لتفادي التداخل
  const keys = Object.keys(abbreviations).sort((a, b) => b.length - a.length);
  for (const key of keys) {
    const re = new RegExp(`(^|\\W)${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`, "gi");
    out = out.replace(re, (m, p1, p2) => `${p1}${abbreviations[key]}${p2}`);
  }
  return out;
}

// ============== زر الترجمة ==============
function attachButtonToMessage(msgEl, ctx) {
  if (processed.has(msgEl)) return;
  processed.add(msgEl);

  const contentEl = msgEl.querySelector("[id^='message-content-']");
  if (!contentEl) return;
  const text = contentEl.innerText?.trim() || "";
  if (!shouldTranslate(text)) return;

  // منع تكرار الزر
  if (msgEl.querySelector(".pyr-translate-btn")) return;

  const btn = document.createElement("button");
  btn.className = "pyr-translate-btn";
  btn.textContent = config.buttonText;
  btn.style.cssText = `
    position:absolute; top:-10px; right:8px;
    padding:2px 8px; border-radius:6px; border:none;
    background:#3b82f6; color:#fff; font-size:11px;
    font-weight:700; cursor:pointer; z-index:9999;
    box-shadow:0 2px 4px rgba(0,0,0,0.3);
    opacity:0.9; transition:opacity 0.2s;
  `;
  btn.addEventListener("click", async (ev) => {
    ev.stopPropagation();
    btn.disabled = true;
    btn.textContent = "⏳ يترجم...";
    try {
      const translated = await translateText(text, ctx);
      showTranslation(msgEl, translated);
      btn.textContent = "✅ ترجم";
      btn.style.background = "#16a34a";
    } catch (e) {
      btn.textContent = "❌ فشل";
      btn.style.background = "#dc2626";
    } finally {
      btn.disabled = false;
      setTimeout(() => {
        btn.textContent = config.buttonText;
        btn.style.background = "#3b82f6";
      }, 2500);
    }
  });

  // ضع الزر فوق الكلام
  const parent = contentEl.parentElement || contentEl;
  parent.style.position = parent.style.position || "relative";
  parent.appendChild(btn);
}

function showTranslation(msgEl, translatedText) {
  let existing = msgEl.querySelector(".pyr-translated-box");
  if (existing) existing.remove();

  const box = document.createElement("div");
  box.className = "pyr-translated-box";
  box.style.cssText = `
    margin-top:6px; padding:6px 10px;
    background:rgba(59,130,246,0.1);
    border-left:3px solid #3b82f6;
    border-radius:6px;
    color:#e5e7eb; font-size:13px; line-height:1.5;
    white-space:pre-wrap; direction:rtl; text-align:right;
  `;
  box.innerHTML = `<span style="color:#3b82f6;font-weight:700;font-size:11px;">🌐 الترجمة:</span><br>${escapeHtml(translatedText)}`;
  msgEl.appendChild(box);
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============== مراقبة الرسائل ==============
function scanMessages(ctx) {
  const messages = document.querySelectorAll("[id^='chat-messages-']");
  for (const m of messages) attachButtonToMessage(m, ctx);
}

function startObserver(ctx) {
  if (observer) return;
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.("[id^='chat-messages-']")) {
          attachButtonToMessage(node, ctx);
        } else {
          const inner = node.querySelectorAll?.("[id^='chat-messages-']");
          if (inner) for (const el of inner) attachButtonToMessage(el, ctx);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
  console.log("[translator] observer started");
}

// ============== Hooks ==============
function registerHooks(ctx) {
  try {
    ctx.hooks?.register?.("message:render", (msg, next) => {
      if (msg?.content && shouldTranslate(msg.content)) {
        msg.__needsTranslate = true;
      }
      return next(msg);
    });
  } catch (e) {}
}

module.exports = {
  name: "PyrMsgTranslator",
  version: "1.0.0",
  id: "com.pyrcord.msgtranslator",

  onLoad(ctx) {
    loadConfig(ctx);
    loadAbbreviations(ctx);
    registerHooks(ctx);
    scanMessages(ctx);
    startObserver(ctx);
    console.log("[translator] loaded with " + Object.keys(abbreviations).length + " abbreviations");
  },

  onUnload(ctx) {
    if (observer) observer.disconnect();
    observer = null;
  },

  commands: [
    {
      name: "tr-lang",
      description: "تغيير لغة الهدف",
      handler(ctx, args) {
        const lang = args[0];
        if (!lang || lang.length < 2) return ctx.reply("❌ استخدم: /tr-lang ar");
        config.targetLang = lang;
        saveConfig(ctx);
        return ctx.reply(`✅ اللغة: ${lang}`);
      }
    },
    {
      name: "tr-btn",
      description: "تغيير نص زر الترجمة",
      handler(ctx, args) {
        const label = args.join(" ") || "🌐 ترجمة";
        config.buttonText = label;
        saveConfig(ctx);
        return ctx.reply(`✅ النص: ${label}`);
      }
    },
    {
      name: "tr-toggle",
      description: "تشغيل/إيقاف البلوقن",
      handler(ctx) {
        config.enabled = !config.enabled;
        saveConfig(ctx);
        return ctx.reply(`✅ الحالة: ${config.enabled ? "مفعل" : "معطل"}`);
      }
    },
    {
      name: "tr-rescan",
      description: "إعادة فحص الرسائل الحالية",
      handler(ctx) {
        processed = new WeakSet();
        scanMessages(ctx);
        return ctx.reply("✅ تمت إعادة الفحص");
      }
    },
    {
      name: "tr-clear-cache",
      description: "مسح كاش الترجمة",
      handler(ctx) {
        translationCache.clear();
        return ctx.reply("✅ تم مسح الكاش");
      }
    },
    {
      name: "tr-status",
      description: "حالة البلوقن",
      handler(ctx) {
        return ctx.reply(
          `📊 PyrMsgTranslator\n` +
          `- مفعل: ${config.enabled ? "✅" : "❌"}\n` +
          `- اللغة: ${config.targetLang}\n` +
          `- نص الزر: ${config.buttonText}\n` +
          `- الاختصارات: ${Object.keys(abbreviations).length}\n` +
          `- كاش: ${translationCache.size}`
        );
      }
    }
  ]
};
