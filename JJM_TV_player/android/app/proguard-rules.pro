# Preserve JJM Hospital TV Player native bridges and BootReceiver under R8 release shrinking
-keep class com.jjm.tv.** { *; }

# Preserve Android TextToSpeech plugin and callbacks under R8 release builds
-keep class com.eyedeadevelopment.fluttertts.** { *; }
-keepclassmembers class * extends android.speech.tts.UtteranceProgressListener { *; }

# Preserve AudioPlayers plugin classes for emergency siren asset playback
-keep class xyz.luan.audioplayers.** { *; }

# Preserve ExoPlayer / VideoPlayer & WebView plugins used in release display mode
-keep class io.flutter.plugins.** { *; }
-dontwarn androidx.**
-dontwarn com.google.android.exoplayer2.**
-dontwarn androidx.media3.**
