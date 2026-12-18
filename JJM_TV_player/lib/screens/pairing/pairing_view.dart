import 'dart:async';
import 'package:flutter/material.dart';
import '../../core/config/app_config.dart';
import '../../core/native/kiosk_channel.dart';
import '../../core/network/api_service.dart';
import '../../core/storage/storage_service.dart';
import '../../core/websocket/socket_service.dart';
import '../../models/display_models.dart';
import '../display/display_engine.dart';

class PairingView extends StatefulWidget {
  final String? noticeMessage;

  const PairingView({super.key, this.noticeMessage});

  @override
  State<PairingView> createState() => _PairingViewState();
}

class _PairingViewState extends State<PairingView> {
  String _pairingCode = "------";
  bool _isLoading = true;
  String _statusMessage = "Connecting to Hospital Control Server...";
  String _hospitalName = "JJM HOSPITAL";
  String _hospitalBranch = "DIGITAL SIGNAGE & QUEUE DISPLAY PLAYER";
  bool _isServerConnected = false;
  bool _isRetrying = false; // Guard: prevent concurrent background retries
  bool _isNavigatingToDisplay = false;
  bool _isDefaultLauncher = true;
  int _retryBackoffSeconds = 3;
  int? _socketSessionToken;
  Timer? _refreshTimer;
  Timer? _autoRetryTimer;

  // JJM Hospital Signature Palette
  static const Color _primaryPurple = Color(0xFF6B3A8A);
  static const Color _accentPurple = Color(0xFF9D6BBA);
  static const Color _lightPurple = Color(0xFFC084FC);
  static const Color _bgDark = Color(0xFF0D0B18);
  static const Color _cardBg = Color(0xFF181528);

  @override
  void initState() {
    super.initState();
    _initPairing();
    _checkLauncherStatus();
  }

  Future<void> _checkLauncherStatus() async {
    final isDefault = await KioskChannel.isDefaultLauncher();
    if (mounted) {
      setState(() => _isDefaultLauncher = isDefault);
    }
  }

  @override
  void dispose() {
    _refreshTimer?.cancel();
    _autoRetryTimer?.cancel();
    SocketService.disconnect(onlyIfSessionToken: _socketSessionToken);
    super.dispose();
  }

  void _scheduleBackgroundRetry() {
    _autoRetryTimer?.cancel();
    if (!mounted || (_isServerConnected && _pairingCode != "------")) return;
    final delaySec = _retryBackoffSeconds;
    _retryBackoffSeconds = (_retryBackoffSeconds * 2).clamp(3, 30);
    _autoRetryTimer = Timer(Duration(seconds: delaySec), () {
      if ((_pairingCode == "------" || !_isServerConnected) && mounted) {
        _silentBackgroundRetry();
      }
    });
  }

  Future<void> _silentBackgroundRetry() async {
    if (_isServerConnected && _pairingCode != "------") return;
    if (_isRetrying) return; // Already in-flight, skip
    _isRetrying = true;
    try {
      final session = await ApiService.requestPairingSession();
      if (session != null && session['pairingCode'] != null && mounted) {
        _retryBackoffSeconds = 3;
        final publicSettings = await ApiService.fetchPublicSettings();
        if (publicSettings != null && mounted) {
          setState(() {
            _hospitalName = (publicSettings['hospitalName']?.toString().trim().isNotEmpty == true)
                ? publicSettings['hospitalName'].toString().trim().toUpperCase()
                : _hospitalName;
            _hospitalBranch = (publicSettings['hospitalBranch']?.toString().trim().isNotEmpty == true)
                ? publicSettings['hospitalBranch'].toString().trim().toUpperCase()
                : _hospitalBranch;
          });
        }
        await _applyPairingSession(session);
      } else if (mounted) {
        setState(() {
          _isServerConnected = false;
          _statusMessage =
              "Unable to reach ${AppConfig.defaultBackendUrl}. Retrying in ${_retryBackoffSeconds}s...";
        });
        _scheduleBackgroundRetry();
      }
    } finally {
      _isRetrying = false;
    }
  }

