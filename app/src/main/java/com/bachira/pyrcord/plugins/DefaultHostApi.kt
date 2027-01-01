package com.bachira.pyrcord.plugins

import android.content.Context
import android.media.AudioManager
import android.media.ToneGenerator
import android.widget.Toast
import org.json.JSONArray

class DefaultHostApi(
    private val context: Context,
    private val sendMessageFn: (String, String) -> Unit = { _, _ -> },
    private val replyFn: (String, String) -> Unit = { _, _ -> },
    private val userIdFn: () -> String = { "" }
) : HostApi {
    private val prefs = context.getSharedPreferences("pyr_plugin_storage", Context.MODE_PRIVATE)

    override fun sendMessage(channelId: String, content: String) = sendMessageFn(channelId, content)
    override fun currentUserId(): String = userIdFn()
    override fun log(tag: String, msg: String) { android.util.Log.d("PyrPlugin:$tag", msg) }
    override fun onPluginError(pluginName: String, err: String) { android.util.Log.e("PyrPlugin", "Error in $pluginName: $err") }

    // Storage
    override fun storageGet(key: String): String = prefs.getString(key, "") ?: ""
    override fun storageSet(key: String, value: String) { prefs.edit().putString(key, value).apply() }
    override fun storageRemove(key: String) { prefs.edit().remove(key).apply() }
    override fun storageKeys(): String = JSONArray(prefs.all.keys.toList()).toString()

    // UI
    override fun uiToast(msg: String) { Toast.makeText(context, msg, Toast.LENGTH_SHORT).show() }
    override fun uiBeep() {
        try {
            val tg = ToneGenerator(AudioManager.STREAM_NOTIFICATION, 80)
            tg.startTone(ToneGenerator.TONE_PROP_BEEP, 150)
        } catch (_: Throwable) {}
    }
    override fun uiReply(text: String) { Toast.makeText(context, text, Toast.LENGTH_LONG).show() }

    // Presence
    override fun presenceGetStatus(): String = prefs.getString("presence_status", "online") ?: "online"
    override fun presenceSetStatus(status: String) { prefs.edit().putString("presence_status", status).apply() }
    override fun presenceSetCustomStatus(text: String) { prefs.edit().putString("custom_status", text).apply() }
    override fun presenceClearCustomStatus() { prefs.edit().remove("custom_status").apply() }

    // Voice
    override fun voiceIsInVoice(): Boolean = prefs.getBoolean("in_voice", false)
    override fun voiceLeave() { prefs.edit().putBoolean("in_voice", false).apply() }
    override fun voiceJoin(channelId: String) {
        prefs.edit().putBoolean("in_voice", true).putString("voice_channel_id", channelId).apply()
    }
    override fun voiceGetRemoteStreams(): String = "[]"

    // Messages
    override fun messagesReply(messageId: String, content: String) = replyFn(messageId, content)

    // Files
    override fun filesSaveBase64(path: String, base64: String) {
        try {
            val file = java.io.File(context.filesDir, path)
            file.parentFile?.mkdirs()
            val bytes = android.util.Base64.decode(base64, android.util.Base64.DEFAULT)
            file.writeBytes(bytes)
        } catch (_: Throwable) {}
    }
}
