import { Platform } from 'react-native';

export const C = {
  text: '#15171C',
  muted: '#5F6673',
  hairline: '#E7E9ED',
  accent: '#2457E6',
  accentSoft: '#EAF0FE',
  tile: '#EDF0F4',
  dashed: '#B9C0CB',
  chevron: '#9AA1AD',
  danger: '#D92D20',
};

export const bottomPad = (inset: number) => Math.max(inset + 12, 16);

export const pagesLabel = (n: number) => `${n} ${n === 1 ? 'page' : 'pages'}`;

export const jpegDestination = () => Platform.OS === 'android' ? 'Gallery' : 'Photos';
