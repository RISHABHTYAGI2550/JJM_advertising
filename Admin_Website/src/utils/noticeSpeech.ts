/**
 * Natural Hindi and English Speech Text Generator for Doctor Notices & Announcements
 * Mirror of backend/src/services/noticeSpeech.ts and JJM_TV_player/lib/core/schedule/notice_speech.dart
 */

export const HINDI_MONTHS = [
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

export const ENGLISH_MONTHS = [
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

export function cleanSpeechText(raw: unknown, maxLength = 500): string {
  if (typeof raw !== 'string') return '';
  let cleaned = raw
    .replace(/<[^>]*>/g, ' ')
    .replace(/(?:https?:\/\/|www\.)[^\s]+/gi, ' ')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, ' ')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (cleaned.length > maxLength) {
    cleaned = cleaned.substring(0, maxLength).trim();
  }
  return cleaned;
}

export function formatSpeechDateEnglish(dateStr: string | null | undefined): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return '';
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const monthName = ENGLISH_MONTHS[m - 1] || '';
  return `${d} ${monthName} ${y}`;
}

export function formatSpeechDateHindi(dateStr: string | null | undefined): string {
  if (!dateStr || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())) return '';
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const monthName = HINDI_MONTHS[m - 1] || '';
  return `${d} ${monthName} ${y}`;
}

export function cleanTimingSpeech(timingStr: string | null | undefined): string {
  if (!timingStr) return '';
  return cleanSpeechText(timingStr.replace(/–|—|-/g, ' to '));
}

export interface NoticeSpeechInput {
  status: 'ON_LEAVE' | 'OFF_HOURS' | 'AVAILABLE';
  doctorName?: string | null;
  departmentName?: string | null;
  leaveFrom?: string | null;
  leaveTill?: string | null;
  leaveMessage?: string | null;
  visitingHours?: string | null;
  nextVisit?: string | null;
}

export function generateNoticeSpeechTexts(input: NoticeSpeechInput): { hindi: string; english: string } {
  const doctor = cleanSpeechText(input.doctorName || '').trim();
  const department = cleanSpeechText(input.departmentName || '').trim() || 'Department';

  const doctorLabelEn = doctor ? `${doctor} of ${department}` : department;
  const doctorLabelHi = doctor ? `${department} के ${doctor}` : department;

  if (input.status === 'ON_LEAVE') {
    const fromStr = (input.leaveFrom || '').trim();
    const tillStr = (input.leaveTill || '').trim();
    const isSingleDay = fromStr && tillStr && fromStr === tillStr;

    const fromDateEn = formatSpeechDateEnglish(fromStr);
    const tillDateEn = formatSpeechDateEnglish(tillStr);
    const fromDateHi = formatSpeechDateHindi(fromStr);
    const tillDateHi = formatSpeechDateHindi(tillStr);

    let rawMsg = cleanSpeechText(input.leaveMessage || '');
    if (rawMsg.includes('{doctor}') || rawMsg.includes('{from}')) {
      rawMsg = '';
    }

    let english: string;
    if (isSingleDay) {
      const datePart = fromDateEn ? ` on ${fromDateEn}` : ' today';
      english = `Attention please. ${doctorLabelEn} is on leave${datePart}.`;
    } else if (fromDateEn && tillDateEn) {
      english = `Attention please. ${doctorLabelEn} is on leave from ${fromDateEn} to ${tillDateEn}.`;
    } else {
      english = `Attention please. ${doctorLabelEn} is currently on leave.`;
    }
    if (rawMsg) {
      english += ` ${rawMsg}`;
    }

    let hindi: string;
    if (isSingleDay) {
      const datePart = fromDateHi ? ` ${fromDateHi} को` : ' आज';
      hindi = `ध्यान दें। ${doctorLabelHi}${datePart} अवकाश पर हैं।`;
    } else if (fromDateHi && tillDateHi) {
      hindi = `ध्यान दें। ${doctorLabelHi} ${fromDateHi} से ${tillDateHi} तक अवकाश पर हैं।`;
    } else {
      hindi = `ध्यान दें। ${doctorLabelHi} वर्तमान में अवकाश पर हैं।`;
    }
    if (rawMsg) {
      hindi += ` ${rawMsg}`;
    }

    return {
      hindi: cleanSpeechText(hindi),
      english: cleanSpeechText(english),
    };
  }

  if (input.status === 'OFF_HOURS') {
    const timing = cleanTimingSpeech(input.visitingHours);
    const nextVisit = cleanSpeechText(input.nextVisit || '');

    let english = `Attention please. OPD consultation for ${doctor ? doctor : department} is currently closed.`;
    if (timing) {
      english += ` Visiting hours are ${timing}.`;
    }
    if (nextVisit) {
      english += ` Next consultation will be ${nextVisit}.`;
    }

    let hindi = `ध्यान दें। ${department} में ${doctor ? `${doctor} का ` : ''}ओपीडी परामर्श समय समाप्त हो चुका है।`;
    if (timing) {
      hindi += ` मिलने का समय ${timing} है।`;
    }
    if (nextVisit) {
      hindi += ` अगला परामर्श ${nextVisit} होगा।`;
    }

    return {
      hindi: cleanSpeechText(hindi),
      english: cleanSpeechText(english),
    };
  }

  return {
    hindi: '',
    english: '',
  };
}
