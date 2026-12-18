import 'dart:async';
import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jjm_tv/core/config/app_config.dart';
import 'package:jjm_tv/core/network/api_service.dart';
import 'package:jjm_tv/core/storage/storage_service.dart';
import 'package:jjm_tv/core/websocket/socket_service.dart';
import 'package:jjm_tv/models/display_models.dart';
import 'package:jjm_tv/screens/display/display_engine.dart';
import 'package:jjm_tv/screens/pairing/pairing_view.dart';
import 'package:shared_preferences/shared_preferences.dart';

class TestChannelRecorder {
  final List<String> kioskCalls = [];
  final List<String> audioLog = [];
  final List<Map<String, dynamic>> ttsSpeaks = [];
  final List<String> ttsLanguages = [];
  final List<double> ttsVolumes = [];
  final List<double> audioPlayerVolumes = [];

  int? hardwareVolume = 50;
  bool hardwareMuted = false;
  bool isVolumeFixed = false;
  bool hindiVoiceAvailable = true;
  bool englishVoiceAvailable = true;

  void install() {
    DisplayEngine.testAudioHooks = TestSirenAudioHooks(
      setVolume: (vol) async {
        audioPlayerVolumes.add(vol);
        audioLog.add('ap:setVolume:$vol');
      },
      playAsset: (assetPath) async {
        audioLog.add('ap:play:$assetPath');
        audioLog.add('siren:play');
      },
      stop: () async {
        audioLog.add('siren:stop');
      },
    );

    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;

    messenger.setMockMethodCallHandler(const MethodChannel('com.jjm.tv/kiosk'), (call) async {
      kioskCalls.add('${call.method}:${call.arguments}');
      switch (call.method) {
        case 'setKeepScreenOn':
        case 'bringToFront':
        case 'minimizeApp':
          return true;
        case 'checkOverlayPermission':
          return true;
        case 'isVolumeFixed':
          return isVolumeFixed;
        case 'getVolume':
          return {
            'volume': hardwareVolume ?? 50,
            'muted': hardwareMuted,
            'isVolumeFixed': isVolumeFixed,
          };
        case 'setVolume':
          if (!isVolumeFixed && call.arguments is Map && call.arguments['volume'] != null) {
            hardwareVolume = call.arguments['volume'] as int;
          }
          audioLog.add('kiosk:setVolume:${call.arguments?['volume']}');
          return {
            'success': !isVolumeFixed,
            'volume': hardwareVolume,
            'systemVolumeLocked': isVolumeFixed,
            'isVolumeFixed': isVolumeFixed,
          };
        case 'mute':
          if (!isVolumeFixed) hardwareMuted = true;
          audioLog.add('kiosk:mute');
          return {
            'success': !isVolumeFixed,
            'muted': hardwareMuted,
            'systemVolumeLocked': isVolumeFixed,
            'isVolumeFixed': isVolumeFixed,
          };
        case 'unmute':
          if (!isVolumeFixed) hardwareMuted = false;
          audioLog.add('kiosk:unmute');
          return {
            'success': !isVolumeFixed,
            'muted': hardwareMuted,
            'systemVolumeLocked': isVolumeFixed,
            'isVolumeFixed': isVolumeFixed,
          };
        case 'checkTtsVoices':
          return {
            'hindi': hindiVoiceAvailable,
            'english': englishVoiceAvailable,
            'ready': hindiVoiceAvailable || englishVoiceAvailable,
            'engine': 'mock',
          };
        case 'requestAudioFocus':
          audioLog.add('focus:request');
          return true;
        case 'abandonAudioFocus':
          audioLog.add('focus:abandon');
          return true;
        default:
          return null;
      }
    });

    messenger.setMockMethodCallHandler(const MethodChannel('flutter_tts'), (call) async {
      switch (call.method) {
        case 'setLanguage':
          final lang = call.arguments?.toString() ?? '';
          ttsLanguages.add(lang);
          return 1;
        case 'setSpeechRate':
        case 'setPitch':
        case 'awaitSpeakCompletion':
          return 1;
        case 'setVolume':
          audioLog.add('tts:setVolume:${call.arguments}');
          if (call.arguments is num) {
            ttsVolumes.add((call.arguments as num).toDouble());
          }
          return 1;
        case 'speak':
          final text = call.arguments is Map
              ? (call.arguments['text']?.toString() ?? '')
              : (call.arguments?.toString() ?? '');
          final lastLang = ttsLanguages.isNotEmpty ? ttsLanguages.last : '';
          ttsSpeaks.add({'lang': lastLang, 'text': text});
          audioLog.add('tts:speak:$lastLang:$text');
          scheduleMicrotask(() {
            messenger.handlePlatformMessage(
              'flutter_tts',
              const StandardMethodCodec().encodeMethodCall(const MethodCall('speak.onComplete')),
              (_) {},
            );
          });
          return 1;
        case 'stop':
          audioLog.add('tts:stop');
          return 1;
        default:
          return 1;
      }
    });

    messenger.setMockMethodCallHandler(const MethodChannel('dev.fluttercommunity.plus/package_info'), (call) async {
      return {'appName': 'JJM TV', 'packageName': 'com.jjm.tv', 'version': AppConfig.appVersion, 'buildNumber': '2'};
    });
  }

