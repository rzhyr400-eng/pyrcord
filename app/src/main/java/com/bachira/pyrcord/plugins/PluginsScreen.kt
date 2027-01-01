package com.bachira.pyrcord.plugins

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PluginsScreen(
    manager: PluginManager,
    onBack: () -> Unit,
    onToggle: (String, Boolean) -> Unit = { _, _ -> }
) {
    val plugins by manager.plugins.collectAsStateWithLifecycle()
    val enabled by manager.enabled.collectAsStateWithLifecycle()
    val safe by manager.safeMode.collectAsStateWithLifecycle()
    var query by remember { mutableStateOf("") }

    val picker = rememberLauncherForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri -> if (uri != null) { manager.importFromUri(uri); onToggle("__reload__", true) } }

    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Plugins") },
                navigationIcon = { TextButton(onClick = onBack) { Text("Back") } },
                actions = {
                    TextButton(onClick = { picker.launch(arrayOf("*/*")) }) { Text("Import") }
                }
            )
        }
    ) { pad ->
        Column(Modifier.padding(pad).padding(16.dp)) {
            if (safe) {
                Card(Modifier.fillMaxWidth().padding(bottom = 12.dp)) {
                    Column(Modifier.padding(12.dp)) {
                        Text("Safe mode ON — plugins disabled")
                        Switch(checked = false, onCheckedChange = {
                            manager.setSafeMode(false)
                            onToggle("__reload__", true)
                        })
                    }
                }
            }
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                label = { Text("Search") },
                modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)
            )
            Text(
                "Total: ${plugins.size}  |  Enabled: ${plugins.count { it.id in enabled }}",
                modifier = Modifier.padding(bottom = 8.dp)
            )
            LazyColumn {
                items(plugins.filter { it.name.contains(query, ignoreCase = true) }) { p ->
                    Card(Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
                        Row(
                            Modifier.padding(12.dp).fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween
                        ) {
                            Column(Modifier.weight(1f)) {
                                Text(p.name, style = MaterialTheme.typography.titleMedium)
                                Text("v${p.version} · ${if (p.fromAsset) "bundled" else "imported"}",
                                    style = MaterialTheme.typography.labelSmall)
                                if (p.description.isNotBlank())
                                    Text(p.description, style = MaterialTheme.typography.bodySmall)
                            }
                            Switch(
                                checked = p.id in enabled && !safe,
                                enabled = !safe,
                                onCheckedChange = { on ->
                                    manager.setEnabled(p.id, on)
                                    onToggle(p.id, on)
                                }
                            )
                        }
                    }
                }
            }
        }
    }
}