  Future<void> _initPairing({bool resetBackoff = false}) async {
    if (resetBackoff) {
      _retryBackoffSeconds = 3;
    }
    _autoRetryTimer?.cancel();
    if (!mounted) return;
    setState(() {
      _isLoading = true;
      _statusMessage = "Connecting to ${AppConfig.defaultBackendUrl}...";
    });

    final session = await ApiService.requestPairingSession();

    if (session != null && session['pairingCode'] != null) {
      _retryBackoffSeconds = 3;
      final publicSettings = await ApiService.fetchPublicSettings();
      if (mounted) {
        if (publicSettings != null) {
          setState(() {
            _hospitalName = (publicSettings['hospitalName']?.toString().trim().isNotEmpty == true)
                ? publicSettings['hospitalName'].toString().trim().toUpperCase()
                : _hospitalName;
            _hospitalBranch = (publicSettings['hospitalBranch']?.toString().trim().isNotEmpty == true)
                ? publicSettings['hospitalBranch'].toString().trim().toUpperCase()
                : _hospitalBranch;
          });
        }
        await _applyPairingSession(session);
      }
    } else {
      if (mounted) {
        setState(() {
          _isLoading = false;
          _isServerConnected = false;
          _statusMessage =
              "Cannot reach ${AppConfig.defaultBackendUrl}. Retrying in ${_retryBackoffSeconds}s...";
        });
        _scheduleBackgroundRetry();
      }
    }
  }

  Future<void> _applyPairingSession(Map<String, dynamic> session) async {
    final code = session['pairingCode'].toString();
    setState(() {
      _pairingCode = code;
      _isLoading = false;
      _isServerConnected = true;
      _statusMessage = "Ready! Enter this code in Admin Panel ➔ Screens to activate.";
    });

    // Connect socket to listen for immediate pairing event
    final token = await SocketService.init(
      pairingCode: code,
      onPaired: (data) async {
        if (_isNavigatingToDisplay || !mounted) return;
        if (data['screen'] != null && data['deviceToken'] != null) {
          _isNavigatingToDisplay = true;
          _refreshTimer?.cancel();
          _autoRetryTimer?.cancel();

          final screenId = data['screen']['id'];
          final token = data['deviceToken'];
          await StorageService.saveCredentials(screenId: screenId, deviceToken: token);

          ResolvedConfig? config;
          if (data['config'] != null) {
            config = ResolvedConfig.fromJson(data['config']);
            await StorageService.saveCachedConfig(config);
          }

          SocketService.disconnect(onlyIfSessionToken: _socketSessionToken);

          if (mounted) {
            Navigator.of(context).pushReplacement(
              MaterialPageRoute(
                builder: (_) => DisplayEngine(screenId: screenId, initialConfig: config),
              ),
            );
          }
        }
      },
    );

    if (!mounted) {
      SocketService.disconnect(onlyIfSessionToken: token);
      return;
    }
    _socketSessionToken = token;

    // Auto-refresh pairing code every 14 minutes
    _refreshTimer?.cancel();
    _refreshTimer = Timer.periodic(const Duration(minutes: 14), (_) {
      _initPairing();
    });
  }

