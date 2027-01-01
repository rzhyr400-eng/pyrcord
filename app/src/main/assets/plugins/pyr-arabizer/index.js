// PyrArabizer — ترجمة واجهة الديسكورد بالكامل إلى العربية + ترجمة شروح البلوقنات
// يحقن قاموساً كاملاً، يراقب DOM، ويترجم أي نص جديد.

const DEFAULT_CONFIG = {
  enabled: true,
  sourceLang: "en",
  targetLang: "ar",
  direction: "rtl",
  translateUserContent: false,
  liveTranslateNewText: true,
  cacheSize: 20000
};

let dictionary = {};      // en -> ar (loaded from dictionary.json)
let cache = new Map();    // source -> translated
let config = { ...DEFAULT_CONFIG };
let observer = null;
let pluginLoaded = false;
let translationStats = { translated: 0, skipped: 0, cached: 0 };

function loadConfig(ctx) {
  try {
    const saved = ctx.storage?.get?.("config");
    if (saved) config = { ...DEFAULT_CONFIG, ...JSON.parse(saved) };
  } catch (e) {}
}

function saveConfig(ctx) {
  try { ctx.storage?.set?.("config", JSON.stringify(config)); } catch (e) {}
}

function loadDictionary(ctx) {
  try {
    const raw = ctx.storage?.get?.("dictionary");
    if (raw) dictionary = JSON.parse(raw);
  } catch (e) {
    console.log("[arabizer] dictionary load failed:", e);
  }
}

function translate(text) {
  if (!text || typeof text !== "string") return text;
  if (/^[\s\d\W_]+$/.test(text)) return text;
  if (cache.has(text)) {
    translationStats.cached++;
    return cache.get(text);
  }
  const trimmed = text.trim();
  if (dictionary[trimmed]) {
    cache.set(text, dictionary[trimmed]);
    translationStats.translated++;
    return dictionary[trimmed];
  }
  // محاولة استبدال كلمة كلمة
  let result = text;
  for (const [en, ar] of Object.entries(dictionary)) {
    const re = new RegExp(`\\b${en.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "g");
    if (re.test(result)) {
      result = result.replace(re, ar);
    }
  }
  if (result !== text) {
    cache.set(text, result);
    translationStats.translated++;
    return result;
  }
  translationStats.skipped++;
  return text;
}

function walkAndTranslate(node) {
  if (!node || node.nodeType !== 1) return;
  // لا تترجم محتوى المستخدم (اختياري)
  if (node.dataset?.pyrcordSkip === "1") return;
  // نصوص مباشرة
  for (const child of node.childNodes || []) {
    if (child.nodeType === 3) {
      const t = child.textContent;
      if (t && t.trim()) {
        const tr = translate(t);
        if (tr !== t) child.textContent = tr;
      }
    } else if (child.nodeType === 1) {
      walkAndTranslate(child);
    }
  }
  // الخصائص: placeholder, title, aria-label
  const attrs = ["placeholder", "title", "aria-label"];
  for (const a of attrs) {
    const v = node.getAttribute?.(a);
    if (v && v.trim()) {
      const tr = translate(v);
      if (tr !== v) node.setAttribute(a, tr);
    }
  }
}

function translateWholeDocument() {
  if (!config.enabled) return;
  if (!document?.body) return;
  document.body.dir = config.direction === "rtl" ? "rtl" : "ltr";
  document.documentElement.lang = config.targetLang;
  walkAndTranslate(document.body);
}

function startObserver() {
  if (observer) return;
  observer = new MutationObserver((mutations) => {
    for (const m of mutations) {
      for (const node of m.addedNodes) {
        if (node.nodeType === 1) walkAndTranslate(node);
      }
      if (m.type === "characterData" && m.target.nodeType === 3) {
        const t = m.target.textContent;
        if (t && t.trim()) {
          const tr = translate(t);
          if (tr !== t) m.target.textContent = tr;
        }
      }
    }
  });
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true
  });
  console.log("[arabizer] DOM observer started");
}

function pluginDescriptionToArabic(ctx) {
  // ترجمة شروح البلوقنات في القائمة
  try {
    const pluginNodes = document.querySelectorAll("[class*='plugin'], [data-plugin-id]");
    for (const node of pluginNodes) {
      walkAndTranslate(node);
    }
  } catch (e) {}
}

function hookMessageRender(ctx) {
  // لا نترجم محتوى الرسائل (يفضل تركها كما هي) إلا إذا فُعل
  if (!config.translateUserContent) return;
  try {
    ctx.hooks?.register?.("message:render", (msg, next) => {
      if (msg?.content && typeof msg.content === "string") {
        msg.content = translate(msg.content);
      }
      return next(msg);
    });
  } catch (e) {}
}

function hookPluginList(ctx) {
  try {
    ctx.hooks?.register?.("plugins:render", (list, next) => {
      for (const p of list) {
        if (p.description) p.description = translate(p.description);
        if (p.name) p.name = translate(p.name);
      }
      return next(list);
    });
  } catch (e) {}
}

module.exports = {
  name: "PyrArabizer",
  version: "1.0.0",
  id: "com.pyrcord.arabizer",

  onLoad(ctx) {
    loadConfig(ctx);
    loadDictionary(ctx);
    hookMessageRender(ctx);
    hookPluginList(ctx);
    translateWholeDocument();
    startObserver();
    pluginLoaded = true;
    console.log(`[arabizer] loaded: ${Object.keys(dictionary).length} entries`);
  },

  onUnload(ctx) {
    if (observer) observer.disconnect();
    observer = null;
    pluginLoaded = false;
  },

  commands: [
    {
      name: "arabize",
      description: "ترجمة كل الصفحة الآن",
      handler(ctx) {
        translateWholeDocument();
        return ctx.reply("✅ تمت الترجمة");
      }
    },
    {
      name: "arabize-lang",
      description: "تغيير اتجاه الصفحة (rtl/ltr)",
      handler(ctx, args) {
        const dir = args[0];
        if (dir !== "rtl" && dir !== "ltr") return ctx.reply("❌ استخدم: rtl أو ltr");
        config.direction = dir;
        saveConfig(ctx);
        document.body.dir = dir;
        return ctx.reply(`✅ الاتجاه الآن: ${dir}`);
      }
    },
    {
      name: "arabize-user",
      description: "تفعيل/تعطيل ترجمة الرسائل",
      handler(ctx, args) {
        config.translateUserContent = !config.translateUserContent;
        saveConfig(ctx);
        return ctx.reply(`✅ ترجمة الرسائل: ${config.translateUserContent ? "مفعلة" : "معطلة"}`);
      }
    },
    {
      name: "arabize-stats",
      description: "إحصائيات الترجمة",
      handler(ctx) {
        return ctx.reply(
          `📊 PyrArabizer\n` +
          `- القاموس: ${Object.keys(dictionary).length} مدخل\n` +
          `- مترجم: ${translationStats.translated}\n` +
          `- كاش: ${translationStats.cached}\n` +
          `- متجاهل: ${translationStats.skipped}\n` +
          `- القاموس الكاش: ${cache.size}`
        );
      }
    },
    {
      name: "arabize-reset",
      description: "مسح الكاش وإعادة الترجمة",
      handler(ctx) {
        cache.clear();
        translationStats = { translated: 0, skipped: 0, cached: 0 };
        translateWholeDocument();
        return ctx.reply("✅ تم مسح الكاش وإعادة الترجمة");
      }
    }
  ]
};
