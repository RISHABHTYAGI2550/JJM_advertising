import 'dart:convert';
import 'package:shared_preferences/shared_preferences.dart';
import '../config/app_config.dart';
import '../../models/display_models.dart';

class StorageService {
  static const String _keyBackendUrl = "backend_url";
  static const String _keyScreenId = "screen_id";
  static const String _keyDeviceToken = "device_token";
  static const String _keyCachedConfig = "cached_display_config";
  static const String _keyClockOffsetMs = "server_clock_offset_ms";
  static const String _keyLastNightlyRestartDate = "last_nightly_restart_ist";
  static const String _keySoundVolume = "sound_volume";
  static const String _keySoundMuted = "sound_muted";
  static const String _keyPreEmergencyVolume = "pre_emergency_volume";
  static const String _keyPreEmergencyMuted = "pre_emergency_muted";
  static const String _keyHasPreEmergencySound = "has_pre_emergency_sound";
  static const String _keyAutoSpeakEnabled = "auto_speak_enabled";
  static const String _keyAutoSpeakInterval = "auto_speak_interval";
  static const String _keyAutoSpeakLanguage = "auto_speak_language";
  static const String _keyPendingTvLogs = "pending_tv_audit_logs";
  static const String _keyPendingNativeCrash = "pending_tv_crash_log";

