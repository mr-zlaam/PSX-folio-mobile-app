import React from "react";
import {
  DimensionValue,
  FlatList,
  FlatListProps,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  TextInput,
  TextInputProps,
  useWindowDimensions,
  View,
  ViewProps,
  ViewStyle,
} from "react-native";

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
  return (
    <View style={style} {...rest}>
      {children}
    </View>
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

function resolveMaxSheetHeight(
  snapPoints: ReadonlyArray<string | number> | undefined,
  windowHeight: number,
  maxDynamicContentSize?: number
): DimensionValue {
  if (
    typeof maxDynamicContentSize === "number" &&
    Number.isFinite(maxDynamicContentSize) &&
    maxDynamicContentSize > 0
  ) {
    return Math.min(maxDynamicContentSize, windowHeight * 0.92);
  }

  if (snapPoints && snapPoints.length > 0) {
    const lastSnap = snapPoints[snapPoints.length - 1];
    if (typeof lastSnap === "number" && Number.isFinite(lastSnap)) {
      return Math.min(lastSnap, windowHeight * 0.92);
    }
    if (typeof lastSnap === "string" && lastSnap.endsWith("%")) {
      const pct = Number.parseFloat(lastSnap);
      if (Number.isFinite(pct) && pct > 0) {
        return Math.min((pct / 100) * windowHeight, windowHeight * 0.92);
      }
    }
  }

  return Math.round(windowHeight * 0.88);
}

export const BottomSheetModal = React.forwardRef<
  BottomSheetModalRef,
  BottomSheetModalProps
>(function BottomSheetModalComponent(
  {
    children,
    snapPoints,
    enableDynamicSizing = false,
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
  const [visible, setVisible] = React.useState(false);
  const visibleRef = React.useRef(false);

  const handleClose = React.useCallback(() => {
    if (!visibleRef.current) {
      return;
    }
    visibleRef.current = false;
    setVisible(false);
    onChange?.(-1);
    onDismiss?.();
  }, [onChange, onDismiss]);

  const handleOpen = React.useCallback(() => {
    visibleRef.current = true;
    setVisible(true);
    onChange?.(0);
  }, [onChange]);

  React.useImperativeHandle(
    ref,
    () => ({
      present: () => {
        handleOpen();
      },
      dismiss: () => {
        handleClose();
      },
      close: () => {
        handleClose();
      },
      expand: () => {
        handleOpen();
      },
      collapse: () => {
        // no-op
      },
      snapToIndex: (nextIndex: number) => {
        if (nextIndex < 0) {
          handleClose();
        } else {
          handleOpen();
        }
      },
      snapToPosition: () => {
        handleOpen();
      },
      forceClose: () => {
        handleClose();
      },
    }),
    [handleClose, handleOpen]
  );

  const resolvedHeight = resolveMaxSheetHeight(
    snapPoints,
    windowHeight,
    maxDynamicContentSize
  );

  const hasExplicitSnapHeight =
    !enableDynamicSizing && snapPoints && snapPoints.length > 0;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        style={styles.overlay}
      >
        <Pressable style={styles.backdrop} onPress={handleClose} />
        <View
          style={[
            styles.sheetContainer,
            hasExplicitSnapHeight
              ? { height: resolvedHeight, maxHeight: windowHeight * 0.92 }
              : { maxHeight: resolvedHeight },
            backgroundStyle,
            style,
          ]}
        >
          <View style={[styles.handleContainer, handleStyle]}>
            <View style={[styles.handleIndicator, handleIndicatorStyle]} />
          </View>
          <View
            style={
              hasExplicitSnapHeight ? styles.sheetBodyFill : styles.sheetBodyAuto
            }
          >
            {children}
          </View>
        </View>
      </KeyboardAvoidingView>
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
    paddingTop: 10,
    paddingBottom: 6,
  },
  handleIndicator: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#888888",
  },
  sheetBodyFill: {
    flex: 1,
  },
  sheetBodyAuto: {
    flexShrink: 1,
  },
});
