package com.bachira.pyrcord.plugins

import com.dokar.quickjs.QuickJs
import com.dokar.quickjs.QuickJsContext
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import org.json.JSONObject

class QuickJsBridge(
    private val host: HostApi,
    private val shimSource: String,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
) {
    private var quickJs: QuickJs = QuickJs.create()
    private var ctx: QuickJsContext = quickJs.createContext()

    init {
        registerNatives()
        runCatching { ctx.evaluate<Any?>(shimSource) }
    }

    private fun registerNatives() {
        ctx.function("__nativeLog") { args ->
            host.log(args.getOrNull(0)?.toString() ?: "?", args.getOrNull(1)?.toString() ?: "")
            null
        }
        ctx.function("__nativeSendMessage") { args ->
            val ch = args.getOrNull(0)?.toString() ?: return@function null
            val content = args.getOrNull(1)?.toString() ?: ""
            scope.launch { host.sendMessage(ch, content) }
            null
        }
        ctx.function("__nativeUserId") { host.currentUserId() }

        ctx.function("__storageGet") { args ->
            host.storageGet(args.getOrNull(0)?.toString() ?: "")
        }
        ctx.function("__storageSet") { args ->
            host.storageSet(
                args.getOrNull(0)?.toString() ?: "",
                args.getOrNull(1)?.toString() ?: ""
            )
            null
        }
        ctx.function("__storageRemove") { args ->
            host.storageRemove(args.getOrNull(0)?.toString() ?: "")
            null
        }
        ctx.function("__storageKeys") { host.storageKeys() }

        ctx.function("__uiToast") { args ->
            val msg = args.getOrNull(0)?.toString() ?: ""
            scope.launch(Dispatchers.Main) { host.uiToast(msg) }
            null
        }
        ctx.function("__uiBeep") {
            scope.launch(Dispatchers.Main) { host.uiBeep() }
            null
        }
        ctx.function("__uiReply") { args ->
            val text = args.getOrNull(0)?.toString() ?: ""
            scope.launch(Dispatchers.Main) { host.uiReply(text) }
            null
        }

        ctx.function("__presenceGetStatus") { host.presenceGetStatus() }
        ctx.function("__presenceSetStatus") { args ->
            scope.launch { host.presenceSetStatus(args.getOrNull(0)?.toString() ?: "online") }
            null
        }
        ctx.function("__presenceSetCustomStatus") { args ->
            scope.launch { host.presenceSetCustomStatus(args.getOrNull(0)?.toString() ?: "") }
            null
        }
        ctx.function("__presenceClearCustomStatus") {
            scope.launch { host.presenceClearCustomStatus() }
            null
        }

        ctx.function("__voiceIsInVoice") { host.voiceIsInVoice() }
        ctx.function("__voiceLeave") { scope.launch { host.voiceLeave() }; null }
        ctx.function("__voiceJoin") { args ->
            scope.launch { host.voiceJoin(args.getOrNull(0)?.toString() ?: "") }
            null
        }
        ctx.function("__voiceGetRemoteStreams") { host.voiceGetRemoteStreams() }

        ctx.function("__messagesReply") { args ->
            scope.launch {
                host.messagesReply(
                    args.getOrNull(0)?.toString() ?: "",
                    args.getOrNull(1)?.toString() ?: ""
                )
            }
            null
        }

        ctx.function("__filesSave") { args ->
            scope.launch {
                host.filesSaveBase64(
                    args.getOrNull(0)?.toString() ?: "",
                    args.getOrNull(1)?.toString() ?: ""
                )
            }
            null
        }

        ctx.function("__hooksRegister") { args ->
            host.hooksRegister(
                args.getOrNull(0)?.toString() ?: "",
                args.getOrNull(1)?.toString() ?: ""
            )
            null
        }
        ctx.function("__hooksUnregister") { args ->
            host.hooksUnregister(args.getOrNull(0)?.toString() ?: "")
            null
        }
    }

    fun reload(plugins: List<PluginInfo>) {
        try { quickJs.close() } catch (_: Throwable) {}
        quickJs = QuickJs.create()
        ctx = quickJs.createContext()
        registerNatives()
        runCatching { ctx.evaluate<Any?>(shimSource) }
        plugins.forEach { loadPlugin(it) }
    }

    private fun loadPlugin(plugin: PluginInfo) {
        val wrapped = """
            (function(){
                var __name = ${JSONObject.quote(plugin.id)};
                var __api = {
                    log: function(m){ __nativeLog(__name, String(m)); },
                    sendMessage: function(c, t){ __nativeSendMessage(c, t); },
                    getUserId: function(){ return __nativeUserId(); },
                    user: { id: function(){ return __nativeUserId(); } },
                    storage: {
                        get: function(k){ return __storageGet(String(k)); },
                        set: function(k, v){ __storageSet(String(k), String(v)); },
                        remove: function(k){ __storageRemove(String(k)); },
                        keys: function(){ return __storageKeys(); }
                    },
                    ui: {
                        toast: function(m){ __uiToast(String(m)); },
                        beep: function(){ __uiBeep(); },
                        reply: function(t){ __uiReply(String(t)); }
                    },
                    presence: {
                        getStatus: function(){ return __presenceGetStatus(); },
                        setStatus: function(s){ __presenceSetStatus(String(s)); },
                        setCustomStatus: function(o){
                            var text = (o && o.text) ? o.text : String(o || "");
                            __presenceSetCustomStatus(text);
                        },
                        clearCustomStatus: function(){ __presenceClearCustomStatus(); }
                    },
                    voice: {
                        isInVoice: function(){ return __voiceIsInVoice(); },
                        leave: function(){ __voiceLeave(); },
                        join: function(id){ __voiceJoin(String(id)); },
                        getRemoteStreams: function(){ return __voiceGetRemoteStreams(); }
                    },
                    messages: {
                        reply: function(msg, opts){
                            var id = (msg && msg.id) ? msg.id : String(msg);
                            var content = (opts && opts.content) ? opts.content : String(opts || "");
                            __messagesReply(id, content);
                        }
                    },
                    files: {
                        save: function(path, blob){
                            if (blob && blob.arrayBuffer) {
                                blob.arrayBuffer().then(function(ab){
                                    var bytes = new Uint8Array(ab);
                                    var bin = "";
                                    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
                                    var b64 = (typeof btoa === "function") ? btoa(bin) : "";
                                    __filesSave(String(path), b64);
                                });
                            } else if (typeof blob === "string") {
                                __filesSave(String(path), blob);
                            }
                        }
                    },
                    hooks: {
                        register: function(event, cb){
                            if (typeof cb === "function") {
                                var id = __name + ":" + event + ":" + Math.random().toString(36).slice(2);
                                if (!globalThis.__hookCallbacks) globalThis.__hookCallbacks = {};
                                globalThis.__hookCallbacks[id] = cb;
                                __hooksRegister(String(event), id);
                            }
                        },
                        unregister: function(event){ __hooksUnregister(String(event)); }
                    },
                    background: {
                        subscribe: function(event, cb){
                            if (typeof cb === "function") {
                                var id = __name + ":bg:" + event + ":" + Math.random().toString(36).slice(2);
                                if (!globalThis.__hookCallbacks) globalThis.__hookCallbacks = {};
                                globalThis.__hookCallbacks[id] = cb;
                                __hooksRegister(String(event), id);
                            }
                        }
                    },
                    translate: {
                        text: function(text, opts){
                            return new Promise(function(resolve){
                                // Local fallback: return same text
                                resolve(String(text));
                            });
                        }
                    }
                };
                globalThis.api = __api;
                globalThis.__lastPlugin = null;
                var __module = { exports: {} };
                globalThis.module = __module;
                globalThis.exports = __module.exports;
                try {
                    ${plugin.source}
                } catch (e) {
                    __nativeLog(__name, "load error: " + (e && e.stack || e));
                }
                var p = globalThis.__lastPlugin || globalThis.__plugin || __module.exports || null;
                if (p) {
                    if (typeof p.start === "function") {
                        try { p.start(); } catch (e) { __nativeLog(__name, "start: " + e); }
                    }
                    if (!globalThis.__plugins) globalThis.__plugins = {};
                    globalThis.__plugins[__name] = p;
                } else {
                    __nativeLog(__name, "no plugin object defined");
                }
                globalThis.__plugin = null;
            })();
        """.trimIndent()
        runCatching { ctx.evaluate<Any?>(wrapped) }
            .onFailure { host.onPluginError(plugin.name, it.message ?: "load error") }
    }

    fun dispatchEvent(kind: String, payloadJson: String) {
        val flux = when (kind) {
            "MessageCreate" -> "MESSAGE_CREATE"
            "MessageUpdate" -> "MESSAGE_UPDATE"
            "MessageDelete" -> "MESSAGE_DELETE"
            "PresenceUpdate" -> "PRESENCE_UPDATE"
            "Ready" -> "CONNECTION_OPEN"
            else -> kind.uppercase()
        }
        val js = """
            (function(){
                var data = JSON.parse(${JSONObject.quote(payloadJson)});
                var hook = ${JSONObject.quote("on$kind")};
                var ps = globalThis.__plugins || {};
                for (var k in ps) {
                    var p = ps[k];
                    if (p && typeof p[hook] === "function") {
                        try { p[hook](data, globalThis.api); } catch (e) { __nativeLog(k, String(e && e.stack || e)); }
                    }
                }
                var cbs = globalThis.__hookCallbacks || {};
                for (var id in cbs) {
                    try {
                        if (id.indexOf(${JSONObject.quote(kind)}) !== -1) cbs[id](data);
                    } catch (e) { __nativeLog("hook:" + id, String(e)); }
                }
                if (globalThis.FluxDispatcher) globalThis.FluxDispatcher.dispatch(${JSONObject.quote(flux)}, data);
            })();
        """.trimIndent()
        runCatching { ctx.evaluate<Any?>(js) }
            .onFailure { host.onPluginError(kind, it.message ?: "dispatch error") }
    }
}
