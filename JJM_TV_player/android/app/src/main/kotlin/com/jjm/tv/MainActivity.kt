package com.jjm.tv

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.PowerManager
import android.provider.Settings
import android.speech.tts.TextToSpeech
import android.view.WindowManager
import androidx.annotation.NonNull
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone

class MainActivity : FlutterActivity() {
    private val CHANNEL = "com.jjm.tv/kiosk"
    private var textToSpeech: TextToSpeech? = null
    private var ttsReady = false
    private var ttsInitializing = false
    private val ttsPendingCallbacks = mutableListOf<() -> Unit>()
    private var audioFocusRequest: AudioFocusRequest? = null
    private var partialWakeLock: PowerManager.WakeLock? = null
    private var keepScreenAwake = true

    override fun onCreate(savedInstanceState: Bundle?) {
        installCrashRecorder()
        super.onCreate(savedInstanceState)
        applyKeepScreenOnFlag(true)
        acquirePartialWakeLock()

        // Initialize Android TextToSpeech engine early to verify installed voices
        initTtsEngine(null)
    }

    override fun onResume() {
        super.onResume()
        applyKeepScreenOnFlag(keepScreenAwake)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            applyKeepScreenOnFlag(keepScreenAwake)
        }
    }

    private fun applyKeepScreenOnFlag(enabled: Boolean) {
        keepScreenAwake = enabled
        runOnUiThread {
            if (enabled) {
                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    setTurnScreenOn(true)
                    setShowWhenLocked(true)
                } else {
                    @Suppress("DEPRECATION")
                    window.addFlags(WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
                }
            } else {
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            }
        }
    }

    private fun acquirePartialWakeLock() {
        try {
            if (partialWakeLock == null) {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                partialWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "jjm:signage_cpu_wakelock").apply {
                    setReferenceCounted(false)
                }
            }
            if (partialWakeLock?.isHeld != true) {
                partialWakeLock?.acquire()
            }
        } catch (_: Exception) {}
    }

    private fun installCrashRecorder() {
        val previousHandler = Thread.getDefaultUncaughtExceptionHandler()
        if (previousHandler is CrashRecorderHandler) return
        Thread.setDefaultUncaughtExceptionHandler(CrashRecorderHandler(applicationContext, previousHandler))
    }

    private class CrashRecorderHandler(
        private val context: Context,
        private val previous: Thread.UncaughtExceptionHandler?
    ) : Thread.UncaughtExceptionHandler {
        override fun uncaughtException(thread: Thread, throwable: Throwable) {
            try {
                val sdf = SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply {
                    timeZone = TimeZone.getTimeZone("UTC")
                }
                val stackSummary = throwable.stackTrace.take(8).joinToString(" <- ") {
                    "${it.className}.${it.methodName}:${it.lineNumber}"
                }
                val payload = JSONObject().apply {
                    put("eventType", "APP_CRASH")
                    put("severity", "error")
                    put("category", "crash")
                    put("timestamp", sdf.format(Date()))
                    put("details", "Native Android crash on thread ${thread.name}: ${throwable.javaClass.simpleName}: ${throwable.message ?: "Unknown"} [$stackSummary]")
                }.toString()
                val prefs = context.getSharedPreferences("FlutterSharedPreferences", Context.MODE_PRIVATE)
                prefs.edit().putString("flutter.pending_tv_crash_log", payload).commit()
            } catch (_: Exception) {}
            previous?.uncaughtException(thread, throwable)
        }
    }

    private fun initTtsEngine(onReady: (() -> Unit)? = null) {
        if (ttsReady && textToSpeech != null) {
            onReady?.invoke()
            return
        }
        if (onReady != null) {
            ttsPendingCallbacks.add(onReady)
        }
        if (ttsInitializing) {
            return
        }
        ttsInitializing = true
        try {
            textToSpeech?.shutdown()
        } catch (_: Exception) {}
        textToSpeech = TextToSpeech(applicationContext) { status ->
            runOnUiThread {
                ttsInitializing = false
                ttsReady = (status == TextToSpeech.SUCCESS)
                val callbacks = ttsPendingCallbacks.toList()
                ttsPendingCallbacks.clear()
                callbacks.forEach { it.invoke() }
            }
        }
    }

    override fun onDestroy() {
        try {
            if (partialWakeLock?.isHeld == true) {
                partialWakeLock?.release()
            }
            partialWakeLock = null
        } catch (_: Exception) {}
        try {
            textToSpeech?.stop()
            textToSpeech?.shutdown()
            textToSpeech = null
        } catch (_: Exception) {}
        super.onDestroy()
    }

    override fun configureFlutterEngine(@NonNull flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)

        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, CHANNEL).setMethodCallHandler { call, result ->
            when (call.method) {
                "bringToFront" -> {
                    try {
                        val intent = Intent(applicationContext, MainActivity::class.java).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                            addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
                            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
                        }
                        startActivity(intent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("LAUNCH_FAILED", e.message, null)
                    }
                }
                "minimizeApp" -> {
                    try {
                        // Move activity to back and display Android TV launcher home screen
                        moveTaskToBack(true)
                        val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                            addCategory(Intent.CATEGORY_HOME)
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(homeIntent)
                        result.success(true)
                    } catch (e: Exception) {
                        result.error("MINIMIZE_FAILED", e.message, null)
                    }
                }
                "checkOverlayPermission" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        result.success(Settings.canDrawOverlays(this))
                    } else {
                        result.success(true)
                    }
                }
                "requestOverlayPermission" -> {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                        if (!Settings.canDrawOverlays(this)) {
                            val intent = Intent(
                                Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                                Uri.parse("package:$packageName")
                            )
                            startActivity(intent)
                        }
                    }
                    result.success(true)
                }
                "setKeepScreenOn" -> {
                    val enabled = call.argument<Boolean>("enabled") ?: true
                    applyKeepScreenOnFlag(enabled)
                    result.success(true)
                }
                "isDefaultLauncher" -> {
                    try {
                        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
                        val resolveInfo = packageManager.resolveActivity(intent, PackageManager.MATCH_DEFAULT_ONLY)
                        result.success(resolveInfo?.activityInfo?.packageName == packageName)
                    } catch (_: Exception) {
                        result.success(false)
                    }
                }
                "openLauncherChooser" -> {
                    try {
                        val homeIntent = Intent(Intent.ACTION_MAIN).apply {
                            addCategory(Intent.CATEGORY_HOME)
                            flags = Intent.FLAG_ACTIVITY_NEW_TASK
                        }
                        try {
                            startActivity(Intent.createChooser(homeIntent, "Select JJM Hospital Signage as Default TV Home"))
                        } catch (_: Exception) {
                            startActivity(Intent(Settings.ACTION_HOME_SETTINGS).apply {
                                flags = Intent.FLAG_ACTIVITY_NEW_TASK
                            })
                        }
                        result.success(true)
                    } catch (e: Exception) {
                        result.success(false)
                    }
                }
                "getVolume" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val current = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                        val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                        val min = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) audioManager.getStreamMinVolume(AudioManager.STREAM_MUSIC) else 0
                        val percent = if (max > min) Math.round(((current - min).toFloat() / (max - min).toFloat()) * 100f) else 100
                        val isMuted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) audioManager.isStreamMute(AudioManager.STREAM_MUSIC) else (current == 0)
                        val isFixed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) audioManager.isVolumeFixed else false
                        result.success(mapOf(
                            "volume" to percent,
                            "muted" to isMuted,
                            "isVolumeFixed" to isFixed
                        ))
                    } catch (e: Exception) {
                        result.error("GET_VOLUME_FAILED", e.message, null)
                    }
                }
                "setVolume" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val isFixed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) audioManager.isVolumeFixed else false
                        val volumePercent = (call.argument<Number>("volume")?.toInt() ?: 100).coerceIn(0, 100)
                        if (isFixed) {
                            result.success(mapOf(
                                "success" to false,
                                "systemVolumeLocked" to true,
                                "isVolumeFixed" to true,
                                "volume" to volumePercent
                            ))
                            return@setMethodCallHandler
                        }
                        val max = audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                        val min = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) audioManager.getStreamMinVolume(AudioManager.STREAM_MUSIC) else 0
                        val target = min + Math.round((volumePercent / 100f) * (max - min))
                        val prev = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                        audioManager.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
                        val updated = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC)
                        val locked = (target != prev && updated == prev)
                        val currentPercent = if (max > min) Math.round(((updated - min).toFloat() / (max - min).toFloat()) * 100f) else volumePercent
                        val isMuted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) audioManager.isStreamMute(AudioManager.STREAM_MUSIC) else (updated == 0)
                        result.success(mapOf(
                            "success" to !locked,
                            "systemVolumeLocked" to locked,
                            "isVolumeFixed" to isFixed,
                            "volume" to currentPercent,
                            "muted" to isMuted
                        ))
                    } catch (e: Exception) {
                        result.error("SET_VOLUME_FAILED", e.message, null)
                    }
                }
                "mute" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val isFixed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) audioManager.isVolumeFixed else false
                        if (isFixed) {
                            result.success(mapOf(
                                "success" to false,
                                "systemVolumeLocked" to true,
                                "isVolumeFixed" to true,
                                "muted" to true
                            ))
                            return@setMethodCallHandler
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            audioManager.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_MUTE, 0)
                        } else {
                            @Suppress("DEPRECATION")
                            audioManager.setStreamMute(AudioManager.STREAM_MUSIC, true)
                        }
                        val isMuted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) audioManager.isStreamMute(AudioManager.STREAM_MUSIC) else true
                        result.success(mapOf(
                            "success" to true,
                            "systemVolumeLocked" to false,
                            "isVolumeFixed" to isFixed,
                            "muted" to isMuted
                        ))
                    } catch (e: Exception) {
                        result.error("MUTE_FAILED", e.message, null)
                    }
                }
                "unmute" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val isFixed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) audioManager.isVolumeFixed else false
                        if (isFixed) {
                            result.success(mapOf(
                                "success" to false,
                                "systemVolumeLocked" to true,
                                "isVolumeFixed" to true,
                                "muted" to false
                            ))
                            return@setMethodCallHandler
                        }
                        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                            audioManager.adjustStreamVolume(AudioManager.STREAM_MUSIC, AudioManager.ADJUST_UNMUTE, 0)
                        } else {
                            @Suppress("DEPRECATION")
                            audioManager.setStreamMute(AudioManager.STREAM_MUSIC, false)
                        }
                        val isMuted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) audioManager.isStreamMute(AudioManager.STREAM_MUSIC) else false
                        result.success(mapOf(
                            "success" to true,
                            "systemVolumeLocked" to false,
                            "isVolumeFixed" to isFixed,
                            "muted" to isMuted
                        ))
                    } catch (e: Exception) {
                        result.error("UNMUTE_FAILED", e.message, null)
                    }
                }
                "isVolumeFixed" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val isFixed = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) audioManager.isVolumeFixed else false
                        result.success(isFixed)
                    } catch (e: Exception) {
                        result.success(false)
                    }
                }
                "checkTtsVoices" -> {
                    initTtsEngine {
                        try {
                            val tts = textToSpeech
                            if (tts == null || !ttsReady) {
                                result.success(mapOf(
                                    "hindi" to false,
                                    "english" to false,
                                    "ready" to false,
                                    "engine" to "unavailable"
                                ))
                                return@initTtsEngine
                            }

                            val hindiCode = tts.isLanguageAvailable(Locale("hi", "IN"))
                            val hindiAvailable = (hindiCode >= TextToSpeech.LANG_AVAILABLE)

                            val englishInCode = tts.isLanguageAvailable(Locale("en", "IN"))
                            val englishUsCode = tts.isLanguageAvailable(Locale.US)
                            val englishAvailable = (englishInCode >= TextToSpeech.LANG_AVAILABLE) || (englishUsCode >= TextToSpeech.LANG_AVAILABLE)

                            val defaultEngine = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.ICE_CREAM_SANDWICH) tts.defaultEngine ?: "default" else "default"

                            result.success(mapOf(
                                "hindi" to hindiAvailable,
                                "english" to englishAvailable,
                                "ready" to true,
                                "engine" to defaultEngine
                            ))
                        } catch (e: Exception) {
                            result.success(mapOf(
                                "hindi" to false,
                                "english" to false,
                                "ready" to false,
                                "error" to (e.message ?: "Check failed")
                            ))
                        }
                    }
                }
                "requestAudioFocus" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val granted = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            val playbackAttributes = AudioAttributes.Builder()
                                .setUsage(AudioAttributes.USAGE_ASSISTANCE_ACCESSIBILITY)
                                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                                .build()
                            val focusRequest = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                                .setAudioAttributes(playbackAttributes)
                                .setAcceptsDelayedFocusGain(false)
                                .setOnAudioFocusChangeListener { /* focus change listener */ }
                                .build()
                            audioFocusRequest = focusRequest
                            audioManager.requestAudioFocus(focusRequest) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                        } else {
                            @Suppress("DEPRECATION")
                            audioManager.requestAudioFocus(
                                null,
                                AudioManager.STREAM_MUSIC,
                                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                            ) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                        }
                        result.success(granted)
                    } catch (e: Exception) {
                        result.success(false)
                    }
                }
                "abandonAudioFocus" -> {
                    try {
                        val audioManager = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                        val abandoned = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                            audioFocusRequest?.let {
                                val res = audioManager.abandonAudioFocusRequest(it)
                                audioFocusRequest = null
                                res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                            } ?: true
                        } else {
                            @Suppress("DEPRECATION")
                            audioManager.abandonAudioFocus(null) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED
                        }
                        result.success(abandoned)
                    } catch (e: Exception) {
                        result.success(false)
                    }
                }
                else -> result.notImplemented()
            }
        }
    }
}
