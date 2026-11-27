import '../../models/display_models.dart';

class DoctorScheduleEvaluation {
  final String status; // 'ON_LEAVE', 'OFF_HOURS', or 'AVAILABLE'
  final String title;
  final String message;
  final String timing;
  final String next;
  final bool showTiming;

  const DoctorScheduleEvaluation({
    required this.status,
    required this.title,
    required this.message,
    required this.timing,
    required this.next,
    this.showTiming = false,
  });
}

class _ParsedSlot {
  final String start;
  final String end;
  final int startMin;
  final int endMin;

  const _ParsedSlot(this.start, this.end, this.startMin, this.endMin);
}

const _defaultDays = [1, 2, 3, 4, 5, 6];
const _defaultTitle = 'Doctor Not Available';
const _defaultMessage = '{doctor} is not available right now. Next visit: {next}';
const _defaultLeaveTitle = 'Doctor On Leave';
const _defaultLeaveMessage = '{doctor} is on leave from {from} to {till}.';
const _dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const _dayShorts = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const _monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

int? _parseTimeToMinutes(String? hhmm) {
  if (hhmm == null) return null;
  final match = RegExp(r'^([01]\d|2[0-3]):([0-5]\d)$').firstMatch(hhmm.trim());
  if (match == null) return null;
  final h = int.parse(match.group(1)!);
  final m = int.parse(match.group(2)!);
  return h * 60 + m;
}

String _format12Hour(int totalMinutes) {
  final hours24 = (totalMinutes ~/ 60) % 24;
  final minutes = totalMinutes % 60;
  final period = hours24 >= 12 ? 'PM' : 'AM';
  final hours12 = hours24 % 12 == 0 ? 12 : hours24 % 12;
  return '$hours12:${minutes.toString().padLeft(2, '0')} $period';
}

bool _isValidDateStr(String? value) {
  if (value == null) return false;
  return RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(value.trim());
}

String _formatLeaveDate(String? yyyyMmDd) {
  if (!_isValidDateStr(yyyyMmDd)) return '';
  final parts = yyyyMmDd!.trim().split('-');
  final y = parts[0];
  final m = int.tryParse(parts[1]) ?? 1;
  final d = parts[2];
  final month = (m >= 1 && m <= 12) ? _monthNames[m - 1] : '';
  return '$d $month $y';
}

String _applyPlaceholders(
  String template,
  String doctor,
  String department,
  String timing,
  String next,
  String from,
  String till,
) {
  return template
      .replaceAll('{doctor}', doctor)
      .replaceAll('{department}', department)
      .replaceAll('{timing}', timing)
      .replaceAll('{next}', next)
      .replaceAll('{from}', from)
      .replaceAll('{till}', till);
}

int computeClockOffsetMs(String? serverTimeIso, {DateTime? deviceNowUtc}) {
  if (serverTimeIso == null || serverTimeIso.trim().isEmpty) return 0;
  final parsed = DateTime.tryParse(serverTimeIso.trim());
  if (parsed == null) return 0;
  final device = (deviceNowUtc ?? DateTime.now()).toUtc();
  return parsed.toUtc().millisecondsSinceEpoch - device.millisecondsSinceEpoch;
}

DateTime applyClockOffset(DateTime deviceNowUtc, int offsetMs) {
  return DateTime.fromMillisecondsSinceEpoch(
    deviceNowUtc.toUtc().millisecondsSinceEpoch + offsetMs,
    isUtc: true,
  );
}

