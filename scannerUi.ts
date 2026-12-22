import { Platform, StyleSheet } from 'react-native';

export const C = {
  text: '#15171C',
  muted: '#5F6673',
  hairline: '#E7E9ED',
  accent: '#2457E6',
  accentSoft: '#EAF0FE',
  tile: '#EDF0F4',
  dashed: '#B9C0CB',
  danger: '#D92D20',
  backdrop: 'rgba(21,23,28,.42)',
};

/** Colours on the dark camera, corner and editor screens. */
export const D = {
  background: '#111317',
  panel: '#1D2026',
  control: '#30343D',
  text: '#DFE3EB',
  muted: '#A9AFBA',
  track: '#8A909C',
  accent: '#3568F5',
  selected: '#8BB9FF',
};

export const RADIUS = { button: 15, tile: 14, sheet: 26, thumb: 6 };

export const ui = StyleSheet.create({
  flex: { flex: 1 },
  disabled: { opacity: 0.4 },
  navButton: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  navText: { fontSize: 16, fontWeight: '500', color: C.accent },
  navTextDark: { fontSize: 16, fontWeight: '500', color: '#fff' },
  title: { flexShrink: 0, textAlign: 'center', fontSize: 17, fontWeight: '600', color: C.text },
  action: { flex: 1, minHeight: 52, paddingVertical: 8, paddingHorizontal: 4, borderRadius: RADIUS.button, alignItems: 'center', justifyContent: 'center' },
  primary: { backgroundColor: C.accent },
  secondary: { backgroundColor: C.accentSoft },
  primaryDark: { backgroundColor: D.accent },
  secondaryDark: { backgroundColor: D.control },
  actionText: { fontSize: 17, fontWeight: '600', color: '#fff', textAlign: 'center' },
  secondaryText: { fontSize: 17, fontWeight: '600', color: C.accent, textAlign: 'center' },
});

export const bottomPad = (inset: number) => Math.max(inset + 12, 16);

export const pagesLabel = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

export const jpegDestination = () => Platform.OS === 'android' ? 'Gallery' : 'Photos';
