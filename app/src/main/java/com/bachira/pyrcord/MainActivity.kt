package com.bachira.pyrcord

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import com.bachira.pyrcord.plugins.DefaultHostApi
import com.bachira.pyrcord.plugins.PluginManager
import com.bachira.pyrcord.plugins.PluginsScreen
import com.bachira.pyrcord.plugins.QuickJsBridge
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {

    private lateinit var pluginManager: PluginManager
    private lateinit var bridge: QuickJsBridge
    private lateinit var host: DefaultHostApi
    private val mainScope = CoroutineScope(Dispatchers.Main)

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        pluginManager = PluginManager(applicationContext).apply { scan() }

        val shim = assets.open("plugins/shim.js").bufferedReader().use { it.readText() }

        host = DefaultHostApi(
            context = applicationContext,
            sendMessageFn = { channelId, content ->
                android.util.Log.d("PyrCord", "sendMessage -> $channelId: $content")
            },
            replyFn = { messageId, content ->
                android.util.Log.d("PyrCord", "reply -> $messageId: $content")
            },
            userIdFn = {
                host.storageGet("discord_user_id").ifEmpty { "0" }
            }
        )

        bridge = QuickJsBridge(host = host, shimSource = shim)

        loadActivePlugins()

        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                val nav = rememberNavController()
                NavHost(navController = nav, startDestination = "home") {
                    composable("home") {
                        Column(
                            Modifier.fillMaxSize().padding(16.dp),
                            verticalArrangement = Arrangement.Center
                        ) {
                            Text("PyrCord", style = MaterialTheme.typography.headlineMedium)
                            Spacer(Modifier.height(16.dp))
                            Button(onClick = { nav.navigate("plugins") }) {
                                Text("Plugins")
                            }
                            Spacer(Modifier.height(16.dp))
                            Button(onClick = { dispatchTestMessage() }) {
                                Text("Test event")
                            }
                        }
                    }
                    composable("plugins") {
                        PluginsScreen(
                            manager = pluginManager,
                            onBack = { nav.popBackStack() },
                            onToggle = { _, _ -> loadActivePlugins() }
                        )
                    }
                }
            }
        }
    }

    private fun loadActivePlugins() {
        val active = pluginManager.activePlugins()
        bridge.reload(active)
        android.util.Log.d("PyrCord", "Loaded ${active.size} active plugins")
    }

    fun dispatchEvent(kind: String, payloadJson: String) {
        bridge.dispatchEvent(kind, payloadJson)
    }

    private fun dispatchTestMessage() {
        mainScope.launch {
            val payload = """
                {"id":"test_${System.currentTimeMillis()}","content":"hello idc tbh","author":{"id":"0","username":"tester"},"channelId":"1"}
            """.trimIndent()
            dispatchEvent("MessageCreate", payload)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
    }
}
