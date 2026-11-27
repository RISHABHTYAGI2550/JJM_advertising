import 'package:flutter_test/flutter_test.dart';
import 'package:jjm_tv/core/schedule/visiting_hours.dart';
import 'package:jjm_tv/models/display_models.dart';

DateTime _ist(String isoWithoutOffset) {
  return DateTime.parse('$isoWithoutOffset+05:30').toUtc();
}

void main() {
  final baseDept = <String, dynamic>{
    'name': 'Pediatrics',
    'departmentName': 'Pediatrics',
    'scheduleEnabled': true,
    'visitingDays': [1, 2, 3, 4, 5, 6], // Mon - Sat
    'visitingSlots': [
      {'start': '09:00', 'end': '13:00'},
      {'start': '17:00', 'end': '20:00'},
    ],
    'offHoursTitle': 'Doctor Not Available',
    'offHoursMessage': '{doctor} ({department}) is not available right now. Timings: {timing}. Next visit: {next}',
  };

  test('before start of first slot -> OFF_HOURS and next points to Today', () {
    final res = evaluateDoctorSchedule(baseDept, nowUtc: _ist('2026-11-23T08:59:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.next, 'Today, 9:00 AM');
    expect(res.timing, '9:00 AM – 1:00 PM, 5:00 PM – 8:00 PM');
    expect(res.message.contains('Pediatrics'), isTrue);
    expect(res.message.contains('Today, 9:00 AM'), isTrue);
  });

  test('exactly at start of slot -> AVAILABLE (inclusive)', () {
    final res = evaluateDoctorSchedule(baseDept, nowUtc: _ist('2026-11-23T09:00:00'));
    expect(res.status, 'AVAILABLE');
  });

  test('exactly at end of slot -> OFF_HOURS (exclusive)', () {
    final res = evaluateDoctorSchedule(baseDept, nowUtc: _ist('2026-11-23T13:00:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.next, 'Today, 5:00 PM');
  });

  test('between two slots -> OFF_HOURS and next points to evening slot Today', () {
    final res = evaluateDoctorSchedule(baseDept, nowUtc: _ist('2026-11-23T15:30:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.next, 'Today, 5:00 PM');
  });

  test('non-visiting day (Sunday) -> OFF_HOURS and next points to Tomorrow', () {
    final res = evaluateDoctorSchedule(baseDept, nowUtc: _ist('2026-11-29T10:30:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.next, 'Tomorrow, 9:00 AM');
  });

  test('next visit across a week boundary (Saturday night -> Monday)', () {
    final res = evaluateDoctorSchedule(baseDept, nowUtc: _ist('2026-11-28T20:00:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.next, 'Monday, 9:00 AM');
  });

  test('next visit wrapping full 7-day cycle when only one day per week is active', () {
    final wednesdayOnly = {
      ...baseDept,
      'visitingDays': [3],
      'visitingSlots': [
        {'start': '10:00', 'end': '12:00'},
      ],
    };
    final res = evaluateDoctorSchedule(wednesdayOnly, nowUtc: _ist('2026-11-25T12:00:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.next, 'Wednesday, 10:00 AM');
  });

  test('evaluates strictly in IST (UTC+05:30) from UTC instants', () {
    final atStartUtc = DateTime.parse('2026-11-23T03:30:00.000Z'); // 09:00 IST
    expect(evaluateDoctorSchedule(baseDept, nowUtc: atStartUtc).status, 'AVAILABLE');

    final atEndUtc = DateTime.parse('2026-11-23T07:30:00.000Z'); // 13:00 IST
    expect(evaluateDoctorSchedule(baseDept, nowUtc: atEndUtc).status, 'OFF_HOURS');
  });

  test('schedule disabled always returns AVAILABLE', () {
    final disabled = {...baseDept, 'scheduleEnabled': false};
    expect(evaluateDoctorSchedule(disabled, nowUtc: _ist('2026-11-29T02:00:00')).status, 'AVAILABLE');
  });

  test('multi-line Hindi & English template placeholder substitution', () {
    final hindiDept = {
      ...baseDept,
      'name': 'Dr. Arun Pachauri',
      'offHoursTitle': 'डॉक्टर उपलब्ध नहीं हैं',
      'offHoursMessage': '{doctor} अभी उपलब्ध नहीं हैं।\nनियमित समय: {timing}\nअगला समय: {next}',
    };
    final res = evaluateDoctorSchedule(hindiDept, nowUtc: _ist('2026-11-23T08:00:00'));
    expect(res.status, 'OFF_HOURS');
    expect(res.title, 'डॉक्टर उपलब्ध नहीं हैं');
    expect(
      res.message,
      'Dr. Arun Pachauri अभी उपलब्ध नहीं हैं।\nनियमित समय: 9:00 AM – 1:00 PM, 5:00 PM – 8:00 PM\nअगला समय: Today, 9:00 AM',
    );
  });

  test('future leave stays inactive before 00:00 IST on From date', () {
    final dept = {
      ...baseDept,
      'name': 'Dr. Arun Pachauri',
      'leaveEnabled': true,
      'leaveFrom': '2026-11-28',
      'leaveTill': '2026-11-30',
      'leaveTitle': 'Doctor On Leave',
      'leaveMessage': '{doctor} is on leave from {from} to {till}.',
      'leaveShowTiming': true,
      'leaveTimingText': 'Mon-Sat, 9:00 AM - 1:00 PM',
    };
    final res = evaluateDoctorSchedule(dept, nowUtc: _ist('2026-11-27T23:59:00'));
    expect(res.status, 'OFF_HOURS');
  });

  test('first day of leave activates at 00:00 IST and overrides OFF_HOURS', () {
    final dept = {
      ...baseDept,
      'name': 'Dr. Arun Pachauri',
      'leaveEnabled': true,
      'leaveFrom': '2026-11-28',
      'leaveTill': '2026-11-30',
      'leaveTitle': 'Doctor On Leave',
      'leaveMessage': '{doctor} ({department}) is on leave from {from} to {till}.',
      'leaveShowTiming': true,
      'leaveTimingText': 'Mon-Sat, 9:00 AM - 1:00 PM',
    };
    final res = evaluateDoctorSchedule(dept, nowUtc: _ist('2026-11-28T00:00:00'));
    expect(res.status, 'ON_LEAVE');
    expect(res.showTiming, isTrue);
    expect(res.timing, 'Mon-Sat, 9:00 AM - 1:00 PM');
    expect(res.message.contains('28 Nov 2026'), isTrue);
    expect(res.message.contains('30 Nov 2026'), isTrue);
  });

  test('last day of leave remains active at 23:59 IST even with scheduleEnabled false', () {
    final dept = {
      ...baseDept,
      'name': 'Dr. Arun Pachauri',
      'scheduleEnabled': false,
      'leaveEnabled': true,
      'leaveFrom': '2026-11-28',
      'leaveTill': '2026-11-30',
      'leaveTitle': 'Doctor On Leave',
      'leaveMessage': '{doctor} is on leave till {till}.',
      'leaveShowTiming': false,
      'leaveTimingText': '10:00 AM - 2:00 PM',
    };
    final res = evaluateDoctorSchedule(dept, nowUtc: _ist('2026-11-30T23:59:00'));
    expect(res.status, 'ON_LEAVE');
    expect(res.showTiming, isFalse);
  });

  test('day after Till date automatically ends leave at 00:00 IST', () {
    final dept = {
      ...baseDept,
      'name': 'Dr. Arun Pachauri',
      'scheduleEnabled': false,
      'leaveEnabled': true,
      'leaveFrom': '2026-11-28',
      'leaveTill': '2026-11-30',
      'leaveTitle': 'Doctor On Leave',
      'leaveMessage': '{doctor} is on leave.',
      'leaveShowTiming': true,
      'leaveTimingText': '10:00 AM - 2:00 PM',
    };
    final res = evaluateDoctorSchedule(dept, nowUtc: _ist('2026-12-01T00:00:00'));
    expect(res.status, 'AVAILABLE');
  });

  test('server clock offset corrects wrong TV device clock', () {
    // Device thinks it is 08:00 IST, server says 09:05 IST (+65 minutes)
    final wrongDeviceUtc = _ist('2026-11-23T08:00:00');
    final serverUtcIso = _ist('2026-11-23T09:05:00').toIso8601String();
    final offsetMs = computeClockOffsetMs(serverUtcIso, deviceNowUtc: wrongDeviceUtc);
    final corrected = applyClockOffset(wrongDeviceUtc, offsetMs);
    expect(evaluateDoctorSchedule(baseDept, nowUtc: corrected).status, 'AVAILABLE');
  });

  test('next visit skips dates covered by active or scheduled leave', () {
    final scheduledLeaveDept = {
      ...baseDept,
      'leaveEnabled': true,
      'leaveFrom': '2026-11-28',
      'leaveTill': '2026-11-30',
    };

    // Friday night before weekend + Monday leave -> skips Sat/Sun/Mon -> Tuesday, 9:00 AM
    final fridayRes = evaluateDoctorSchedule(scheduledLeaveDept, nowUtc: _ist('2026-11-27T21:00:00'));
    expect(fridayRes.status, 'OFF_HOURS');
    expect(fridayRes.next, 'Tuesday, 9:00 AM');

    // Inside active leave on Monday -> skips today's evening slot -> Tomorrow, 9:00 AM
    final mondayRes = evaluateDoctorSchedule(scheduledLeaveDept, nowUtc: _ist('2026-11-30T14:00:00'));
    expect(mondayRes.status, 'ON_LEAVE');
    expect(mondayRes.next, 'Tomorrow, 9:00 AM');

    // Multi-week leave skips all leave days beyond 7 days and formats date
    final longLeaveDept = {
      ...baseDept,
      'leaveEnabled': true,
      'leaveFrom': '2026-11-26',
      'leaveTill': '2026-12-07',
    };
    final longRes = evaluateDoctorSchedule(longLeaveDept, nowUtc: _ist('2026-11-26T10:00:00'));
    expect(longRes.status, 'ON_LEAVE');
    expect(longRes.next, 'Tue, 08 Dec, 9:00 AM');
  });

  test('effective playlist: alternating campaign replaces queue with notice preserving duration', () {
    final alternating = [
      PlaylistItem(id: 'ad-1', type: 'image', mediaUrl: '/uploads/a.png', title: 'Ad A', duration: 15, order: 1),
      PlaylistItem(id: 'q-1', type: 'queue', title: 'Queue', duration: 12, order: 2),
    ];
    final offHours = buildEffectivePlaylist(alternating, doctorStatus: 'OFF_HOURS');
    expect(offHours.map((i) => '${i.type}:${i.duration}').toList(), ['image:15', 'notice:12']);

    final available = buildEffectivePlaylist(alternating, doctorStatus: 'AVAILABLE');
    expect(available.map((i) => '${i.type}:${i.duration}').toList(), ['image:15', 'queue:12']);
  });

  test('effective playlist: fullscreen-only image adds 20s notice item when unavailable', () {
    final fullscreenImg = [
      PlaylistItem(id: 'ad-1', type: 'image', mediaUrl: '/uploads/a.png', title: 'Full Img', duration: 18, order: 1),
    ];
    final effective = buildEffectivePlaylist(fullscreenImg, doctorStatus: 'ON_LEAVE');
    expect(effective.map((i) => '${i.type}:${i.duration}').toList(), ['image:18', 'notice:20']);
  });

  test('effective playlist: single fullscreen video adds 20s notice item so timer switches cleanly', () {
    final singleVideo = [
      PlaylistItem(id: 'vid-1', type: 'video', mediaUrl: '/uploads/v.mp4', title: 'Full Vid', duration: 25, order: 1, muted: false),
    ];
    expect(buildEffectivePlaylist(singleVideo, doctorStatus: 'AVAILABLE').length, 1);

    final whenUnavailable = buildEffectivePlaylist(singleVideo, doctorStatus: 'OFF_HOURS');
    expect(whenUnavailable.map((i) => '${i.type}:${i.duration}').toList(), ['video:25', 'notice:20']);
  });

  test('effective playlist: multiple mixed campaigns insert missing notices with no adjacent notices across wrap', () {
    final mixed = [
      PlaylistItem(id: 'ad-1', type: 'image', title: 'Campaign 1 Full', duration: 10, order: 1),
      PlaylistItem(id: 'ad-2', type: 'video', title: 'Campaign 2 Alt', duration: 15, order: 2),
      PlaylistItem(id: 'q-2', type: 'queue', title: 'Queue 2', duration: 14, order: 3),
      PlaylistItem(id: 'ad-3', type: 'image', title: 'Campaign 3 Full', duration: 12, order: 4),
    ];
    final effective = buildEffectivePlaylist(mixed, doctorStatus: 'OFF_HOURS');
    expect(
      effective.map((i) => '${i.type}:${i.duration}').toList(),
      ['image:10', 'notice:20', 'video:15', 'notice:14', 'image:12', 'notice:20'],
    );

    final wrapped = [
      PlaylistItem(id: 'q-0', type: 'queue', title: 'Queue Start', duration: 16, order: 1),
      PlaylistItem(id: 'ad-1', type: 'image', title: 'Ad', duration: 10, order: 2),
      PlaylistItem(id: 'q-2', type: 'queue', title: 'Queue End', duration: 18, order: 3),
    ];
    final wrappedEff = buildEffectivePlaylist(wrapped, doctorStatus: 'ON_LEAVE');
    expect(wrappedEff.map((i) => '${i.type}:${i.duration}').toList(), ['notice:16', 'image:10']);
  });

  test('effective playlist: no ads and paused states produce single continuous notice item when unavailable', () {
    final queueOnly = [
      PlaylistItem(id: 'q-1', type: 'queue', title: 'Queue', duration: 30, order: 1),
    ];
    expect(
      buildEffectivePlaylist(queueOnly, doctorStatus: 'OFF_HOURS').map((i) => '${i.type}:${i.duration}').toList(),
      ['notice:30'],
    );
    expect(
      buildEffectivePlaylist([], doctorStatus: 'ON_LEAVE').map((i) => '${i.type}:${i.duration}').toList(),
      ['notice:20'],
    );

    final mixed = [
      PlaylistItem(id: 'ad-1', type: 'image', title: 'Ad', duration: 15, order: 1),
      PlaylistItem(id: 'q-1', type: 'queue', title: 'Queue', duration: 12, order: 2),
    ];
    expect(
      buildEffectivePlaylist(mixed, doctorStatus: 'OFF_HOURS', isPaused: true)
          .map((i) => '${i.type}:${i.duration}')
          .toList(),
      ['notice:20'],
    );
  });

  test('effective playlist: status changing mid-playback rebuilds and clamps index safely', () {
    final mixed = [
      PlaylistItem(id: 'ad-1', type: 'image', title: 'Ad 1', duration: 10, order: 1),
      PlaylistItem(id: 'ad-2', type: 'video', title: 'Ad 2', duration: 20, order: 2),
    ];
    final offHoursList = buildEffectivePlaylist(mixed, doctorStatus: 'OFF_HOURS');
    expect(offHoursList.length, 4);

    final availableList = buildEffectivePlaylist(mixed, doctorStatus: 'AVAILABLE');
    expect(availableList.length, 2);
    expect(resolvePlaylistIndexOnReset(3, availableList.length), 0);
    expect(availableList.map((i) => i.type).toList(), ['image', 'video']);
  });
}
