import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { C } from './scannerUi';

const PROGRESS_DELAY_MS = 1000;
type PendingProgress = { latest: string; timer?: ReturnType<typeof setTimeout> };
export function useDelayedProgress() {
  const [status, setStatus] = useState('');
  const progress = useRef<PendingProgress | null>(null);
  useEffect(() => () => clearTimeout(progress.current?.timer), []);

  function report(latest: string) {
    if (progress.current) {
      progress.current.latest = latest;
      if (progress.current.timer === undefined) setStatus(latest);
      return;
    }
    const pending: PendingProgress = { latest };
    pending.timer = setTimeout(() => {
      pending.timer = undefined;
      setStatus(pending.latest);
    }, PROGRESS_DELAY_MS);
    progress.current = pending;
  }

  function clear() {
    clearTimeout(progress.current?.timer);
    progress.current = null;
    setStatus('');
  }

  return { status, report, clear };
}

export function ProgressOverlay({ status }: { status: string }) {
  if (!status) return null;
  return (
    <View style={[StyleSheet.absoluteFill, styles.backdrop, styles.savingOverlay]}>
      <View style={styles.savingCard}>
        <ActivityIndicator color={C.accent} />
        <Text style={styles.savingText}>{status}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  savingOverlay: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 24 },
  savingCard: { alignItems: 'center', gap: 12, padding: 20, borderRadius: 16, backgroundColor: '#fff' },
  savingText: { color: C.text, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  backdrop: { backgroundColor: 'rgba(21,23,28,.42)' },
});
