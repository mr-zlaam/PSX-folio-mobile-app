import { AppSkeletonBlock } from "@/components/ui/app-skeleton";
import ShariahChip from "@/components/ui/shariah-chip";
import { formatSignedPercentage } from "@/src/features/home/home-formatters";
import React from "react";
import { Text, TouchableOpacity, View } from "react-native";

function getValueToneClassName(value: number): string {
  if (value > 0) {
    return "text-success-green";
  }

  if (value < 0) {
    return "text-brand-red";
  }

  return "text-app-text dark:text-app-textDark";
}

function formatPoints(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.00";
  }

  return value.toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatCompactMetric(value: number): string {
  if (!Number.isFinite(value) || value <= 0) {
    return "0";
  }

  if (value >= 1_000_000_000_000) {
    return `${(value / 1_000_000_000_000).toFixed(1)}T`;
  }

  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1)}B`;
  }

  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`;
  }

  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }

  return Math.round(value).toLocaleString("en-PK");
}

type StockConstituentCardProps = {
  symbol: string;
  name: string;
  weightPct?: number;
  price?: number;
  change?: number;
  changePct?: number;
  volume?: number;
  isShariahCompliant: boolean;
  isQuoteReady?: boolean;
  onPress: (symbol: string) => void;
};

function StockConstituentCardBase({
  symbol,
  name,
  weightPct,
  price = 0,
  change = 0,
  changePct = 0,
  volume = 0,
  isShariahCompliant,
  isQuoteReady = true,
  onPress,
}: StockConstituentCardProps) {
  const formattedWeight =
    typeof weightPct === "number" && Number.isFinite(weightPct)
      ? `${weightPct.toFixed(2)}%`
      : "--";

  return (
    <TouchableOpacity
      activeOpacity={0.9}
      onPress={() => onPress(symbol)}
      className="rounded-xl bg-brand-white p-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10"
    >
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <View className="flex-row items-center gap-2">
            <Text className="text-base font-extrabold text-app-text dark:text-app-textDark">
              {symbol}
            </Text>
            {isShariahCompliant ? <ShariahChip compact /> : null}
          </View>
          <Text
            className="mt-0.5 text-xs font-semibold text-app-text dark:text-app-textDark"
            numberOfLines={1}
          >
            {name}
          </Text>
          <Text className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-app-highlight dark:text-app-highlightDark">
            Weight {formattedWeight}
          </Text>
        </View>

        <View className="items-end">
          {isQuoteReady ? (
            <>
              <Text className="text-base font-extrabold text-app-text dark:text-app-textDark">
                {formatPoints(price)}
              </Text>
              <Text
                className={[
                  "mt-0.5 text-xs font-bold",
                  getValueToneClassName(change),
                ]
                  .filter(Boolean)
                  .join(" ")}
              >
                {`${change > 0 ? "+" : ""}${formatPoints(change)} (${formatSignedPercentage(changePct)})`}
              </Text>
              <Text className="mt-1 text-[10px] font-semibold text-app-text dark:text-app-textDark">
                Vol {formatCompactMetric(volume)}
              </Text>
            </>
          ) : (
            <View className="items-end gap-1.5">
              <AppSkeletonBlock width={68} height={16} borderRadius={6} />
              <AppSkeletonBlock width={94} height={12} borderRadius={6} />
              <AppSkeletonBlock width={54} height={10} borderRadius={5} />
            </View>
          )}
        </View>
      </View>
    </TouchableOpacity>
  );
}

export const StockConstituentCard = React.memo(StockConstituentCardBase);

export function StockConstituentCardSkeleton() {
  return (
    <View className="rounded-xl bg-brand-white p-3 shadow-md shadow-app-highlight/30 dark:shadow-none dark:border dark:border-app-highlightDark/25 dark:bg-brand-white/10">
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <View className="flex-row items-center gap-2">
            <AppSkeletonBlock width={62} height={16} borderRadius={6} />
            <AppSkeletonBlock width={26} height={14} borderRadius={6} />
          </View>
          <AppSkeletonBlock
            className="mt-1.5"
            width="76%"
            height={12}
            borderRadius={6}
          />
          <AppSkeletonBlock
            className="mt-1.5"
            width={74}
            height={10}
            borderRadius={5}
          />
        </View>

        <View className="items-end gap-1.5">
          <AppSkeletonBlock width={68} height={16} borderRadius={6} />
          <AppSkeletonBlock width={94} height={12} borderRadius={6} />
          <AppSkeletonBlock width={54} height={10} borderRadius={5} />
        </View>
      </View>
    </View>
  );
}
