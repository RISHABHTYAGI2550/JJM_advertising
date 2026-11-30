import 'package:flutter_test/flutter_test.dart';
import 'package:jjm_tv/core/schedule/notice_speech.dart';

void main() {
  group('Notice Speech: Sanitization', () {
    test('Strips HTML, URLs, and Emojis', () {
      expect(cleanSpeechText('<b>Dr. Sharma</b> <span>Cardiology</span>'), 'Dr. Sharma Cardiology');
      expect(cleanSpeechText('Visit https://hospital.com/dr for info'), 'Visit for info');
      expect(cleanSpeechText('Check www.hospital.com now'), 'Check now');
      expect(cleanSpeechText('Dr. Sharma 👨‍⚕️ Leave 🏥'), 'Dr. Sharma Leave');
    });

    test('Spoken Date Formats', () {
      expect(formatSpeechDateEnglish('2026-12-15'), '15 December 2026');
      expect(formatSpeechDateHindi('2026-12-15'), '15 दिसंबर 2026');
      expect(formatSpeechDateEnglish(''), '');
      expect(formatSpeechDateHindi(''), '');
    });

    test('Timing Sanitization', () {
      expect(cleanTimingSpeech('10:00 AM – 02:00 PM'), '10:00 AM to 02:00 PM');
      expect(cleanTimingSpeech('09:00 AM - 01:00 PM'), '09:00 AM to 01:00 PM');
    });
  });

  group('Notice Speech: Template Generation', () {
    test('Single-day Leave Generation', () {
      final result = generateNoticeSpeechTexts(
        status: 'ON_LEAVE',
        doctorName: 'Dr. Sharma',
        departmentName: 'Cardiology',
        leaveFrom: '2026-12-15',
        leaveTill: '2026-12-15',
        leaveMessage: 'Available tomorrow',
      );

      expect(result.english, contains('Attention please. Dr. Sharma of Cardiology is on leave on 15 December 2026.'));
      expect(result.english, contains('Available tomorrow'));
      expect(result.hindi, contains('ध्यान दें। Cardiology के Dr. Sharma 15 दिसंबर 2026 को अवकाश पर हैं।'));
      expect(result.hindi, contains('Available tomorrow'));
    });

    test('Multi-day Leave Range Generation', () {
      final result = generateNoticeSpeechTexts(
        status: 'ON_LEAVE',
        doctorName: 'Dr. Sharma',
        departmentName: 'Cardiology',
        leaveFrom: '2026-12-10',
        leaveTill: '2026-12-15',
        leaveMessage: '',
      );

      expect(result.english, contains('Attention please. Dr. Sharma of Cardiology is on leave from 10 December 2026 to 15 December 2026.'));
      expect(result.hindi, contains('ध्यान दें। Cardiology के Dr. Sharma 10 दिसंबर 2026 से 15 दिसंबर 2026 तक अवकाश पर हैं।'));
    });

    test('Off-Hours Generation', () {
      final result = generateNoticeSpeechTexts(
        status: 'OFF_HOURS',
        doctorName: 'Dr. Rajesh Gupta',
        departmentName: 'Orthopedics',
        visitingHours: '10:00 AM to 02:00 PM',
        nextVisit: 'Tomorrow at 10:00 AM',
      );

      expect(result.english, contains('Attention please. OPD consultation for Dr. Rajesh Gupta is currently closed.'));
      expect(result.english, contains('Visiting hours are 10:00 AM to 02:00 PM.'));
      expect(result.english, contains('Next consultation will be Tomorrow at 10:00 AM.'));

      expect(result.hindi, contains('ध्यान दें। Orthopedics में Dr. Rajesh Gupta का ओपीडी परामर्श समय समाप्त हो चुका है।'));
      expect(result.hindi, contains('मिलने का समय 10:00 AM to 02:00 PM है।'));
      expect(result.hindi, contains('अगला परामर्श Tomorrow at 10:00 AM होगा।'));
    });

    test('Missing Doctor Name Fallback', () {
      final result = generateNoticeSpeechTexts(
        status: 'ON_LEAVE',
        doctorName: '',
        departmentName: 'Pediatrics',
        leaveFrom: '2026-12-15',
        leaveTill: '2026-12-15',
      );

      expect(result.english, contains('Attention please. Pediatrics is on leave on 15 December 2026.'));
      expect(result.hindi, contains('ध्यान दें। Pediatrics 15 दिसंबर 2026 को अवकाश पर हैं।'));
    });
  });
}
