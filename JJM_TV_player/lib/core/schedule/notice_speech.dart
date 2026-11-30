// Natural Hindi and English Speech Text Generator for Doctor Notices & Announcements
// Mirror of backend/src/services/noticeSpeech.ts and Admin_Website/src/utils/noticeSpeech.ts

const List<String> hindiMonths = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];

const List<String> englishMonths = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

String cleanSpeechText(dynamic raw, {int maxLength = 500}) {
  if (raw == null || raw is! String) return '';
  String cleaned = raw
      .replaceAll(RegExp(r'<[^>]*>'), ' ')
      .replaceAll(RegExp(r'(?:https?://|www\.)[^\s]+', caseSensitive: false), ' ')
      .replaceAll(RegExp(r'[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]', unicode: true), ' ')
      .replaceAll('_', ' ')
      .replaceAll(RegExp(r'\s+'), ' ')
      .trim();

  if (cleaned.length > maxLength) {
    cleaned = cleaned.substring(0, maxLength).trim();
  }
  return cleaned;
}

String formatSpeechDateEnglish(String? dateStr) {
  if (dateStr == null || !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(dateStr.trim())) return '';
  final parts = dateStr.trim().split('-');
  final y = int.tryParse(parts[0]) ?? 0;
  final m = int.tryParse(parts[1]) ?? 0;
  final d = int.tryParse(parts[2]) ?? 0;
  final monthName = (m >= 1 && m <= 12) ? englishMonths[m - 1] : '';
  return '$d $monthName $y';
}

String formatSpeechDateHindi(String? dateStr) {
  if (dateStr == null || !RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(dateStr.trim())) return '';
  final parts = dateStr.trim().split('-');
  final y = int.tryParse(parts[0]) ?? 0;
  final m = int.tryParse(parts[1]) ?? 0;
  final d = int.tryParse(parts[2]) ?? 0;
  final monthName = (m >= 1 && m <= 12) ? hindiMonths[m - 1] : '';
  return '$d $monthName $y';
}

String cleanTimingSpeech(String? timingStr) {
  if (timingStr == null) return '';
  return cleanSpeechText(timingStr.replaceAll(RegExp(r'–|—|-'), ' to '));
}

class GeneratedNoticeSpeech {
  final String hindi;
  final String english;

  const GeneratedNoticeSpeech({required this.hindi, required this.english});
}

GeneratedNoticeSpeech generateNoticeSpeechTexts({
  required String status,
  String? doctorName,
  String? departmentName,
  String? leaveFrom,
  String? leaveTill,
  String? leaveMessage,
  String? visitingHours,
  String? nextVisit,
}) {
  final doctor = cleanSpeechText(doctorName).trim();
  final deptRaw = cleanSpeechText(departmentName).trim();
  final department = deptRaw.isNotEmpty ? deptRaw : 'Department';

  final doctorLabelEn = doctor.isNotEmpty ? '$doctor of $department' : department;
  final doctorLabelHi = doctor.isNotEmpty ? '$department के $doctor' : department;

  if (status == 'ON_LEAVE') {
    final fromStr = (leaveFrom ?? '').trim();
    final tillStr = (leaveTill ?? '').trim();
    final isSingleDay = fromStr.isNotEmpty && tillStr.isNotEmpty && fromStr == tillStr;

    final fromDateEn = formatSpeechDateEnglish(fromStr);
    final tillDateEn = formatSpeechDateEnglish(tillStr);
    final fromDateHi = formatSpeechDateHindi(fromStr);
    final tillDateHi = formatSpeechDateHindi(tillStr);

    var rawMsg = cleanSpeechText(leaveMessage);
    if (rawMsg.contains('{doctor}') || rawMsg.contains('{from}')) {
      rawMsg = '';
    }

    String english;
    if (isSingleDay) {
      final datePart = fromDateEn.isNotEmpty ? ' on $fromDateEn' : ' today';
      english = 'Attention please. $doctorLabelEn is on leave$datePart.';
    } else if (fromDateEn.isNotEmpty && tillDateEn.isNotEmpty) {
      english = 'Attention please. $doctorLabelEn is on leave from $fromDateEn to $tillDateEn.';
    } else {
      english = 'Attention please. $doctorLabelEn is currently on leave.';
    }
    if (rawMsg.isNotEmpty) {
      english += ' $rawMsg';
    }

    String hindi;
    if (isSingleDay) {
      final datePart = fromDateHi.isNotEmpty ? ' $fromDateHi को' : ' आज';
      hindi = 'ध्यान दें। $doctorLabelHi$datePart अवकाश पर हैं।';
    } else if (fromDateHi.isNotEmpty && tillDateHi.isNotEmpty) {
      hindi = 'ध्यान दें। $doctorLabelHi $fromDateHi से $tillDateHi तक अवकाश पर हैं।';
    } else {
      hindi = 'ध्यान दें। $doctorLabelHi वर्तमान में अवकाश पर हैं।';
    }
    if (rawMsg.isNotEmpty) {
      hindi += ' $rawMsg';
    }

    return GeneratedNoticeSpeech(
      hindi: cleanSpeechText(hindi),
      english: cleanSpeechText(english),
    );
  }

  if (status == 'OFF_HOURS') {
    final timing = cleanTimingSpeech(visitingHours);
    final next = cleanSpeechText(nextVisit);

    String english = 'Attention please. OPD consultation for ${doctor.isNotEmpty ? doctor : department} is currently closed.';
    if (timing.isNotEmpty) {
      english += ' Visiting hours are $timing.';
    }
    if (next.isNotEmpty) {
      english += ' Next consultation will be $next.';
    }

    String hindi = 'ध्यान दें। $department में ${doctor.isNotEmpty ? "$doctor का " : ""}ओपीडी परामर्श समय समाप्त हो चुका है।';
    if (timing.isNotEmpty) {
      hindi += ' मिलने का समय $timing है।';
    }
    if (next.isNotEmpty) {
      hindi += ' अगला परामर्श $next होगा।';
    }

    return GeneratedNoticeSpeech(
      hindi: cleanSpeechText(hindi),
      english: cleanSpeechText(english),
    );
  }

  return const GeneratedNoticeSpeech(hindi: '', english: '');
}
