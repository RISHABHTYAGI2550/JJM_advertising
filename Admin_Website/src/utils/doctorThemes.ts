import { DoctorScheduleStatus } from '../types';

export interface DoctorNoticeTheme {
  status: 'ON_LEAVE' | 'OFF_HOURS';
  iconKind: 'leave' | 'clock';
  backgroundGradient: string;
  cardBackground: string;
  cardBorder: string;
  cardShadow: string;
  cardBackdropBlur: boolean;
  hospitalColor: string;
  subBrandColor: string;
  pillBackground: string;
  pillBorder: string;
  pillText: string;
  iconColor: string;
  titleColor: string;
  messageColor: string;
  timingBoxBackground: string;
  timingBoxBorder: string;
  timingLabelColor: string;
  timingValueColor: string;
  footerBorder: string;
  footerTextColor: string;
  cardBadgeBg: string;
  cardBadgeBorder: string;
  cardBadgeText: string;
  cardDotColor: string;
}

export const DOCTOR_NOTICE_THEMES: Record<'ON_LEAVE' | 'OFF_HOURS', DoctorNoticeTheme> = {
  ON_LEAVE: {
    status: 'ON_LEAVE',
    iconKind: 'leave',
    backgroundGradient: 'linear-gradient(135deg, #FFF1F1 0%, #FFE4E4 52%, #FBD5D5 100%)',
    cardBackground: '#FFFFFF',
    cardBorder: '#F5B5B5',
    cardShadow: '0 20px 50px rgba(127, 29, 29, 0.12)',
    cardBackdropBlur: false,
    hospitalColor: '#B91C1C',
    subBrandColor: '#991B1B',
    pillBackground: '#FDE2E2',
    pillBorder: '#F5B5B5',
    pillText: '#B91C1C',
    iconColor: '#B91C1C',
    titleColor: '#7F1D1D',
    messageColor: '#7F1D1D',
    timingBoxBackground: '#FDE2E2',
    timingBoxBorder: '#F5B5B5',
    timingLabelColor: '#B91C1C',
    timingValueColor: '#7F1D1D',
    footerBorder: '#F5B5B5',
    footerTextColor: '#991B1B',
    cardBadgeBg: '#FDE2E2',
    cardBadgeBorder: '#F5B5B5',
    cardBadgeText: '#B91C1C',
    cardDotColor: '#B91C1C',
  },
  OFF_HOURS: {
    status: 'OFF_HOURS',
    iconKind: 'clock',
    backgroundGradient: 'linear-gradient(135deg, #20132E 0%, #5A2F75 52%, #6B3A8A 100%)',
    cardBackground: 'rgba(20, 12, 34, 0.56)',
    cardBorder: 'rgba(184, 165, 199, 0.35)',
    cardShadow: '0 24px 60px rgba(32, 32, 51, 0.45)',
    cardBackdropBlur: true,
    hospitalColor: '#E9D5FF',
    subBrandColor: '#D8B4FE',
    pillBackground: 'rgba(114, 86, 146, 0.45)',
    pillBorder: 'rgba(216, 180, 254, 0.45)',
    pillText: '#F4EFF8',
    iconColor: '#E9D5FF',
    titleColor: '#FFFFFF',
    messageColor: '#F4EFF8',
    timingBoxBackground: 'rgba(107, 58, 138, 0.36)',
    timingBoxBorder: 'rgba(216, 180, 254, 0.32)',
    timingLabelColor: '#E9D5FF',
    timingValueColor: '#FFFFFF',
    footerBorder: 'rgba(216, 180, 254, 0.24)',
    footerTextColor: '#E9D5FF',
    cardBadgeBg: '#F4EFF8',
    cardBadgeBorder: '#D8CBE0',
    cardBadgeText: '#6B3A8A',
    cardDotColor: '#6B3A8A',
  },
};

export function getDoctorNoticeTheme(status?: DoctorScheduleStatus | string): DoctorNoticeTheme {
  return status === 'ON_LEAVE' ? DOCTOR_NOTICE_THEMES.ON_LEAVE : DOCTOR_NOTICE_THEMES.OFF_HOURS;
}