/// Evaluates settings['doctor'] in Asia/Kolkata (UTC+05:30).
/// Priority: ON_LEAVE > OFF_HOURS > AVAILABLE.
/// Leave is active from 00:00 IST on leaveFrom through 23:59 IST on leaveTill.
/// Visiting slot start is inclusive; end is exclusive.
DoctorScheduleEvaluation evaluateDoctorSchedule(
  dynamic doctorSettings, {
  DateTime? nowUtc,
}) {
  if (doctorSettings is! Map) {
    return const DoctorScheduleEvaluation(
      status: 'AVAILABLE',
      title: _defaultTitle,
      message: _defaultMessage,
      timing: 'Not configured',
      next: 'Not scheduled',
      showTiming: false,
    );
  }

  final scheduleEnabled = doctorSettings['scheduleEnabled'] == true;
  final doctorName = (doctorSettings['name']?.toString() ?? '').trim();
  final deptName = (doctorSettings['departmentName']?.toString() ?? '').trim();
  final doctorLabel = doctorName.isNotEmpty ? doctorName : (deptName.isNotEmpty ? deptName : 'Doctor');
  final departmentLabel = deptName.isNotEmpty ? deptName : 'Department';

  final rawDays = doctorSettings['visitingDays'];
  final List<int> visitingDays = rawDays is List
      ? rawDays.map((e) => int.tryParse(e.toString()) ?? -1).where((d) => d >= 0 && d <= 6).toList()
      : _defaultDays;

  final rawSlots = doctorSettings['visitingSlots'];
  final List<_ParsedSlot> slots = [];
  if (rawSlots is List) {
    for (final s in rawSlots) {
      if (s is Map) {
        final start = s['start']?.toString() ?? '';
        final end = s['end']?.toString() ?? '';
        final startMin = _parseTimeToMinutes(start);
        final endMin = _parseTimeToMinutes(end);
        if (startMin != null && endMin != null && endMin > startMin) {
          slots.add(_ParsedSlot(start, end, startMin, endMin));
        }
      }
    }
  }
  slots.sort((a, b) => a.startMin.compareTo(b.startMin));

  final regularTiming = slots.isEmpty
      ? 'Not configured'
      : slots.map((s) => '${_format12Hour(s.startMin)} – ${_format12Hour(s.endMin)}').join(', ');

  // Asia/Kolkata is fixed UTC+05:30 with no DST
  final istNow = (nowUtc ?? DateTime.now()).toUtc().add(const Duration(hours: 5, minutes: 30));
  final istDateStr =
      '${istNow.year.toString().padLeft(4, '0')}-${istNow.month.toString().padLeft(2, '0')}-${istNow.day.toString().padLeft(2, '0')}';
  final istWeekday = istNow.weekday % 7; // Sunday=7 -> 0, Monday=1 -> 1, ..., Saturday=6 -> 6
  final istMinutes = istNow.hour * 60 + istNow.minute;

  final leaveEnabled = doctorSettings['leaveEnabled'] == true;
  final leaveFrom = doctorSettings['leaveFrom']?.toString().trim() ?? '';
  final leaveTill = doctorSettings['leaveTill']?.toString().trim() ?? '';
  final bool hasLeaveWindow = leaveEnabled &&
      _isValidDateStr(leaveFrom) &&
      _isValidDateStr(leaveTill) &&
      leaveFrom.compareTo(leaveTill) <= 0 &&
      istDateStr.compareTo(leaveTill) <= 0;

  bool isDateCoveredByLeave(String dateStr) {
    if (!hasLeaveWindow) return false;
    return dateStr.compareTo(leaveFrom) >= 0 && dateStr.compareTo(leaveTill) <= 0;
  }

  String nextVisit = 'Not scheduled';
  if (visitingDays.isNotEmpty && slots.isNotEmpty) {
    final bool todayOnLeave = isDateCoveredByLeave(istDateStr);
    if (!todayOnLeave && visitingDays.contains(istWeekday)) {
      final upcomingToday = slots.where((s) => s.startMin > istMinutes).toList();
      if (upcomingToday.isNotEmpty) {
        nextVisit = 'Today, ${_format12Hour(upcomingToday.first.startMin)}';
      }
    }
    if (nextVisit == 'Not scheduled') {
      final firstSlot = slots.first;
      bool skippedAnyLeaveDay = todayOnLeave;
      final istMidnightUtc = DateTime.utc(istNow.year, istNow.month, istNow.day);
      for (int offset = 1; offset <= 400; offset++) {
        final candidateDt = istMidnightUtc.add(Duration(days: offset));
        final candidateDateStr =
            '${candidateDt.year.toString().padLeft(4, '0')}-${candidateDt.month.toString().padLeft(2, '0')}-${candidateDt.day.toString().padLeft(2, '0')}';
        if (isDateCoveredByLeave(candidateDateStr)) {
          skippedAnyLeaveDay = true;
          continue;
        }
        final candidateDay = candidateDt.weekday % 7;
        if (visitingDays.contains(candidateDay)) {
          final timeLabel = _format12Hour(firstSlot.startMin);
          if (offset == 1) {
            nextVisit = 'Tomorrow, $timeLabel';
          } else if (offset <= 6 || (offset == 7 && !skippedAnyLeaveDay)) {
            nextVisit = '${_dayNames[candidateDay]}, $timeLabel';
          } else {
            final monthLabel = _monthNames[candidateDt.month - 1];
            nextVisit =
                '${_dayShorts[candidateDay]}, ${candidateDt.day.toString().padLeft(2, '0')} $monthLabel, $timeLabel';
          }
          break;
        }
      }
    }
  }

  final fromLabel = _formatLeaveDate(leaveFrom);
  final tillLabel = _formatLeaveDate(leaveTill);

  if (leaveEnabled &&
      _isValidDateStr(leaveFrom) &&
      _isValidDateStr(leaveTill) &&
      leaveFrom.compareTo(leaveTill) <= 0 &&
      istDateStr.compareTo(leaveFrom) >= 0 &&
      istDateStr.compareTo(leaveTill) <= 0) {
    final customTiming = (doctorSettings['leaveTimingText']?.toString() ?? '').trim();
    final leaveTiming = customTiming.isNotEmpty ? customTiming : (slots.isNotEmpty ? regularTiming : '');
    final rawLeaveTitle = (doctorSettings['leaveTitle']?.toString() ?? '').trim();
    final rawLeaveMessage = (doctorSettings['leaveMessage']?.toString() ?? '').trim();
    final effectiveTitle = rawLeaveTitle.isNotEmpty ? rawLeaveTitle : _defaultLeaveTitle;
    final effectiveMessage = rawLeaveMessage.isNotEmpty ? rawLeaveMessage : _defaultLeaveMessage;
    final showTiming = doctorSettings['leaveShowTiming'] != false && leaveTiming.isNotEmpty;

    return DoctorScheduleEvaluation(
      status: 'ON_LEAVE',
      title: _applyPlaceholders(
        effectiveTitle,
        doctorLabel,
        departmentLabel,
        leaveTiming.isNotEmpty ? leaveTiming : 'Not configured',
        nextVisit,
        fromLabel,
        tillLabel,
      ),
      message: _applyPlaceholders(
        effectiveMessage,
        doctorLabel,
        departmentLabel,
        leaveTiming.isNotEmpty ? leaveTiming : 'Not configured',
        nextVisit,
        fromLabel,
        tillLabel,
      ),
      timing: leaveTiming,
      next: nextVisit,
      showTiming: showTiming,
    );
  }

  final rawTitle = (doctorSettings['offHoursTitle']?.toString() ?? '').trim();
  final rawMessage = (doctorSettings['offHoursMessage']?.toString() ?? '').trim();
  final effectiveTitle = rawTitle.isNotEmpty ? rawTitle : _defaultTitle;
  final effectiveMessage = rawMessage.isNotEmpty ? rawMessage : _defaultMessage;

  final title = _applyPlaceholders(effectiveTitle, doctorLabel, departmentLabel, regularTiming, nextVisit, fromLabel, tillLabel);
  final message = _applyPlaceholders(effectiveMessage, doctorLabel, departmentLabel, regularTiming, nextVisit, fromLabel, tillLabel);

  if (!scheduleEnabled || visitingDays.isEmpty || slots.isEmpty) {
    return DoctorScheduleEvaluation(
      status: 'AVAILABLE',
      title: title,
      message: message,
      timing: regularTiming,
      next: nextVisit,
      showTiming: false,
    );
  }

  final isInSlot = visitingDays.contains(istWeekday) &&
      slots.any((s) => s.startMin <= istMinutes && istMinutes < s.endMin);

  return DoctorScheduleEvaluation(
    status: isInSlot ? 'AVAILABLE' : 'OFF_HOURS',
    title: title,
    message: message,
    timing: regularTiming,
    next: nextVisit,
    showTiming: false,
  );
}

