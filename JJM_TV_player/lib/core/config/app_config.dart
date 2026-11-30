import 'package:flutter/foundation.dart';

class AppConfig {
  static const String appVersion = "2.1.0-PROD";
  static const String defaultFallbackQueue = "https://hms.jjmhospitalkashipur.com/qd";
  static const String _defaultProductionBackendUrl = "https://tvads.jjmhospitalkashipur.com";

  // Production live backend URL (configurable via build argument --dart-define=BACKEND_URL=...)
  static const String productionBackendUrl = String.fromEnvironment(
    'BACKEND_URL',
    defaultValue: _defaultProductionBackendUrl,
  );

  /// Normalizes a server base URL by trimming whitespace and trailing slashes.
  static String normalizeBaseUrl(String rawUrl) {
    return rawUrl.trim().replaceAll(RegExp(r'/+$'), '');
  }

  /// Authoritative backend base URL used by REST, Socket.IO, media URLs, and pairing.
  static String get defaultBackendUrl {
    final normalized = normalizeBaseUrl(productionBackendUrl);
    return normalized.isNotEmpty ? normalized : _defaultProductionBackendUrl;
  }

  /// Candidate hosts: release/profile builds use ONLY the configured production URL.
  /// Emulator/localhost entries exist only in debug builds.
  static List<String> get candidateUrls {
    final primary = defaultBackendUrl;
    if (!kDebugMode) {
      return [primary];
    }
    return <String>{
      primary,
      "http://10.0.2.2:5000", // Android Emulator Loopback (debug only)
      "http://localhost:5000", // Local fallback (debug only)
    }.toList();
  }

  /// Resolves a playlist or campaign media URL against [baseUrl].
  /// Keeps legitimate external URLs intact while normalizing relative paths
  /// and rewriting legacy local/Render upload URLs to the single configured server.
  static String resolveMediaUrl(String? rawUrl, [String? baseUrl]) {
    if (rawUrl == null || rawUrl.isEmpty) return '';
    final String url = rawUrl.trim();
    final String base = normalizeBaseUrl(
      (baseUrl != null && baseUrl.isNotEmpty) ? baseUrl : defaultBackendUrl,
    );
    if (base.isEmpty) return url;

    if (url.startsWith('/')) {
      return '$base$url';
    }

    final parsed = Uri.tryParse(url);
    final serverUri = Uri.tryParse(base);
    if (parsed != null && parsed.hasScheme && serverUri != null && serverUri.host.isNotEmpty) {
      final hostLower = parsed.host.toLowerCase();
      final bool isLocalHost =
          hostLower == 'localhost' || hostLower == '127.0.0.1' || hostLower == '10.0.2.2';
      final bool isLegacyUploadHost =
          hostLower.endsWith('.onrender.com') && parsed.path.startsWith('/uploads/');
      if (isLocalHost || isLegacyUploadHost) {
        final String pathAndQuery =
            '${parsed.path}${parsed.hasQuery ? '?${parsed.query}' : ''}';
        final String normalizedPath =
            pathAndQuery.startsWith('/') ? pathAndQuery : '/$pathAndQuery';
        return '$base$normalizedPath';
      }
    }
    return url;
  }
}
