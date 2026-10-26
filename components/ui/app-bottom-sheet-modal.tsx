import React from "react";
import {
  Animated,
  DimensionValue,
  FlatList,
  FlatListProps,
  Keyboard,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleProp,
  StyleSheet,
  TextInput,
  TextInputProps,
  useWindowDimensions,
  View,
  ViewProps,
  ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

export type BottomSheetBackdropProps = {
  animatedIndex?: unknown;
  animatedPosition?: unknown;
  appearsOnIndex?: number;
  disappearsOnIndex?: number;
  pressBehavior?: "none" | "close" | "collapse" | number;
  style?: StyleProp<ViewStyle>;
  onPress?: () => void;
};

export function BottomSheetModalProvider({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}

export function BottomSheetBackdrop(_props: BottomSheetBackdropProps) {
  return null;
}

export function BottomSheetView({
  children,
  style,
  ...rest
}: ViewProps & { children?: React.ReactNode }) {
  const flattenedStyle = StyleSheet.flatten(style) ?? {};
  const hasFlexOne = flattenedStyle.flex === 1;

  if (hasFlexOne) {
    return (
      <View style={style} {...rest}>
        {children}
      </View>
    );
  }

  return (
    <ScrollView
      bounces={false}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={style}
      {...rest}
    >
      {children}
    </ScrollView>
  );
}

export const BottomSheetTextInput = React.forwardRef<TextInput, TextInputProps>(
  function BottomSheetTextInputComponent(props, ref) {
    return <TextInput ref={ref} {...props} />;
  }
);

export function BottomSheetFlatList<T>(props: FlatListProps<T>) {
  return <FlatList {...props} />;
}

export type BottomSheetModalRef = {
  present: (data?: unknown) => void;
  dismiss: () => void;
  close: () => void;
  expand: () => void;
  collapse: () => void;
  snapToIndex: (index: number) => void;
  snapToPosition: (position: string | number) => void;
  forceClose: () => void;
};

export type BottomSheetModalProps = {
  children?: React.ReactNode;
  snapPoints?: ReadonlyArray<string | number>;
  index?: number;
  enablePanDownToClose?: boolean;
  enableDynamicSizing?: boolean;
  maxDynamicContentSize?: number;
  keyboardBehavior?: string;
  keyboardBlurBehavior?: string;
  android_keyboardInputMode?: string;
  backdropComponent?: React.ComponentType<BottomSheetBackdropProps> | null;
  backgroundStyle?: StyleProp<ViewStyle>;
  handleIndicatorStyle?: StyleProp<ViewStyle>;
  handleStyle?: StyleProp<ViewStyle>;
  style?: StyleProp<ViewStyle>;
  containerStyle?: StyleProp<ViewStyle>;
  onDismiss?: () => void;
  onChange?: (index: number) => void;
};

function resolveSnapHeight(
  snapPoints: ReadonlyArray<string | number> | undefined,
  availableHeight: number,
  windowHeight: number
): DimensionValue {
  if (snapPoints && snapPoints.length > 0) {
    const targetSnap = snapPoints[0];
    if (typeof targetSnap === "number" && Number.isFinite(targetSnap)) {
      return Math.min(targetSnap, availableHeight);
    }
    if (typeof targetSnap === "string" && targetSnap.endsWith("%")) {
      const pct = Number.parseFloat(targetSnap);
      if (Number.isFinite(pct) && pct > 0) {
        return Math.min(Math.round((pct / 100) * windowHeight), availableHeight);
      }
    }
  }

  return Math.min(Math.round(windowHeight * 0.82), availableHeight);
}

export const BottomSheetModal = React.forwardRef<
  BottomSheetModalRef,
  BottomSheetModalProps
>(function BottomSheetModalComponent(
  {
    children,
    snapPoints,
    enablePanDownToClose = true,
    maxDynamicContentSize,
    backgroundStyle,
    handleIndicatorStyle,
    handleStyle,
    style,
    onDismiss,
    onChange,
  },
  ref
) {
  const { height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = React.useState(false);
  const [keyboardHeight, setKeyboardHeight] = React.useState(0);
  const visibleRef = React.useRef(false);
  const isClosingRef = React.useRef(false);
  const translateY = React.useRef(new Animated.Value(0)).current;

  React.useEffect(() => {
    const showSub1 = Keyboard.addListener("keyboardWillShow", (event) => {
      if (!visibleRef.current || isClosingRef.current) {
        return;
      }
      setKeyboardHeight(Math.max(0, event.endCoordinates?.height ?? 0));
    });
    const showSub2 = Keyboard.addListener("keyboardDidShow", (event) => {
      if (!visibleRef.current || isClosingRef.current) {
        return;
      }
      setKeyboardHeight(Math.max(0, event.endCoordinates?.height ?? 0));
    });
    const hideSub1 = Keyboard.addListener("keyboardWillHide", () => {
      if (!visibleRef.current || isClosingRef.current) {
        return;
      }
      setKeyboardHeight(0);
    });
    const hideSub2 = Keyboard.addListener("keyboardDidHide", () => {
      if (!visibleRef.current || isClosingRef.current) {
        return;
      }
      setKeyboardHeight(0);
    });

    return () => {
      showSub1.remove();
      showSub2.remove();
      hideSub1.remove();
      hideSub2.remove();
    };
  }, []);

  const finalizeClose = React.useCallback(() => {
    if (!visibleRef.current) {
      return;
    }
    isClosingRef.current = true;
    Keyboard.dismiss();
    visibleRef.current = false;
    setVisible(false);
    onChange?.(-1);
    onDismiss?.();
  }, [onChange, onDismiss]);

  const animateClose = React.useCallback(() => {
    if (!visibleRef.current || isClosingRef.current) {
      return;
    }
    isClosingRef.current = true;
    Keyboard.dismiss();
    Animated.timing(translateY, {
      toValue: Math.max(windowHeight, 600),
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      finalizeClose();
    });
  }, [finalizeClose, translateY, windowHeight]);

  const handleOpen = React.useCallback(() => {
    isClosingRef.current = false;
    visibleRef.current = true;
    setKeyboardHeight(0);
    translateY.setValue(Math.min(windowHeight * 0.35, 260));
    setVisible(true);
    onChange?.(0);
    Animated.spring(translateY, {
      toValue: 0,
      damping: 24,
      stiffness: 260,
      mass: 0.8,
      useNativeDriver: true,
    }).start();
  }, [onChange, translateY, windowHeight]);

  React.useImperativeHandle(
    ref,
    () => ({
      present: () => {
        handleOpen();
      },
      dismiss: () => {
        animateClose();
      },
      close: () => {
        animateClose();
      },
      expand: () => {
        handleOpen();
      },
      collapse: () => {
        // no-op
      },
      snapToIndex: (nextIndex: number) => {
        if (nextIndex < 0) {
          animateClose();
        } else {
          handleOpen();
        }
      },
      snapToPosition: () => {
        handleOpen();
      },
      forceClose: () => {
        finalizeClose();
      },
    }),
    [animateClose, finalizeClose, handleOpen]
  );

  const handlePanResponder = React.useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => enablePanDownToClose,
        onMoveShouldSetPanResponder: (_evt, gestureState) =>
          enablePanDownToClose &&
          gestureState.dy > 4 &&
          Math.abs(gestureState.dy) > Math.abs(gestureState.dx),
        onPanResponderMove: (_evt, gestureState) => {
          if (gestureState.dy > 0) {
            translateY.setValue(gestureState.dy);
          } else {
            translateY.setValue(0);
          }
        },
        onPanResponderRelease: (_evt, gestureState) => {
          if (gestureState.dy > 56 || gestureState.vy > 0.5) {
            animateClose();
          } else {
            Animated.spring(translateY, {
              toValue: 0,
              damping: 22,
              stiffness: 260,
              useNativeDriver: true,
            }).start();
          }
        },
        onPanResponderTerminate: () => {
          Animated.spring(translateY, {
            toValue: 0,
            damping: 22,
            stiffness: 260,
            useNativeDriver: true,
          }).start();
        },
      }),
    [animateClose, enablePanDownToClose, translateY]
  );

  const topSafeMargin = Math.max(insets.top + 16, 44);
  const bottomKeyboardOffset = keyboardHeight > 0 ? keyboardHeight : 0;
  const availableHeight = Math.max(
    220,
    windowHeight - topSafeMargin - bottomKeyboardOffset
  );
  const maxAllowedHeight =
    typeof maxDynamicContentSize === "number" &&
    Number.isFinite(maxDynamicContentSize) &&
    maxDynamicContentSize > 0
      ? Math.min(maxDynamicContentSize, availableHeight)
      : availableHeight;

  const isMultiSnapOrFullSheet = Boolean(snapPoints && snapPoints.length > 1);
  const targetSnapHeight = resolveSnapHeight(
    snapPoints,
    maxAllowedHeight,
    windowHeight
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={animateClose}
    >
      <View
        style={[
          styles.overlay,
          {
            paddingTop: topSafeMargin,
            paddingBottom: bottomKeyboardOffset,
          },
        ]}
      >
        <Pressable style={styles.backdrop} onPress={animateClose} />
        <Animated.View
          style={[
            styles.sheetContainer,
            isMultiSnapOrFullSheet
              ? {
                  height: keyboardHeight > 0 ? maxAllowedHeight : targetSnapHeight,
                  maxHeight: maxAllowedHeight,
                }
              : {
                  maxHeight: maxAllowedHeight,
                },
            backgroundStyle,
            style,
            {
              transform: [{ translateY }],
            },
          ]}
        >
          <View
            {...handlePanResponder.panHandlers}
            style={[styles.handleContainer, handleStyle]}
          >
            <View style={[styles.handleIndicator, handleIndicatorStyle]} />
          </View>
          <View
            style={[
              isMultiSnapOrFullSheet
                ? styles.sheetBodyFill
                : styles.sheetBodyAuto,
              keyboardHeight === 0 && !isMultiSnapOrFullSheet
                ? { paddingBottom: Math.max(insets.bottom, 12) }
                : null,
            ]}
          >
            {children}
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.52)",
  },
  sheetContainer: {
    width: "100%",
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    overflow: "hidden",
    backgroundColor: "#FFFFFF",
  },
  handleContainer: {
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 14,
    paddingBottom: 12,
  },
  handleIndicator: {
    width: 42,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: "#888888",
  },
  sheetBodyFill: {
    flex: 1,
  },
  sheetBodyAuto: {
    flexShrink: 1,
  },
});
