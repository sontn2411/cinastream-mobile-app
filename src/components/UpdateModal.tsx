import React, { memo } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { DownloadCloud, RefreshCw, ShieldAlert, Sparkles } from 'lucide-react-native';
import { COLORS } from '../constants/colors';
import { useUpdaterStore } from '../store/useUpdaterStore';
import { formatBytes } from '../utils/format';
import { useResponsive } from '../utils/responsive';

export const UpdateModal = memo(function UpdateModalComponent() {
  const { rs } = useResponsive();
  const showModal = useUpdaterStore(state => state.showModal);
  const availableUpdate = useUpdaterStore(state => state.availableUpdate);
  const isDownloading = useUpdaterStore(state => state.isDownloading);
  const downloadedApkPath = useUpdaterStore(state => state.downloadedApkPath);
  const progress = useUpdaterStore(state => state.progress);
  const receivedBytes = useUpdaterStore(state => state.receivedBytes);
  const totalBytes = useUpdaterStore(state => state.totalBytes);
  const error = useUpdaterStore(state => state.error);
  const needsInstallPermission = useUpdaterStore(
    state => state.needsInstallPermission,
  );
  const startUpdate = useUpdaterStore(state => state.startUpdate);
  const retryInstallApk = useUpdaterStore(state => state.retryInstallApk);
  const dismissModal = useUpdaterStore(state => state.dismissModal);

  if (!showModal || !availableUpdate) {
    return null;
  }

  const isOta = availableUpdate.kind === 'ota';
  const isForce = Boolean(availableUpdate.info.forceUpdate);
  const versionLabel = isOta
    ? `JS ${availableUpdate.info.jsVersion}`
    : `v${availableUpdate.info.versionName}`;
  const changelog =
    availableUpdate.info.changelog?.trim() ||
    (isOta
      ? 'Cập nhật giao diện và sửa lỗi nhanh ngay trong ứng dụng.'
      : 'Phiên bản mới với nâng cấp hệ thống và tính năng mới.');

  return (
    <Modal
      visible={showModal}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={dismissModal}
    >
      <Pressable
        style={styles.backdrop}
        onPress={isForce || isDownloading ? undefined : dismissModal}
      >
        <Pressable
          onPress={e => e.stopPropagation()}
          style={[
            styles.card,
            {
              width: rs(334),
              borderRadius: rs(26),
              paddingHorizontal: rs(20),
              paddingTop: rs(22),
              paddingBottom: rs(18),
            },
          ]}
        >
          <View style={[styles.badgeRow, { gap: rs(8), marginBottom: rs(10) }]}>
            <View
              style={[
                styles.iconBadge,
                { width: rs(40), height: rs(40), borderRadius: rs(14) },
              ]}
            >
              {isOta ? (
                <RefreshCw color={COLORS.primary} size={rs(20)} />
              ) : (
                <DownloadCloud color={COLORS.primary} size={rs(20)} />
              )}
            </View>
            <View style={{ flex: 1 }}>
              <View style={[styles.pillTag, { paddingHorizontal: rs(8), paddingVertical: rs(2), borderRadius: rs(8) }]}>
                <Sparkles color={COLORS.primary} size={rs(11)} />
                <Text style={[styles.pillTagText, { fontSize: rs(11) }]}>
                  {isOta ? 'Cập nhật nhanh (OTA)' : 'Bản cập nhật mới (APK)'}
                </Text>
              </View>
              <Text style={[styles.title, { fontSize: rs(17), marginTop: rs(4) }]}>
                Phiên bản {versionLabel}
              </Text>
            </View>
          </View>

          <ScrollView
            style={[
              styles.changelogBox,
              {
                maxHeight: rs(140),
                borderRadius: rs(14),
                padding: rs(12),
                marginBottom: rs(14),
              },
            ]}
          >
            <Text style={[styles.changelogText, { fontSize: rs(13), lineHeight: rs(19) }]}>
              {changelog}
            </Text>
          </ScrollView>

          {isDownloading ? (
            <View style={{ marginBottom: rs(14) }}>
              <View style={[styles.progressTrack, { height: rs(10), borderRadius: rs(5) }]}>
                <View
                  style={[
                    styles.progressFill,
                    { width: `${Math.max(4, progress)}%`, borderRadius: rs(5) },
                  ]}
                />
              </View>
              <Text style={[styles.progressText, { fontSize: rs(12), marginTop: rs(6) }]}>
                Đang tải... {progress}%
                {totalBytes > 0
                  ? ` (${formatBytes(receivedBytes)} / ${formatBytes(totalBytes)})`
                  : ''}
              </Text>
            </View>
          ) : null}

          {needsInstallPermission ? (
            <View
              style={[
                styles.noticeBox,
                {
                  borderRadius: rs(12),
                  padding: rs(10),
                  marginBottom: rs(12),
                  gap: rs(8),
                },
              ]}
            >
              <ShieldAlert color={COLORS.warning} size={rs(18)} />
              <Text style={[styles.noticeText, { fontSize: rs(12), flex: 1 }]}>
                Hãy bật "Cho phép cài đặt ứng dụng không xác định" trong Cài đặt, sau đó bấm nút bên dưới để tiếp tục cài APK.
              </Text>
            </View>
          ) : null}

          {error ? (
            <Text style={[styles.errorText, { fontSize: rs(12), marginBottom: rs(12) }]}>
              {error}
            </Text>
          ) : null}

          <View style={[styles.actionsRow, { gap: rs(10) }]}>
            {!isForce && !isDownloading ? (
              <Pressable
                onPress={dismissModal}
                style={({ pressed }) => [
                  styles.secondaryBtn,
                  {
                    flex: 1,
                    height: rs(44),
                    borderRadius: rs(14),
                    transform: [{ translateY: pressed ? 2 : 0 }],
                  },
                ]}
              >
                <Text style={[styles.secondaryBtnText, { fontSize: rs(14) }]}>
                  Để sau
                </Text>
              </Pressable>
            ) : null}

            <Pressable
              onPress={
                needsInstallPermission || (!isOta && downloadedApkPath)
                  ? retryInstallApk
                  : startUpdate
              }
              disabled={isDownloading}
              style={({ pressed }) => [
                styles.primaryBtn,
                isDownloading && styles.primaryBtnDisabled,
                {
                  flex: 1.4,
                  height: rs(44),
                  borderRadius: rs(14),
                  transform: [{ translateY: pressed && !isDownloading ? 2 : 0 }],
                },
              ]}
            >
              {isDownloading ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={[styles.primaryBtnText, { fontSize: rs(14) }]}>
                  {needsInstallPermission || (!isOta && downloadedApkPath)
                    ? 'Cài đặt ngay'
                    : isOta
                      ? 'Cập nhật ngay'
                      : 'Tải & Cài đặt'}
                </Text>
              )}
            </Pressable>
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(45, 31, 37, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  card: {
    backgroundColor: COLORS.card,
    borderWidth: 2,
    borderColor: COLORS.border,
    borderBottomWidth: 5,
    borderBottomColor: COLORS.borderStrong,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconBadge: {
    backgroundColor: COLORS.primarySoft,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  pillTag: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.primarySoft,
  },
  pillTagText: {
    color: COLORS.primary,
    fontWeight: '800',
  },
  title: {
    color: COLORS.ink,
    fontWeight: '900',
  },
  changelogBox: {
    backgroundColor: COLORS.background,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  changelogText: {
    color: COLORS.inkSoft,
    fontWeight: '600',
  },
  progressTrack: {
    width: '100%',
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: COLORS.primary,
  },
  progressText: {
    color: COLORS.inkMuted,
    fontWeight: '700',
    textAlign: 'center',
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  noticeText: {
    color: '#9A3412',
    fontWeight: '600',
  },
  errorText: {
    color: COLORS.danger,
    fontWeight: '700',
    textAlign: 'center',
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  secondaryBtn: {
    backgroundColor: COLORS.surface,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    borderBottomWidth: 3.5,
    borderBottomColor: COLORS.borderStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  secondaryBtnText: {
    color: COLORS.inkSoft,
    fontWeight: '800',
  },
  primaryBtn: {
    backgroundColor: COLORS.primary,
    borderWidth: 1.5,
    borderColor: COLORS.primaryDark,
    borderBottomWidth: 3.5,
    borderBottomColor: COLORS.primaryDark,
    justifyContent: 'center',
    alignItems: 'center',
  },
  primaryBtnDisabled: {
    opacity: 0.75,
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
});
