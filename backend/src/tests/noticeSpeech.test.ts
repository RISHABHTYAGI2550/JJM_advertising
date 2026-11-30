import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanSpeechText,
  formatSpeechDateEnglish,
  formatSpeechDateHindi,
  cleanTimingSpeech,
  generateNoticeSpeechTexts,
} from '../services/noticeSpeech';

test('Notice Speech: Sanitization', () => {
  // Strips HTML
  assert.equal(cleanSpeechText('<b>Dr. Sharma</b> <span>Cardiology</span>'), 'Dr. Sharma Cardiology');
  // Strips URLs
  assert.equal(cleanSpeechText('Visit https://hospital.com/dr for info'), 'Visit for info');
  assert.equal(cleanSpeechText('Check www.hospital.com now'), 'Check now');
  // Strips Emojis (including composite emojis)
  assert.equal(cleanSpeechText('Dr. Sharma 👨‍⚕️ Leave 🏥'), 'Dr. Sharma Leave');
});

test('Notice Speech: Spoken Date Formats', () => {
  assert.equal(formatSpeechDateEnglish('2026-12-15'), '15 December 2026');
  assert.equal(formatSpeechDateHindi('2026-12-15'), '15 दिसंबर 2026');
  assert.equal(formatSpeechDateEnglish(''), '');
  assert.equal(formatSpeechDateHindi(''), '');
});

test('Notice Speech: Timing Sanitization', () => {
  assert.equal(cleanTimingSpeech('10:00 AM – 02:00 PM'), '10:00 AM to 02:00 PM');
  assert.equal(cleanTimingSpeech('09:00 AM - 01:00 PM'), '09:00 AM to 01:00 PM');
});

test('Notice Speech: Single-day Leave Generation', () => {
  const result = generateNoticeSpeechTexts({
    status: 'ON_LEAVE',
    doctorName: 'Dr. Sharma',
    departmentName: 'Cardiology',
    leaveFrom: '2026-12-15',
    leaveTill: '2026-12-15',
    leaveMessage: 'Available tomorrow',
  });

  assert.match(result.english, /Attention please\. Dr\. Sharma of Cardiology is on leave on 15 December 2026\./);
  assert.match(result.english, /Available tomorrow/);
  assert.match(result.hindi, /ध्यान दें। Cardiology के Dr\. Sharma 15 दिसंबर 2026 को अवकाश पर हैं।/);
  assert.match(result.hindi, /Available tomorrow/);
});

test('Notice Speech: Multi-day Leave Range Generation', () => {
  const result = generateNoticeSpeechTexts({
    status: 'ON_LEAVE',
    doctorName: 'Dr. Sharma',
    departmentName: 'Cardiology',
    leaveFrom: '2026-12-10',
    leaveTill: '2026-12-15',
    leaveMessage: '',
  });

  assert.match(result.english, /Attention please\. Dr\. Sharma of Cardiology is on leave from 10 December 2026 to 15 December 2026\./);
  assert.match(result.hindi, /ध्यान दें। Cardiology के Dr\. Sharma 10 दिसंबर 2026 से 15 दिसंबर 2026 तक अवकाश पर हैं।/);
});

test('Notice Speech: Off-Hours (Time-out) Generation', () => {
  const result = generateNoticeSpeechTexts({
    status: 'OFF_HOURS',
    doctorName: 'Dr. Rajesh Gupta',
    departmentName: 'Orthopedics',
    visitingHours: '10:00 AM to 02:00 PM',
    nextVisit: 'Tomorrow at 10:00 AM',
  });

  assert.match(result.english, /Attention please\. OPD consultation for Dr\. Rajesh Gupta is currently closed\./);
  assert.match(result.english, /Visiting hours are 10:00 AM to 02:00 PM\./);
  assert.match(result.english, /Next consultation will be Tomorrow at 10:00 AM\./);

  assert.match(result.hindi, /ध्यान दें। Orthopedics में Dr\. Rajesh Gupta का ओपीडी परामर्श समय समाप्त हो चुका है।/);
  assert.match(result.hindi, /मिलने का समय 10:00 AM to 02:00 PM है।/);
  assert.match(result.hindi, /अगला परामर्श Tomorrow at 10:00 AM होगा।/);
});

test('Notice Speech: Missing Doctor Name Fallback', () => {
  const result = generateNoticeSpeechTexts({
    status: 'ON_LEAVE',
    doctorName: '',
    departmentName: 'Pediatrics',
    leaveFrom: '2026-12-15',
    leaveTill: '2026-12-15',
  });

  assert.match(result.english, /Attention please\. Pediatrics is on leave on 15 December 2026\./);
  assert.match(result.hindi, /ध्यान दें। Pediatrics 15 दिसंबर 2026 को अवकाश पर हैं।/);
});
