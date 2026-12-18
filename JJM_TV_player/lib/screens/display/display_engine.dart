// ignore_for_file: constant_identifier_names, deprecated_member_use
import 'dart:async';
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';
import 'package:video_player/video_player.dart';
import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter_tts/flutter_tts.dart';
import 'package:audioplayers/audioplayers.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import '../../core/network/api_service.dart';
import '../../core/storage/storage_service.dart';
import '../../core/websocket/socket_service.dart';
import '../../core/queue/queue_monitor.dart';
import '../../core/config/app_config.dart';
import '../../core/native/kiosk_channel.dart';
import '../../core/schedule/visiting_hours.dart';
import '../../core/schedule/notice_speech.dart';
import '../../core/theme/doctor_notice_theme.dart';
import '../../models/display_models.dart';
import '../pairing/pairing_view.dart';

/// 11-State Formal Finite State Machine for TV Display Engine (Production V2)
enum DisplayState {
  BOOT,
  AUTHENTICATING,
  SYNCING,
  READY,
  QUEUE,
  AD_PLAYBACK,
  EMERGENCY,
  RECOVERING,
  DEGRADED,
  OFFLINE,
  ERROR,
}

class TestSirenAudioHooks {
  final Future<void> Function(double volume) setVolume;
  final Future<void> Function(String assetPath) playAsset;
  final Future<void> Function() stop;

  const TestSirenAudioHooks({
    required this.setVolume,
    required this.playAsset,
    required this.stop,
  });
}

class DisplayEngine extends StatefulWidget {
  @visibleForTesting
  static TestSirenAudioHooks? testAudioHooks;

  final String screenId;
  final ResolvedConfig? initialConfig;

  const DisplayEngine({
    super.key,
    required this.screenId,
    this.initialConfig,
  });

  @override
  State<DisplayEngine> createState() => _DisplayEngineState();
}

class _DisplayEngineState extends State<DisplayEngine> with SingleTickerProviderStateMixin, WidgetsBindingObserver {
  DisplayState _currentState = DisplayState.BOOT;
  ResolvedConfig? _config;
  int _currentIndex = 0;
  String _serverBaseUrl = AppConfig.defaultBackendUrl;
  String? _loadedQueueUrl;
  bool _isCampaignPaused = false;
  bool _isPowerOff = false;
  int? _desiredVolume;
  bool _desiredMuted = false;
  int? _actualVolume;
  bool? _actualMuted;
  bool _isVolumeFixed = false;
  bool _isSystemVolumeLocked = false;

  // Controllers & Monitors
  WebViewController? _webViewController;
  VideoPlayerController? _videoController;
  late QueueMonitor _queueMonitor;
  final FlutterTts _flutterTts = FlutterTts();
  late final AudioPlayer? _audioPlayer =
      DisplayEngine.testAudioHooks == null ? AudioPlayer() : null;

  // Timers
  Timer? _itemTimer;
  Timer? _snapshotTimer;
  Timer? _emergencyAutoDismissTimer;
  Timer? _emergencyRepeatTimer;
  String? _activeEmergencyId;
  int _activeEmergencyVersion = 0;
  bool _emergencyVoiceStopped = false;
  bool _isEmergencyAudioPlaying = false;
  int _emergencyAudioEpoch = 0;
  Timer? _scheduleTimer;
  Timer? _autoSpeakTimer;
  Timer? _reconcileRetryTimer;
  int _reconcileBackoffSeconds = 5;
  int? _socketSessionToken;
  String? _deviceToken;
  bool _isHandlingUnpair = false;
  bool _isReconciling = false;
  String? _activeReportedCampaignKey;
  DateTime? _lastWebViewErrorLogAt;
  bool _isFlushingLogs = false;
  String? _lastMediaErrorUrl;
  DoctorScheduleEvaluation? _doctorScheduleEval;
  int _clockOffsetMs = 0;
  bool _wasDoctorUnavailable = false;
  bool _isKioskLocked = true;
  bool _isNightlyRestarting = false;
  DateTime? _lastRecoveryReloadAt;
  int _staffExitTapCount = 0;
  DateTime? _staffExitFirstTapAt;

  // TTS & Auto-Speech State
  bool _ttsHindiAvailable = false;
  bool _ttsEnglishAvailable = false;
  bool _autoSpeakEnabled = true;
  int _autoSpeakIntervalMinutes = 5;
  String _autoSpeakLanguage = 'both';
  bool _isSpeaking = false;
  bool _isSpeechStopped = false;
  Completer<void>? _speechCompleter;

  late AnimationController _pulseController;
  late Animation<double> _pulseAnimation;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _config = widget.initialConfig;
    _isCampaignPaused = _config?.settings['isPaused'] == true;
    _isPowerOff = _config?.settings['powerState'] == 'off';

