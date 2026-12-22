import { useLayoutEffect, useState, type ReactElement } from 'react';
import {
  Animated, I18nManager, Pressable, StyleSheet, useAnimatedValue, useWindowDimensions,
  type PressableProps, type StyleProp, type ViewStyle,
} from 'react-native';

export function animateTo(value: Animated.Value, toValue: number, duration: number, done?: () => void) {
  const animation = Animated.timing(value, { toValue, duration, useNativeDriver: true, isInteraction: false });
  animation.start(({ finished }) => { if (finished) done?.(); });
  return animation;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function MotionButton({ style, ...props }: Omit<PressableProps, 'style' | 'onPressIn' | 'onPressOut'> & {
  style?: StyleProp<ViewStyle>;
}) {
  const scale = useAnimatedValue(1);
  const [pressed, setPressed] = useState(false);
  return (
    <AnimatedPressable
      {...props}
      style={[style, pressed && !props.disabled && styles.pressed, { transform: [{ scale }] }]}
      onPressIn={() => {
        setPressed(true);
        animateTo(scale, 0.96, 80);
      }}
      onPressOut={() => {
        setPressed(false);
        animateTo(scale, 1, 160);
      }}
    />
  );
}

/** Keeps the last value while it animates out. `progress` runs from 0 (gone) to 1 (shown). */
export function usePresence<T extends string | ReactElement>(value: T | null, duration: number) {
  const progress = useAnimatedValue(0);
  const [held, setHeld] = useState(value);
  if (value !== null && value !== held) setHeld(value);
  const shown = value !== null;
  useLayoutEffect(() => {
    const animation = animateTo(progress, shown ? 1 : 0, duration, () => { if (!shown) setHeld(null); });
    return () => animation.stop();
  }, [shown, progress, duration]);
  return { held: value ?? held, progress };
}

/** Slides a screen over the one below it, and off again when `children` becomes null. */
export function ScreenLayer({ covered = false, children }: { covered?: boolean; children: ReactElement | null }) {
  const { width } = useWindowDimensions();
  const { held, progress } = usePresence(children, 240);
  if (!held) return null;
  const offscreen = I18nManager.isRTL ? -width : width;
  return (
    <Animated.View
      pointerEvents={children ? 'auto' : 'none'}
      accessibilityElementsHidden={covered || !children}
      importantForAccessibility={covered || !children ? 'no-hide-descendants' : 'auto'}
      style={[StyleSheet.absoluteFill, styles.screen, {
        transform: [{ translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [offscreen, 0] }) }],
      }]}>
      {held}
    </Animated.View>
  );
}

/** Fades to black for the camera. The camera itself goes at once, so it never runs behind another screen. */
export function CameraLayer({ children }: { children: ReactElement | null }) {
  const { held, progress } = usePresence(children, 180);
  if (!held) return null;
  return (
    <Animated.View
      pointerEvents={children ? 'auto' : 'none'}
      style={[StyleSheet.absoluteFill, styles.camera, { opacity: progress }]}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pressed: { opacity: 0.7 },
  screen: { backgroundColor: '#fff' },
  camera: { backgroundColor: '#000' },
});
