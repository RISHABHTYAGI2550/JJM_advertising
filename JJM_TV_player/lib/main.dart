import 'dart:async';
import 'dart:ui';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:wakelock_plus/wakelock_plus.dart';
import 'core/storage/storage_service.dart';
import 'models/display_models.dart';
import 'screens/pairing/pairing_view.dart';
import 'screens/display/display_engine.dart';

void _recordDartCrash(String source, Object error, StackTrace? stack) {
  try {
    final stackLines = stack?.toString().split('\n').take(6).join(' | ') ?? '';
    StorageService.enqueueTvLog({
      'eventType': 'APP_CRASH',
      'severity': 'error',
      'category': 'crash',
      'timestamp': DateTime.now().toUtc().toIso8601String(),
      'details': '[$source] ${error.toString()} ${stackLines.isNotEmpty ? "($stackLines)" : ""}'.trim(),
    });
  } catch (_) {}
}

void main() {
  runZonedGuarded(() async {
    WidgetsFlutterBinding.ensureInitialized();

    // Prevent large HD playlist images from exhausting Android TV RAM and causing silent OOM closes
    PaintingBinding.instance.imageCache.maximumSize = 25;
    PaintingBinding.instance.imageCache.maximumSizeBytes = 40 * 1024 * 1024;

    FlutterError.onError = (FlutterErrorDetails details) {
      FlutterError.presentError(details);
      _recordDartCrash('FlutterError', details.exception, details.stack);
    };

    PlatformDispatcher.instance.onError = (Object error, StackTrace stack) {
      _recordDartCrash('PlatformDispatcher', error, stack);
      return true;
    };

    ErrorWidget.builder = (FlutterErrorDetails details) {
      _recordDartCrash('WidgetBuild', details.exception, details.stack);
      return const ColoredBox(
        color: Color(0xFF0B1329),
        child: Center(
          child: Text(
            'Recovering hospital display...',
            style: TextStyle(color: Colors.white54, fontSize: 16),
          ),
        ),
      );
    };

    // Ensure any stale saved server URL is replaced on startup
    await StorageService.syncBackendUrlWithConfig();

    // Fullscreen TV Kiosk mode (hide navigation and status bars)
    await SystemChrome.setEnabledSystemUIMode(SystemUiMode.immersiveSticky);
    await SystemChrome.setPreferredOrientations([
      DeviceOrientation.landscapeLeft,
      DeviceOrientation.landscapeRight,
    ]);

    // Prevent TV from sleeping
    try {
      await WakelockPlus.enable();
    } catch (_) {}

    // Request Android SYSTEM_ALERT_WINDOW (Overlay) permission for background wake-ups
    try {
      const MethodChannel('com.jjm.tv/kiosk').invokeMethod('requestOverlayPermission');
    } catch (_) {}

    // Check existing pairing credentials
    final credentials = await StorageService.getCredentials();
    ResolvedConfig? cachedConfig;

    if (credentials != null) {
      cachedConfig = await StorageService.getCachedConfig();
    }

    runApp(JJMHospitalTVApp(
      initialScreenId: credentials?['screenId'],
      initialConfig: cachedConfig,
    ));
  }, (Object error, StackTrace stack) {
    _recordDartCrash('ZoneGuarded', error, stack);
  });
}

class JJMHospitalTVApp extends StatelessWidget {
  final String? initialScreenId;
  final ResolvedConfig? initialConfig;

  const JJMHospitalTVApp({
    super.key,
    this.initialScreenId,
    this.initialConfig,
  });

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'JJM Hospital Digital Signage',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        brightness: Brightness.dark,
        scaffoldBackgroundColor: const Color(0xFF0B1329),
        fontFamily: 'sans-serif',
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFF0284C7),
          secondary: Color(0xFF0D9488),
          surface: Color(0xFF1E293B),
        ),
      ),
      home: initialScreenId != null
          ? DisplayEngine(
              screenId: initialScreenId!,
              initialConfig: initialConfig,
            )
          : const PairingView(),
    );
  }
}
