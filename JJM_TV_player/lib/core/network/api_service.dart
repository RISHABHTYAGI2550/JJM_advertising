import 'dart:convert';
import 'package:flutter/foundation.dart';
import 'package:http/http.dart' as http;
import '../config/app_config.dart';
import '../storage/storage_service.dart';
import '../../models/display_models.dart';

class ReconciliationResult {
  final ResolvedConfig? config;
  final int configVersion;
  final int mediaManifestVersion;
  final Map<String, dynamic>? activeEmergency;
  final List<dynamic> pendingCommands;
  final bool isUnknownPairing;
  final String? errorMessage;

  ReconciliationResult({
    this.config,
    this.configVersion = 0,
    this.mediaManifestVersion = 0,
    this.activeEmergency,
    this.pendingCommands = const [],
    this.isUnknownPairing = false,
    this.errorMessage,
  });
}

enum HeartbeatStatus { ok, unknownPairing, transientError }

class ApiService {
  static const Duration healthTimeout = Duration(seconds: 8);
  static const Duration requestTimeout = Duration(seconds: 8);

  static String? _resolvedBaseUrl;
  static bool _urlSyncedThisRun = false;
  static http.Client _httpClient = http.Client();

  @visibleForTesting
  static void setHttpClientForTest(http.Client client) {
    _httpClient = client;
  }

  @visibleForTesting
  static void resetForTest() {
    _resolvedBaseUrl = null;
    _urlSyncedThisRun = false;
    _httpClient = http.Client();
  }

  /// Always returns the single configured base URL (and replaces any differing saved URL).
  /// Never switches to or saves another server on health or network failures.
  static Future<String> getBaseUrl() async {
    final configured = AppConfig.defaultBackendUrl;
    if (_resolvedBaseUrl == configured && _urlSyncedThisRun) {
      return configured;
    }
    await StorageService.syncBackendUrlWithConfig();
    _resolvedBaseUrl = configured;
    _urlSyncedThisRun = true;
    return configured;
  }

  /// Checks `/api/health` on the configured base URL with an 8-second timeout.
  static Future<bool> checkHealth() async {
    final base = await getBaseUrl();
    try {
      final res = await _httpClient
          .get(Uri.parse('$base/api/health'))
          .timeout(healthTimeout);
      return res.statusCode == 200;
    } catch (_) {
      return false;
    }
  }

  static String? _extractUnknownPairingMessage(int statusCode, String body) {
    if (statusCode != 404 && statusCode != 410) return null;
    try {
      final data = jsonDecode(body);
      if (data is Map && data['success'] == false) {
        return data['message']?.toString() ?? 'Screen not registered on server';
      }
    } catch (_) {
      // Proxy/HTML error page (e.g. nginx 404/502) -> treat as transient error, not unpair
    }
    return null;
  }