PlaylistItem _createNoticeItem(int duration, int order, String seed) {
  return PlaylistItem(
    id: 'notice-$seed-$order',
    type: 'notice',
    title: 'Doctor Availability Notice',
    duration: duration > 0 ? duration : 20,
    order: order,
    muted: true,
  );
}

/// Builds the player's effective playlist from cached config items and locally evaluated doctor status.
/// Mirrors Admin_Website & backend logic: replaces queue items with notice items when unavailable,
/// inserts a 20s notice after any ad lacking a following queue/notice item, prevents consecutive notices
/// (including across loop wrap), and emits continuous notice when paused or without ads.
List<PlaylistItem> buildEffectivePlaylist(
  List<PlaylistItem> rawItems, {
  required String doctorStatus,
  bool isPaused = false,
  int defaultNoticeDuration = 20,
}) {
  final int fallbackDur = defaultNoticeDuration > 0 ? defaultNoticeDuration : 20;

  if (doctorStatus == 'AVAILABLE') {
    if (isPaused) {
      return [
        PlaylistItem(
          id: 'queue-paused-1',
          type: 'queue',
          title: 'Doctor Live Token Queue',
          duration: 30,
          order: 1,
        ),
      ];
    }
    if (rawItems.isEmpty) {
      return [
        PlaylistItem(
          id: 'queue-fallback-1',
          type: 'queue',
          title: 'Doctor Live Token Queue',
          duration: fallbackDur,
          order: 1,
        ),
      ];
    }
    return [
      for (int idx = 0; idx < rawItems.length; idx++)
        PlaylistItem(
          id: rawItems[idx].id,
          type: rawItems[idx].type,
          mediaId: rawItems[idx].mediaId,
          mediaUrl: rawItems[idx].mediaUrl,
          title: rawItems[idx].title,
          duration: rawItems[idx].duration > 0 ? rawItems[idx].duration : fallbackDur,
          order: idx + 1,
          muted: rawItems[idx].muted,
          sha256Hash: rawItems[idx].sha256Hash,
        ),
    ];
  }

  if (isPaused || rawItems.isEmpty) {
    return [_createNoticeItem(fallbackDur, 1, 'continuous')];
  }

  final List<PlaylistItem> result = [];
  for (int i = 0; i < rawItems.length; i++) {
    final item = rawItems[i];
    if (item.type == 'queue' || item.type == 'notice') {
      final dur = item.duration > 0 ? item.duration : fallbackDur;
      if (result.isEmpty || result.last.type != 'notice') {
        result.add(_createNoticeItem(dur, result.length + 1, '$i'));
      }
    } else {
      result.add(
        PlaylistItem(
          id: item.id,
          type: item.type,
          mediaId: item.mediaId,
          mediaUrl: item.mediaUrl,
          title: item.title,
          duration: item.duration > 0 ? item.duration : fallbackDur,
          order: result.length + 1,
          muted: item.muted,
          sha256Hash: item.sha256Hash,
        ),
      );
      final next = i + 1 < rawItems.length ? rawItems[i + 1] : null;
      if (next == null || (next.type != 'queue' && next.type != 'notice')) {
        result.add(_createNoticeItem(fallbackDur, result.length + 1, 'after-$i'));
      }
    }
  }

  if (result.length > 1 && result.first.type == 'notice' && result.last.type == 'notice') {
    result.removeLast();
  }

  final bool hasAds = result.any((it) => it.type != 'notice');
  if (!hasAds) {
    final dur = result.isNotEmpty && result.first.duration > 0 ? result.first.duration : fallbackDur;
    return [_createNoticeItem(dur, 1, 'only')];
  }

  return [
    for (int idx = 0; idx < result.length; idx++)
      PlaylistItem(
        id: result[idx].id,
        type: result[idx].type,
        mediaId: result[idx].mediaId,
        mediaUrl: result[idx].mediaUrl,
        title: result[idx].title,
        duration: result[idx].duration,
        order: idx + 1,
        muted: result[idx].muted,
        sha256Hash: result[idx].sha256Hash,
      ),
  ];
}

int resolvePlaylistIndexOnReset(int currentIndex, int nextLength) {
  if (nextLength <= 0) return 0;
  if (currentIndex < 0 || currentIndex >= nextLength) return 0;
  return currentIndex;
}
