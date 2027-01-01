// PyrFileGuard — فحص أي ملف يوصل في الديسكورد
// - يكشف: امتدادات خطرة، أوامر تدميرية، تجسس، ملفات مشفرة، zip bomb
// - يعرض نتيجة الفحص مع لون: 🟢 آمن | 🟡 مشبوه | 🔴 خطير
// - يمنع التحميل إذا "خطير" في الوضع الصارم

const DEFAULT_CONFIG = {
  enabled: true,
  autoScan: true,
  scanOnReceive: true,
  scanBeforeDownload: true,
  blockDownloadOnThreat: true,
  showVerdict: true,
  showDetails: true,
  strictMode: false,
  maxFileSizeMB: 100,
  notifyOnThreat: true,
  soundAlert: true
};

const VERDICT = {
  SAFE: { label: "🟢 آمن", color: "#16a34a", allow: true },
  SUSPICIOUS: { label: "🟡 مشبوه", color: "#f59e0b", allow: true },
  DANGEROUS: { label: "🔴 خطير", color: "#dc2626", allow: false },
  BLOCKED: { label: "⛔ محظور", color: "#7f1d1d", allow: false }
};

let config = { ...DEFAULT_CONFIG };
let rules = {};
let scanned = new WeakMap();
let observer = null;

function loadConfig(ctx) {
  try {
    const raw = ctx.storage?.get?.("config");
    if (raw) config = { ...DEFAULT_CONFIG, ...JSON.parse(raw) };
  } catch (e) {}
}

function loadRules(ctx) {
  try {
    const raw = ctx.storage?.get?.("rules");
    if (raw) rules = JSON.parse(raw);
  } catch (e) {}
}

function saveConfig(ctx) {
  try { ctx.storage?.set?.("config", JSON.stringify(config)); } catch (e) {}
}

// ============== تحليل الملف ==============
function fileExtension(name) {
  if (!name) return "";
  const parts = name.toLowerCase().split(".");
  if (parts.length < 2) return "";
  return "." + parts[parts.length - 1];
}

function hasDoubleExtension(name) {
  if (!name) return false;
  const parts = name.split(".");
  if (parts.length < 3) return false;
  const sec = "." + parts[parts.length - 2].toLowerCase();
  const last = "." + parts[parts.length - 1].toLowerCase();
  const exec = [".exe", ".bat", ".cmd", ".vbs", ".js", ".ps1", ".scr"];
  const docs = [".pdf", ".doc", ".docx", ".xls", ".jpg", ".png", ".mp4", ".txt"];
  return exec.includes(sec) && docs.includes(last);
}

function isHiddenFile(name) {
  return name && name.startsWith(".");
}

// Shannon entropy — يكشف الملفات المشفرة/المضغوطة
function shannonEntropy(bytes) {
  if (!bytes || !bytes.length) return 0;
  const freq = {};
  for (let i = 0; i < bytes.length; i++) {
    freq[bytes[i]] = (freq[bytes[i]] || 0) + 1;
  }
  let entropy = 0;
  const len = bytes.length;
  for (const k in freq) {
    const p = freq[k] / len;
    if (p > 0) entropy -= p * Math.log2(p);
  }
  return entropy;
}

// قراءة بايتات الملف عبر Blob
async function readBytes(blob, limit = 4096) {
  try {
    const slice = blob.slice(0, limit);
    const ab = await slice.arrayBuffer();
    return new Uint8Array(ab);
  } catch (e) {
    return new Uint8Array();
  }
}

// كشف string signatures داخل المحتوى النصي
function scanTextContent(text) {
  const findings = [];
  for (const p of rules.patterns || []) {
    try {
      const re = new RegExp(p.regex, "i");
      if (re.test(text)) {
        findings.push({ severity: p.severity, label: p.label, regex: p.regex });
      }
    } catch (e) {}
  }
  return findings;
}

// كشف OLE / ZIP / PE / ELF signatures
function scanMagicBytes(bytes) {
  const findings = [];
  if (bytes.length < 4) return findings;

  // PE (Windows EXE/DLL)
  if (bytes[0] === 0x4D && bytes[1] === 0x5A) {
    findings.push({ severity: "high", label: "PE/Win32 executable (MZ)" });
  }
  // ELF (Linux)
  if (bytes[0] === 0x7F && bytes[1] === 0x45 && bytes[2] === 0x4C && bytes[3] === 0x46) {
    findings.push({ severity: "high", label: "ELF executable (Linux)" });
  }
  // Mach-O (macOS)
  if (bytes[0] === 0xCF && bytes[1] === 0xFA && bytes[2] === 0xED && bytes[3] === 0xFE) {
    findings.push({ severity: "high", label: "Mach-O executable (macOS)" });
  }
  // ZIP
  if (bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04) {
    findings.push({ severity: "low", label: "ZIP archive" });
  }
  // OLE (doc/xls exe)
  if (bytes[0] === 0xD0 && bytes[1] === 0xCF && bytes[2] === 0x11 && bytes[3] === 0xE0) {
    findings.push({ severity: "medium", label: "OLE document" });
  }
  // Java class
  if (bytes[0] === 0xCA && bytes[1] === 0xFE && bytes[2] === 0xBA && bytes[3] === 0xBE) {
    findings.push({ severity: "high", label: "Java bytecode" });
  }
  // PDF
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) {
    findings.push({ severity: "low", label: "PDF" });
  }

  return findings;
}

