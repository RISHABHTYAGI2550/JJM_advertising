import 'dart:async';

class QueueMonitor {
  DateTime _lastUpdate = DateTime.now();
  int staleThresholdSeconds;
  bool _isConnected = true;
  bool _isPaused = false;
  Timer? _freshnessTimer;
  Function()? onStaleDetected;
  Function(bool isConnected)? onConnectionChanged;

  QueueMonitor({
    this.staleThresholdSeconds = 180,
    this.onStaleDetected,
    this.onConnectionChanged,
  }) {
    startMonitoring();
  }

  DateTime get lastUpdate => _lastUpdate;
  bool get isConnected => _isConnected;
  bool get isPaused => _isPaused;

  bool get isStale {
    if (_isPaused) return false;
    final diff = DateTime.now().difference(_lastUpdate).inSeconds;
    return diff > staleThresholdSeconds;
  }

  int get ageInSeconds {
    return DateTime.now().difference(_lastUpdate).inSeconds;
  }

  void setPaused(bool paused) {
    if (_isPaused == paused) return;
    _isPaused = paused;
    if (!paused) {
      // Reset freshness window when resuming so we don't fire stale immediately
      _lastUpdate = DateTime.now();
      _setConnected(true);
    }
  }

  void notifyQueueUpdated() {
    _lastUpdate = DateTime.now();
    _setConnected(true);
  }

  void notifyConnectionError() {
    if (_isPaused) return;
    _setConnected(false);
  }

  void _setConnected(bool connected) {
    if (_isConnected != connected) {
      _isConnected = connected;
      onConnectionChanged?.call(_isConnected);
    }
  }

  void updateThreshold(int seconds) {
    if (seconds > 0) {
      staleThresholdSeconds = seconds;
    }
  }

  void startMonitoring() {
    _freshnessTimer?.cancel();
    _freshnessTimer = Timer.periodic(const Duration(seconds: 15), (_) {
      if (!_isPaused && isStale) {
        onStaleDetected?.call();
      }
    });
  }

  void dispose() {
    _freshnessTimer?.cancel();
    _freshnessTimer = null;
  }
}