  void uninstall() {
    DisplayEngine.testAudioHooks = null;
    final messenger = TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    messenger.setMockMethodCallHandler(const MethodChannel('com.jjm.tv/kiosk'), null);
    messenger.setMockMethodCallHandler(const MethodChannel('flutter_tts'), null);
    messenger.setMockMethodCallHandler(const MethodChannel('dev.fluttercommunity.plus/package_info'), null);
  }
}

ResolvedConfig buildTestConfig({
  String screenId = 'SCR-TEST-1',
  int? volume,
  bool muted = false,
  String powerState = 'on',
  String doctorStatus = 'ON_LEAVE',
  Map<String, dynamic>? emergency,
  Map<String, dynamic>? autoSpeak,
}) {
  return ResolvedConfig(
    screenId: screenId,
    screenName: 'Test TV 1',
    departmentId: 'DEPT-1',
    departmentName: 'Cardiology OPD',
    queueUrl: 'https://jjmhospital.com/queue?dept=card',
    configVersion: 3,
    mediaManifestVersion: 1,
    playlist: [
      PlaylistItem(id: 'q1', type: 'notice', title: 'Notice', duration: 20, order: 1),
    ],
    settings: {
      'kioskLock': false,
      'powerState': powerState,
      'emergencySoundEnabled': true,
      'sound': {'volume': volume, 'muted': muted},
      if (autoSpeak != null) 'autoSpeak': autoSpeak,
      'doctor': {
        'doctorName': 'Dr. Sharma',
        'status': doctorStatus,
        'speechTextHindi': 'कृपया ध्यान दें। डॉक्टर अवकाश पर हैं।',
        'speechTextEnglish': 'Attention please. Doctor is on leave.',
        'leaveEnabled': doctorStatus == 'ON_LEAVE',
        'leaveFrom': '2026-11-01',
        'leaveTill': '2026-12-31',
        'leaveMessage': 'On medical leave',
        'scheduleEnabled': false,
      },
      'emergencyAnnouncement': emergency,
    },
  );
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  late TestChannelRecorder channels;

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    ApiService.resetForTest();
    SocketService.disableConnectionForTest = true;
    SocketService.onConfigUpdate = null;
    SocketService.onReconcileRequested = null;
    SocketService.onCommandReceived = null;
    SocketService.onEmergencyUpdate = null;
    SocketService.onEmergencyVoiceControl = null;
    SocketService.onUnpaired = null;

    channels = TestChannelRecorder();
    channels.install();
  });

  tearDown(() {
    channels.uninstall();
    SocketService.disableConnectionForTest = false;
    SocketService.disconnect();
    ApiService.resetForTest();
  });

  group('E2E TV Display Flow: URL & Unknown Pairing Handling', () {
    testWidgets('reconcile 404 unknown pairing redirects cleanly to PairingView on production URL', (tester) async {
      SharedPreferences.setMockInitialValues({
        'backend_url': 'https://old-server.onrender.com',
        'screen_id': 'SCR-OLD',
        'device_token': 'TOK-OLD',
        'cached_display_config': '{"screenId":"SCR-OLD"}',
      });
      await StorageService.syncBackendUrlWithConfig();
      expect(await ApiService.getBaseUrl(), AppConfig.defaultBackendUrl);

      int reconcileHits = 0;
      ApiService.setHttpClientForTest(MockClient((req) async {
        expect(req.url.host, 'tvads.jjmhospitalkashipur.com');
        if (req.url.path == '/api/display/SCR-OLD/reconcile') {
          reconcileHits++;
          return http.Response(jsonEncode({'success': false, 'message': 'Screen not registered'}), 404);
        }
        if (req.url.path == '/api/screens/pair-session') {
          return http.Response(jsonEncode({'session': {'pairingCode': '789012'}}), 200);
        }
        if (req.url.path == '/api/display/settings') {
          return http.Response(jsonEncode({'success': true, 'settings': {}}), 200);
        }
        return http.Response('{}', 404);
      }));

      await tester.pumpWidget(
        const MaterialApp(home: DisplayEngine(screenId: 'SCR-OLD')),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));
      await tester.pump(const Duration(milliseconds: 50));

      expect(reconcileHits, 1, reason: 'Must redirect once to PairingView without retry loop');
      expect(find.byType(PairingView), findsOneWidget);
      expect(find.textContaining('tvads.jjmhospitalkashipur.com'), findsWidgets);
      expect(find.text('789  012'), findsOneWidget);
      expect(await StorageService.getCredentials(), isNull);

      await tester.pumpWidget(const SizedBox());
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 20));
      }
    });

    testWidgets('socket screen:unpaired redirects to PairingView cleanly', (tester) async {
      final cfg = buildTestConfig(screenId: 'SCR-LIVE');
      ApiService.setHttpClientForTest(MockClient((req) async {
        if (req.url.path == '/api/display/SCR-LIVE/reconcile') {
          return http.Response(
            jsonEncode({
              'success': true,
              'screenId': 'SCR-LIVE',
              'configVersion': 3,
              'mediaManifestVersion': 1,
              'config': {
                'screenId': cfg.screenId,
                'screenName': cfg.screenName,
                'departmentId': cfg.departmentId,
                'departmentName': cfg.departmentName,
                'queueUrl': cfg.queueUrl,
                'playlist': [],
                'settings': cfg.settings,
              },
              'activeEmergency': null,
              'pendingCommands': [],
            }),
            200,
          );
        }
        if (req.url.path == '/api/screens/pair-session') {
          return http.Response(jsonEncode({'session': {'pairingCode': '112233'}}), 200);
        }
        return http.Response(jsonEncode({'success': true, 'settings': {}}), 200);
      }));

      await tester.pumpWidget(
        MaterialApp(home: DisplayEngine(screenId: 'SCR-LIVE', initialConfig: cfg)),
      );
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.byType(DisplayEngine), findsOneWidget);

      SocketService.onUnpaired?.call();
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 50));

      expect(find.byType(PairingView), findsOneWidget);

      await tester.pumpWidget(const SizedBox());
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 20));
      }
    });
  });

  group('E2E TV Display Flow: Sound, Fixed-Volume, Voice & Emergency', () {
    testWidgets('SET_VOLUME handles standard TV vs fixed-volume hardware and persists sound state', (tester) async {
      final ackPayloads = <Map<String, dynamic>>[];
      final cfg = buildTestConfig(screenId: 'SCR-SND', volume: 55, muted: false);

      ApiService.setHttpClientForTest(MockClient((req) async {
        if (req.url.path == '/api/display/SCR-SND/reconcile') {
          return http.Response(
            jsonEncode({
              'success': true,
              'screenId': 'SCR-SND',
              'configVersion': 3,
              'mediaManifestVersion': 1,
              'config': {
                'screenId': cfg.screenId,
                'screenName': cfg.screenName,
                'departmentId': cfg.departmentId,
                'departmentName': cfg.departmentName,
                'queueUrl': cfg.queueUrl,
                'playlist': [],
                'settings': cfg.settings,
              },
              'activeEmergency': null,
              'pendingCommands': [],
            }),
            200,
          );
        }
        if (req.url.path.endsWith('/ack')) {
          final body = jsonDecode(req.body);
          ackPayloads.add(Map<String, dynamic>.from(body['resultPayload'] ?? {}));
        }
        return http.Response(jsonEncode({'success': true}), 200);
      }));

      await tester.pumpWidget(
        MaterialApp(home: DisplayEngine(screenId: 'SCR-SND', initialConfig: cfg)),
      );
      for (var i = 0; i < 16; i++) {
        await tester.pump(const Duration(milliseconds: 25));
      }

      expect(channels.hardwareVolume, 55);
      expect(channels.hardwareMuted, isFalse);

      // Fixed-volume hardware: do not change AudioManager volume, scale app audio internally and report locked
      channels.isVolumeFixed = true;
      channels.hardwareVolume = 100;
      SocketService.onCommandReceived?.call('CMD-SND-1', 'SET_VOLUME', {'volume': 40, 'muted': false});
      for (var i = 0; i < 16; i++) {
        await tester.pump(const Duration(milliseconds: 25));
      }

      expect(channels.hardwareVolume, 100, reason: 'Fixed system hardware volume must not be overwritten');
      expect(channels.ttsVolumes, contains(0.4), reason: 'kioskCalls=${channels.kioskCalls} audioLog=${channels.audioLog}');
      expect(channels.audioPlayerVolumes, contains(0.4));
      expect(ackPayloads.any((p) => p['isVolumeFixed'] == true && p['systemVolumeLocked'] == true), isTrue);

      final saved = await StorageService.getSoundSettings();
      expect(saved['volume'], 40);
      expect(saved['muted'], isFalse);

      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    });

    testWidgets('Voice commands: bilingual ordering, missing voice failure, expired skip, and auto-speak config persistence', (tester) async {
      final failReasons = <String>[];
      final acks = <String>[];
      final cfg = buildTestConfig(screenId: 'SCR-VOX');

      ApiService.setHttpClientForTest(MockClient((req) async {
        if (req.url.path == '/api/display/SCR-VOX/reconcile') {
          return http.Response(
            jsonEncode({
              'success': true,
              'screenId': 'SCR-VOX',
              'configVersion': 3,
              'mediaManifestVersion': 1,
              'config': {
                'screenId': cfg.screenId,
                'screenName': cfg.screenName,
                'departmentId': cfg.departmentId,
                'departmentName': cfg.departmentName,
                'queueUrl': cfg.queueUrl,
                'playlist': [],
                'settings': cfg.settings,
              },
              'activeEmergency': null,
              'pendingCommands': [],
            }),
            200,
          );
        }
        if (req.url.path.endsWith('/fail')) {
          final body = jsonDecode(req.body);
          failReasons.add(body['errorMessage']?.toString() ?? '');
        }
        if (req.url.path.endsWith('/ack')) {
          acks.add(req.url.path);
        }
        return http.Response(jsonEncode({'success': true}), 200);
      }));

      await tester.pumpWidget(
        MaterialApp(home: DisplayEngine(screenId: 'SCR-VOX', initialConfig: cfg)),
      );
      await tester.pump(const Duration(milliseconds: 50));

      // 1. Default auto-speak check
      final defaults = await StorageService.getAutoSpeakSettings();
      expect(defaults['enabled'], isTrue);
      expect(defaults['intervalMinutes'], 5);
      expect(defaults['language'], 'both');

      // 2. Bilingual speech: Hindi first then English, with audio focus requested & abandoned
      SocketService.onCommandReceived?.call('CMD-SPK-1', 'SPEAK_TEXT', {
        'language': 'both',
        'textHindi': 'नमस्ते',
        'textEnglish': 'Hello',
        'repeatCount': 1,
        'expiresAt': DateTime.now().millisecondsSinceEpoch + 60000,
      });
      await tester.pump(const Duration(milliseconds: 100));
      await tester.pump(const Duration(milliseconds: 700)); // 600ms hi->en delay
      await tester.pump(const Duration(milliseconds: 100));

      expect(channels.ttsSpeaks.length, 2);
      expect(channels.ttsSpeaks[0], {'lang': 'hi-IN', 'text': 'नमस्ते'});
      expect(channels.ttsSpeaks[1], {'lang': 'en-IN', 'text': 'Hello'});
      expect(channels.audioLog, containsAllInOrder(['focus:request', 'tts:speak:hi-IN:नमस्ते', 'tts:speak:en-IN:Hello', 'focus:abandon']));

      // 3. Missing Hindi voice fails honestly with clear reason and never speaks
      channels.ttsSpeaks.clear();
      channels.hindiVoiceAvailable = false;
      SocketService.onCommandReceived?.call('CMD-SPK-2', 'SPEAK_TEXT', {
        'language': 'hi',
        'textHindi': 'नमस्ते',
        'repeatCount': 1,
        'expiresAt': DateTime.now().millisecondsSinceEpoch + 60000,
      });
      await tester.pump(const Duration(milliseconds: 80));

      expect(channels.ttsSpeaks, isEmpty);
      expect(failReasons, contains('Hindi voice not installed on TV'));

      // 4. Expired live announcement is skipped without speaking
      channels.hindiVoiceAvailable = true;
      SocketService.onCommandReceived?.call('CMD-SPK-3', 'SPEAK_TEXT', {
        'language': 'en',
        'textEnglish': 'Late announcement',
        'expiresAt': DateTime.now().millisecondsSinceEpoch - 5000,
      });
      await tester.pump(const Duration(milliseconds: 80));

      expect(channels.ttsSpeaks, isEmpty);
      expect(failReasons, contains('Announcement expired before delivery'));

      // 5. SET_AUTO_SPEAK persists custom interval
      SocketService.onCommandReceived?.call('CMD-AUTO-1', 'SET_AUTO_SPEAK', {
        'enabled': true,
        'intervalMinutes': 9,
        'language': 'en',
      });
      await tester.pump(const Duration(milliseconds: 80));

      final updatedAuto = await StorageService.getAutoSpeakSettings();
      expect(updatedAuto['intervalMinutes'], 9);
      expect(updatedAuto['language'], 'en');

      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    });

    testWidgets('Emergency: mute override, siren-before-speech order, duplicate suppression, replacement keeps true mute state, stop/speak-now/dismiss', (tester) async {
      final cfg = buildTestConfig(screenId: 'SCR-EMG', volume: 30, muted: true);

      ApiService.setHttpClientForTest(MockClient((req) async {
        if (req.url.path == '/api/display/SCR-EMG/reconcile') {
          return http.Response(
            jsonEncode({
              'success': true,
              'screenId': 'SCR-EMG',
              'configVersion': 3,
              'mediaManifestVersion': 1,
              'config': {
                'screenId': cfg.screenId,
                'screenName': cfg.screenName,
                'departmentId': cfg.departmentId,
                'departmentName': cfg.departmentName,
                'queueUrl': cfg.queueUrl,
                'playlist': [],
                'settings': cfg.settings,
              },
              'activeEmergency': null,
              'pendingCommands': [],
            }),
            200,
          );
        }
        return http.Response(jsonEncode({'success': true}), 200);
      }));

      await tester.pumpWidget(
        MaterialApp(home: DisplayEngine(screenId: 'SCR-EMG', initialConfig: cfg)),
      );
      await tester.pump(const Duration(milliseconds: 80));

      // Verify initial TV sound state is muted at 30%
      expect(channels.hardwareMuted, isTrue);
      expect(channels.hardwareVolume, 30);

      // 1. Trigger Emergency #1 (siren + Hindi & English speech at 95% volume)
      final em1 = {
        'id': 'EMERG-1',
        'version': 1,
        'active': true,
        'title': 'Code Red',
        'message': 'Emergency drill',
        'severity': 'critical',
        'playBeep': true,
        'useTts': true,
        'language': 'both',
        'textHindi': 'आपातकालीन सूचना',
        'textEnglish': 'Emergency evacuation',
        'repeatEnabled': true,
        'repeatIntervalSeconds': 60,
        'emergencyVolume': 95,
      };
      SocketService.onEmergencyUpdate?.call(em1);
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 20));
      }
      await tester.pump(const Duration(milliseconds: 400)); // 300ms siren->TTS gap
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 20));
      }
      await tester.pump(const Duration(milliseconds: 700)); // 600ms hi->en gap
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 20));
      }

      expect(find.text('CODE RED'), findsOneWidget);
      expect(channels.hardwareMuted, isFalse, reason: 'Emergency must override TV mute');
      expect(channels.hardwareVolume, 95, reason: 'Emergency must use emergencyVolume');
      expect(
        channels.audioLog,
        containsAllInOrder([
          'kiosk:unmute',
          'kiosk:setVolume:95',
          'siren:play',
          'tts:speak:hi-IN:आपातकालीन सूचना',
          'tts:speak:en-IN:Emergency evacuation',
        ]),
      );

      // 2. Duplicate suppression: re-sending exact same (EMERG-1, v1) must NOT replay siren or speech
      final speakCountBeforeDup = channels.ttsSpeaks.length;
      SocketService.onEmergencyUpdate?.call(em1);
      await tester.pump(const Duration(milliseconds: 100));
      expect(channels.ttsSpeaks.length, speakCountBeforeDup);

      // 3. Replacement Emergency #2 arrives BEFORE #1 ended (combined identical bilingual text -> spoken ONCE!)
      channels.ttsSpeaks.clear();
      final em2 = {
        'id': 'EMERG-2',
        'version': 1,
        'active': true,
        'title': 'Code Blue Replaced',
        'message': 'Proceed to Gate 1',
        'severity': 'critical',
        'playBeep': false,
        'useTts': true,
        'language': 'both',
        'textHindi': 'Proceed to Gate 1',
        'textEnglish': 'Proceed to Gate 1',
        'repeatEnabled': true,
        'repeatIntervalSeconds': 20,
        'emergencyVolume': 85,
      };
      SocketService.onEmergencyUpdate?.call(em2);
      for (var i = 0; i < 8; i++) {
        await tester.pump(const Duration(milliseconds: 25));
      }

      expect(find.text('CODE BLUE REPLACED'), findsOneWidget);
      expect(channels.ttsSpeaks.length, 1, reason: 'Identical bilingual text must be spoken once, not twice');
      expect(channels.hardwareVolume, 85);

      // Verify pre-emergency state STILL preserves the TRUE original (30, true), NOT (95, false)!
      final preState = await StorageService.getPreEmergencySoundState();
      expect(preState?['volume'], 30);
      expect(preState?['muted'], isTrue);

      // 4. Stop Voice keeps emergency overlay visible and silences TTS; Speak Now plays again
      SocketService.onEmergencyVoiceControl?.call({'action': 'stop_voice', 'emergencyId': 'EMERG-2', 'version': 2});
      await tester.pump(const Duration(milliseconds: 50));
      expect(find.text('CODE BLUE REPLACED'), findsOneWidget);

      channels.ttsSpeaks.clear();
      SocketService.onEmergencyVoiceControl?.call({'action': 'speak_now', 'emergencyId': 'EMERG-2', 'version': 3});
      await tester.pump(const Duration(milliseconds: 100));
      expect(channels.ttsSpeaks.length, 1);

      // 5. Dismiss restores exact original muted=true & volume=30
      SocketService.onEmergencyUpdate?.call(null);
      await tester.pump(const Duration(milliseconds: 80));

      expect(find.text('CODE BLUE REPLACED'), findsNothing);
      expect(channels.hardwareMuted, isTrue, reason: 'Original mute state must be restored on dismiss');
      expect(channels.hardwareVolume, 30, reason: 'Original volume must be restored on dismiss');
      expect(await StorageService.getPreEmergencySoundState(), isNull);

      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    });

    testWidgets('Reboot recovery restores pre-emergency muted state if emergency already ended while TV was off', (tester) async {
      // Simulate TV rebooting with leftover pre-emergency state & stale cached emergency config
      final staleCachedCfg = buildTestConfig(
        screenId: 'SCR-REC',
        volume: 25,
        muted: true,
        emergency: {'id': 'EMERG-OLD', 'active': true, 'title': 'Old', 'message': 'Old'},
      );
      SharedPreferences.setMockInitialValues({
        'pre_emergency_volume': 25,
        'pre_emergency_muted': true,
        'has_pre_emergency_sound': true,
        'cached_display_config': jsonEncode({
          'screenId': staleCachedCfg.screenId,
          'screenName': staleCachedCfg.screenName,
          'departmentId': staleCachedCfg.departmentId,
          'departmentName': staleCachedCfg.departmentName,
          'queueUrl': staleCachedCfg.queueUrl,
          'playlist': [],
          'settings': staleCachedCfg.settings,
        }),
      });
      channels.hardwareVolume = 100;
      channels.hardwareMuted = false;

      // Server returns clean config with NO active emergency
      final serverCfg = buildTestConfig(screenId: 'SCR-REC', volume: 25, muted: true, emergency: null);
      ApiService.setHttpClientForTest(MockClient((req) async {
        if (req.url.path == '/api/display/SCR-REC/reconcile') {
          return http.Response(
            jsonEncode({
              'success': true,
              'screenId': 'SCR-REC',
              'configVersion': 4,
              'mediaManifestVersion': 1,
              'config': {
                'screenId': serverCfg.screenId,
                'screenName': serverCfg.screenName,
                'departmentId': serverCfg.departmentId,
                'departmentName': serverCfg.departmentName,
                'queueUrl': serverCfg.queueUrl,
                'playlist': [],
                'settings': serverCfg.settings,
              },
              'activeEmergency': null,
              'pendingCommands': [],
            }),
            200,
          );
        }
        return http.Response(jsonEncode({'success': true}), 200);
      }));

      await tester.pumpWidget(
        const MaterialApp(home: DisplayEngine(screenId: 'SCR-REC')),
      );
      await tester.pump(const Duration(milliseconds: 100));

      expect(channels.hardwareMuted, isTrue);
      expect(channels.hardwareVolume, 25);
      expect(await StorageService.getPreEmergencySoundState(), isNull);

      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    });

    testWidgets('Standby power off shows dark black overlay without white screen and wakes on powerState=on', (tester) async {
      final serverCfgOff = buildTestConfig(
        screenId: 'SCR-SLEEP',
        powerState: 'off',
      );
      int reconcileHits = 0;
      ApiService.setHttpClientForTest(MockClient((req) async {
        if (req.url.path == '/api/display/SCR-SLEEP/reconcile') {
          reconcileHits++;
          return http.Response.bytes(
            utf8.encode(jsonEncode({
              'success': true,
              'screenId': 'SCR-SLEEP',
              'configVersion': 5,
              'mediaManifestVersion': 1,
              'config': {
                'screenId': serverCfgOff.screenId,
                'screenName': serverCfgOff.screenName,
                'departmentId': serverCfgOff.departmentId,
                'departmentName': serverCfgOff.departmentName,
                'queueUrl': serverCfgOff.queueUrl,
                'playlist': [],
                'settings': serverCfgOff.settings,
              },
              'activeEmergency': null,
              'pendingCommands': [],
            })),
            200,
            headers: {'content-type': 'application/json; charset=utf-8'},
          );
        }
        return http.Response(jsonEncode({'success': true}), 200);
      }));

      await tester.pumpWidget(
        const MaterialApp(home: DisplayEngine(screenId: 'SCR-SLEEP')),
      );
      for (int i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }

      expect(reconcileHits, 1, reason: 'Reconcile must complete before checking standby state');
      final scaffold = tester.widget<Scaffold>(find.byType(Scaffold));
      expect(scaffold.backgroundColor, Colors.black);
      expect(find.text('STANDBY • Control from Dashboard'), findsOneWidget);

      // Wake TV back up via live Socket config:update push
      final wakeConfig = buildTestConfig(screenId: 'SCR-SLEEP', powerState: 'on');
      SocketService.onConfigUpdate?.call(wakeConfig);
      for (int i = 0; i < 4; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }

      expect(find.text('STANDBY • Control from Dashboard'), findsNothing);
      final awakeScaffold = tester.widget<Scaffold>(find.byType(Scaffold));
      expect(awakeScaffold.backgroundColor, const Color(0xFF0B1329));

      await tester.pumpWidget(const SizedBox());
      await tester.pump();
    });
  });
}
