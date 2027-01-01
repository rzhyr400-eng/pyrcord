package com.bachira.pyrcord.plugins

interface HostApi {
    // Core
    fun sendMessage(channelId: String, content: String)
    fun currentUserId(): String
    fun log(tag: String, msg: String)
    fun onPluginError(pluginName: String, err: String)

    // Storage
    fun storageGet(key: String): String = ""
    fun storageSet(key: String, value: String) {}
    fun storageRemove(key: String) {}
    fun storageKeys(): String = "[]"

    // UI
    fun uiToast(msg: String) {}
    fun uiBeep() {}
    fun uiReply(text: String) {}

    // Presence
    fun presenceGetStatus(): String = "online"
    fun presenceSetStatus(status: String) {}
    fun presenceSetCustomStatus(text: String) {}
    fun presenceClearCustomStatus() {}

    // Voice
    fun voiceIsInVoice(): Boolean = false
    fun voiceLeave() {}
    fun voiceJoin(channelId: String) {}
    fun voiceGetRemoteStreams(): String = "[]"

    // Messages
    fun messagesReply(messageId: String, content: String) {}

    // Files
    fun filesSaveBase64(path: String, base64: String) {}

    // Hooks
    fun hooksRegister(event: String, callbackId: String) {}
    fun hooksUnregister(event: String) {}
}