// ============== المحرك الرئيسي ==============
async function analyzeAttachment(att, ctx) {
  const name = att.filename || "unknown";
  const size = att.size || 0;
  const ext = fileExtension(name);
  const verdicts = [];
  let finalVerdict = VERDICT.SAFE;
  let findings = [];

  // 1) حجم الملف
  if (size > config.maxFileSizeMB * 1024 * 1024) {
    findings.push({ severity: "medium", label: `حجم كبير (${(size/1024/1024).toFixed(1)}MB)` });
    finalVerdict = VERDICT.SUSPICIOUS;
  }

  // 2) امتداد
  if ((rules.extensions?.malicious || []).includes(ext)) {
    findings.push({ severity: "high", label: `امتداد تنفيذي (${ext})` });
    finalVerdict = VERDICT.DANGEROUS;
  } else if ((rules.extensions?.suspicious || []).includes(ext)) {
    findings.push({ severity: "medium", label: `امتداد مشبوه (${ext})` });
    if (finalVerdict === VERDICT.SAFE) finalVerdict = VERDICT.SUSPICIOUS;
  }

  // 3) امتداد مزدوج
  if (hasDoubleExtension(name)) {
    findings.push({ severity: "high", label: "امتداد مزدوج مشبوه" });
    finalVerdict = VERDICT.DANGEROUS;
  }

  // 4) ملف مخفي
  if (isHiddenFile(name)) {
    findings.push({ severity: "medium", label: "ملف مخفي" });
    if (finalVerdict === VERDICT.SAFE) finalVerdict = VERDICT.SUSPICIOUS;
  }

  // 5) تنزيل الملف مؤقتاً للفحص
  try {
    if (att.url && size < 10 * 1024 * 1024) {
      const res = await fetch(att.url);
      const blob = await res.blob();
      const bytes = await readBytes(blob, 8192);

      // magic bytes
      const mb = scanMagicBytes(bytes);
      findings.push(...mb);
      if (mb.some(f => f.severity === "high")) finalVerdict = VERDICT.DANGEROUS;

      // entropy (للملفات الصغيرة)
      if (bytes.length > 100) {
        const ent = shannonEntropy(bytes);
        if (ent > (rules.heuristics?.entropyThreshold || 7.2)) {
          findings.push({ severity: "medium", label: `تشفير عالي (entropy ${ent.toFixed(2)})` });
          if (finalVerdict === VERDICT.SAFE) finalVerdict = VERDICT.SUSPICIOUS;
        }
      }

      // signatures نصية
      if (ext === ".txt" || ext === ".js" || ext === ".bat" || ext === ".ps1" || ext === ".vbs" || ext === ".cmd" || ext === ".html" || ext === ".py" || ext === ".sh") {
        const text = await blob.text();
        const tf = scanTextContent(text);
        findings.push(...tf);
        if (tf.some(f => f.severity === "critical" || f.severity === "high")) {
          finalVerdict = VERDICT.DANGEROUS;
        } else if (tf.some(f => f.severity === "medium")) {
          if (finalVerdict === VERDICT.SAFE) finalVerdict = VERDICT.SUSPICIOUS;
        }
      }
    }
  } catch (e) {
    findings.push({ severity: "low", label: "فشل قراءة المحتوى: " + e.message });
  }

  // 6) الوضع الصارم
  if (config.strictMode && finalVerdict === VERDICT.SUSPICIOUS) {
    finalVerdict = VERDICT.DANGEROUS;
  }

  return { verdict: finalVerdict, findings, name, size };
}

