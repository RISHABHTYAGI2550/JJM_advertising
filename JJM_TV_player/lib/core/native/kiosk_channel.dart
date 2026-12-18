import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

class KioskChannel {
  static const MethodChannel _channel = MethodChannel('com.jjm.tv/kiosk');

  /// Remotely brings the TV app to front, overriding whatever is running on screen
  static Future<bool> bringToFront() async {
    if (kIsWeb) return true;
    try {
      final res = await _channel.invokeMethod<bool>('bringToFront');
      return res ?? true;
    } catch (e) {
      debugPrint('[KioskChannel] Failed to bring to front: $e');
      return false;
    }
  }

  /// Remotely minimizes/exits the app back to Android TV Home launcher
  static Future<bool> minimizeApp() async {
    if (kIsWeb) return true;
    try {
      final res = await _channel.invokeMethod<bool>('minimizeApp');
      return res ?? true;
    } catch (e) {
      debugPrint('[KioskChannel] Failed to minimize app: $e');
      return false;
    }
  }

  /// Checks if SYSTEM_ALERT_WINDOW ("Draw over other apps") is granted
  static Future<bool> checkOverlayPermission() async {
    if (kIsWeb) return true;
    try {
      final res = await _channel.invokeMethod<bool>('checkOverlayPermission');
      return res ?? true;
    } catch (_) {
      return true;
    }
  }

  /// Launches settings to grant overlay permission
  static Future<void> requestOverlayPermission() async {
    if (kIsWeb) return;
    try {
      await _channel.invokeMethod('requestOverlayPermission');
    } catch (_) {}
  }

  /// Toggles Android FLAG_KEEP_SCREEN_ON dynamically
  static Future<void> setKeepScreenOn(bool enabled) async {
    if (kIsWeb) return;
    try {
      await _channel.invokeMethod('setKeepScreenOn', {'enabled': enabled});
    } catch (_) {}
  }

  /// Checks whether JJM Hospital Signage is currently the default Android TV Home Launcher
  static Future<bool> isDefaultLauncher() async {
    if (kIsWeb) return true;
    try {
      final res = await _channel.invokeMethod<bool>('isDefaultLauncher');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Opens Android Home / Launcher chooser so staff can set this app as default on boot
  static Future<bool> openLauncherChooser() async {
    if (kIsWeb) return false;
    try {
      final res = await _channel.invokeMethod<bool>('openLauncherChooser');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Gets current system audio metrics: volume 0-100%, muted status, isVolumeFixed
  static Future<Map<String, dynamic>> getVolume() async {
    if (kIsWeb) return {'volume': 100, 'muted': false, 'isVolumeFixed': false};
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('getVolume');
      return res ?? {'volume': 100, 'muted': false, 'isVolumeFixed': false};
    } catch (e) {
      debugPrint('[KioskChannel] getVolume failed: $e');
      return {'volume': 100, 'muted': false, 'isVolumeFixed': false};
    }
  }

  /// Sets system stream music volume percentage 0-100%
  static Future<Map<String, dynamic>> setVolume(int volume) async {
    if (kIsWeb) return {'success': true, 'volume': volume, 'systemVolumeLocked': false, 'isVolumeFixed': false};
    try {
      final res = await _channel.invokeMapMethod<String, dynamic>('setVolume', {'volume': volume});
      return res ?? {'success': true, 'volume': volume, 'systemVolumeLocked': false, 'isVolumeFixed': false};
    } catch (e) {
      debugPrint('[KioskChannel] setVolume failed: $e');
      return {'success': false, 'error': e.toString(), 'systemVolumeLocked': true, 'isVolumeFixed': false};
    }
  }

  /// Sets system stream music mute state
  static Future<Map<String, dynamic>> setMute(bool muted) async {
    if (kIsWeb) return {'success': true, 'muted': muted, 'systemVolumeLocked': false, 'isVolumeFixed': false};
    try {
      final method = muted ? 'mute' : 'unmute';
      final res = await _channel.invokeMapMethod<String, dynamic>(method);
      return res ?? {'success': true, 'muted': muted, 'systemVolumeLocked': false, 'isVolumeFixed': false};
    } catch (e) {
      debugPrint('[KioskChannel] setMute failed: $e');
      return {'success': false, 'error': e.toString(), 'systemVolumeLocked': true, 'isVolumeFixed': false};
    }
  }

  /// Checks if hardware/system volume is fixed
  static Future<bool> isVolumeFixed() async {
    if (kIsWeb) return false;
    try {
      final res = await _channel.invokeMethod<bool>('isVolumeFixed');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Checks installed TTS voices (Hindi, English) on TV Android system
  static Future<Map<String, dynamic>> checkTtsVoices() async {
    if (kIsWeb) {
      return {'hindi': true, 'english': true, 'ready': true, 'engine': 'browser'};
    }
    try {
      final res = await _channel
          .invokeMapMethod<String, dynamic>('checkTtsVoices')
          .timeout(const Duration(seconds: 5));
      return res ?? {'hindi': false, 'english': false, 'ready': false, 'engine': 'unknown'};
    } catch (e) {
      debugPrint('[KioskChannel] checkTtsVoices failed: $e');
      return {'hindi': false, 'english': false, 'ready': false, 'error': e.toString()};
    }
  }

  /// Requests transient audio focus so ad/queue audio is ducked/silenced
  static Future<bool> requestAudioFocus() async {
    if (kIsWeb) return true;
    try {
      final res = await _channel.invokeMethod<bool>('requestAudioFocus');
      return res ?? false;
    } catch (_) {
      return false;
    }
  }

  /// Abandons transient audio focus to restore previous audio state
  static Future<bool> abandonAudioFocus() async {
    if (kIsWeb) return true;
    try {
      final res = await _channel.invokeMethod<bool>('abandonAudioFocus');
      return res ?? true;
    } catch (_) {
      return true;
    }
  }
}
