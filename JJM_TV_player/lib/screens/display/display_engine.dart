// ignore_for_file: constant_identifier_names, deprecated_member_use
import 'dart:async';
import 'dart:convert';
import 'dart:ui' as ui;
import 'package:flutter/services.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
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

class DisplayEngine extends StatefulWidget {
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

  // Controllers & Monitors
  WebViewController? _webViewController;
  VideoPlayerController? _videoController;
  late QueueMonitor _queueMonitor;
  final FlutterTts _flutterTts = FlutterTts();
  final AudioPlayer _audioPlayer = AudioPlayer();

  // Timers
  Timer? _itemTimer;
  Timer? _snapshotTimer;
  Timer? _emergencyAutoDismissTimer;
  Timer? _scheduleTimer;
  DoctorScheduleEvaluation? _doctorScheduleEval;
  int _clockOffsetMs = 0;
  bool _wasDoctorUnavailable = false;
  bool _isKioskLocked = true;
  bool _isNightlyRestarting = false;
  DateTime? _lastRecoveryReloadAt;
  int _staffExitTapCount = 0;
  DateTime? _staffExitFirstTapAt;

  final GlobalKey _previewContainerKey = GlobalKey();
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
    try {
      await WakelockPlus.toggle(enable: locked);
    } catch (_) {}
    await KioskChannel.setKeepScreenOn(locked);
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
              onPressed: () => Navigator.of(ctx).pop(),
              child: const Text('Cancel'),
            ),
            ElevatedButton(
              onPressed: () {
                Navigator.of(ctx).pop();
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
    _scheduleTimer?.cancel();
    _videoController?.dispose();
    _pulseController.dispose();
    _queueMonitor.dispose();
    _flutterTts.stop();
    _audioPlayer.dispose();
    SocketService.disconnect();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    bool isForeground = state == AppLifecycleState.resumed;
    SocketService.updateDiagnostics(isForeground: isForeground);
  }

  void _transitionTo(DisplayState newState) {
    if (_currentState == newState) return;
    debugPrint('[FSM Transition] $_currentState -> $newState');
    setState(() {
      _currentState = newState;
    });

    _syncSocketDiagnostics(newState);
  }

  Future<void> _initFSM() async {
    _transitionTo(DisplayState.BOOT);
    _clockOffsetMs = await StorageService.getClockOffsetMs();
    _refreshDoctorSchedule(triggerRebuild: false);
    _serverBaseUrl = await ApiService.getBaseUrl();

    // STAGE 2: AUTHENTICATING
    _transitionTo(DisplayState.AUTHENTICATING);
    final creds = await StorageService.getCredentials();

    await SocketService.init(
      screenId: widget.screenId,
      deviceToken: creds?['deviceToken'],
      appliedConfigVersion: _config?.configVersion ?? 0,
      mediaManifestVersion: _config?.mediaManifestVersion ?? 1,
    );

    _bindSocketCallbacks();

    // STAGE 3: SYNCING (Authoritative REST State Reconciliation)
    await _reconcileAuthoritativeState();
  }

  Future<void> _reconcileAuthoritativeState() async {
    _transitionTo(DisplayState.SYNCING);

    final result = await ApiService.reconcileState(
      screenId: widget.screenId,
      appliedConfigVersion: _config?.configVersion,
      mediaManifestVersion: _config?.mediaManifestVersion,
    );

    if (result != null && result.config != null) {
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
      // Fallback to cached configuration
      _config ??= await StorageService.getCachedConfig();
      if (_config != null) {
        _applyResolvedConfig(_config!, fromServer: false);
      }
    }

    _transitionTo(DisplayState.READY);
    _startDisplayLoop();
  }

  void _applyResolvedConfig(ResolvedConfig newConfig, {bool fromServer = true}) {
    if (fromServer && newConfig.serverTime != null) {
      _clockOffsetMs = computeClockOffsetMs(newConfig.serverTime);
      StorageService.saveClockOffsetMs(_clockOffsetMs);
    }

    final queueUrlChanged = _loadedQueueUrl != newConfig.queueUrl;
    _config = newConfig;
    _itemTimer?.cancel();
    _itemTimer = null;
    _stopActiveVideo();
    _currentIndex = 0;
    _isCampaignPaused = newConfig.settings['isPaused'] == true;
    _isPowerOff = newConfig.settings['powerState'] == 'off';
    _queueMonitor.updateThreshold(newConfig.staleThresholdSeconds);
    _refreshDoctorSchedule(triggerRebuild: false);
    _applyKioskPolicy(newConfig.settings['kioskLock'] != false);

    final dynamic rawHeartbeat = newConfig.settings['heartbeatSeconds'];
    final int? parsedHeartbeat =
        rawHeartbeat is int ? rawHeartbeat : int.tryParse(rawHeartbeat?.toString() ?? '');

    SocketService.updateDiagnostics(
      appliedVersion: newConfig.configVersion,
      manifestVersion: newConfig.mediaManifestVersion,
      heartbeatSeconds: parsedHeartbeat,
    );

    if (!_isDoctorUnavailable && (queueUrlChanged || _webViewController == null)) {
      _setupWebView(newConfig.queueUrl);
    }

    // Check embedded emergency in settings
    final emergency = newConfig.settings['emergencyAnnouncement'];
    if (emergency is Map) {
      _applyEmergency(Map<String, dynamic>.from(emergency));
    } else if (_currentState == DisplayState.EMERGENCY) {
      _clearEmergency();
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
              onWebResourceError: (_) {
                _queueMonitor.notifyConnectionError();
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
      if (mounted) {
        setState(() {
          _applyResolvedConfig(config, fromServer: true);
        });
        _startDisplayLoop();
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

    SocketService.onRequestSnapshot = () {
      _captureAndSendSnapshot();
    };

    SocketService.onUnpaired = () async {
      await StorageService.clearCredentials();
      if (mounted) {
        Navigator.of(context).pushReplacement(
          MaterialPageRoute(builder: (_) => const PairingView()),
        );
      }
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

        default:
          SocketService.sendCommandFail(commandId, 'Unsupported command type: $commandType');
      }
    } catch (e) {
      SocketService.sendCommandFail(commandId, e.toString());
    }
  }

  void _applyEmergency(Map<String, dynamic>? announcement) {
    _emergencyAutoDismissTimer?.cancel();
    _emergencyAutoDismissTimer = null;

    if (announcement != null && announcement['active'] != false) {
      _itemTimer?.cancel();
      _itemTimer = null;
      _stopActiveVideo();
      _config?.settings['emergencyAnnouncement'] = announcement;
      final bool isNew = _currentState != DisplayState.EMERGENCY;
      _transitionTo(DisplayState.EMERGENCY);
      
      if (isNew) {
        final bool soundEnabled = _config?.settings['emergencySoundEnabled'] != false;
        if (soundEnabled && announcement['playBeep'] == true) {
          SystemSound.play(SystemSoundType.alert);
          _audioPlayer.play(AssetSource('audio/emergency_beep.wav')).catchError((_) {});
        }
        if (soundEnabled && announcement['useTts'] == true) {
          final String msg = announcement['message'] ?? '';
          _flutterTts.setVolume(1.0);
          _flutterTts.setSpeechRate(0.5);
          _flutterTts.setPitch(1.0);
          _flutterTts.speak("Attention please. $msg");
        }
      }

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

  void _clearEmergency() {
    _flutterTts.stop();
    _audioPlayer.stop().catchError((_) {});
    _config?.settings['emergencyAnnouncement'] = null;
    if (_currentState == DisplayState.EMERGENCY) {
      _transitionTo(DisplayState.QUEUE);
      _startDisplayLoop();
    }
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
      _transitionTo(DisplayState.QUEUE);
    } else {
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
          controller.setVolume(muted ? 0.0 : 1.0);
          setState(() {});
          controller.play();
        } else {
          controller.dispose(); // Discard if no longer the active controller
        }
      }).catchError((_) {
        if (mounted && _videoController == controller) {
          _nextPlaylistItem();
        }
      });
    } catch (_) {
      _nextPlaylistItem();
    }
  }

  String _resolveMediaUrl(String? rawUrl) {
    if (rawUrl == null || rawUrl.isEmpty) return '';
    String url = rawUrl.trim();
    final base = (_serverBaseUrl.isNotEmpty ? _serverBaseUrl : AppConfig.defaultBackendUrl).replaceAll(RegExp(r'/+$'), '');
    if (url.startsWith('/')) {
      url = '$base$url';
    }
    if (!kIsWeb && base.isNotEmpty && url.contains('localhost')) {
      final serverUri = Uri.tryParse(base);
      if (serverUri != null && serverUri.host.isNotEmpty && serverUri.host != 'localhost') {
        url = url.replaceAll('localhost', serverUri.host);
      }
    }
    return url;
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
        backgroundColor: const Color(0xFF0B1329),
        body: RotatedBox(
          quarterTurns: quarterTurns,
          child: Stack(
            fit: StackFit.expand,
            children: [
              // LAYER 1: Doctor OPD Live Queue (WebView never mounted/visible while doctor unavailable)
              if (!_isDoctorUnavailable && !_isPowerOff) ...[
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

              if (_isPowerOff)
                Container(color: Colors.black),
            ],
          ),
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
              errorWidget: (_, err, ___) => Container(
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
              ),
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