  @override
  Widget build(BuildContext context) {
    final formattedCode = _pairingCode.length == 6
        ? "${_pairingCode.substring(0, 3)}  ${_pairingCode.substring(3)}"
        : _pairingCode;

    return Scaffold(
      backgroundColor: _bgDark,
      body: Stack(
        children: [
          // Background Gradient Orbs in JJM Purple
          Positioned(
            top: -120,
            right: -120,
            child: Container(
              width: 450,
              height: 450,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: _primaryPurple.withValues(alpha: 0.18),
              ),
            ),
          ),
          Positioned(
            bottom: -120,
            left: -120,
            child: Container(
              width: 450,
              height: 450,
              decoration: BoxDecoration(
                shape: BoxShape.circle,
                color: _accentPurple.withValues(alpha: 0.14),
              ),
            ),
          ),

          Center(
            child: SingleChildScrollView(
              padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 10),
              child: Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  // Hospital Brand
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Container(
                        padding: const EdgeInsets.all(12),
                        decoration: BoxDecoration(
                          gradient: const LinearGradient(
                            colors: [_primaryPurple, _accentPurple],
                            begin: Alignment.topLeft,
                            end: Alignment.bottomRight,
                          ),
                          borderRadius: BorderRadius.circular(16),
                          boxShadow: [
                            BoxShadow(
                              color: _primaryPurple.withValues(alpha: 0.4),
                              blurRadius: 20,
                              offset: const Offset(0, 6),
                            )
                          ],
                        ),
                        child: const Icon(Icons.local_hospital_rounded, color: Colors.white, size: 32),
                      ),
                      const SizedBox(width: 12),
                      Flexible(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              _hospitalName,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 22,
                                fontWeight: FontWeight.w800,
                                letterSpacing: -0.5,
                              ),
                              softWrap: true,
                            ),
                            Text(
                              _hospitalBranch,
                              style: const TextStyle(
                                color: _lightPurple,
                                fontSize: 11,
                                fontWeight: FontWeight.w600,
                                letterSpacing: 1.2,
                              ),
                              softWrap: true,
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),

                  const SizedBox(height: 24),

                  // Pairing Code Card
                  Container(
                    width: 520,
                    padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 24),
                    decoration: BoxDecoration(
                      color: _cardBg,
                      borderRadius: BorderRadius.circular(24),
                      border: Border.all(color: _primaryPurple.withValues(alpha: 0.4), width: 1.5),
                      boxShadow: [
                        BoxShadow(
                          color: Colors.black.withValues(alpha: 0.6),
                          blurRadius: 40,
                          offset: const Offset(0, 15),
                        )
                      ],
                    ),
                    child: Column(
                      children: [
                        if (widget.noticeMessage != null && widget.noticeMessage!.trim().isNotEmpty) ...[
                          Container(
                            width: double.infinity,
                            padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                            margin: const EdgeInsets.only(bottom: 14),
                            decoration: BoxDecoration(
                              color: const Color(0xFFF59E0B).withValues(alpha: 0.14),
                              borderRadius: BorderRadius.circular(12),
                              border: Border.all(
                                color: const Color(0xFFF59E0B).withValues(alpha: 0.45),
                              ),
                            ),
                            child: Row(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                const Padding(
                                  padding: EdgeInsets.only(top: 1),
                                  child: Icon(
                                    Icons.info_outline_rounded,
                                    color: Color(0xFFFCD34D),
                                    size: 18,
                                  ),
                                ),
                                const SizedBox(width: 10),
                                Expanded(
                                  child: Text(
                                    widget.noticeMessage!,
                                    style: const TextStyle(
                                      color: Color(0xFFFDE68A),
                                      fontSize: 12,
                                      fontWeight: FontWeight.w600,
                                      height: 1.35,
                                    ),
                                  ),
                                ),
                              ],
                            ),
                          ),
                        ],
                        const Text(
                          "SCREEN PAIRING CODE",
                          style: TextStyle(
                            color: Color(0xFFB3B0C7),
                            fontSize: 14,
                            fontWeight: FontWeight.w700,
                            letterSpacing: 2.0,
                          ),
                        ),
                        const SizedBox(height: 14),

                        // The 6-digit Code
                        Container(
                          padding: const EdgeInsets.symmetric(horizontal: 24, vertical: 12),
                          decoration: BoxDecoration(
                            color: const Color(0xFF0F0D1C),
                            borderRadius: BorderRadius.circular(16),
                            border: Border.all(
                              color: _isServerConnected ? _accentPurple : const Color(0xFF3B3355),
                              width: 2,
                            ),
                          ),
                          child: _isLoading && _pairingCode == "------"
                              ? const SizedBox(
                                  height: 48,
                                  width: 48,
                                  child: CircularProgressIndicator(color: _accentPurple, strokeWidth: 3),
                                )
                              : Text(
                                  formattedCode,
                                  style: TextStyle(
                                    color: _isServerConnected ? _lightPurple : const Color(0xFF6B6582),
                                    fontSize: 40,
                                    fontWeight: FontWeight.w900,
                                    letterSpacing: 8.0,
                                    fontFamily: 'monospace',
                                  ),
                                ),
                        ),

                        const SizedBox(height: 20),

                        // Status line with connection dot
                        Row(
                          mainAxisAlignment: MainAxisAlignment.center,
                          children: [
                            Container(
                              width: 10,
                              height: 10,
                              decoration: BoxDecoration(
                                shape: BoxShape.circle,
                                color: _isServerConnected ? const Color(0xFF10B981) : const Color(0xFFF59E0B),
                              ),
                            ),
                            const SizedBox(width: 8),
                            Flexible(
                              child: Text(
                                _statusMessage,
                                textAlign: TextAlign.center,
                                style: TextStyle(
                                  color: _isServerConnected ? const Color(0xFFE2E8F0) : const Color(0xFFFDE68A),
                                  fontSize: 13,
                                  fontWeight: FontWeight.w500,
                                ),
                              ),
                            ),
                          ],
                        ),

                        const SizedBox(height: 20),
                        Divider(color: _primaryPurple.withValues(alpha: 0.2)),
                        const SizedBox(height: 16),

                        // 3-step Instructions
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            _buildStep("1", "Open Admin Panel", "on any hospital computer"),
                            const SizedBox(width: 16),
                            _buildStep("2", "Screens ➔ Pair", "click 'Pair New Screen'"),
                            const SizedBox(width: 16),
                            _buildStep("3", "Enter Code", "TV will auto-start queue"),
                          ],
                        ),
                      ],
                    ),
                  ),

                  const SizedBox(height: 16),

                  // Refresh Button & Default TV Launcher Setup
                  Row(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      TextButton.icon(
                        onPressed: () => _initPairing(resetBackoff: true),
                        icon: const Icon(Icons.refresh_rounded, color: Color(0xFF9D9AA8), size: 18),
                        label: const Text("Re-check Server", style: TextStyle(color: Color(0xFF9D9AA8))),
                      ),
                      if (!_isDefaultLauncher) ...[
                        const SizedBox(width: 12),
                        OutlinedButton.icon(
                          onPressed: () async {
                            await KioskChannel.openLauncherChooser();
                            await Future.delayed(const Duration(seconds: 1));
                            await _checkLauncherStatus();
                          },
                          style: OutlinedButton.styleFrom(
                            foregroundColor: _lightPurple,
                            side: BorderSide(color: _primaryPurple.withValues(alpha: 0.6)),
                          ),
                          icon: const Icon(Icons.home_outlined, size: 16),
                          label: const Text("Set Default TV Home", style: TextStyle(fontSize: 12)),
                        ),
                      ],
                    ],
                  ),

                  const SizedBox(height: 4),
                  Text(
                    "${AppConfig.defaultBackendUrl}  •  v${AppConfig.appVersion}",
                    style: const TextStyle(color: Color(0xFF6B6582), fontSize: 11),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _buildStep(String num, String title, String subtitle) {
    return Expanded(
      child: Container(
        padding: const EdgeInsets.all(8),
        decoration: BoxDecoration(
          color: const Color(0xFF0F0D1C).withValues(alpha: 0.7),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: _primaryPurple.withValues(alpha: 0.15)),
        ),
        child: Column(
          children: [
            Container(
              width: 24,
              height: 24,
              decoration: const BoxDecoration(
                gradient: LinearGradient(
                  colors: [_primaryPurple, _accentPurple],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                shape: BoxShape.circle,
              ),
              alignment: Alignment.center,
              child: Text(
                num,
                style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 13),
              ),
            ),
            const SizedBox(height: 8),
            Text(
              title,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Colors.white, fontWeight: FontWeight.bold, fontSize: 11),
            ),
            const SizedBox(height: 2),
            Text(
              subtitle,
              textAlign: TextAlign.center,
              style: const TextStyle(color: Color(0xFF8C889E), fontSize: 9),
            ),
          ],
        ),
      ),
    );
  }
}
