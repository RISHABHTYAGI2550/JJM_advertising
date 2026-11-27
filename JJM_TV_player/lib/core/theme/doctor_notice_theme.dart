import 'package:flutter/material.dart';

class DoctorNoticeTheme {
  final List<Color> backgroundGradient;
  final Color cardBackground;
  final Color cardBorder;
  final Color cardShadow;
  final Color hospitalColor;
  final Color subBrandColor;
  final Color pillBackground;
  final Color pillBorder;
  final Color pillText;
  final Color iconColor;
  final Color titleColor;
  final Color messageColor;
  final Color timingBoxBackground;
  final Color timingBoxBorder;
  final Color timingLabelColor;
  final Color timingValueColor;
  final Color footerBorder;
  final Color footerTextColor;
  final IconData statusIcon;

  const DoctorNoticeTheme({
    required this.backgroundGradient,
    required this.cardBackground,
    required this.cardBorder,
    required this.cardShadow,
    required this.hospitalColor,
    required this.subBrandColor,
    required this.pillBackground,
    required this.pillBorder,
    required this.pillText,
    required this.iconColor,
    required this.titleColor,
    required this.messageColor,
    required this.timingBoxBackground,
    required this.timingBoxBorder,
    required this.timingLabelColor,
    required this.timingValueColor,
    required this.footerBorder,
    required this.footerTextColor,
    required this.statusIcon,
  });
}

class DoctorNoticeThemes {
  static const DoctorNoticeTheme onLeave = DoctorNoticeTheme(
    backgroundGradient: [
      Color(0xFFFFF1F1),
      Color(0xFFFFE4E4),
      Color(0xFFFBD5D5),
    ],
    cardBackground: Color(0xFFFFFFFF),
    cardBorder: Color(0xFFF5B5B5),
    cardShadow: Color(0x1F7F1D1D),
    hospitalColor: Color(0xFFB91C1C),
    subBrandColor: Color(0xFF991B1B),
    pillBackground: Color(0xFFFDE2E2),
    pillBorder: Color(0xFFF5B5B5),
    pillText: Color(0xFFB91C1C),
    iconColor: Color(0xFFB91C1C),
    titleColor: Color(0xFF7F1D1D),
    messageColor: Color(0xFF7F1D1D),
    timingBoxBackground: Color(0xFFFDE2E2),
    timingBoxBorder: Color(0xFFF5B5B5),
    timingLabelColor: Color(0xFFB91C1C),
    timingValueColor: Color(0xFF7F1D1D),
    footerBorder: Color(0xFFF5B5B5),
    footerTextColor: Color(0xFF991B1B),
    statusIcon: Icons.event_busy_rounded,
  );

  static const DoctorNoticeTheme offHours = DoctorNoticeTheme(
    backgroundGradient: [
      Color(0xFF20132E),
      Color(0xFF5A2F75),
      Color(0xFF6B3A8A),
    ],
    cardBackground: Color(0x8F140C22),
    cardBorder: Color(0x59B8A5C7),
    cardShadow: Color(0x73202033),
    hospitalColor: Color(0xFFE9D5FF),
    subBrandColor: Color(0xFFD8B4FE),
    pillBackground: Color(0x73725692),
    pillBorder: Color(0x73D8B4FE),
    pillText: Color(0xFFF4EFF8),
    iconColor: Color(0xFFE9D5FF),
    titleColor: Color(0xFFFFFFFF),
    messageColor: Color(0xFFF4EFF8),
    timingBoxBackground: Color(0x5C6B3A8A),
    timingBoxBorder: Color(0x52D8B4FE),
    timingLabelColor: Color(0xFFE9D5FF),
    timingValueColor: Color(0xFFFFFFFF),
    footerBorder: Color(0x3DD8B4FE),
    footerTextColor: Color(0xFFE9D5FF),
    statusIcon: Icons.schedule_rounded,
  );

  static DoctorNoticeTheme forStatus(String? status) {
    return status == 'ON_LEAVE' ? onLeave : offHours;
  }
}
