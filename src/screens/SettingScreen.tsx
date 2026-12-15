import React, { useCallback, useEffect } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ChevronLeft,
  ChevronRight,
  DownloadCloud,
  Film,
  History,
  RefreshCw,
  Sparkles,
} from 'lucide-react-native';
import { COLORS } from '../constants/colors';
import { RootStackParamList } from '../navigation/AppNavigator';
import { useUpdaterStore } from '../store/useUpdaterStore';
import { useResponsive } from '../utils/responsive';

export default function SettingScreen() {
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute();
  const isTabScreen = route.name === 'SettingTab';
  const insets = useSafeAreaInsets();
  const { rs } = useResponsive();
  const versionInfo = useUpdaterStore(state => state.versionInfo);
  const isCheckingUpdate = useUpdaterStore(state => state.isChecking);
  const loadVersionInfo = useUpdaterStore(state => state.loadVersionInfo);
  const checkUpdate = useUpdaterStore(state => state.checkUpdate);

  useEffect(() => {
    loadVersionInfo();
  }, [loadVersionInfo]);

  const handleGoBack = useCallback(() => {
    navigation.goBack();
  }, [navigation]);

  const handleGoHistory = useCallback(() => {
    navigation.navigate('History');
  }, [navigation]);

  const handleGoFacebookDownload = useCallback(() => {
    navigation.navigate('FacebookDownload');
  }, [navigation]);

  const handleGoTutienhoi = useCallback(() => {
    navigation.navigate('TutienhoiBrowser');
  }, [navigation]);

  const handleCheckUpdate = useCallback(() => {
    checkUpdate({ silent: false });
  }, [checkUpdate]);

  return (
    <View style={styles.container}>
      {/* Header (Chỉ hiện khi mở dạng Stack) */}
      {!isTabScreen ? (
        <View
          style={[
            styles.header,
            {
              paddingTop: insets.top + rs(8),
              paddingHorizontal: rs(16),
              paddingBottom: rs(12),
            },
          ]}
        >
          <Pressable
            onPress={handleGoBack}
            hitSlop={8}
            style={[
              styles.backBtn,
              { width: rs(38), height: rs(38), borderRadius: rs(19) },
            ]}
            accessibilityRole="button"
            accessibilityLabel="Quay lại"
          >
            <ChevronLeft color={COLORS.ink} size={rs(22)} />
          </Pressable>

          <Text style={[styles.headerTitle, { fontSize: rs(18) }]}>
            Góc cài đặt
          </Text>

          {/* Placeholder View to keep Title centered */}
          <View style={{ width: rs(38) }} />
        </View>
      ) : null}

      {/* Settings Options */}
      <View
        style={[
          styles.content,
          {
            padding: rs(16),
            paddingTop: isTabScreen ? insets.top + rs(72) : rs(16),
            paddingBottom: isTabScreen
              ? insets.bottom + rs(96)
              : insets.bottom + rs(24),
            gap: rs(12),
          },
        ]}
      >
        <View style={[styles.sectionHeaderRow, { gap: rs(6) }]}>
          <Sparkles color={COLORS.primary} size={rs(15)} />
          <Text style={[styles.sectionTitle, { fontSize: rs(14) }]}>
            Góc riêng của bạn
          </Text>
        </View>

        {/* Item 1: Lịch sử xem */}
        <Pressable
          onPress={handleGoHistory}
          style={({ pressed }) => [
            styles.menuItem,
            {
              paddingVertical: rs(14),
              paddingHorizontal: rs(14),
              borderRadius: rs(18),
              transform: [{ translateY: pressed ? 2 : 0 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Chuyển đến màn hình lịch sử xem"
        >
          <View style={[styles.menuItemLeft, { gap: rs(12) }]}>
            <View
              style={[
                styles.menuIconContainer,
                styles.historyIconContainer,
                { width: rs(42), height: rs(42), borderRadius: rs(14) },
              ]}
            >
              <History color={COLORS.primary} size={rs(20)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuItemTitle, { fontSize: rs(15) }]}>
                Nhật ký xem phim
              </Text>
              <Text
                style={[
                  styles.menuItemSubtitle,
                  { fontSize: rs(12), marginTop: rs(2) },
                ]}
              >
                Xem tiếp các tập phim bạn đang thưởng thức dở
              </Text>
            </View>
          </View>
          <ChevronRight color={COLORS.inkMuted} size={rs(18)} />
        </Pressable>

        {/* Item 2: Tải Video Facebook */}
        <Pressable
          onPress={handleGoFacebookDownload}
          style={({ pressed }) => [
            styles.menuItem,
            {
              paddingVertical: rs(14),
              paddingHorizontal: rs(14),
              borderRadius: rs(18),
              transform: [{ translateY: pressed ? 2 : 0 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Chuyển đến màn hình tải video Facebook"
        >
          <View style={[styles.menuItemLeft, { gap: rs(12) }]}>
            <View
              style={[
                styles.menuIconContainer,
                { width: rs(42), height: rs(42), borderRadius: rs(14) },
              ]}
            >
              <DownloadCloud color={COLORS.secondaryDark} size={rs(20)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuItemTitle, { fontSize: rs(15) }]}>
                Tải video Facebook
              </Text>
              <Text
                style={[
                  styles.menuItemSubtitle,
                  { fontSize: rs(12), marginTop: rs(2) },
                ]}
              >
                Lưu nhanh clip & thước phim Reels về máy
              </Text>
            </View>
          </View>
          <ChevronRight color={COLORS.inkMuted} size={rs(18)} />
        </Pressable>

        {/* Item 3: Tải phim Tu Tiên Giới (tutienhoi.com) */}
        <Pressable
          onPress={handleGoTutienhoi}
          style={({ pressed }) => [
            styles.menuItem,
            {
              paddingVertical: rs(14),
              paddingHorizontal: rs(14),
              borderRadius: rs(18),
              transform: [{ translateY: pressed ? 2 : 0 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Chuyển đến màn hình duyệt và tải phim Tu Tiên Giới"
        >
          <View style={[styles.menuItemLeft, { gap: rs(12) }]}>
            <View
              style={[
                styles.menuIconContainer,
                styles.tutienhoiIconContainer,
                { width: rs(42), height: rs(42), borderRadius: rs(14) },
              ]}
            >
              <Film color="#E11D48" size={rs(20)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuItemTitle, { fontSize: rs(15) }]}>
                Tải phim Tu Tiên Giới
              </Text>
              <Text
                style={[
                  styles.menuItemSubtitle,
                  { fontSize: rs(12), marginTop: rs(2) },
                ]}
              >
                Duyệt tutienhoi.com, quét phim & tải từng phần xem offline
              </Text>
            </View>
          </View>
          <ChevronRight color={COLORS.inkMuted} size={rs(18)} />
        </Pressable>

        {/* Item 4: Kiểm tra cập nhật */}
        <Pressable
          onPress={handleCheckUpdate}
          disabled={isCheckingUpdate}
          style={({ pressed }) => [
            styles.menuItem,
            {
              paddingVertical: rs(14),
              paddingHorizontal: rs(14),
              borderRadius: rs(18),
              transform: [{ translateY: pressed ? 2 : 0 }],
            },
          ]}
          accessibilityRole="button"
          accessibilityLabel="Kiểm tra cập nhật ứng dụng"
        >
          <View style={[styles.menuItemLeft, { gap: rs(12) }]}>
            <View
              style={[
                styles.menuIconContainer,
                styles.updaterIconContainer,
                { width: rs(42), height: rs(42), borderRadius: rs(14) },
              ]}
            >
              <RefreshCw color="#0284C7" size={rs(20)} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[styles.menuItemTitle, { fontSize: rs(15) }]}>
                Kiểm tra cập nhật
              </Text>
              <Text
                style={[
                  styles.menuItemSubtitle,
                  { fontSize: rs(12), marginTop: rs(2) },
                ]}
              >
                {versionInfo
                  ? `Phiên bản hiện tại: v${versionInfo.versionName} (JS ${versionInfo.jsVersion})`
                  : 'Kiểm tra bản cập nhật JS hoặc APK mới'}
              </Text>
            </View>
          </View>
          {isCheckingUpdate ? (
            <ActivityIndicator color={COLORS.primary} size="small" />
          ) : (
            <ChevronRight color={COLORS.inkMuted} size={rs(18)} />
          )}
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderBottomWidth: 2,
    borderBottomColor: COLORS.border,
  },
  backBtn: {
    backgroundColor: COLORS.card,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderBottomWidth: 3.5,
    borderBottomColor: COLORS.borderStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  content: {
    flex: 1,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  sectionTitle: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  menuItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.card,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderBottomWidth: 4.5,
    borderBottomColor: COLORS.borderStrong,
  },
  menuItemLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    marginRight: 8,
  },
  menuIconContainer: {
    backgroundColor: COLORS.secondarySoft,
    borderWidth: 1.5,
    borderColor: '#A9EFE6',
    justifyContent: 'center',
    alignItems: 'center',
  },
  historyIconContainer: {
    backgroundColor: COLORS.primarySoft,
    borderColor: COLORS.border,
  },
  tutienhoiIconContainer: {
    backgroundColor: '#FFE4E6',
    borderColor: '#FDA4AF',
  },
  updaterIconContainer: {
    backgroundColor: '#E0F2FE',
    borderColor: '#7DD3FC',
  },
  menuItemTitle: {
    color: COLORS.ink,
    fontWeight: '800',
  },
  menuItemSubtitle: {
    color: COLORS.inkSoft,
    fontWeight: '500',
  },
});
