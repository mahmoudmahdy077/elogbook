import type { ReactNode } from 'react';
import { View, Text, TouchableOpacity, ScrollView, RefreshControl } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useSideMenu } from '../lib/side-menu-context';
import { clinicalTokens, isMobileFeatureEnabled, type MobileFeatureKey } from '@elogbook/shared';
import { useRemoteConfig } from '../lib/remote-config-context';
import { useTheme } from '../lib/theme';
import { paletteFor } from '../lib/ui/screen-theme';

interface ScreenWrapperProps {
  title: string;
  children: ReactNode;
  scroll?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  rightAction?: ReactNode;
  /** Web-controlled module key; a disabled module shows a notice instead. */
  featureKey?: MobileFeatureKey;
}

export default function ScreenWrapper({
  title,
  children,
  scroll = true,
  refreshing = false,
  onRefresh,
  rightAction,
  featureKey,
}: ScreenWrapperProps) {
  const insets = useSafeAreaInsets();
  const { toggle } = useSideMenu();
  const { config } = useRemoteConfig();
  const moduleDisabled = featureKey ? !isMobileFeatureEnabled(config, featureKey) : false;
  const p = paletteFor(useTheme().mode);

  const header = (
    <View
      className="flex-row items-center justify-between px-5 pb-2"
      style={{
        paddingTop: insets.top + 8,
        backgroundColor: p.bg,
      }}
    >
      <Text
        className="text-[28px] tracking-tight"
        style={{
          fontFamily: clinicalTokens.fonts.heading,
          fontWeight: '700',
          color: p.ink,
        }}
      >
        {title}
      </Text>
      <View className="flex-row items-center gap-2">
        {rightAction}
        <TouchableOpacity
          onPress={toggle}
          className="w-10 h-10 rounded-full items-center justify-center"
          style={{ backgroundColor: p.sheet, borderWidth: 1, borderColor: p.rule }}
          accessibilityLabel="Open menu"
          accessibilityRole="button"
        >
          <Ionicons
            name="ellipsis-horizontal"
            size={22}
            color={p.accentText}
          />
        </TouchableOpacity>
      </View>
    </View>
  );

  const content = moduleDisabled ? (
    <View
      style={{
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 28,
        paddingVertical: 40,
      }}
    >
      <Ionicons name="lock-closed-outline" size={32} color={p.quiet} />
      <Text
        style={{
          marginTop: 12,
          textAlign: 'center',
          fontFamily: clinicalTokens.fonts.heading,
          fontSize: 17,
          color: p.ink,
        }}
      >
        Module turned off
      </Text>
      <Text
        style={{
          marginTop: 6,
          textAlign: 'center',
          fontFamily: clinicalTokens.fonts.body,
          fontSize: 14,
          lineHeight: 20,
          color: p.muted,
        }}
      >
        Your organisation disabled this module in the app settings. Contact your administrator if
        you need it.
      </Text>
    </View>
  ) : (
    children
  );

  if (!scroll) {
    return (
      <View
        className="flex-1"
        style={{ backgroundColor: p.bg }}
      >
        {header}
        <View className="flex-1 px-5 pb-4">{content}</View>
      </View>
    );
  }

  return (
    <View
      className="flex-1"
      style={{ backgroundColor: p.bg }}
    >
      {header}
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32 }}
        refreshControl={
          onRefresh ? (
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={p.accentText}
              colors={[p.accentText]}
            />
          ) : undefined
        }
        showsVerticalScrollIndicator={false}
      >
        {content}
      </ScrollView>
    </View>
  );
}
