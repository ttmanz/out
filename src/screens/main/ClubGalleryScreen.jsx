import React, { useState, useCallback } from 'react';
import {
  View, Text, Image, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator,
  Alert, Modal, TextInput, Dimensions, RefreshControl,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useFocusEffect } from '@react-navigation/native';
import i18n from '../../lib/i18n';
import { COLORS } from '../../constants/colors';
import { useFeatureGate } from '../../hooks/useFeatureGate';
import { useUser } from '../../contexts/UserContext';
import { getSession } from '../../lib/auth';
import { getClub } from '../../lib/clubs';
import { getClubPhotos, addClubPhoto, deleteClubPhoto } from '../../lib/clubGallery';
import { uploadPostPhoto } from '../../lib/storage';
import { formatAgo } from '../../utils/format';
import BackHeader from '../../components/common/BackHeader';
import PhotoPicker from '../../components/common/PhotoPicker';
import Avatar from '../../components/common/Avatar';
import ReportModal from '../../components/common/ReportModal';

const t = (key, defaultValue, opts) => i18n.t(key, { defaultValue, ...opts });

const COLS = 3;
const GAP = 4;
const TILE = (Dimensions.get('window').width - 16 * 2 - GAP * (COLS - 1)) / COLS;

// Shared photo gallery of a club: every member can add photos; everyone in the club can view them.
const ClubGalleryScreen = ({ navigation, route }) => {
  const { clubId } = route.params;
  const { profile } = useUser();
  const isSiteAdmin = profile?.is_admin === true;
  const [club, setClub] = useState(null);
  useFeatureGate(club?.kind === 'watch' ? 'community_watch' : 'club_groups');

  const [userId, setUserId] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [newUri, setNewUri] = useState(null);
  const [caption, setCaption] = useState('');
  const [uploading, setUploading] = useState(false);
  const [viewing, setViewing] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    const [{ data: { session } }, clubRes, photosRes] = await Promise.all([
      getSession(), getClub(clubId), getClubPhotos(clubId),
    ]);
    setUserId(session?.user?.id ?? null);
    setClub(clubRes.data ?? null);
    setPhotos(photosRes.data ?? []);
    setLoading(false);
    setRefreshing(false);
  }, [clubId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const isClubAdmin = club?.admin_id === userId;
  const suspended = club?.status === 'suspended';

  const handleUpload = async () => {
    if (!newUri || uploading) return;
    setUploading(true);
    const { url, error } = await uploadPostPhoto(userId, newUri);
    if (error) {
      setUploading(false);
      Alert.alert(t('common.error', 'Error'), t('clubGallery.uploadFailed', 'Could not upload the photo.'));
      return;
    }
    const { error: insertError } = await addClubPhoto(clubId, userId, { photo_url: url, caption: caption.trim() });
    setUploading(false);
    if (insertError) {
      Alert.alert(t('common.error', 'Error'), t('clubGallery.uploadFailed', 'Could not upload the photo.'));
      return;
    }
    setNewUri(null);
    setCaption('');
    setAdding(false);
    await load();
  };

  const handleDelete = (photo) => {
    Alert.alert(
      t('clubGallery.deleteTitle', 'Delete photo?'),
      t('clubGallery.deleteDesc', 'This will remove the photo from the club gallery.'),
      [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('common.delete', 'Delete'), style: 'destructive',
          onPress: async () => {
            const { error } = await deleteClubPhoto(photo.id);
            if (!error) {
              setPhotos((prev) => prev.filter((p) => p.id !== photo.id));
              setViewing(null);
            }
          },
        },
      ]
    );
  };

  const canDelete = (p) => p.user_id === userId || isClubAdmin || isSiteAdmin;

  const openReport = (p) => {
    setViewing(null);
    setReportTarget({
      targetType: 'club_photo',
      targetId: p.id,
      reportedUserId: p.user_id,
      contentExcerpt: p.caption || p.photo_url,
    });
  };

  if (loading) {
    return (
      <View style={styles.center}><ActivityIndicator size="large" color={COLORS.primary} /></View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.safe} behavior="padding">
      <BackHeader title={t('clubGallery.title', 'Gallery')} onBack={() => navigation.goBack()} />

      <FlatList
        data={photos}
        keyExtractor={(p) => p.id}
        numColumns={COLS}
        columnWrapperStyle={{ gap: GAP }}
        contentContainerStyle={styles.grid}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={COLORS.primary} />}
        ListHeaderComponent={(
          <View>
            <Text style={styles.clubName} numberOfLines={1}>{club?.name}</Text>
            {!suspended && !adding && (
              <TouchableOpacity style={styles.addBtn} onPress={() => setAdding(true)} activeOpacity={0.85}>
                <Text style={styles.addBtnText}>📷  {t('clubGallery.add', 'Add a photo')}</Text>
              </TouchableOpacity>
            )}
            {adding && (
              <View style={styles.addBox}>
                <PhotoPicker uri={newUri} onChange={(uri) => setNewUri(uri)} aspect={[1, 1]} />
                <TextInput
                  style={styles.captionInput}
                  placeholder={t('clubGallery.captionPlaceholder', 'Add a caption (optional)')}
                  placeholderTextColor={COLORS.textMuted}
                  value={caption}
                  onChangeText={setCaption}
                  maxLength={300}
                />
                <View style={styles.addActions}>
                  <TouchableOpacity style={styles.cancelBtn} onPress={() => { setAdding(false); setNewUri(null); setCaption(''); }}>
                    <Text style={styles.cancelBtnText}>{t('common.cancel', 'Cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.uploadBtn, (!newUri || uploading) && styles.uploadBtnDisabled]}
                    onPress={handleUpload}
                    disabled={!newUri || uploading}
                  >
                    {uploading
                      ? <ActivityIndicator size="small" color={COLORS.black} />
                      : <Text style={styles.uploadBtnText}>{t('clubGallery.upload', 'Upload')}</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}
        ListEmptyComponent={<Text style={styles.empty}>{t('clubGallery.empty', 'No photos yet - add the first one!')}</Text>}
        renderItem={({ item }) => (
          <TouchableOpacity onPress={() => setViewing(item)} activeOpacity={0.85} style={{ marginBottom: GAP }}>
            <Image source={{ uri: item.photo_url }} style={styles.tile} />
          </TouchableOpacity>
        )}
      />

      <Modal visible={!!viewing} transparent animationType="fade" onRequestClose={() => setViewing(null)}>
        <View style={styles.viewerBackdrop}>
          <TouchableOpacity style={styles.viewerClose} onPress={() => setViewing(null)} hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}>
            <Text style={styles.viewerCloseText}>✕</Text>
          </TouchableOpacity>
          {viewing && (
            <>
              <Image source={{ uri: viewing.photo_url }} style={styles.viewerImage} resizeMode="contain" />
              <View style={styles.viewerInfo}>
                <View style={styles.viewerWho}>
                  <Avatar uri={viewing.profiles?.photo_url} name={viewing.profiles?.full_name} size={32} style={{ marginRight: 10 }} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.viewerName}>{viewing.profiles?.full_name ?? t('notifications.someone', 'Someone')}</Text>
                    <Text style={styles.viewerTime}>{formatAgo(viewing.created_at)}</Text>
                  </View>
                  {viewing.user_id !== userId && (
                    <TouchableOpacity style={styles.viewerAction} onPress={() => openReport(viewing)}>
                      <Text style={styles.viewerActionText}>🚩 {t('report.title', 'Report')}</Text>
                    </TouchableOpacity>
                  )}
                  {canDelete(viewing) && (
                    <TouchableOpacity style={styles.viewerAction} onPress={() => handleDelete(viewing)}>
                      <Text style={styles.viewerActionText}>🗑</Text>
                    </TouchableOpacity>
                  )}
                </View>
                {!!viewing.caption && <Text style={styles.viewerCaption}>{viewing.caption}</Text>}
              </View>
            </>
          )}
        </View>
      </Modal>

      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.background },
  grid: { padding: 16, paddingBottom: 48 },
  clubName: { fontSize: 13, color: COLORS.textMuted, marginBottom: 10 },
  addBtn: {
    backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 12,
    alignItems: 'center', marginBottom: 14,
  },
  addBtnText: { color: COLORS.black, fontWeight: '800', fontSize: 14 },
  addBox: {
    backgroundColor: COLORS.surface, borderRadius: 14, padding: 12, marginBottom: 14,
    borderWidth: 1, borderColor: COLORS.border,
  },
  captionInput: {
    borderWidth: 1, borderColor: COLORS.borderAccent, borderRadius: 10, marginTop: 10,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: COLORS.text, backgroundColor: COLORS.surfaceAlt,
  },
  addActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  cancelBtn: {
    flex: 1, borderWidth: 1, borderColor: COLORS.borderAccent, borderRadius: 10,
    paddingVertical: 10, alignItems: 'center',
  },
  cancelBtnText: { color: COLORS.textMuted, fontWeight: '700', fontSize: 14 },
  uploadBtn: { flex: 1, backgroundColor: COLORS.primary, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  uploadBtnDisabled: { opacity: 0.5 },
  uploadBtnText: { color: COLORS.black, fontWeight: '800', fontSize: 14 },
  empty: { color: COLORS.textMuted, textAlign: 'center', marginTop: 40, fontSize: 14 },
  tile: { width: TILE, height: TILE, borderRadius: 8, backgroundColor: COLORS.surface },
  viewerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.95)', justifyContent: 'center' },
  viewerClose: { position: 'absolute', top: 48, right: 20, zIndex: 2 },
  viewerCloseText: { color: '#fff', fontSize: 26, fontWeight: '700' },
  viewerImage: { width: '100%', height: '65%' },
  viewerInfo: { paddingHorizontal: 16, paddingTop: 12 },
  viewerWho: { flexDirection: 'row', alignItems: 'center' },
  viewerName: { color: '#fff', fontWeight: '700', fontSize: 14 },
  viewerTime: { color: 'rgba(255,255,255,0.6)', fontSize: 11 },
  viewerAction: { paddingHorizontal: 10, paddingVertical: 6 },
  viewerActionText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  viewerCaption: { color: '#fff', fontSize: 14, lineHeight: 20, marginTop: 10 },
});

export default ClubGalleryScreen;