  static Future<void> saveBackendUrl(String url) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyBackendUrl, AppConfig.normalizeBaseUrl(url));
  }

  static Future<String?> getBackendUrl() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_keyBackendUrl);
  }

  static Future<void> clearBackendUrl() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keyBackendUrl);
  }

  /// Replaces any stale saved backend URL differing from [AppConfig.defaultBackendUrl]
  /// on startup and drops stale cached display config from the previous server.
  static Future<bool> syncBackendUrlWithConfig() async {
    final configured = AppConfig.defaultBackendUrl;
    try {
      final prefs = await SharedPreferences.getInstance();
      final saved = prefs.getString(_keyBackendUrl);
      if (saved != null && saved.trim().isNotEmpty) {
        final normalizedSaved = AppConfig.normalizeBaseUrl(saved);
        if (normalizedSaved != configured) {
          await prefs.remove(_keyCachedConfig);
          await prefs.setString(_keyBackendUrl, configured);
          return true;
        }
        if (saved != configured) {
          await prefs.setString(_keyBackendUrl, configured);
        }
        return false;
      }
      await prefs.setString(_keyBackendUrl, configured);
      return false;
    } catch (_) {
      return false;
    }
  }

  static Future<void> saveCredentials({
    required String screenId,
    required String deviceToken,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyScreenId, screenId);
    await prefs.setString(_keyDeviceToken, deviceToken);
  }

  static Future<Map<String, String?>?> getCredentials() async {
    final prefs = await SharedPreferences.getInstance();
    final screenId = prefs.getString(_keyScreenId);
    final token = prefs.getString(_keyDeviceToken);
    if (screenId != null && token != null) {
      return {'screenId': screenId, 'deviceToken': token};
    }
    return null;
  }

  static Future<void> clearCredentials() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keyScreenId);
    await prefs.remove(_keyDeviceToken);
    await prefs.remove(_keyCachedConfig);
    await prefs.remove(_keyClockOffsetMs);
    await prefs.remove(_keyLastNightlyRestartDate);
    await prefs.remove(_keySoundVolume);
    await prefs.remove(_keySoundMuted);
    await prefs.remove(_keyPreEmergencyVolume);
    await prefs.remove(_keyPreEmergencyMuted);
    await prefs.remove(_keyHasPreEmergencySound);
    await prefs.remove(_keyAutoSpeakEnabled);
    await prefs.remove(_keyAutoSpeakInterval);
    await prefs.remove(_keyAutoSpeakLanguage);
  }

  static Future<void> savePreEmergencySoundState({int? volume, bool? muted, bool overwrite = false}) async {
    final prefs = await SharedPreferences.getInstance();
    if (overwrite || prefs.getBool(_keyHasPreEmergencySound) != true) {
      if (volume != null) {
        await prefs.setInt(_keyPreEmergencyVolume, volume);
      }
      if (muted != null) {
        await prefs.setBool(_keyPreEmergencyMuted, muted);
      }
      await prefs.setBool(_keyHasPreEmergencySound, true);
    }
  }

  static Future<Map<String, dynamic>?> getPreEmergencySoundState() async {
    final prefs = await SharedPreferences.getInstance();
    if (prefs.getBool(_keyHasPreEmergencySound) == true) {
      return {
        'volume': prefs.getInt(_keyPreEmergencyVolume),
        'muted': prefs.getBool(_keyPreEmergencyMuted) ?? false,
      };
    }
    return null;
  }

  static Future<void> clearPreEmergencySoundState() async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.remove(_keyPreEmergencyVolume);
    await prefs.remove(_keyPreEmergencyMuted);
    await prefs.remove(_keyHasPreEmergencySound);
  }

  static Future<void> saveSoundSettings({int? volume, bool? muted}) async {
    final prefs = await SharedPreferences.getInstance();
    if (volume != null) {
      await prefs.setInt(_keySoundVolume, volume);
    }
    if (muted != null) {
      await prefs.setBool(_keySoundMuted, muted);
    }
  }

  static Future<Map<String, dynamic>> getSoundSettings() async {
    final prefs = await SharedPreferences.getInstance();
    return {
      'volume': prefs.getInt(_keySoundVolume),
      'muted': prefs.getBool(_keySoundMuted) ?? false,
    };
  }

  static Future<void> saveAutoSpeakSettings({
    bool? enabled,
    int? intervalMinutes,
    String? language,
  }) async {
    final prefs = await SharedPreferences.getInstance();
    if (enabled != null) {
      await prefs.setBool(_keyAutoSpeakEnabled, enabled);
    }
    if (intervalMinutes != null) {
      await prefs.setInt(_keyAutoSpeakInterval, intervalMinutes);
    }
    if (language != null) {
      await prefs.setString(_keyAutoSpeakLanguage, language);
    }
  }

  static Future<Map<String, dynamic>> getAutoSpeakSettings() async {
    final prefs = await SharedPreferences.getInstance();
    return {
      'enabled': prefs.getBool(_keyAutoSpeakEnabled) ?? true,
      'intervalMinutes': prefs.getInt(_keyAutoSpeakInterval) ?? 5,
      'language': prefs.getString(_keyAutoSpeakLanguage) ?? 'both',
    };
  }

  static Future<void> saveClockOffsetMs(int offsetMs) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setInt(_keyClockOffsetMs, offsetMs);
  }

  static Future<int> getClockOffsetMs() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getInt(_keyClockOffsetMs) ?? 0;
  }

  static Future<void> saveLastNightlyRestartDate(String dateStr) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyLastNightlyRestartDate, dateStr);
  }

  static Future<String?> getLastNightlyRestartDate() async {
    final prefs = await SharedPreferences.getInstance();
    return prefs.getString(_keyLastNightlyRestartDate);
  }

  static Future<void> saveCachedConfig(ResolvedConfig config) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_keyCachedConfig, jsonEncode(config.toJson()));
  }

  static Future<ResolvedConfig?> getCachedConfig() async {
    final prefs = await SharedPreferences.getInstance();
    final raw = prefs.getString(_keyCachedConfig);
    if (raw != null) {
      try {
        final decoded = jsonDecode(raw);
        return ResolvedConfig.fromJson(decoded);
      } catch (_) {}
    }
    return null;
  }

  static Future<void> enqueueTvLog(Map<String, dynamic> entry) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final existingRaw = prefs.getString(_keyPendingTvLogs);
      final List<dynamic> list = existingRaw != null ? (jsonDecode(existingRaw) as List<dynamic>) : [];
      list.add(entry);
      if (list.length > 50) {
        list.removeRange(0, list.length - 50);
      }
      await prefs.setString(_keyPendingTvLogs, jsonEncode(list));
    } catch (_) {}
  }

  static Future<List<Map<String, dynamic>>> consumePendingTvLogs() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final List<Map<String, dynamic>> out = [];
      final nativeCrashRaw = prefs.getString(_keyPendingNativeCrash);
      if (nativeCrashRaw != null && nativeCrashRaw.trim().isNotEmpty) {
        await prefs.remove(_keyPendingNativeCrash);
        try {
          final parsed = jsonDecode(nativeCrashRaw);
          if (parsed is Map) out.add(Map<String, dynamic>.from(parsed));
        } catch (_) {}
      }
      final existingRaw = prefs.getString(_keyPendingTvLogs);
      if (existingRaw != null && existingRaw.trim().isNotEmpty) {
        await prefs.remove(_keyPendingTvLogs);
        try {
          final list = jsonDecode(existingRaw) as List<dynamic>;
          for (final item in list) {
            if (item is Map) out.add(Map<String, dynamic>.from(item));
          }
        } catch (_) {}
      }
      return out;
    } catch (_) {
      return [];
    }
  }
}
