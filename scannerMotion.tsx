import { Animated, Pressable, useAnimatedValue, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';

export function animateTo(value: Animated.Value, toValue: number, duration: number) {
  const animation = Animated.timing(value, { toValue, duration, useNativeDriver: true, isInteraction: false });
  animation.start();
  return animation;
}

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export function MotionButton({ style, ...props }: Omit<PressableProps, 'style' | 'onPressIn'> & {
  style: StyleProp<ViewStyle>;
}) {
  const scale = useAnimatedValue(1);
  return (
    <AnimatedPressable
      {...props}
      style={[style, { transform: [{ scale }] }]}
      onPressIn={() => {
        scale.setValue(0.96);
        animateTo(scale, 1, 120);
      }}
    />
  );
}