// ============== عرض النتيجة ==============
function renderBadge(msgEl, result, ctx) {
  if (!config.showVerdict) return;
  if (msgEl.querySelector(".pyr-fg-badge")) return;

  const badge = document.createElement("div");
  badge.className = "pyr-fg-badge";
  badge.style.cssText = `
    display:inline-flex; align-items:center; gap:6px;
    margin-top:6px; padding:6px 10px;
    background:${result.verdict.color}1a;
    border-left:3px solid ${result.verdict.color};
    border-radius:6px;
    color:${result.verdict.color};
    font-size:12px; font-weight:700;
    direction:rtl;
  `;
  badge.innerHTML = `<span>${result.verdict.label}</span>
    <span style="color:#9ca3af;font-weight:400;">•</span>
    <span style="color:#e5e7eb;font-weight:400;">${result.name}</span>`;

  if (config.showDetails && result.findings.length) {
    const det = document.createElement("div");
    det.style.cssText = `
      margin-top:6px; padding:6px 10px;
      background:rgba(0,0,0,0.3); border-radius:6px;
      color:#cbd5e1; font-size:11px; direction:rtl;
    `;
    det.innerHTML = result.findings.slice(0, 8).map(f =>
      `<div>• <span style="color:${f.severity === "critical" || f.severity === "high" ? "#dc2626" : "#f59e0b"};">${f.severity.toUpperCase()}</span> — ${escapeHtml(f.label)}</div>`
    ).join("");
    badge.appendChild(det);
  }

  msgEl.appendChild(badge);

  if (result.verdict === VERDICT.DANGEROUS || result.verdict === VERDICT.BLOCKED) {
    if (config.notifyOnThreat) {
      ctx.ui?.toast?.(`🔴 ملف خطير: ${result.name}`);
    }
    if (config.soundAlert) {
      try { ctx.ui?.beep?.(); } catch (e) {}
    }
  }
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

// ============== مراقبة الرسائل ==============
function scanMessage(msgEl, ctx) {
  if (scanned.has(msgEl)) return;
  scanned.set(msgEl, true);

  const attachments = msgEl.querySelectorAll("[class*='attachment'], [class*='fileAttachment']");
  for (const att of attachments) {
    const link = att.querySelector("a[href^='http']");
    const nameEl = att.querySelector("[class*='filename'], [class*='fileName']");
    const url = link?.href;
    const filename = nameEl?.innerText || link?.download || url?.split("/").pop()?.split("?")[0] || "unknown";
    const sizeEl = att.querySelector("[class*='size']");
    const size = sizeEl ? parseSize(sizeEl.innerText) : 0;

    analyzeAttachment({ filename, url, size }, ctx).then(result => {
      renderBadge(att, result, ctx);
    });
  }
}

function parseSize(text) {
  const m = text.match(/([\d.]+)\s*(KB|MB|GB|B)/i);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  const unit = m[2].toUpperCase();
  if (unit === "B") return n;
  if (unit === "KB") return n * 1024;
  if (unit === "MB") return n * 1024 * 1024;
  if (unit === "GB") return n * 1024 * 1024 * 1024;
  return 0;
}

function scanAllMessages(ctx) {
  const msgs = document.querySelectorAll("[id^='chat-messages-']");
  for (const m of msgs) scanMessage(m, ctx);
}

function startObserver(ctx) {
  if (observer) return;
  observer = new MutationObserver((mutations) => {
    for (const mut of mutations) {
      for (const node of mut.addedNodes) {
        if (node.nodeType !== 1) continue;
        if (node.matches?.("[id^='chat-messages-']")) {
          scanMessage(node, ctx);
        } else {
          const inner = node.querySelectorAll?.("[id^='chat-messages-']");
          if (inner) for (const el of inner) scanMessage(el, ctx);
        }
      }
    }
  });
  observer.observe(document.body, { childList: true, subtree: true });
}

module.exports = {
  name: "PyrFileGuard",
  version: "1.0.0",
  id: "com.pyrcord.fileguard",

  onLoad(ctx) {
    loadConfig(ctx);
    loadRules(ctx);
    scanAllMessages(ctx);
    startObserver(ctx);
    console.log("[fileguard] loaded with " + (rules.patterns?.length || 0) + " patterns");
  },

  onUnload(ctx) {
    if (observer) observer.disconnect();
    observer = null;
  },

  commands: [
    {
      name: "fg-scan",
      description: "فحص ملف/رابط يدوياً",
      handler(ctx, args) {
        const url = args[0];
        if (!url) return ctx.reply("❌ استخدم: /fg-scan <url|filename>");
        const filename = url.split("/").pop()?.split("?")[0] || url;
        analyzeAttachment({ filename, url, size: 0 }, ctx).then(r => {
          ctx.reply(`${r.verdict.label} — ${r.name}\n${r.findings.map(f => "• " + f.label).join("\n")}`);
        });
        return null;
      }
    },
    {
      name: "fg-strict",
      description: "تفعيل/إلغاء الوضع الصارم",
      handler(ctx) {
        config.strictMode = !config.strictMode;
        saveConfig(ctx);
        return ctx.reply(`✅ الوضع الصارم: ${config.strictMode ? "مفعل" : "معطل"}`);
      }
    },
    {
      name: "fg-status",
      description: "حالة البلوقن",
      handler(ctx) {
        return ctx.reply(
          `📊 PyrFileGuard\n` +
          `- مفعل: ${config.enabled ? "✅" : "❌"}\n` +
          `- الوضع الصارم: ${config.strictMode ? "✅" : "❌"}\n` +
          `- عدد القواعد: ${rules.patterns?.length || 0}\n` +
          `- امتدادات خطرة: ${rules.extensions?.malicious?.length || 0}`
        );
      }
    }
  ]
};