  // Request new pairing session from the single configured backend URL
  static Future<Map<String, dynamic>?> requestPairingSession({
    String? socketId,
    Map<String, dynamic>? metadata,
  }) async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/screens/pair-session');
      final res = await _httpClient
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'socketId': socketId,
              'deviceMetadata': metadata ?? {'platform': 'Android TV', 'version': AppConfig.appVersion},
            }),
          )
          .timeout(requestTimeout);

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body);
        if (data != null && data['session'] != null) {
          return Map<String, dynamic>.from(data['session'] as Map);
        }
      }
    } catch (e) {
      debugPrint('[ApiService.reconcileState] error: $e');
    }
    return null;
  }

  // Fetch public hospital & player settings for pairing screen
  static Future<Map<String, dynamic>?> fetchPublicSettings() async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/display/settings');
      final res = await _httpClient.get(url).timeout(requestTimeout);
      if (res.statusCode == 200) {
        final data = jsonDecode(res.body);
        if (data['success'] == true && data['settings'] is Map) {
          return Map<String, dynamic>.from(data['settings']);
        }
      }
    } catch (e) {
      debugPrint('[ApiService.reconcileState] error: $e');
    }
    return null;
  }

  // Fetch resolved display configuration for registered screen
  static Future<ResolvedConfig?> fetchDisplayConfig(String screenId) async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/display/$screenId/config');
      final res = await _httpClient.get(url).timeout(requestTimeout);

      if (_extractUnknownPairingMessage(res.statusCode, res.body) != null) {
        return null;
      }

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body);
        if (data['success'] == true && data['config'] != null) {
          final config = ResolvedConfig.fromJson(data['config']);
          await StorageService.saveCachedConfig(config);
          return config;
        }
      }
    } catch (_) {}
    return await StorageService.getCachedConfig();
  }

  /// Authoritative REST State Reconciliation (Called on Boot & Socket Reconnect)
  static Future<ReconciliationResult?> reconcileState({
    required String screenId,
    int? appliedConfigVersion,
    int? mediaManifestVersion,
  }) async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/display/$screenId/reconcile');
      final res = await _httpClient
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'appliedConfigVersion': appliedConfigVersion,
              'mediaManifestVersion': mediaManifestVersion,
              'playerVersion': AppConfig.appVersion,
            }),
          )
          .timeout(requestTimeout);

      final unknownMsg = _extractUnknownPairingMessage(res.statusCode, res.body);
      if (unknownMsg != null) {
        return ReconciliationResult(
          isUnknownPairing: true,
          errorMessage: unknownMsg,
        );
      }

      if (res.statusCode == 200) {
        final data = jsonDecode(res.body);
        if (data['success'] == true) {
          ResolvedConfig? config;
          if (data['config'] != null) {
            config = ResolvedConfig.fromJson(data['config']);
            await StorageService.saveCachedConfig(config);
          }
          return ReconciliationResult(
            config: config,
            configVersion: data['configVersion'] ?? 1,
            mediaManifestVersion: data['mediaManifestVersion'] ?? 1,
            activeEmergency: data['activeEmergency'],
            pendingCommands: data['pendingCommands'] ?? [],
          );
        }
      }
    } catch (e) {
      debugPrint('[ApiService.reconcileState] error: $e');
    }
    return null;
  }

  // Fallback REST Command Acknowledgment
  static Future<void> acknowledgeCommand({
    required String screenId,
    required String commandId,
    Map<String, dynamic>? resultPayload,
  }) async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/screens/$screenId/commands/$commandId/ack');
      await _httpClient
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'resultPayload': resultPayload ?? {}}),
          )
          .timeout(requestTimeout);
    } catch (_) {}
  }

  // Fallback REST Command Failure
  static Future<void> failCommand({
    required String screenId,
    required String commandId,
    required String errorMessage,
  }) async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/screens/$screenId/commands/$commandId/fail');
      await _httpClient
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({'errorMessage': errorMessage}),
          )
          .timeout(requestTimeout);
    } catch (_) {}
  }

  // Enhanced HTTP Fallback Heartbeat with rich diagnostics
  static Future<HeartbeatStatus> sendHeartbeat({
    required String screenId,
    required String currentContent,
    String? doctorStatus,
    int? appliedConfigVersion,
    int? mediaManifestVersion,
    bool? queueConnected,
    String? queueLastUpdateAt,
    int? actualVolume,
    bool? actualMuted,
    bool? isVolumeFixed,
    bool? ttsHindiAvailable,
    bool? ttsEnglishAvailable,
  }) async {
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/display/$screenId/heartbeat');
      final res = await _httpClient
          .post(
            url,
            headers: {'Content-Type': 'application/json'},
            body: jsonEncode({
              'currentContent': currentContent,
              if (doctorStatus != null) 'doctorStatus': doctorStatus,
              'playerVersion': AppConfig.appVersion,
              'appliedConfigVersion': appliedConfigVersion,
              'mediaManifestVersion': mediaManifestVersion,
              'queueConnected': queueConnected,
              'queueLastUpdateAt': queueLastUpdateAt,
              if (actualVolume != null) 'actualVolume': actualVolume,
              if (actualMuted != null) 'actualMuted': actualMuted,
              if (isVolumeFixed != null) 'isVolumeFixed': isVolumeFixed,
              if (ttsHindiAvailable != null) 'ttsHindiAvailable': ttsHindiAvailable,
              if (ttsEnglishAvailable != null) 'ttsEnglishAvailable': ttsEnglishAvailable,
            }),
          )
          .timeout(requestTimeout);

      if (_extractUnknownPairingMessage(res.statusCode, res.body) != null) {
        return HeartbeatStatus.unknownPairing;
      }
      if (res.statusCode == 200) {
        return HeartbeatStatus.ok;
      }
    } catch (_) {}
    return HeartbeatStatus.transientError;
  }

  /// Submits queued TV lifecycle, sleep, crash, and campaign playback audit logs to backend.
  static Future<bool> submitTvLogs({
    required String screenId,
    String? deviceToken,
    required List<Map<String, dynamic>> logs,
  }) async {
    if (logs.isEmpty) return true;
    try {
      final baseUrl = await getBaseUrl();
      final url = Uri.parse('$baseUrl/api/display/$screenId/logs');
      final res = await _httpClient
          .post(
            url,
            headers: {
              'Content-Type': 'application/json',
              if (deviceToken != null && deviceToken.isNotEmpty) 'x-device-token': deviceToken,
            },
            body: jsonEncode({
              if (deviceToken != null && deviceToken.isNotEmpty) 'deviceToken': deviceToken,
              'logs': logs,
            }),
          )
          .timeout(requestTimeout);
      return res.statusCode >= 200 && res.statusCode < 300;
    } catch (_) {
      return false;
    }
  }
}
