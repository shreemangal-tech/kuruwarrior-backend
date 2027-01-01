param(
    [string]$AndroidRoot = (Split-Path $PSScriptRoot -Parent | Split-Path -Parent),
    [string]$KotlinCacheRoot = "$env:USERPROFILE/.gradle/caches/modules-2/files-2.1"
)
$ErrorActionPreference = 'Stop'
$backendRoot = Split-Path $PSScriptRoot -Parent
$sourceRoot = Join-Path $AndroidRoot 'app/src/main/java/com/shreemangal/kuruwarriors'
$sagaSource = Join-Path $sourceRoot 'data/CampaignSagaCatalog.kt'
$gameSource = Join-Path $sourceRoot 'data/GameCatalog.kt'
$workDir = Join-Path ([IO.Path]::GetTempPath()) ('kuru-campaign-export-' + [guid]::NewGuid())
New-Item -ItemType Directory -Path $workDir | Out-Null
try {
    $gameText = [IO.File]::ReadAllText($gameSource)
    $stageClass = [regex]::Match($gameText, '(?s)data class CampaignStage\(.*?\n\) \{').Value
    if (!$stageClass) { throw 'CampaignStage declaration not found' }
    $stageClass = $stageClass.Substring(0, $stageClass.Length - 2)
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    [IO.File]::WriteAllText((Join-Path $workDir 'CampaignStage.kt'), "package com.shreemangal.kuruwarriors.data`n$stageClass", $utf8)
    $difficultyEnum = [regex]::Match($gameText, '(?s)enum class AiDifficulty\(.*?\n\}').Value
    if (!$difficultyEnum) { throw 'AiDifficulty declaration not found' }
    [IO.File]::WriteAllText((Join-Path $workDir 'AiDifficulty.kt'), "package com.shreemangal.kuruwarriors.data`n$difficultyEnum", $utf8)
    $main = @'
import com.shreemangal.kuruwarriors.data.CampaignSagaCatalog
import java.io.File

fun json(value: Any?): String = when (value) {
    null -> "null"
    is String -> "\"" + value.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t") + "\""
    is Map<*, *> -> value.entries.joinToString(",", "{", "}") { json(it.key.toString()) + ":" + json(it.value) }
    is Iterable<*> -> value.joinToString(",", "[", "]") { json(it) }
    else -> value.toString()
}

fun main(args: Array<String>) {
    val stages = CampaignSagaCatalog.ALL_STAGES.map { s -> linkedMapOf(
        "level" to s.stage, "act" to s.act, "dayLabel" to s.dayLabel,
        "title" to s.title, "subtitle" to s.subtitle, "enemyHeroId" to s.enemyHeroId,
        "difficulty" to s.difficulty.name, "enemyHpScale" to s.enemyHpScale,
        "enemyArmorScale" to s.enemyArmorScale, "weather" to s.weather, "isBoss" to s.isBoss,
        "firstClearCoins" to s.firstClearCoins, "replayCoins" to s.replayCoins,
        "firstClearGems" to s.firstClearGems, "xpReward" to s.xpReward,
        "bonusAstraId" to s.bonusAstraId, "bonusAstraQty" to s.bonusAstraQty
    ) }
    File(args[0]).writeText(json(linkedMapOf("stages" to stages, "mahastraUnlockStage" to CampaignSagaCatalog.MAHASTRA_UNLOCK_STAGE)))
}
'@
    [IO.File]::WriteAllText((Join-Path $workDir 'ExportCampaign.kt'), $main, $utf8)
    $compilerPaths = @(
        'org.jetbrains.kotlin/kotlin-compiler-embeddable/2.1.0',
        'org.jetbrains.kotlin/kotlin-stdlib/2.1.0',
        'org.jetbrains.kotlin/kotlin-script-runtime/2.1.0',
        'org.jetbrains.kotlin/kotlin-reflect',
        'org.jetbrains.kotlin/kotlin-daemon-embeddable/2.1.0',
        'org.jetbrains.intellij.deps/trove4j',
        'org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm/1.9.0',
        'org.jetbrains/annotations'
    )
    $jars = @($compilerPaths | ForEach-Object {
        Get-ChildItem -LiteralPath (Join-Path $KotlinCacheRoot $_) -Recurse -Filter '*.jar'
    } | Where-Object { $_.Name -notmatch 'sources|javadoc' } | Select-Object -ExpandProperty FullName) -join ';'
    $jarOutput = Join-Path $workDir 'campaign.jar'
    & java -cp $jars org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -classpath $jars -d $jarOutput (Join-Path $workDir 'CampaignStage.kt') (Join-Path $workDir 'AiDifficulty.kt') (Join-Path $workDir 'ExportCampaign.kt') $sagaSource
    if ($LASTEXITCODE -ne 0) { throw 'Campaign export compilation failed' }
    $jsonOutput = Join-Path $workDir 'campaign.json'
    & java -cp "$jarOutput;$jars" ExportCampaignKt $jsonOutput
    if ($LASTEXITCODE -ne 0) { throw 'Campaign export failed' }
    $document = [IO.File]::ReadAllText($jsonOutput) | ConvertFrom-Json
    $sourceBytes = [Text.Encoding]::UTF8.GetBytes([IO.File]::ReadAllText($sagaSource).Replace("`r`n", "`n"))
    $hash = [Security.Cryptography.SHA256]::Create()
    try { $sourceHash = [BitConverter]::ToString($hash.ComputeHash($sourceBytes)).Replace('-', '').ToLowerInvariant() } finally { $hash.Dispose() }
    $document | Add-Member -NotePropertyName sourceSha256 -NotePropertyValue $sourceHash
    [IO.File]::WriteAllText((Join-Path $backendRoot 'data/campaign-levels.json'), ($document | ConvertTo-Json -Depth 8) + "`n", $utf8)
    Write-Output "Exported $($document.stages.Count) stages from the Android campaign source."
} finally {
    # Delete only the uniquely named temporary directory created by this invocation.
    $resolved = [IO.Path]::GetFullPath($workDir)
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    if ($resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -and (Split-Path $resolved -Leaf).StartsWith('kuru-campaign-export-')) {
        Remove-Item -LiteralPath $resolved -Recurse -Force
    }
}
