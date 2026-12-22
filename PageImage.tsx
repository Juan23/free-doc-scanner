import { useState, type ReactNode } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { C, RADIUS } from './scannerUi';

type Box = { width: number; height: number };

export function fitted(box: Box, photo: Box): Box {
  if (!photo.width || !photo.height) return box;
  const ratio = Math.min(box.width / photo.width, box.height / photo.height);
  return { width: photo.width * ratio, height: photo.height * ratio };
}

/** A page sized to its own shape, so its shadow follows the paper. */
export function PageImage({ uri, box }: { uri: string; box: Box }) {
  const [photo, setPhoto] = useState<Box | null>(null);
  return (
    <Image
      source={{ uri }}
      style={[styles.page, photo ? fitted(box, photo) : [box, styles.unmeasured]]}
      resizeMode="contain"
      resizeMethod="resize"
      onLoad={({ nativeEvent: { source: { width, height } } }) => setPhoto({ width, height })}
    />
  );
}



export function PageTile({ uri, width, selected, children }: { uri: string; width: number; selected?: boolean; children?: ReactNode }) {
  const height = Math.min(300, width / 0.83);
  return (
    <View style={[styles.tile, { width, height }, selected && styles.selected]}>
      <PageImage uri={uri} box={{ width: width * 0.8, height: height * 0.86 }} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { backgroundColor: '#fff', boxShadow: '0 3px 8px rgba(21,23,28,0.12)' },
  unmeasured: { opacity: 0 },
  tile: {
    borderRadius: RADIUS.tile,
    backgroundColor: C.tile,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: 'transparent',
  },
  selected: { borderColor: C.accent },
});
