import * as Haptics from 'expo-haptics';
import { Platform } from 'react-native';

export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function notify(success: boolean) {
  if (Platform.OS === 'android') {
    const { Confirm, Reject, Virtual_Key, Long_Press } = Haptics.AndroidHaptics;
    const [confirm, reject] = Platform.Version >= 30 ? [Confirm, Reject] : [Virtual_Key, Long_Press];
    void Haptics.performAndroidHapticsAsync(success ? confirm : reject).catch(() => {});
  } else {
    void Haptics.notificationAsync(success ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error)
      .catch(() => {});
  }
}

export function selectFeedback() {
  void (Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(Platform.Version >= 34 ? Haptics.AndroidHaptics.Segment_Tick : Haptics.AndroidHaptics.Clock_Tick)
    : Haptics.selectionAsync()).catch(() => {});
}

export function impactFeedback(capture = false) {
  void (Platform.OS === 'android'
    ? Haptics.performAndroidHapticsAsync(capture ? Haptics.AndroidHaptics.Context_Click : Haptics.AndroidHaptics.Virtual_Key)
    : Haptics.impactAsync(capture ? Haptics.ImpactFeedbackStyle.Rigid : Haptics.ImpactFeedbackStyle.Light))
    .catch(() => {});
}