    _pulseController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 1000),
    )..repeat(reverse: true);

    _pulseAnimation = Tween<double>(begin: 0.88, end: 1.0).animate(
      CurvedAnimation(parent: _pulseController, curve: Curves.easeInOut),
    );

    // Initialize Queue Freshness Monitor with configurable threshold
    _queueMonitor = QueueMonitor(
      staleThresholdSeconds: _config?.staleThresholdSeconds ?? 180,
      onStaleDetected: _handleQueueStale,
      onConnectionChanged: (isConnected) {
        if (!isConnected && _currentState != DisplayState.EMERGENCY && !_isDoctorUnavailable) {
          _transitionTo(DisplayState.DEGRADED);
        }
      },
    );

    _refreshDoctorSchedule(triggerRebuild: false);
    _scheduleTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      _refreshDoctorSchedule();
    });

    _setupTtsHandlers();
    _initFSM();
  }

  bool get _isDoctorUnavailable =>
      _doctorScheduleEval?.status == 'ON_LEAVE' || _doctorScheduleEval?.status == 'OFF_HOURS';

  List<PlaylistItem> get _effectivePlaylist {
    final raw = _config?.playlist ?? const <PlaylistItem>[];
    final status = _doctorScheduleEval?.status ?? 'AVAILABLE';
    return buildEffectivePlaylist(raw, doctorStatus: status, isPaused: _isCampaignPaused);
  }

  void _stopActiveVideo() {
    final controller = _videoController;
    _videoController = null;
    if (controller != null) {
      controller.setVolume(0.0).catchError((_) {});
      controller.pause().catchError((_) {});
      controller.dispose().catchError((_) {});
    }
  }

  void _syncSocketDiagnostics([DisplayState? stateOverride]) {
    final activeState = stateOverride ?? _currentState;
    final doctorStatus = _doctorScheduleEval?.status ?? 'AVAILABLE';
    String content;
    if (activeState == DisplayState.EMERGENCY) {
      content = 'emergency';
    } else if (activeState == DisplayState.AD_PLAYBACK && !_isCampaignPaused) {
      content = 'ad';
    } else if (doctorStatus == 'ON_LEAVE') {
      content = 'on_leave';
    } else if (doctorStatus == 'OFF_HOURS') {
      content = 'off_hours';
    } else {
      content = 'queue';
    }
    SocketService.updateDiagnostics(
      content: content,
      doctorStatus: doctorStatus,
    );
  }

  void _refreshDoctorSchedule({bool triggerRebuild = true}) {
    final String? previousStatus = _doctorScheduleEval?.status;
    final correctedUtc = applyClockOffset(DateTime.now().toUtc(), _clockOffsetMs);
    final nextEval = evaluateDoctorSchedule(_config?.settings['doctor'], nowUtc: correctedUtc);
    final statusChanged = _doctorScheduleEval?.status != nextEval.status ||
        _doctorScheduleEval?.message != nextEval.message ||
        _doctorScheduleEval?.title != nextEval.title ||
        _doctorScheduleEval?.timing != nextEval.timing ||
        _doctorScheduleEval?.showTiming != nextEval.showTiming;

    final wasUnavailable = _wasDoctorUnavailable;
    final isNowUnavailable = nextEval.status == 'ON_LEAVE' || nextEval.status == 'OFF_HOURS';
    final availabilityChanged = previousStatus != null && previousStatus != nextEval.status;

    _doctorScheduleEval = nextEval;
    _wasDoctorUnavailable = isNowUnavailable;
    _queueMonitor.setPaused(isNowUnavailable);

    if (!wasUnavailable && isNowUnavailable) {
      // Never keep HMS queue WebView loaded/mounted while doctor is unavailable
      if (_webViewController != null && !kIsWeb) {
        _webViewController!.loadRequest(Uri.parse('about:blank')).catchError((_) {});
      }
      _webViewController = null;
      _loadedQueueUrl = null;
    }

    if (wasUnavailable && !isNowUnavailable) {
      _queueMonitor.notifyQueueUpdated();
      if (_currentState == DisplayState.DEGRADED || _currentState == DisplayState.RECOVERING) {
        _transitionTo(DisplayState.QUEUE);
      }
      if (_config != null && _config!.queueUrl.isNotEmpty) {
        _setupWebView(_config!.queueUrl);
      }
    }

    _syncSocketDiagnostics();
    _syncAutoSpeakTimer();
    _checkNightlySoftRestart(correctedUtc);

    if (availabilityChanged && _config != null && _currentState != DisplayState.EMERGENCY) {
      _itemTimer?.cancel();
      _itemTimer = null;
      _stopActiveVideo();
      _currentIndex = 0;
      _startDisplayLoop();
    } else if (triggerRebuild && statusChanged && mounted) {
      setState(() {});
    }
  }

  Future<void> _checkNightlySoftRestart(DateTime correctedUtc) async {
    if (_isNightlyRestarting) return;
    final settings = _config?.settings;
    if (settings == null || settings['nightlyRestartEnabled'] != true) return;
    final targetTime = (settings['nightlyRestartTime']?.toString() ?? '').trim();
    if (targetTime.isEmpty) return;

    final istNow = correctedUtc.toUtc().add(const Duration(hours: 5, minutes: 30));
    final istDateStr =
        '${istNow.year.toString().padLeft(4, '0')}-${istNow.month.toString().padLeft(2, '0')}-${istNow.day.toString().padLeft(2, '0')}';
    final istHHmm =
        '${istNow.hour.toString().padLeft(2, '0')}:${istNow.minute.toString().padLeft(2, '0')}';

    if (istHHmm != targetTime) return;

    final lastRestartDate = await StorageService.getLastNightlyRestartDate();
    if (lastRestartDate == istDateStr) return;

    await StorageService.saveLastNightlyRestartDate(istDateStr);
    await _performNightlySoftRestart();
  }

  Future<void> _performNightlySoftRestart() async {
    if (_isNightlyRestarting || !mounted) return;
    _isNightlyRestarting = true;
    debugPrint('[Nightly Restart] Performing scheduled player soft restart (preserving pairing)...');
    try {
      _itemTimer?.cancel();
      _videoController?.pause();
      _videoController?.dispose();
      _videoController = null;
      _currentIndex = 0;
      if (!kIsWeb && _webViewController != null) {
        await _webViewController!.reload().catchError((_) {});
      }
      await _reconcileAuthoritativeState();
    } finally {
      _isNightlyRestarting = false;
    }
  }

  Future<void> _applyKioskPolicy(bool locked) async {
    if (_isKioskLocked != locked && mounted) {
      setState(() {
        _isKioskLocked = locked;
      });
    } else {
      _isKioskLocked = locked;
    }
    try {
      await SystemChrome.setEnabledSystemUIMode(
        locked ? SystemUiMode.immersiveSticky : SystemUiMode.edgeToEdge,
      );
    } catch (_) {}
    // Keep OS sleep disabled on Hospital TVs so Socket.IO stays live for instant Dashboard control
    try {
      await WakelockPlus.toggle(enable: true);
    } catch (_) {}
    await KioskChannel.setKeepScreenOn(true);
  }

  void _logTvEvent({
    required String eventType,
    String severity = 'info',
    String category = 'lifecycle',
    required String details,
    String? campaignId,
    String? campaignName,
  }) {
    final entry = <String, dynamic>{
      'eventType': eventType,
      'severity': severity,
      'category': category,
      'details': details,
      if (campaignId != null && campaignId.isNotEmpty) 'campaignId': campaignId,
      if (campaignName != null && campaignName.isNotEmpty) 'campaignName': campaignName,
      'timestamp': DateTime.now().toUtc().toIso8601String(),
    };
    StorageService.enqueueTvLog(entry).then((_) => _flushTvLogs());
  }

  Future<void> _flushTvLogs() async {
    if (_isFlushingLogs || _isHandlingUnpair) return;
    _isFlushingLogs = true;
    try {
      final pending = await StorageService.consumePendingTvLogs();
      if (pending.isEmpty) return;
      final ok = await ApiService.submitTvLogs(
        screenId: widget.screenId,
        deviceToken: _deviceToken,
        logs: pending,
      );
      if (!ok) {
        for (final item in pending) {
          await StorageService.enqueueTvLog(item);
        }
      }
    } catch (_) {
    } finally {
      _isFlushingLogs = false;
    }
  }

  void _handleStaffExitTap() {
    final now = DateTime.now();
    if (_staffExitFirstTapAt == null || now.difference(_staffExitFirstTapAt!).inSeconds > 3) {
      _staffExitFirstTapAt = now;
      _staffExitTapCount = 1;
    } else {
      _staffExitTapCount++;
    }
    if (_staffExitTapCount >= 5) {
      _staffExitTapCount = 0;
      _staffExitFirstTapAt = null;
      if (!mounted) return;
      showDialog(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Exit Kiosk Display?'),
          content: const Text('This returns the TV to the Android launcher while keeping pairing credentials saved.'),
          actions: [
            TextButton(
              onPressed: () async {
                Navigator.of(ctx).pop();
                await KioskChannel.openLauncherChooser();
              },
              child: const Text('Set Default Launcher'),
            ),
            TextButton(
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: () {
                Navigator.of(ctx).pop();
                _logTvEvent(
                  eventType: 'APP_CLOSE',
                  severity: 'warning',
                  category: 'lifecycle',
                  details: 'Hospital staff exited display app to TV Launcher.',
                );
                KioskChannel.minimizeApp();
              },
              child: const Text('Exit to TV Home'),
            ),
          ],
        ),
      );
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _itemTimer?.cancel();
    _snapshotTimer?.cancel();
    _emergencyAutoDismissTimer?.cancel();
    _emergencyRepeatTimer?.cancel();
    _scheduleTimer?.cancel();
    _autoSpeakTimer?.cancel();
    _reconcileRetryTimer?.cancel();
    _stopCurrentSpeech();
    _videoController?.dispose();
    _pulseController.dispose();
    _queueMonitor.dispose();
    _flutterTts.stop();
    _audioPlayer?.dispose();
    SocketService.disconnect(onlyIfSessionToken: _socketSessionToken);
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    bool isForeground = state == AppLifecycleState.resumed;
    SocketService.updateDiagnostics(isForeground: isForeground);
    if (state == AppLifecycleState.resumed) {
      _applyKioskPolicy(_isKioskLocked);
      _logTvEvent(
        eventType: 'APP_RESUMED',
        severity: 'info',
        category: 'lifecycle',
        details: 'Hospital Signage app returned to foreground.',
      );
    } else if (state == AppLifecycleState.paused) {
      _logTvEvent(
        eventType: 'APP_BACKGROUND',
        severity: 'warning',
        category: 'lifecycle',
        details: 'Hospital Signage app moved to background (TV home/other app opened).',
      );
    } else if (state == AppLifecycleState.detached) {
      _logTvEvent(
        eventType: 'APP_CLOSE',
        severity: 'warning',
        category: 'lifecycle',
        details: 'Hospital Signage activity detached / closed by TV OS.',
      );
    }
  }

  void _transitionTo(DisplayState newState) {
    if (_currentState == newState) return;
    debugPrint('[FSM Transition] $_currentState -> $newState');
    setState(() {
      _currentState = newState;
    });

    _syncSocketDiagnostics(newState);
  }

  Future<Map<String, dynamic>> _applySoundSettings({int? volume, bool? muted}) async {
    // 1. Save locally for reboot/restart persistence
    await StorageService.saveSoundSettings(volume: volume, muted: muted);

    // 2. Query hardware fixed state
    final bool isFixed = await KioskChannel.isVolumeFixed();
    bool systemLocked = isFixed;

    if (!isFixed) {
      if (muted != null) {
        final muteRes = await KioskChannel.setMute(muted);
        if (muteRes['systemVolumeLocked'] == true) {
          systemLocked = true;
        }
      }
      if (volume != null) {
        final volRes = await KioskChannel.setVolume(volume);
        if (volRes['systemVolumeLocked'] == true) {
          systemLocked = true;
        }
      }
    }

    _isVolumeFixed = isFixed;
    _isSystemVolumeLocked = systemLocked;
    if (volume != null) _desiredVolume = volume;
    if (muted != null) _desiredMuted = muted;

    final cur = await KioskChannel.getVolume();
    _actualVolume = cur['volume'] is int ? cur['volume'] as int : _desiredVolume;
    _actualMuted = cur['muted'] is bool ? cur['muted'] as bool : _desiredMuted;

    _updateAudioPlayerVolumes();

    SocketService.updateDiagnostics(
      actualVolume: _actualVolume,
      actualMuted: _actualMuted,
      isVolumeFixed: _isVolumeFixed || _isSystemVolumeLocked,
    );

    return {
      'actualVolume': _actualVolume,
      'actualMuted': _actualMuted,
      'isVolumeFixed': _isVolumeFixed,
      'systemVolumeLocked': _isSystemVolumeLocked,
    };
  }

  void _updateAudioPlayerVolumes() {
    final double appVolumeFactor = _desiredMuted
        ? 0.0
        : ((_desiredVolume ?? 100) / 100.0).clamp(0.0, 1.0);

    if (_videoController != null && _videoController!.value.isInitialized) {
      final playlist = _effectivePlaylist;
      final currentItem = playlist.isNotEmpty && _currentIndex < playlist.length
          ? playlist[_currentIndex]
          : null;
      final bool campaignMuted = currentItem?.muted ?? false;
      if (campaignMuted) {
        _videoController!.setVolume(0.0);
      } else if (_isSystemVolumeLocked) {
        _videoController!.setVolume(appVolumeFactor);
      } else {
        _videoController!.setVolume(1.0);
      }
    }

    _flutterTts.setVolume(appVolumeFactor);
    _setSirenVolume(appVolumeFactor);
  }

  void _setSirenVolume(double volume) {
    final hooks = DisplayEngine.testAudioHooks;
    if (hooks != null) {
      hooks.setVolume(volume);
    } else {
      _audioPlayer?.setVolume(volume);
    }
  }

  Future<void> _stopSirenPlayer() async {
    final hooks = DisplayEngine.testAudioHooks;
    if (hooks != null) {
      await hooks.stop();
    } else {
      await _audioPlayer?.stop().catchError((_) {});
    }
  }

  Future<void> _initFSM() async {
    _transitionTo(DisplayState.BOOT);
    _clockOffsetMs = await StorageService.getClockOffsetMs();
    _refreshDoctorSchedule(triggerRebuild: false);
    _serverBaseUrl = await ApiService.getBaseUrl();

    // Reapply saved remote sound settings across restart / reboot
    final savedPreEmergency = await StorageService.getPreEmergencySoundState();
    if (savedPreEmergency != null) {
      final cached = await StorageService.getCachedConfig();
      final hasEmerg = cached?.settings['emergencyAnnouncement'] != null;
      if (!hasEmerg) {
        await _applySoundSettings(
          volume: savedPreEmergency['volume'] as int?,
          muted: savedPreEmergency['muted'] as bool?,
        );
        await StorageService.clearPreEmergencySoundState();
      }
    }

    final savedSound = await StorageService.getSoundSettings();
    if (savedSound['volume'] != null || savedSound['muted'] == true) {
      await _applySoundSettings(
        volume: savedSound['volume'] as int?,
        muted: savedSound['muted'] as bool?,
      );
    } else {
      final cur = await KioskChannel.getVolume();
      _actualVolume = cur['volume'] as int?;
      _actualMuted = cur['muted'] as bool?;
      _isVolumeFixed = cur['isVolumeFixed'] == true;
    }

    // Check installed TTS voices on TV
    final voices = await KioskChannel.checkTtsVoices();
    _ttsHindiAvailable = voices['hindi'] == true;
    _ttsEnglishAvailable = voices['english'] == true;

    // Load saved auto-speak settings
    final savedAutoSpeak = await StorageService.getAutoSpeakSettings();
    _autoSpeakEnabled = savedAutoSpeak['enabled'] ?? true;
    _autoSpeakIntervalMinutes = savedAutoSpeak['intervalMinutes'] ?? 5;
    _autoSpeakLanguage = savedAutoSpeak['language'] ?? 'both';

    SocketService.updateDiagnostics(
      actualVolume: _actualVolume,
      actualMuted: _actualMuted,
      isVolumeFixed: _isVolumeFixed || _isSystemVolumeLocked,
      ttsHindiAvailable: _ttsHindiAvailable,
      ttsEnglishAvailable: _ttsEnglishAvailable,
    );

    _syncAutoSpeakTimer();

    // STAGE 2: AUTHENTICATING
    _transitionTo(DisplayState.AUTHENTICATING);
    final creds = await StorageService.getCredentials();
    _deviceToken = creds?['deviceToken'];

    _bindSocketCallbacks();

    _socketSessionToken = await SocketService.init(
      screenId: widget.screenId,
      deviceToken: _deviceToken,
      appliedConfigVersion: _config?.configVersion ?? 0,
      mediaManifestVersion: _config?.mediaManifestVersion ?? 1,
    );

    // Log app boot and flush any crash logs saved from previous native/Dart failures
    _logTvEvent(
      eventType: 'APP_START',
      severity: 'info',
      category: 'lifecycle',
      details: 'Hospital Signage app started (v${AppConfig.appVersion}).',
    );

    // STAGE 3: SYNCING (Authoritative REST State Reconciliation)
    await _reconcileAuthoritativeState();
  }

  void _scheduleReconcileRetryWithBackoff() {
    if (_isHandlingUnpair || !mounted) return;
    _reconcileRetryTimer?.cancel();
    final delay = _reconcileBackoffSeconds;
    _reconcileBackoffSeconds = (_reconcileBackoffSeconds * 2).clamp(5, 60);
    _reconcileRetryTimer = Timer(Duration(seconds: delay), () {
      if (mounted && !_isHandlingUnpair) {
        _reconcileAuthoritativeState();
      }
    });
  }

  Future<void> _handleUnknownPairing([String? reason]) async {
    if (_isHandlingUnpair) return;
    _isHandlingUnpair = true;

    _reconcileRetryTimer?.cancel();
    _reconcileRetryTimer = null;
    _itemTimer?.cancel();
    _itemTimer = null;
    _snapshotTimer?.cancel();
    _snapshotTimer = null;
    _scheduleTimer?.cancel();
    _scheduleTimer = null;
    _autoSpeakTimer?.cancel();
    _autoSpeakTimer = null;
    _emergencyAutoDismissTimer?.cancel();
    _emergencyAutoDismissTimer = null;
    _emergencyRepeatTimer?.cancel();
    _emergencyRepeatTimer = null;

    _stopCurrentSpeech();
    _stopActiveVideo();
    _stopSirenPlayer();

    SocketService.onUnpaired = null;
    SocketService.onReconcileRequested = null;
    SocketService.disconnect(onlyIfSessionToken: _socketSessionToken);

    await StorageService.clearCredentials();
    final serverUrl = await ApiService.getBaseUrl();
    final detail = (reason != null && reason.trim().isNotEmpty)
        ? reason.trim()
        : 'Screen "${widget.screenId}" is not registered on $serverUrl.';
    final notice =
        'Previous pairing is unknown on $serverUrl ($detail). Enter this pairing code in the Admin Panel to reconnect.';

    if (!mounted) return;
    Navigator.of(context).pushAndRemoveUntil(
      MaterialPageRoute(
        builder: (_) => PairingView(noticeMessage: notice),
      ),
      (route) => false,
    );
  }

  Future<void> _reconcileAuthoritativeState() async {
    if (_isHandlingUnpair || _isReconciling || !mounted) return;
    _isReconciling = true;
    _transitionTo(DisplayState.SYNCING);

    try {
      final result = await ApiService.reconcileState(
        screenId: widget.screenId,
        appliedConfigVersion: _config?.configVersion,
        mediaManifestVersion: _config?.mediaManifestVersion,
      );

      if (_isHandlingUnpair || !mounted) return;

      if (result != null && result.isUnknownPairing) {
        await _handleUnknownPairing(result.errorMessage);
        return;
      }

      if (result != null && result.config != null) {
        _reconcileBackoffSeconds = 5;
        _reconcileRetryTimer?.cancel();
        _reconcileRetryTimer = null;

        _applyResolvedConfig(result.config!, fromServer: true);

        // Process any active targeted emergency
        if (result.activeEmergency != null) {
          _applyEmergency(result.activeEmergency);
        }

        // Process pending unacknowledged commands
        for (final cmd in result.pendingCommands) {
          if (cmd is Map) {
            final commandId = cmd['id']?.toString() ?? '';
            final commandType = cmd['command_type']?.toString() ?? '';
            final payload = cmd['payload'];
            if (commandId.isNotEmpty && commandType.isNotEmpty) {
              _executeCommand(commandId, commandType, payload);
            }
          }
        }
      } else {
        // Network error / slow server: keep the SAME server URL and retry with backoff
        _config ??= await StorageService.getCachedConfig();
        if (_config != null) {
          _applyResolvedConfig(_config!, fromServer: false);
        }
        _scheduleReconcileRetryWithBackoff();
      }

      if (!_isHandlingUnpair && mounted) {
        _transitionTo(DisplayState.READY);
        _startDisplayLoop();
      }
    } finally {
      _isReconciling = false;
    }
  }

  void _applyResolvedConfig(ResolvedConfig newConfig, {bool fromServer = true}) {
    if (fromServer && newConfig.serverTime != null) {
      _clockOffsetMs = computeClockOffsetMs(newConfig.serverTime);
      StorageService.saveClockOffsetMs(_clockOffsetMs);
    }

    final bool prevPowerOff = _isPowerOff;
    final queueUrlChanged = _loadedQueueUrl != newConfig.queueUrl;
    _config = newConfig;
    _itemTimer?.cancel();
    _itemTimer = null;
    _stopActiveVideo();
    _currentIndex = 0;
    _isCampaignPaused = newConfig.settings['isPaused'] == true;
    _isPowerOff = newConfig.settings['powerState'] == 'off';
    if (_isPowerOff) {
      _stopCurrentSpeech();
      if (_webViewController != null && !kIsWeb) {
        _webViewController!.loadRequest(Uri.parse('about:blank')).catchError((_) {});
      }
      _webViewController = null;
      _loadedQueueUrl = null;
    }
    if (prevPowerOff != _isPowerOff && fromServer) {
      _logTvEvent(
        eventType: _isPowerOff ? 'TV_SLEEP' : 'TV_WAKE',
        severity: 'info',
        category: 'power',
        details: _isPowerOff
            ? 'TV entered dark Sleep / Standby screen.'
            : 'TV woke back ON to active signage/queue.',
      );
    }
    if (prevPowerOff != _isPowerOff && mounted) {
      setState(() {});
    }
    _queueMonitor.updateThreshold(newConfig.staleThresholdSeconds);
    _refreshDoctorSchedule(triggerRebuild: false);
    _applyKioskPolicy(newConfig.settings['kioskLock'] != false);

    final emergency = newConfig.settings['emergencyAnnouncement'];
    final bool emergencyActive = emergency is Map || _currentState == DisplayState.EMERGENCY;

    // Apply sound settings from server config if defined
    final soundConf = newConfig.settings['sound'];
    if (soundConf is Map) {
      final int? confVol = soundConf['volume'] != null
          ? (soundConf['volume'] is int ? soundConf['volume'] as int : int.tryParse(soundConf['volume'].toString()))
          : null;
      final bool? confMute = soundConf['muted'] != null
          ? (soundConf['muted'] == true || soundConf['muted'].toString() == 'true')
          : null;
      if (confVol != null || confMute != null) {
        if (emergencyActive) {
          // Do not clobber active emergency mute-override; keep normal sound state updated for restore
          StorageService.saveSoundSettings(volume: confVol, muted: confMute);
          StorageService.savePreEmergencySoundState(volume: confVol, muted: confMute, overwrite: true);
        } else {
          _applySoundSettings(volume: confVol, muted: confMute);
        }
      }
    }

    // Apply auto-speak settings from server config if defined
    final autoSpeakConf = newConfig.settings['autoSpeak'];
    if (autoSpeakConf is Map) {
      final bool? confEnabled = autoSpeakConf['enabled'] != null
          ? (autoSpeakConf['enabled'] == true || autoSpeakConf['enabled'].toString() == 'true')
          : null;
      final int? confInterval = autoSpeakConf['intervalMinutes'] != null
          ? (autoSpeakConf['intervalMinutes'] is int
              ? autoSpeakConf['intervalMinutes'] as int
              : int.tryParse(autoSpeakConf['intervalMinutes'].toString()))
          : null;
      final String? confLang = autoSpeakConf['language']?.toString();
      _updateAutoSpeakSettings(
        enabled: confEnabled,
        intervalMinutes: confInterval,
        language: confLang,
      );
    }

    final dynamic rawHeartbeat = newConfig.settings['heartbeatSeconds'];
    final int? parsedHeartbeat =
        rawHeartbeat is int ? rawHeartbeat : int.tryParse(rawHeartbeat?.toString() ?? '');

    SocketService.updateDiagnostics(
      appliedVersion: newConfig.configVersion,
      manifestVersion: newConfig.mediaManifestVersion,
      heartbeatSeconds: parsedHeartbeat,
    );

    if (!_isPowerOff && !_isDoctorUnavailable && (queueUrlChanged || _webViewController == null)) {
      _setupWebView(newConfig.queueUrl);
    }

    if (fromServer) {
      SocketService.emitHeartbeatNow();
    }

    // Check embedded emergency in settings
    if (emergency is Map) {
      _applyEmergency(Map<String, dynamic>.from(emergency));
    } else if (_currentState == DisplayState.EMERGENCY) {
      _clearEmergency();
    } else {
      StorageService.getPreEmergencySoundState().then((preState) async {
        if (preState != null && _currentState != DisplayState.EMERGENCY) {
          await _applySoundSettings(
            volume: preState['volume'] as int?,
            muted: preState['muted'] as bool?,
          );
          await StorageService.clearPreEmergencySoundState();
        }
      });
    }
  }

  void _setupWebView(String url) {
    if (url.isEmpty) return;
    _loadedQueueUrl = url;

    if (!kIsWeb) {
      try {
        final controller = WebViewController()
          ..setJavaScriptMode(JavaScriptMode.unrestricted)
          ..setBackgroundColor(const Color(0xFF0B1329))
          ..setNavigationDelegate(
            NavigationDelegate(
              onPageFinished: (_) {
                _queueMonitor.notifyQueueUpdated();
                _injectDOMMutationObserver();
              },
              onWebResourceError: (err) {
                _queueMonitor.notifyConnectionError();
                final now = DateTime.now();
                if (_lastWebViewErrorLogAt == null || now.difference(_lastWebViewErrorLogAt!).inSeconds >= 60) {
                  _lastWebViewErrorLogAt = now;
                  _logTvEvent(
                    eventType: 'WEBVIEW_ERROR',
                    severity: 'error',
                    category: 'error',
                    details: 'OPD queue WebView error (${err.errorCode}): ${err.description}',
                  );
                }
              },
            ),
          )
          ..addJavaScriptChannel(
            'QueueChannel',
            onMessageReceived: (JavaScriptMessage message) {
              if (message.message == 'mutated') {
                _queueMonitor.notifyQueueUpdated();
              }
            },
          )
          ..loadRequest(Uri.parse(url));

        setState(() {
          _webViewController = controller;
        });
      } catch (_) {}
    }
  }

  /// Injects DOM Mutation Observer to detect real patient call number updates
  void _injectDOMMutationObserver() {
    if (_webViewController != null && !kIsWeb) {
      const js = '''
        (function() {
          const observer = new MutationObserver(function() {
            if (window.QueueChannel) {
              window.QueueChannel.postMessage('mutated');
            }
          });
          observer.observe(document.body, { childList: true, subtree: true, characterData: true });
        })();
      ''';
      _webViewController!.runJavaScript(js).catchError((_) {});
    }
  }

  void _handleQueueStale() {
    if (_isDoctorUnavailable || _currentState == DisplayState.EMERGENCY) {
      return;
    }
    final cooldownSec = (_config?.staleThresholdSeconds ?? 180).clamp(60, 1200);
    if (_lastRecoveryReloadAt != null &&
        DateTime.now().difference(_lastRecoveryReloadAt!).inSeconds < cooldownSec) {
      return;
    }
    _lastRecoveryReloadAt = DateTime.now();
    _queueMonitor.notifyQueueUpdated();

    debugPrint('[QueueMonitor] Stale queue detected! Attempting recovery reload...');
    _transitionTo(DisplayState.RECOVERING);

    if (_webViewController != null && !kIsWeb) {
      _webViewController!.reload().then((_) {
        _queueMonitor.notifyQueueUpdated();
        _transitionTo(DisplayState.QUEUE);
      }).catchError((_) {
        if (!_isDoctorUnavailable) {
          _transitionTo(DisplayState.DEGRADED);
        }
      });
    }
  }

  void _bindSocketCallbacks() {
    SocketService.onConfigUpdate = (config) {
      if (mounted && !_isHandlingUnpair) {
        _reconcileBackoffSeconds = 5;
        _reconcileRetryTimer?.cancel();
        _reconcileRetryTimer = null;
        _applyResolvedConfig(config, fromServer: true);
        if (mounted) {
          setState(() {});
        }
        _startDisplayLoop();
        SocketService.emitHeartbeatNow();
      }
    };

    SocketService.onReconcileRequested = () {
      _reconcileAuthoritativeState();
    };

    SocketService.onCommandReceived = (commandId, commandType, payload) {
      _executeCommand(commandId, commandType, payload);
    };

    SocketService.onEmergencyUpdate = (announcement) {
      _applyEmergency(announcement);
    };

    SocketService.onEmergencyVoiceControl = (data) {
      _handleEmergencyVoiceControl(data);
    };

    SocketService.onRequestSnapshot = () {
      _captureAndSendSnapshot();
    };

    SocketService.onUnpaired = () {
      _handleUnknownPairing('This screen was unpaired or removed from the server.');
    };

    // Periodic CCTV snapshot removed due to Android TV buffer overflow (ImageReader_JNI)
    _snapshotTimer?.cancel();
    _snapshotTimer = null;
  }

  // ==========================================
  // 5-STAGE COMMAND EXECUTION ENGINE
  // ==========================================
  Future<void> _executeCommand(String commandId, String commandType, dynamic payload) async {
    debugPrint('[Command Engine] Executing $commandType ($commandId)');
    final stopwatch = Stopwatch()..start();

    try {
      switch (commandType) {
        case 'SYNC_CONFIG':
          await _reconcileAuthoritativeState();
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'appliedConfigVersion': _config?.configVersion ?? 1,
          });
          break;

        case 'RELOAD_QUEUE':
          _transitionTo(DisplayState.RECOVERING);
          if (_webViewController != null && !kIsWeb) {
            await _webViewController!.reload();
            _queueMonitor.notifyQueueUpdated();
          }
          SocketService.sendCommandApplied(commandId);
          _transitionTo(DisplayState.QUEUE);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'webViewReloaded': true,
          });
          break;

        case 'RESTART_PLAYER':
          SocketService.sendCommandApplied(commandId);
          _itemTimer?.cancel();
          _videoController?.dispose();
          _videoController = null;
          await _initFSM();
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'restarted': true,
          });
          break;

        case 'CLOSE_APP':
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'closed': true,
          });
          const MethodChannel('com.jjm.tv/kiosk').invokeMethod('minimizeApp');
          break;

        case 'OPEN_APP':
          const MethodChannel('com.jjm.tv/kiosk').invokeMethod('bringToFront');
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'opened': true,
          });
          break;

        case 'CLEAR_CACHE':
          SocketService.sendCommandApplied(commandId);
          // Only clear WebView cache — DO NOT clear credentials (would force re-pair)
          if (_webViewController != null && !kIsWeb) {
            await _webViewController!.clearCache();
          }
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'cacheCleared': true,
          });
          break;

        case 'TAKE_SNAPSHOT':
          SocketService.sendCommandApplied(commandId);
          await _captureAndSendSnapshot();
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'snapshotCaptured': true,
          });
          break;

        case 'PLAY_CAMPAIGN':
          setState(() {
            _isCampaignPaused = false;
          });
          SocketService.sendCommandApplied(commandId);
          _startDisplayLoop();
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'isPaused': false,
          });
          break;

        case 'STOP_CAMPAIGN':
          setState(() {
            _isCampaignPaused = true;
          });
          _itemTimer?.cancel();
          _videoController?.pause();
          _videoController?.dispose();
          _videoController = null;
          _transitionTo(DisplayState.QUEUE);
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'isPaused': true,
          });
          break;

        case 'EMERGENCY_OVERRIDE':
          if (payload is Map) {
            _applyEmergency(Map<String, dynamic>.from(payload));
          }
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'emergencyApplied': true,
          });
          break;

        case 'SET_VOLUME':
          final int? reqVolume = payload is Map && payload['volume'] != null
              ? (payload['volume'] is int ? payload['volume'] as int : int.tryParse(payload['volume'].toString()))
              : null;
          final bool? reqMuted = payload is Map && payload['muted'] != null
              ? (payload['muted'] == true || payload['muted'].toString() == 'true')
              : null;

          final soundRes = await _applySoundSettings(volume: reqVolume, muted: reqMuted);
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'actualVolume': soundRes['actualVolume'],
            'actualMuted': soundRes['actualMuted'],
            'isVolumeFixed': soundRes['isVolumeFixed'],
            'systemVolumeLocked': soundRes['systemVolumeLocked'],
            'applied': true,
          });
          break;

        case 'SPEAK_TEXT':
          if (payload is! Map) {
            SocketService.sendCommandFail(commandId, 'Invalid SPEAK_TEXT payload');
            break;
          }

          // Live commands expire after 60 seconds
          final expiresAt = payload['expiresAt'] != null
              ? (payload['expiresAt'] is int
                  ? payload['expiresAt'] as int
                  : int.tryParse(payload['expiresAt'].toString()) ?? 0)
              : 0;
          if (expiresAt > 0 && DateTime.now().millisecondsSinceEpoch > expiresAt) {
            SocketService.sendCommandFail(commandId, 'Announcement expired before delivery');
            break;
          }

          final String lang = (payload['language'] ?? 'both').toString();
          final String? hindiText = payload['textHindi']?.toString() ?? payload['text']?.toString();
          final String? englishText = payload['textEnglish']?.toString() ?? payload['text']?.toString();
          final int repeat = payload['repeatCount'] != null
              ? (payload['repeatCount'] is int
                  ? payload['repeatCount'] as int
                  : int.tryParse(payload['repeatCount'].toString()) ?? 1)
              : 1;

          final speechRes = await _executeSpeech(
            language: lang,
            textHindi: hindiText,
            textEnglish: englishText,
            repeatCount: repeat.clamp(1, 10),
            isAutoSpeak: false,
          );

          if (speechRes['success'] == true) {
            SocketService.sendCommandApplied(commandId);
            SocketService.sendCommandAck(commandId, {
              'durationMs': stopwatch.elapsedMilliseconds,
              'spoken': true,
              'language': lang,
            });
          } else {
            SocketService.sendCommandFail(
                commandId, speechRes['reason'] ?? 'Failed to speak text');
          }
          break;

        case 'STOP_SPEECH':
          _stopCurrentSpeech();
          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'stopped': true,
          });
          break;

        case 'SET_AUTO_SPEAK':
          final bool? reqEnabled = payload is Map && payload['enabled'] != null
              ? (payload['enabled'] == true || payload['enabled'].toString() == 'true')
              : null;
          final int? reqInterval = payload is Map && payload['intervalMinutes'] != null
              ? (payload['intervalMinutes'] is int
                  ? payload['intervalMinutes'] as int
                  : int.tryParse(payload['intervalMinutes'].toString()))
              : null;
          final String? reqLang = payload is Map && payload['language'] != null
              ? payload['language'].toString()
              : null;

          await _updateAutoSpeakSettings(
            enabled: reqEnabled,
            intervalMinutes: reqInterval,
            language: reqLang,
          );

          SocketService.sendCommandApplied(commandId);
          SocketService.sendCommandAck(commandId, {
            'durationMs': stopwatch.elapsedMilliseconds,
            'autoSpeakEnabled': _autoSpeakEnabled,
            'autoSpeakIntervalMinutes': _autoSpeakIntervalMinutes,
            'autoSpeakLanguage': _autoSpeakLanguage,
            'applied': true,
          });
          break;

        default:
          SocketService.sendCommandFail(commandId, 'Unsupported command type: $commandType');
      }
    } catch (e) {
      SocketService.sendCommandFail(commandId, e.toString());
    }
  }

  void _applyEmergency(Map<String, dynamic>? announcement) async {
    _emergencyAutoDismissTimer?.cancel();
    _emergencyAutoDismissTimer = null;

    if (announcement != null && announcement['active'] != false) {
      final String id = announcement['id']?.toString() ?? '';
      final int version = announcement['version'] is int
          ? announcement['version'] as int
          : int.tryParse(announcement['version']?.toString() ?? '1') ?? 1;

      // 1. Duplicate suppression: If the exact same emergency version arrives via sync/reconnect, do not restart audio
      if (_currentState == DisplayState.EMERGENCY &&
          _activeEmergencyId == id &&
          _activeEmergencyVersion == version) {
        _config?.settings['emergencyAnnouncement'] = announcement;
        return;
      }

      _activeEmergencyId = id;
      _activeEmergencyVersion = version;
      _emergencyVoiceStopped = announcement['voiceStopped'] == true;

      _stopCurrentSpeech();
      _emergencyRepeatTimer?.cancel();
      _emergencyRepeatTimer = null;
      _itemTimer?.cancel();
      _itemTimer = null;
      _stopActiveVideo();
      if (_currentState == DisplayState.EMERGENCY) {
        if (mounted) {
          setState(() {
            _config?.settings['emergencyAnnouncement'] = announcement;
          });
        } else {
          _config?.settings['emergencyAnnouncement'] = announcement;
        }
      } else {
        _config?.settings['emergencyAnnouncement'] = announcement;
        _transitionTo(DisplayState.EMERGENCY);
      }

      final bool soundEnabled = _config?.settings['emergencySoundEnabled'] != false;
      final bool playBeep = announcement['playBeep'] == true;
      final bool useTts = announcement['useTts'] == true;
      final bool hasAudioOption = playBeep || useTts;

      // 2. Mute override: If sound is enabled and either siren or voice is requested
      final existingPreState = await StorageService.getPreEmergencySoundState();
      if (soundEnabled && hasAudioOption) {
        // Save pre-emergency volume/mute only on initial entry so replacement emergencies keep the true original state
        if (existingPreState == null) {
          await StorageService.savePreEmergencySoundState(
            volume: _desiredVolume ?? _actualVolume,
            muted: _desiredMuted,
          );
        }

        final dynamic rawVol = announcement['emergencyVolume'];
        final int emergVol = rawVol is int
            ? rawVol.clamp(0, 100)
            : int.tryParse(rawVol?.toString() ?? '100')?.clamp(0, 100) ?? 100;

        final bool isFixed = await KioskChannel.isVolumeFixed();
        if (!isFixed) {
          await KioskChannel.setMute(false);
          await KioskChannel.setVolume(emergVol);
        }
        _desiredMuted = false;
        _desiredVolume = emergVol;
        _updateAudioPlayerVolumes();
      } else if (existingPreState != null) {
        await _applySoundSettings(
          volume: existingPreState['volume'] as int?,
          muted: existingPreState['muted'] as bool?,
        );
        await StorageService.clearPreEmergencySoundState();
      }

      // 3. Audio cycle (Siren first, then speech)
      _isEmergencyAudioPlaying = false;
      if (!_emergencyVoiceStopped) {
        _triggerEmergencyAudioCycle(announcement);
      }

      // 4. Repeat timer (minimum 15s)
      final bool repeatEnabled = announcement['repeatEnabled'] != false;
      final dynamic rawInterval = announcement['repeatIntervalSeconds'];
      final int repeatIntervalSec = rawInterval is int
          ? rawInterval.clamp(15, 3600)
          : int.tryParse(rawInterval?.toString() ?? '60')?.clamp(15, 3600) ?? 60;

      if (repeatEnabled && !_emergencyVoiceStopped && repeatIntervalSec >= 15) {
        _emergencyRepeatTimer = Timer.periodic(Duration(seconds: repeatIntervalSec), (_) {
          if (_currentState == DisplayState.EMERGENCY && !_emergencyVoiceStopped) {
            _triggerEmergencyAudioCycle(announcement);
          }
        });
      }

      // 5. Expiry duration
      final duration = announcement['durationSeconds'] ?? announcement['duration'];
      if (duration != null) {
        final sec = int.tryParse(duration.toString()) ?? 0;
        if (sec > 0) {
          _emergencyAutoDismissTimer = Timer(Duration(seconds: sec), () {
            _clearEmergency();
          });
        }
      }
    } else {
      _clearEmergency();
    }
  }

  Future<void> _triggerEmergencyAudioCycle(Map<String, dynamic> announcement) async {
    if (_currentState != DisplayState.EMERGENCY || _isEmergencyAudioPlaying) return;
    final bool voiceStopped = _emergencyVoiceStopped || announcement['voiceStopped'] == true;
    if (voiceStopped) return;
    final int epoch = ++_emergencyAudioEpoch;
    _isEmergencyAudioPlaying = true;

    try {
      final bool soundEnabled = _config?.settings['emergencySoundEnabled'] != false;
      if (!soundEnabled) return;

      final bool playBeep = announcement['playBeep'] == true;
      final bool useTts = announcement['useTts'] == true;

      // 1. SIREN / BEEP FIRST
      if (playBeep && !voiceStopped) {
        SystemSound.play(SystemSoundType.alert);
        final hooks = DisplayEngine.testAudioHooks;
        final player = _audioPlayer;
        if (hooks != null) {
          await hooks.playAsset('audio/emergency_beep.wav').timeout(
                const Duration(milliseconds: 2500),
                onTimeout: () {},
              );
        } else if (player != null) {
          final beepCompleter = Completer<void>();
          StreamSubscription? sub;
          sub = player.onPlayerComplete.listen((_) {
            if (!beepCompleter.isCompleted) beepCompleter.complete();
          });

          await player.play(AssetSource('audio/emergency_beep.wav')).catchError((_) {
            if (!beepCompleter.isCompleted) beepCompleter.complete();
          });

          await beepCompleter.future.timeout(const Duration(milliseconds: 2500), onTimeout: () {});
          unawaited(sub.cancel());
        }

        if (epoch != _emergencyAudioEpoch) return;
        // Delay 300ms so beep and speech never clash or overlap
        await Future.delayed(const Duration(milliseconds: 300));
      }

      if (epoch != _emergencyAudioEpoch || _currentState != DisplayState.EMERGENCY || _emergencyVoiceStopped) return;

      // 2. TTS SPEECH SECOND (Never overlapping with siren)
      if (useTts && !voiceStopped) {
        final String rawMsg = announcement['message']?.toString() ?? '';
        final String textHindi = announcement['textHindi']?.toString().trim() ?? '';
        final String textEnglish = announcement['textEnglish']?.toString().trim() ?? '';
        final String lang = announcement['language']?.toString() ?? 'both';

        final String hindiMsg = textHindi.isNotEmpty ? textHindi : rawMsg;
        final String englishMsg = textEnglish.isNotEmpty ? textEnglish : rawMsg;

        // Combined bilingual repetition guard: If texts are identical, speak only once
        final bool isIdenticalText = (hindiMsg.trim() == englishMsg.trim());

        await _silenceBackgroundAudio();

        if (lang == 'hi') {
          if (hindiMsg.isNotEmpty) {
            await _speakEmergencyUtterance(hindiMsg, 'hi-IN');
          }
        } else if (lang == 'en') {
          if (englishMsg.isNotEmpty) {
            await _speakEmergencyUtterance(englishMsg, 'en-IN');
          }
        } else {
          // both
          if (isIdenticalText) {
            if (hindiMsg.isNotEmpty) {
              await _speakEmergencyUtterance(hindiMsg, 'hi-IN');
            }
          } else {
            if (hindiMsg.isNotEmpty) {
              await _speakEmergencyUtterance(hindiMsg, 'hi-IN');
            }
            if (epoch == _emergencyAudioEpoch && _currentState == DisplayState.EMERGENCY && !_emergencyVoiceStopped) {
              await Future.delayed(const Duration(milliseconds: 600));
              if (epoch == _emergencyAudioEpoch && englishMsg.isNotEmpty) {
                await _speakEmergencyUtterance(englishMsg, 'en-IN');
              }
            }
          }
        }
      }
    } finally {
      if (epoch == _emergencyAudioEpoch) {
        _isEmergencyAudioPlaying = false;
      }
      if (_currentState == DisplayState.EMERGENCY) {
        await _restoreBackgroundAudio();
      }
    }
  }

  Future<void> _setTtsLanguageWithFallback(String langCode) async {
    final res = await _flutterTts.setLanguage(langCode);
    if (res != 1 && langCode.toLowerCase() == 'en-in') {
      await _flutterTts.setLanguage('en-US');
    }
  }

  Future<void> _speakEmergencyUtterance(String text, String langCode) async {
    if (text.trim().isEmpty || _emergencyVoiceStopped || _currentState != DisplayState.EMERGENCY) return;

    await _setTtsLanguageWithFallback(langCode);
    await _flutterTts.setSpeechRate(0.48);
    await _flutterTts.setPitch(1.0);
    await _flutterTts.setVolume(1.0);

    _speechCompleter = Completer<void>();
    final result = await _flutterTts.speak(text);
    if (result == 1) {
      await _speechCompleter!.future
          .timeout(const Duration(seconds: 45), onTimeout: () {})
          .catchError((_) {});
    }
  }

  Future<void> _clearEmergency() async {
    _emergencyAutoDismissTimer?.cancel();
    _emergencyAutoDismissTimer = null;
    _emergencyRepeatTimer?.cancel();
    _emergencyRepeatTimer = null;
    _emergencyVoiceStopped = false;
    _activeEmergencyId = null;
    _activeEmergencyVersion = 0;
    _emergencyAudioEpoch++;
    _isEmergencyAudioPlaying = false;

    _flutterTts.stop();
    await _stopSirenPlayer();
    if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
      _speechCompleter!.complete();
    }

    // Restore pre-emergency volume and mute state
    final preState = await StorageService.getPreEmergencySoundState();
    if (preState != null) {
      await _applySoundSettings(
        volume: preState['volume'] as int?,
        muted: preState['muted'] as bool?,
      );
      await StorageService.clearPreEmergencySoundState();
    }

    _config?.settings['emergencyAnnouncement'] = null;
    if (_currentState == DisplayState.EMERGENCY) {
      _transitionTo(DisplayState.QUEUE);
      _startDisplayLoop();
    }
  }

  Future<void> _handleEmergencyVoiceControl(Map<String, dynamic> data) async {
    final action = data['action']?.toString();
    final emergencyId = data['emergencyId']?.toString();
    final version = data['version'] is int
        ? data['version'] as int
        : int.tryParse(data['version']?.toString() ?? '0') ?? 0;

    if (_currentState != DisplayState.EMERGENCY || _activeEmergencyId != emergencyId) return;

    _activeEmergencyVersion = version;

    switch (action) {
      case 'speak_now':
        _emergencyVoiceStopped = false;
        _emergencyAudioEpoch++;
        _isEmergencyAudioPlaying = false;
        await _stopSirenPlayer();
        await _flutterTts.stop();
        if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
          _speechCompleter!.complete();
        }
        final curSpeak = _config?.settings['emergencyAnnouncement'];
        if (curSpeak is Map) {
          final map = Map<String, dynamic>.from(curSpeak);
          map['voiceStopped'] = false;
          map['version'] = version;
          _config?.settings['emergencyAnnouncement'] = map;
          _triggerEmergencyAudioCycle(map);
        }
        break;

      case 'stop_voice':
        _emergencyVoiceStopped = true;
        _emergencyAudioEpoch++;
        _isEmergencyAudioPlaying = false;
        await _flutterTts.stop();
        await _stopSirenPlayer();
        if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
          _speechCompleter!.complete();
        }
        final curStop = _config?.settings['emergencyAnnouncement'];
        if (curStop is Map) {
          final map = Map<String, dynamic>.from(curStop);
          map['voiceStopped'] = true;
          map['version'] = version;
          _config?.settings['emergencyAnnouncement'] = map;
        }
        break;

      case 'resume_voice':
        _emergencyVoiceStopped = false;
        _emergencyAudioEpoch++;
        _isEmergencyAudioPlaying = false;
        final curResume = _config?.settings['emergencyAnnouncement'];
        if (curResume is Map) {
          final map = Map<String, dynamic>.from(curResume);
          map['voiceStopped'] = false;
          map['version'] = version;
          _config?.settings['emergencyAnnouncement'] = map;
          _emergencyRepeatTimer?.cancel();
          _emergencyRepeatTimer = null;
          final bool repOn = map['repeatEnabled'] != false;
          final int repSec = (map['repeatIntervalSeconds'] is int ? map['repeatIntervalSeconds'] as int : 60).clamp(15, 3600);
          if (repOn) {
            _emergencyRepeatTimer = Timer.periodic(Duration(seconds: repSec), (_) {
              if (_currentState == DisplayState.EMERGENCY && !_emergencyVoiceStopped) {
                _triggerEmergencyAudioCycle(map);
              }
            });
          }
          _triggerEmergencyAudioCycle(map);
        }
        break;

      case 'update_repeat':
        final bool? enabled = data['repeatEnabled'] != null ? data['repeatEnabled'] == true : null;
        final int? interval = data['repeatIntervalSeconds'] is int
            ? data['repeatIntervalSeconds'] as int
            : int.tryParse(data['repeatIntervalSeconds']?.toString() ?? '');

        _emergencyRepeatTimer?.cancel();
        _emergencyRepeatTimer = null;

        final curRepeat = _config?.settings['emergencyAnnouncement'];
        if (curRepeat is Map) {
          final map = Map<String, dynamic>.from(curRepeat);
          map['version'] = version;
          if (enabled != null) map['repeatEnabled'] = enabled;
          if (interval != null) map['repeatIntervalSeconds'] = interval;
          _config?.settings['emergencyAnnouncement'] = map;

          final bool repOn = map['repeatEnabled'] != false;
          final int repSec = (map['repeatIntervalSeconds'] is int ? map['repeatIntervalSeconds'] as int : 60).clamp(15, 3600);
          if (repOn && !_emergencyVoiceStopped) {
            _emergencyRepeatTimer = Timer.periodic(Duration(seconds: repSec), (_) {
              if (_currentState == DisplayState.EMERGENCY && !_emergencyVoiceStopped) {
                _triggerEmergencyAudioCycle(map);
              }
            });
          }
        }
        break;
    }
  }

  void _setupTtsHandlers() {
    _flutterTts.setCompletionHandler(() {
      if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
        _speechCompleter!.complete();
      }
    });
    _flutterTts.setErrorHandler((msg) {
      if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
        _speechCompleter!.completeError(msg);
      }
    });
    _flutterTts.setCancelHandler(() {
      if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
        _speechCompleter!.complete();
      }
    });
  }

  void _stopCurrentSpeech() {
    _isSpeechStopped = true;
    _flutterTts.stop();
    if (_speechCompleter != null && !_speechCompleter!.isCompleted) {
      _speechCompleter!.complete();
    }
  }

  Future<void> _silenceBackgroundAudio() async {
    await KioskChannel.requestAudioFocus();
    if (_videoController != null && _videoController!.value.isInitialized) {
      _videoController!.setVolume(0.0).catchError((_) {});
    }
    if (_webViewController != null && !kIsWeb) {
      _webViewController!.runJavaScript(
        "try { document.querySelectorAll('audio, video').forEach(function(el){ if(!el.hasAttribute('data-prev-muted')){ el.setAttribute('data-prev-muted', el.muted ? '1' : '0'); } el.muted = true; }); } catch(e){}"
      ).catchError((_) {});
    }
  }

  Future<void> _restoreBackgroundAudio() async {
    await KioskChannel.abandonAudioFocus();
    _updateAudioPlayerVolumes();
    if (_webViewController != null && !kIsWeb) {
      _webViewController!.runJavaScript(
        "try { document.querySelectorAll('audio, video').forEach(function(el){ if(el.hasAttribute('data-prev-muted')){ el.muted = (el.getAttribute('data-prev-muted') === '1'); el.removeAttribute('data-prev-muted'); } }); } catch(e){}"
      ).catchError((_) {});
    }
  }

  Future<void> _speakUtterance(String text, String langCode) async {
    if (_isSpeechStopped || _currentState == DisplayState.EMERGENCY || text.trim().isEmpty) return;

    await _setTtsLanguageWithFallback(langCode);
    await _flutterTts.setSpeechRate(0.48);
    await _flutterTts.setPitch(1.0);
    final double appVolumeFactor = _desiredMuted
        ? 0.0
        : ((_desiredVolume ?? 100) / 100.0).clamp(0.0, 1.0);
    await _flutterTts.setVolume(appVolumeFactor);

    _speechCompleter = Completer<void>();
    final result = await _flutterTts.speak(text);
    if (result == 1) {
      await _speechCompleter!.future
          .timeout(const Duration(seconds: 60), onTimeout: () {})
          .catchError((_) {});
    }
  }

  Future<Map<String, dynamic>> _executeSpeech({
    required String language,
    String? textHindi,
    String? textEnglish,
    int repeatCount = 1,
    bool isAutoSpeak = false,
  }) async {
    if (_currentState == DisplayState.EMERGENCY) {
      return {'success': false, 'reason': 'Emergency announcement is currently active'};
    }
    if (isAutoSpeak && (_isPowerOff || _isCampaignPaused)) {
      return {'success': false, 'reason': 'Suppressed: TV is paused or powered off'};
    }

    final voices = await KioskChannel.checkTtsVoices();
    _ttsHindiAvailable = voices['hindi'] == true;
    _ttsEnglishAvailable = voices['english'] == true;
    SocketService.updateDiagnostics(
      ttsHindiAvailable: _ttsHindiAvailable,
      ttsEnglishAvailable: _ttsEnglishAvailable,
    );

    final bool needHindi = (language == 'hi' || language == 'both') &&
        (textHindi != null && textHindi.trim().isNotEmpty);
    final bool needEnglish = (language == 'en' || language == 'both') &&
        (textEnglish != null && textEnglish.trim().isNotEmpty);

    if (needHindi && !_ttsHindiAvailable) {
      return {'success': false, 'reason': 'Hindi voice not installed on TV'};
    }
    if (needEnglish && !_ttsEnglishAvailable) {
      return {'success': false, 'reason': 'English voice not installed on TV'};
    }
    if (!needHindi && !needEnglish) {
      return {'success': false, 'reason': 'No announcement text provided to speak'};
    }

    if (_isSpeaking) {
      _stopCurrentSpeech();
      await Future.delayed(const Duration(milliseconds: 250));
    }

    _isSpeaking = true;
    _isSpeechStopped = false;

    try {
      await _silenceBackgroundAudio();

      for (int r = 0; r < repeatCount; r++) {
        if (_isSpeechStopped || _currentState == DisplayState.EMERGENCY) break;

        if (needHindi) {
          await _speakUtterance(textHindi.trim(), 'hi-IN');
          if (_isSpeechStopped || _currentState == DisplayState.EMERGENCY) break;
        }

        if (needHindi && needEnglish) {
          await Future.delayed(const Duration(milliseconds: 600));
        }

        if (needEnglish) {
          await _speakUtterance(textEnglish.trim(), 'en-IN');
          if (_isSpeechStopped || _currentState == DisplayState.EMERGENCY) break;
        }

        if (r < repeatCount - 1 && !_isSpeechStopped && _currentState != DisplayState.EMERGENCY) {
          await Future.delayed(const Duration(seconds: 1));
        }
      }
      return {'success': true};
    } catch (e) {
      return {'success': false, 'reason': e.toString()};
    } finally {
      _isSpeaking = false;
      await _restoreBackgroundAudio();
    }
  }

  Future<void> _updateAutoSpeakSettings({
    bool? enabled,
    int? intervalMinutes,
    String? language,
  }) async {
    if (enabled != null) _autoSpeakEnabled = enabled;
    if (intervalMinutes != null) {
      _autoSpeakIntervalMinutes = intervalMinutes.clamp(1, 1440);
    }
    if (language != null && (language == 'hi' || language == 'en' || language == 'both')) {
      _autoSpeakLanguage = language;
    }

    await StorageService.saveAutoSpeakSettings(
      enabled: _autoSpeakEnabled,
      intervalMinutes: _autoSpeakIntervalMinutes,
      language: _autoSpeakLanguage,
    );

    _syncAutoSpeakTimer();
  }

  void _syncAutoSpeakTimer() {
    final isNoticeActive = _doctorScheduleEval?.status == 'ON_LEAVE' ||
        _doctorScheduleEval?.status == 'OFF_HOURS';
    if (!isNoticeActive || !_autoSpeakEnabled) {
      _autoSpeakTimer?.cancel();
      _autoSpeakTimer = null;
      return;
    }

    if (_autoSpeakTimer == null || !_autoSpeakTimer!.isActive) {
      _scheduleNextAutoSpeak();
    }
  }

  void _scheduleNextAutoSpeak() {
    _autoSpeakTimer?.cancel();
    final interval = Duration(minutes: _autoSpeakIntervalMinutes.clamp(1, 1440));
    _autoSpeakTimer = Timer(interval, () async {
      final isNoticeActive = _doctorScheduleEval?.status == 'ON_LEAVE' ||
          _doctorScheduleEval?.status == 'OFF_HOURS';
      if (!isNoticeActive || !_autoSpeakEnabled || !mounted) {
        return;
      }
      if (_currentState == DisplayState.EMERGENCY || _isPowerOff || _isCampaignPaused || _isSpeaking) {
        // Retry in 30 seconds if busy or temporarily suppressed
        _autoSpeakTimer = Timer(const Duration(seconds: 30), _scheduleNextAutoSpeak);
        return;
      }

      await _triggerAutoNoticeSpeech();
      if (mounted) {
        _scheduleNextAutoSpeak();
      }
    });
  }

  Future<void> _triggerAutoNoticeSpeech() async {
    final currentStatus = _doctorScheduleEval?.status;
    if (currentStatus != 'ON_LEAVE' && currentStatus != 'OFF_HOURS') return;

    final docSettings = _config?.settings['doctor'] as Map<String, dynamic>?;
    final configStatus = docSettings?['status']?.toString();
    String? hindi = docSettings?['speechTextHindi']?.toString();
    String? english = docSettings?['speechTextEnglish']?.toString();

    if (configStatus != currentStatus ||
        ((hindi == null || hindi.isEmpty) && (english == null || english.isEmpty))) {
      final generated = generateNoticeSpeechTexts(
        status: currentStatus ?? 'AVAILABLE',
        doctorName: docSettings?['doctorName']?.toString(),
        departmentName: _config?.departmentName,
        leaveFrom: docSettings?['leaveFrom']?.toString(),
        leaveTill: docSettings?['leaveTill']?.toString(),
        leaveMessage: docSettings?['leaveMessage']?.toString(),
        visitingHours: docSettings?['visitingHours']?.toString(),
        nextVisit: docSettings?['nextVisit']?.toString(),
      );
      hindi = generated.hindi;
      english = generated.english;
    }

    await _executeSpeech(
      language: _autoSpeakLanguage,
      textHindi: hindi,
      textEnglish: english,
      repeatCount: 1,
      isAutoSpeak: true,
    );
  }

  void _startDisplayLoop() {
    _itemTimer?.cancel();
    _itemTimer = null;
    if (_currentState == DisplayState.EMERGENCY) return;

    if (_isPowerOff) {
      _stopActiveVideo();
      _transitionTo(DisplayState.QUEUE);
      return;
    }

    final playlist = _effectivePlaylist;
    if (_config == null || playlist.isEmpty) {
      _stopActiveVideo();
      _transitionTo(DisplayState.QUEUE);
      return;
    }

    _currentIndex = resolvePlaylistIndexOnReset(_currentIndex, playlist.length);

    final currentItem = playlist[_currentIndex];
    final durationSeconds = currentItem.duration > 0 ? currentItem.duration : 20;

    if (currentItem.type == 'queue' || currentItem.type == 'notice') {
      _stopActiveVideo();
      if (_activeReportedCampaignKey != null) {
        _logTvEvent(
          eventType: 'CAMPAIGN_STOP',
          severity: 'info',
          category: 'playback',
          details: 'Returned to ${currentItem.type == 'notice' ? 'Doctor Notice' : 'OPD Queue'}.',
        );
        _activeReportedCampaignKey = null;
      }
      _transitionTo(DisplayState.QUEUE);
    } else {
      final activeCamp = _config?.activeCampaign;
      final campId = activeCamp?['id']?.toString();
      final campName = activeCamp?['name']?.toString() ?? currentItem.title;
      final reportKey = '${campId ?? currentItem.id}|$campName';
      if (_activeReportedCampaignKey != reportKey) {
        _activeReportedCampaignKey = reportKey;
        _logTvEvent(
          eventType: 'CAMPAIGN_PLAY',
          severity: 'info',
          category: 'playback',
          campaignId: campId,
          campaignName: campName,
          details: 'Started playing "$campName" (${currentItem.type}, ${durationSeconds}s).',
        );
      }
      _transitionTo(DisplayState.AD_PLAYBACK);
      if (currentItem.type == 'video' && currentItem.mediaUrl != null) {
        _playVideo(currentItem.mediaUrl!, currentItem.muted);
      } else {
        _stopActiveVideo();
      }
    }

    if (playlist.length > 1) {
      _itemTimer = Timer(Duration(seconds: durationSeconds), () {
        _nextPlaylistItem();
      });
    }
  }

  void _nextPlaylistItem() {
    final playlist = _effectivePlaylist;
    if (_config == null || playlist.isEmpty) return;
    _stopActiveVideo();

    setState(() {
      _currentIndex = (_currentIndex + 1) % playlist.length;
    });

    _startDisplayLoop();
  }

  void _playVideo(String rawUrl, bool muted) {
    _videoController?.dispose();
    _videoController = null;
    final url = _resolveMediaUrl(rawUrl);
    if (url.isEmpty) {
      _nextPlaylistItem();
      return;
    }

    try {
      final controller = VideoPlayerController.networkUrl(Uri.parse(url));
      _videoController = controller; // Assign immediately to track active controller
      
      controller.initialize().then((_) {
        if (mounted && _videoController == controller && _currentState == DisplayState.AD_PLAYBACK) {
          controller.setLooping(true); // Loop video so screen doesn't go black
          final double videoVolume;
          if (muted) {
            videoVolume = 0.0;
          } else if (_isSystemVolumeLocked) {
            videoVolume = _desiredMuted ? 0.0 : ((_desiredVolume ?? 100) / 100.0).clamp(0.0, 1.0);
          } else {
            videoVolume = 1.0;
          }
          controller.setVolume(videoVolume);
          setState(() {});
          controller.play();
        } else {
          controller.dispose(); // Discard if no longer the active controller
        }
      }).catchError((err) {
        _logTvEvent(
          eventType: 'MEDIA_ERROR',
          severity: 'error',
          category: 'error',
          details: 'Video playback failed for "$url": $err',
        );
        if (mounted && _videoController == controller) {
          _nextPlaylistItem();
        }
      });
    } catch (err) {
      _logTvEvent(
        eventType: 'MEDIA_ERROR',
        severity: 'error',
        category: 'error',
        details: 'Video initialization error for "$url": $err',
      );
      _nextPlaylistItem();
    }
  }

  String _resolveMediaUrl(String? rawUrl) {
    return AppConfig.resolveMediaUrl(rawUrl, _serverBaseUrl);
  }

  Future<void> _captureAndSendSnapshot() async {
    // Disabled intentionally to prevent ImageReader_JNI buffer exhaustion on TV
    SocketService.sendSnapshot('');
  }

  @override
  Widget build(BuildContext context) {
    final playlist = _effectivePlaylist;
    final int safeIndex = resolvePlaylistIndexOnReset(_currentIndex, playlist.length);
    final currentItem = playlist.isNotEmpty ? playlist[safeIndex] : null;
    final mediaUrl = _resolveMediaUrl(currentItem?.mediaUrl);

    final emergency = _config?.settings['emergencyAnnouncement'];
    final bool isEmergencyActive = _currentState == DisplayState.EMERGENCY && emergency != null;
    final bool isAdActive = !isEmergencyActive &&
        !_isPowerOff &&
        _currentState == DisplayState.AD_PLAYBACK &&
        currentItem != null &&
        currentItem.type != 'queue' &&
        currentItem.type != 'notice';
    final bool showDoctorOverlay = !isEmergencyActive && !_isPowerOff && !isAdActive && _isDoctorUnavailable && _doctorScheduleEval != null;

    final int rotationDegrees = _config?.settings['rotation'] ?? 0;
    final int quarterTurns = rotationDegrees ~/ 90;

    return PopScope(
      canPop: !_isKioskLocked,
      child: Scaffold(
        backgroundColor: _isPowerOff ? Colors.black : const Color(0xFF0B1329),
        body: Stack(
          fit: StackFit.expand,
          children: [
            if (!_isPowerOff)
              RotatedBox(
                quarterTurns: quarterTurns,
                child: Stack(
                  fit: StackFit.expand,
                  children: [
                    // LAYER 1: Doctor OPD Live Queue (WebView never mounted/visible while doctor unavailable)
                    if (!_isDoctorUnavailable) ...[
                      if (!kIsWeb && _webViewController != null)
                        WebViewWidget(controller: _webViewController!)
                      else
                        _buildQueuePlaceholder(),
                    ],

                    // LAYER 2: Scheduled Campaign Ad (Video / Poster Overlay — keeps normal rotation)
                    if (isAdActive)
                      _buildAdOverlay(currentItem, mediaUrl),

                    // LAYER 2.5: Branded Doctor On-Leave / Off-Hours Overlay (replaces ONLY the queue)
                    if (showDoctorOverlay)
                      _buildOffHoursOverlay(_doctorScheduleEval!),

                    // LAYER 3: Emergency Broadcast Override
                    if (isEmergencyActive)
                      _buildEmergencyOverlay(emergency),

                    // LAYER 4: State Diagnostics Pill (Only when doctor is available)
                    if ((_currentState == DisplayState.RECOVERING || _currentState == DisplayState.DEGRADED) && !_isDoctorUnavailable)
                      _buildStatusPill(),

                    // Staff exit hotspot (5 taps in top-left corner within 3s)
                    Positioned(
                      top: 0,
                      left: 0,
                      width: 80,
                      height: 80,
                      child: GestureDetector(
                        behavior: HitTestBehavior.translucent,
                        onTap: _handleStaffExitTap,
                        child: const SizedBox.expand(),
                      ),
                    ),
                  ],
                ),
              ),

            if (_isPowerOff) ...[
              const Positioned.fill(
                child: ColoredBox(color: Colors.black),
              ),
              Positioned(
                bottom: 16,
                right: 20,
                child: Text(
                  'STANDBY • Control from Dashboard',
                  style: TextStyle(
                    color: Colors.white.withValues(alpha: 0.14),
                    fontSize: 11,
                    fontWeight: FontWeight.w500,
                  ),
                ),
              ),
              Positioned(
                top: 0,
                left: 0,
                width: 80,
                height: 80,
                child: GestureDetector(
                  behavior: HitTestBehavior.translucent,
                  onTap: _handleStaffExitTap,
                  child: const SizedBox.expand(),
                ),
              ),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildQueuePlaceholder() {
    return Container(
      decoration: const BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xFF0B1329), Color(0xFF1F1233)],
        ),
      ),
      child: Center(
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            const Icon(Icons.tv, size: 72, color: Color(0xFF9D6BBA)),
            const SizedBox(height: 18),
            Text(
              _config?.screenName ?? 'JJM Hospital Queue Display',
              textAlign: TextAlign.center,
              style: const TextStyle(fontSize: 28, color: Colors.white, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 10),
            const Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                SizedBox(
                  width: 16,
                  height: 16,
                  child: CircularProgressIndicator(strokeWidth: 2, color: Color(0xFFC084FC)),
                ),
                SizedBox(width: 10),
                Text(
                  'Connecting to live OPD queue...',
                  style: TextStyle(fontSize: 16, color: Colors.white70),
                ),
              ],
            ),
          ],
        ),
      ),
    );
  }

  Widget _buildAdOverlay(PlaylistItem? item, String url) {
    return Container(
      color: Colors.black,
      child: Stack(
        fit: StackFit.expand,
        children: [
          if (item?.type == 'video')
            (_videoController != null && _videoController!.value.isInitialized)
                ? Center(
                    child: AspectRatio(
                      aspectRatio: _videoController!.value.aspectRatio,
                      child: VideoPlayer(_videoController!),
                    ),
                  )
                : const Center(
                    child: CircularProgressIndicator(color: Color(0xFF6B3A8A)),
                  )
          else if (item?.type == 'image' && url.isNotEmpty)
            CachedNetworkImage(
              imageUrl: url,
              fit: BoxFit.contain,
              placeholder: (_, __) => const Center(
                child: CircularProgressIndicator(color: Color(0xFF6B3A8A)),
              ),
              errorWidget: (_, err, ___) {
                if (_lastMediaErrorUrl != url) {
                  _lastMediaErrorUrl = url;
                  _logTvEvent(
                    eventType: 'MEDIA_ERROR',
                    severity: 'error',
                    category: 'error',
                    details: 'Image load failed for "${item?.title ?? url}": $err',
                  );
                }
                return Container(
                  color: const Color(0xFF0B1329),
                  child: Center(
                    child: Column(
                      mainAxisAlignment: MainAxisAlignment.center,
                      children: [
                        const Icon(Icons.broken_image, size: 64, color: Colors.white38),
                        const SizedBox(height: 12),
                        Text(
                          item?.title ?? 'Advertisement',
                          style: const TextStyle(fontSize: 20, color: Colors.white),
                        ),
                        const SizedBox(height: 8),
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 24),
                          child: Text(
                            url,
                            style: const TextStyle(fontSize: 12, color: Colors.white38),
                            textAlign: TextAlign.center,
                          ),
                        ),
                      ],
                    ),
                  ),
                );
              },
            )
          else
            _buildQueuePlaceholder(),
        ],
      ),
    );
  }

  Widget _buildOffHoursOverlay(DoctorScheduleEvaluation eval) {
    final theme = DoctorNoticeThemes.forStatus(eval.status);
    final doctorMap = _config?.settings['doctor'];
    final doctorName = (doctorMap is Map ? doctorMap['name']?.toString() : null)?.trim() ?? '';
    final deptName = _config?.departmentName ?? 'Department';
    final badgeText = doctorName.isNotEmpty ? '$deptName • $doctorName' : deptName;
    final hospitalName = (_config?.settings['hospitalName']?.toString() ?? '').trim().isNotEmpty
        ? _config!.settings['hospitalName'].toString().trim().toUpperCase()
        : 'JJM HOSPITAL';
    final hospitalBranch = (_config?.settings['hospitalBranch']?.toString() ?? '').trim();
    final supportPhone = (_config?.settings['supportPhone']?.toString() ?? '').trim();
    final subBrand = [
      if (hospitalBranch.isNotEmpty) hospitalBranch,
      if (supportPhone.isNotEmpty) 'Helpline: $supportPhone',
    ].join(' • ');
    final showTimingBlock =
        (eval.status == 'OFF_HOURS' || (eval.status == 'ON_LEAVE' && eval.showTiming)) && eval.timing.isNotEmpty;

    return Container(
      decoration: BoxDecoration(
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: theme.backgroundGradient,
        ),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final double outerPadding = constraints.maxHeight < 600 ? 16 : 28;
          final double cardWidth = (constraints.maxWidth - outerPadding * 2).clamp(260.0, 920.0);

          return Center(
            child: Padding(
              padding: EdgeInsets.all(outerPadding),
              child: FittedBox(
                fit: BoxFit.scaleDown,
                alignment: Alignment.center,
                child: Container(
                  width: cardWidth,
                  padding: const EdgeInsets.symmetric(horizontal: 40, vertical: 34),
                  decoration: BoxDecoration(
                    color: theme.cardBackground,
                    borderRadius: BorderRadius.circular(24),
                    border: Border.all(color: theme.cardBorder, width: 1.5),
                    boxShadow: [
                      BoxShadow(
                        color: theme.cardShadow,
                        blurRadius: 36,
                        offset: const Offset(0, 14),
                      ),
                    ],
                  ),
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Text(
                        hospitalName,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          letterSpacing: 1.5,
                          color: theme.hospitalColor,
                        ),
                      ),
                      if (subBrand.isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          subBrand,
                          textAlign: TextAlign.center,
                          style: TextStyle(
                            fontSize: 13,
                            fontWeight: FontWeight.w600,
                            color: theme.subBrandColor,
                          ),
                        ),
                      ],
                      const SizedBox(height: 14),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 8),
                        decoration: BoxDecoration(
                          color: theme.pillBackground,
                          borderRadius: BorderRadius.circular(999),
                          border: Border.all(color: theme.pillBorder),
                        ),
                        child: Row(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Icon(theme.statusIcon, size: 20, color: theme.iconColor),
                            const SizedBox(width: 8),
                            Flexible(
                              child: Text(
                                badgeText,
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.w700,
                                  color: theme.pillText,
                                ),
                              ),
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 22),
                      Text(
                        eval.title,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 38,
                          fontWeight: FontWeight.w800,
                          color: theme.titleColor,
                          height: 1.2,
                        ),
                      ),
                      const SizedBox(height: 18),
                      Text(
                        eval.message,
                        textAlign: TextAlign.center,
                        style: TextStyle(
                          fontSize: 24,
                          fontWeight: FontWeight.w500,
                          color: theme.messageColor,
                          height: 1.5,
                        ),
                      ),
                      if (showTimingBlock) ...[
                        const SizedBox(height: 24),
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 14),
                          decoration: BoxDecoration(
                            color: theme.timingBoxBackground,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: theme.timingBoxBorder),
                          ),
                          child: Column(
                            children: [
                              Text(
                                'REGULAR VISITING HOURS',
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: 13,
                                  fontWeight: FontWeight.w700,
                                  letterSpacing: 1.1,
                                  color: theme.timingLabelColor,
                                ),
                              ),
                              const SizedBox(height: 4),
                              Text(
                                eval.timing,
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  fontSize: 20,
                                  fontWeight: FontWeight.w700,
                                  color: theme.timingValueColor,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                      if (eval.status == 'OFF_HOURS') ...[
                        const SizedBox(height: 22),
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.only(top: 16),
                          decoration: BoxDecoration(
                            border: Border(
                              top: BorderSide(color: theme.footerBorder),
                            ),
                          ),
                          child: Text(
                            'Next Visit: ${eval.next}',
                            textAlign: TextAlign.center,
                            style: TextStyle(
                              fontSize: 17,
                              fontWeight: FontWeight.w600,
                              color: theme.footerTextColor,
                            ),
                          ),
                        ),
                      ],
                    ],
                  ),
                ),
              ),
            ),
          );
        },
      ),
    );
  }

  Widget _buildEmergencyOverlay(Map<String, dynamic> emergency) {
    final title = emergency['title'] ?? 'EMERGENCY ANNOUNCEMENT';
    final message = emergency['message'] ?? '';
    final severity = emergency['severity'] ?? 'critical';
    final hospitalName = (_config?.settings['hospitalName']?.toString() ?? '').trim().isNotEmpty
        ? _config!.settings['hospitalName'].toString().trim().toUpperCase()
        : 'JJM HOSPITAL';
    final hospitalBranch = (_config?.settings['hospitalBranch']?.toString() ?? '').trim();
    final supportPhone = (_config?.settings['supportPhone']?.toString() ?? '').trim();
    final hospitalBanner = hospitalBranch.isNotEmpty ? '$hospitalName • $hospitalBranch' : hospitalName;

    final Color alertColor = severity == 'warning' ? const Color(0xFFD97706) : const Color(0xFFDC2626);

    return AnimatedBuilder(
      animation: _pulseAnimation,
      builder: (context, child) {
        return Container(
          decoration: BoxDecoration(
            color: alertColor.withOpacity(0.95),
            border: Border.all(color: Colors.white, width: 8 * _pulseAnimation.value),
          ),
          child: Center(
            child: Padding(
              padding: const EdgeInsets.all(40),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    hospitalBanner,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 18,
                      fontWeight: FontWeight.w800,
                      letterSpacing: 1.4,
                      color: Colors.white70,
                    ),
                  ),
                  const SizedBox(height: 12),
                  const Icon(Icons.warning_amber_rounded, size: 100, color: Colors.white),
                  const SizedBox(height: 24),
                  Text(
                    title.toUpperCase(),
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 48,
                      fontWeight: FontWeight.w900,
                      color: Colors.white,
                      letterSpacing: 2,
                    ),
                  ),
                  const SizedBox(height: 20),
                  Text(
                    message,
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontSize: 28,
                      color: Colors.white,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  if (supportPhone.isNotEmpty) ...[
                    const SizedBox(height: 24),
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
                      decoration: BoxDecoration(
                        color: Colors.black26,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        'Emergency Helpline: $supportPhone',
                        style: const TextStyle(
                          fontSize: 18,
                          color: Colors.white,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ),
        );
      },
    );
  }

  Widget _buildStatusPill() {
    return Positioned(
      bottom: 20,
      right: 20,
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
        decoration: BoxDecoration(
          color: Colors.black.withOpacity(0.8),
          borderRadius: BorderRadius.circular(20),
          border: Border.all(color: Colors.amber, width: 1.5),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const SizedBox(
              width: 12,
              height: 12,
              child: CircularProgressIndicator(strokeWidth: 2, color: Colors.amber),
            ),
            const SizedBox(width: 8),
            Text(
              _currentState == DisplayState.RECOVERING ? 'Reloading Queue...' : 'Degraded Signal',
              style: const TextStyle(color: Colors.amber, fontSize: 13, fontWeight: FontWeight.bold),
            ),
          ],
        ),
      ),
    );
  }
}
