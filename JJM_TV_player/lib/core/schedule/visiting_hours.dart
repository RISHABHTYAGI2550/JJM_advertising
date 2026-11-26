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

  String nextVisit = 'Not scheduled';
  if (visitingDays.isNotEmpty && slots.isNotEmpty) {
    if (visitingDays.contains(istWeekday)) {
      final upcomingToday = slots.where((s) => s.startMin > istMinutes).toList();
      if (upcomingToday.isNotEmpty) {
        nextVisit = 'Today, ${_format12Hour(upcomingToday.first.startMin)}';
      }
    }
    if (nextVisit == 'Not scheduled') {
      final firstSlot = slots.first;
      for (int offset = 1; offset <= 7; offset++) {
        final candidateDay = (istWeekday + offset) % 7;
        if (visitingDays.contains(candidateDay)) {
          final dayLabel = offset == 1 ? 'Tomorrow' : _dayNames[candidateDay];
          nextVisit = '$dayLabel, ${_format12Hour(firstSlot.startMin)}';
          break;
        }
      }
    }
  }

  final leaveEnabled = doctorSettings['leaveEnabled'] == true;
  final leaveFrom = doctorSettings['leaveFrom']?.toString().trim();
  final leaveTill = doctorSettings['leaveTill']?.toString().trim();
  final fromLabel = _formatLeaveDate(leaveFrom);
  final tillLabel = _formatLeaveDate(leaveTill);

  if (leaveEnabled &&
      _isValidDateStr(leaveFrom) &&
      _isValidDateStr(leaveTill) &&
      leaveFrom!.compareTo(leaveTill!) <= 0 &&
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
