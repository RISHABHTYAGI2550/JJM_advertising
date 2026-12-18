import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:jjm_tv/core/config/app_config.dart';
import 'package:jjm_tv/core/network/api_service.dart';
import 'package:jjm_tv/core/storage/storage_service.dart';
import 'package:jjm_tv/core/websocket/socket_service.dart';
import 'package:jjm_tv/screens/pairing/pairing_view.dart';
import 'package:shared_preferences/shared_preferences.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    SharedPreferences.setMockInitialValues({});
    ApiService.resetForTest();
    SocketService.disableConnectionForTest = true;
  });

  tearDown(() {
    SocketService.disableConnectionForTest = false;
    SocketService.disconnect();
    ApiService.resetForTest();
  });

  group('AppConfig URL rules', () {
    test('defaults to production HTTPS backend without duplicates', () {
      expect(AppConfig.defaultBackendUrl, 'https://tvads.jjmhospitalkashipur.com');
      expect(AppConfig.normalizeBaseUrl('https://tvads.jjmhospitalkashipur.com/// '), 'https://tvads.jjmhospitalkashipur.com');
      expect(
        AppConfig.candidateUrls.where((u) => u == AppConfig.defaultBackendUrl).length,
        1,
      );
      if (!kDebugMode) {
        expect(AppConfig.candidateUrls, [AppConfig.defaultBackendUrl]);
      }
    });

    test('resolves relative, localhost, and legacy upload URLs to configured base URL', () {
      const base = 'https://tvads.jjmhospitalkashipur.com';
      expect(
        AppConfig.resolveMediaUrl('/uploads/media/poster.png', base),
        'https://tvads.jjmhospitalkashipur.com/uploads/media/poster.png',
      );
      expect(
        AppConfig.resolveMediaUrl('http://localhost:5000/uploads/media/ad.mp4?v=2', base),
        'https://tvads.jjmhospitalkashipur.com/uploads/media/ad.mp4?v=2',
      );
      expect(
        AppConfig.resolveMediaUrl('http://10.0.2.2:5000/uploads/media/ad.jpg', base),
        'https://tvads.jjmhospitalkashipur.com/uploads/media/ad.jpg',
      );
      expect(
        AppConfig.resolveMediaUrl('https://old-app.onrender.com/uploads/media/banner.png', base),
        'https://tvads.jjmhospitalkashipur.com/uploads/media/banner.png',
      );
      expect(
        AppConfig.resolveMediaUrl('https://cdn.example.com/image.png', base),
        'https://cdn.example.com/image.png',
      );
    });
  });

  group('StorageService startup URL cleanup', () {
    test('replaces old Render/localhost URL while preserving pairing credentials', () async {
      SharedPreferences.setMockInitialValues({
        'backend_url': 'https://jjm-advertising.onrender.com',
        'screen_id': 'SCR-101',
        'device_token': 'DEV-ABC',
        'cached_display_config': '{"screenId":"SCR-101"}',
      });

      final replaced = await StorageService.syncBackendUrlWithConfig();
      expect(replaced, isTrue);

      expect(await StorageService.getBackendUrl(), AppConfig.defaultBackendUrl);
      expect(await StorageService.getCachedConfig(), isNull);
      final creds = await StorageService.getCredentials();
      expect(creds, {'screenId': 'SCR-101', 'deviceToken': 'DEV-ABC'});
    });

    test('keeps cached config when saved URL matches configured URL', () async {
      SharedPreferences.setMockInitialValues({
        'backend_url': 'https://tvads.jjmhospitalkashipur.com',
        'screen_id': 'SCR-101',
        'device_token': 'DEV-ABC',
      });

      final replaced = await StorageService.syncBackendUrlWithConfig();
      expect(replaced, isFalse);
      expect(await StorageService.getBackendUrl(), AppConfig.defaultBackendUrl);
    });
  });

  group('ApiService single-URL & unknown pairing detection', () {
    test('never switches to another server when health check or pairing fails', () async {
      SharedPreferences.setMockInitialValues({
        'backend_url': 'https://old-server.onrender.com',
      });

      final requestedUris = <Uri>[];
      ApiService.setHttpClientForTest(MockClient((req) async {
        requestedUris.add(req.url);
        return http.Response('Service Unavailable', 503);
      }));

      final baseUrl = await ApiService.getBaseUrl();
      expect(baseUrl, 'https://tvads.jjmhospitalkashipur.com');
      expect(await StorageService.getBackendUrl(), 'https://tvads.jjmhospitalkashipur.com');

      final healthy = await ApiService.checkHealth();
      expect(healthy, isFalse);

      final pairing = await ApiService.requestPairingSession();
      expect(pairing, isNull);

      // Every single HTTP call stayed strictly on the configured host
      expect(requestedUris.length, 2);
      for (final uri in requestedUris) {
        expect(uri.host, 'tvads.jjmhospitalkashipur.com');
        expect(uri.scheme, 'https');
      }
      expect(await StorageService.getBackendUrl(), 'https://tvads.jjmhospitalkashipur.com');
    });

    test('reconcileState distinguishes backend 404 unknown pairing from proxy 502 error', () async {
      ApiService.setHttpClientForTest(MockClient((req) async {
        expect(req.url.toString(), 'https://tvads.jjmhospitalkashipur.com/api/display/OLD-SCR/reconcile');
        return http.Response(
          jsonEncode({'success': false, 'message': 'Screen not registered'}),
          404,
        );
      }));

      final unknownResult = await ApiService.reconcileState(screenId: 'OLD-SCR');
      expect(unknownResult, isNotNull);
      expect(unknownResult!.isUnknownPairing, isTrue);
      expect(unknownResult.errorMessage, 'Screen not registered');

      // Now simulate nginx 502/404 HTML page during deploy/outage -> returns null (keep credentials & retry)
      ApiService.setHttpClientForTest(MockClient((req) async {
        return http.Response('<html><body>502 Bad Gateway</body></html>', 404);
      }));
      final proxyErrorResult = await ApiService.reconcileState(screenId: 'OLD-SCR');
      expect(proxyErrorResult, isNull);
    });
  });

  testWidgets('PairingView displays noticeMessage banner when redirected from unknown pairing', (tester) async {
    ApiService.setHttpClientForTest(MockClient((req) async {
      if (req.url.path == '/api/screens/pair-session') {
        return http.Response(jsonEncode({'session': {'pairingCode': '654321'}}), 200);
      }
      if (req.url.path == '/api/display/settings') {
        return http.Response(jsonEncode({'success': true, 'settings': {}}), 200);
      }
      return http.Response('{}', 404);
    }));

    await tester.pumpWidget(
      const MaterialApp(
        home: PairingView(
          noticeMessage: 'Previous pairing is unknown on https://tvads.jjmhospitalkashipur.com.',
        ),
      ),
    );
    await tester.pump();
    await tester.pump();

    expect(
      find.text('Previous pairing is unknown on https://tvads.jjmhospitalkashipur.com.'),
      findsOneWidget,
    );
    expect(find.text('654  321'), findsOneWidget);

    await tester.pumpWidget(const SizedBox());
    await tester.pump();
  });

  group('TV Crash & Audit Telemetry buffering', () {
    test('consumes native crash log and enqueued TV events cleanly', () async {
      SharedPreferences.setMockInitialValues({
        'pending_tv_crash_log': jsonEncode({
          'eventType': 'APP_CRASH',
          'severity': 'error',
          'category': 'crash',
          'details': 'Simulated native crash',
        }),
      });

      await StorageService.enqueueTvLog({
        'eventType': 'APP_START',
        'severity': 'info',
        'category': 'lifecycle',
        'details': 'App booted',
      });

      final consumed = await StorageService.consumePendingTvLogs();
      expect(consumed.length, 2);
      expect(consumed[0]['eventType'], 'APP_CRASH');
      expect(consumed[1]['eventType'], 'APP_START');

      final secondRead = await StorageService.consumePendingTvLogs();
      expect(secondRead, isEmpty);
    });

    test('submitTvLogs posts batch logs to display logs endpoint with device token', () async {
      String? capturedPath;
      Map<String, dynamic>? capturedBody;

      ApiService.setHttpClientForTest(MockClient((req) async {
        capturedPath = req.url.path;
        capturedBody = jsonDecode(req.body) as Map<String, dynamic>;
        return http.Response(jsonEncode({'success': true, 'count': 1}), 201);
      }));

      final ok = await ApiService.submitTvLogs(
        screenId: 'SCR-501',
        deviceToken: 'DEV-TOK-501',
        logs: [
          {'eventType': 'TV_SLEEP', 'details': 'Dashboard enabled sleep mode'},
        ],
      );

      expect(ok, isTrue);
      expect(capturedPath, '/api/display/SCR-501/logs');
      expect(capturedBody?['deviceToken'], 'DEV-TOK-501');
      expect((capturedBody?['logs'] as List).length, 1);
    });
  });
}
