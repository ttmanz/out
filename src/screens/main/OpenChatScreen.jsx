import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet,
  ActivityIndicator, RefreshControl, TextInput, Alert,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useFocusEffect } from '@react-navigation/native';
import { useTranslation } from 'react-i18next';
import { COLORS } from '../../constants/colors';
import { useFeatureGate } from '../../hooks/useFeatureGate';
import { ROUTES } from '../../constants/routes';
import {
  getOpenChatPosts, getOpenChatReplies, createOpenChatReply,
  getPostBlocks, blockUserFromPost, adminDeleteOpenChatPost, deleteOpenChatPost,
} from '../../lib/openChat';
import { getSession } from '../../lib/auth';
import { formatAgo } from '../../utils/format';
import { moderateContent } from '../../lib/moderation';
import { useUser } from '../../contexts/UserContext';
import AdBanner from '../../components/common/AdBanner';
import ProfileBanner from '../../components/common/ProfileBanner';
import LinkPreviewCard from '../../components/common/LinkPreviewCard';
import FeedMedia from '../../components/common/FeedMedia';
import BackHeader from '../../components/common/BackHeader';
import ReportModal from '../../components/common/ReportModal';
import Avatar from '../../components/common/Avatar';
import EmojiPickerButton from '../../components/common/EmojiPickerButton';
import GradientBorder from '../../components/common/GradientBorder';

const OpenChatScreen = ({ navigation, route }) => {
  useFeatureGate('open_chat');
  const { t } = useTranslation();
  const { profile } = useUser();
  const isAdmin = profile?.is_admin === true;
  const [userId, setUserId] = useState(null);
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [replyState, setReplyState] = useState({});
  const [reportTarget, setReportTarget] = useState(null);
  const flatListRef = useRef(null);
  const focusedRef = useRef(false);
  const focusItemId = route?.params?.focusItemId;

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    const [{ data: { session } }, postsRes] = await Promise.all([
      getSession(),
      getOpenChatPosts(),
    ]);
    if (session) setUserId(session.user.id);
    if (!postsRes.error) setPosts(postsRes.data ?? []);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  useEffect(() => {
    if (!focusItemId || focusedRef.current) return;
    const index = posts.findIndex((p) => p.id === focusItemId);
    if (index === -1) return;
    focusedRef.current = true;
    toggleReplies(focusItemId);
    setTimeout(() => flatListRef.current?.scrollToIndex({ index, animated: true, viewPosition: 0.1 }), 300);
  }, [focusItemId, posts]);

  const patchPost = (id, patch) =>
    setReplyState((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));

  const toggleReplies = async (postId) => {
    const cur = replyState[postId] ?? {};
    if (cur.expanded) { patchPost(postId, { expanded: false }); return; }

    patchPost(postId, { expanded: true, loading: true });
    const [repliesRes, blocksRes] = await Promise.all([
      getOpenChatReplies(postId),
      getPostBlocks(postId),
    ]);
    const blockSet = new Set((blocksRes.data ?? []).map((b) => b.blocked_user_id));
    const replies = (repliesRes.data ?? []).filter((r) => !blockSet.has(r.user_id));
    patchPost(postId, { loading: false, replies, blocks: blockSet });
  };

  const handleReply = async (postId) => {
    const ps = replyState[postId] ?? {};
    const text = (ps.text ?? '').trim();
    if (!text) return;
    if (ps.blocks?.has(userId)) {
      Alert.alert(t('common.error'), t('openChat.errors.blocked'));
      return;
    }
    const { flagged, reason } = await moderateContent(text);
    if (flagged) {
      Alert.alert(
        'Reply not allowed',
        `Your reply was flagged for: ${reason}.\nPlease revise it.`
      );
      return;
    }

    patchPost(postId, { sending: true });
    const { error } = await createOpenChatReply(userId, postId, text);
    if (error) {
      Alert.alert(t('common.error'), t('openChat.errors.replyFailed'));
      patchPost(postId, { sending: false });
    } else {
      const repliesRes = await getOpenChatReplies(postId);
      const currentBlocks = replyState[postId]?.blocks ?? new Set();
      const replies = (repliesRes.data ?? []).filter((r) => !currentBlocks.has(r.user_id));
      patchPost(postId, { sending: false, text: '', replies });
    }
  };

  const handleBlock = async (postId, targetUserId) => {
    setReplyState((prev) => ({
      ...prev,
      [postId]: { ...prev[postId], blocking: targetUserId },
    }));
    const { error } = await blockUserFromPost(postId, targetUserId, userId);
    if (error) {
      Alert.alert(t('common.error'), t('openChat.errors.blockFailed'));
      setReplyState((prev) => ({
        ...prev,
        [postId]: { ...prev[postId], blocking: null },
      }));
      return;
    }
    setReplyState((prev) => {
      const ps = prev[postId] ?? {};
      const newBlocks = new Set([...(ps.blocks ?? []), targetUserId]);
      return {
        ...prev,
        [postId]: {
          ...ps,
          blocking: null,
          blocks: newBlocks,
          replies: (ps.replies ?? []).filter((r) => r.user_id !== targetUserId),
        },
      };
    });
  };

  const handleDelete = (postId, isOwn) => {
    Alert.alert(
      t('common.deletePostTitle'),
      t('common.deletePostDesc'),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('common.delete'),
          style: 'destructive',
          onPress: async () => {
            const { error } = isOwn
              ? await deleteOpenChatPost(postId, userId)
              : await adminDeleteOpenChatPost(postId);
            if (error) Alert.alert(t('common.error'), t('common.error'));
            else setPosts((prev) => prev.filter((p) => p.id !== postId));
          },
        },
      ]
    );
  };

  const renderPost = ({ item }) => {
    const ps = replyState[item.id] ?? {};
    const isOwner = userId === item.user_id;
    const isBlocked = ps.blocks?.has(userId);
    const replyCount = ps.replies?.length ?? 0;

    return (
     <GradientBorder radius={14} style={styles.cardOuter}>
      <View style={styles.card}>
        <View style={styles.cardHeader}>
          <Avatar
            uri={item.profiles?.photo_url}
            name={item.profiles?.full_name}
            size={40}
            textColor={COLORS.black}
            style={styles.avatar}
          />
          <View style={{ flex: 1 }}>
            <TouchableOpacity onPress={() => navigation.navigate(ROUTES.MEMBER_PROFILE, { userId: item.user_id, fullName: item.profiles?.full_name })}>
              <Text style={styles.posterName}>{item.profiles?.full_name ?? 'Someone'}</Text>
            </TouchableOpacity>
            <Text style={styles.time}>{formatAgo(item.created_at)}</Text>
          </View>
          {item.user_id !== userId && (
            <TouchableOpacity style={styles.adminDeleteBtn} onPress={() => setReportTarget({ targetType: 'open_chat', targetId: item.id, reportedUserId: item.user_id, contentExcerpt: item.title })}>
              <Text style={styles.adminDeleteBtnText}>🚩</Text>
            </TouchableOpacity>
          )}
          {(isAdmin || isOwner) && (
            <TouchableOpacity style={styles.adminDeleteBtn} onPress={() => handleDelete(item.id, isOwner)}>
              <Text style={styles.adminDeleteBtnText}>🗑</Text>
            </TouchableOpacity>
          )}
        </View>

        <Text style={styles.title}>{item.title}</Text>
        {!!item.venue && <Text style={styles.venue}>📍 {item.venue}</Text>}
        <FeedMedia photo={item.photo_url} style={styles.postPhoto} />
        {!!item.link_url && <LinkPreviewCard url={item.link_url} title={item.link_title} image={item.link_image} domain={item.link_domain} />}

        <TouchableOpacity style={styles.replyToggle} onPress={() => toggleReplies(item.id)}>
          <Text style={styles.replyToggleText}>
            💬 {ps.expanded
              ? t('openChat.hideReplies')
              : `${t('openChat.viewReplies')}${ps.replies != null ? ` (${replyCount})` : ''}`}
          </Text>
        </TouchableOpacity>

        {ps.expanded && (
          <View style={styles.repliesSection}>
            {ps.loading ? (
              <ActivityIndicator size="small" color={COLORS.primary} style={{ marginVertical: 8 }} />
            ) : (
              <>
                {(ps.replies ?? []).length === 0 && !isBlocked && (
                  <Text style={styles.noReplies}>{t('openChat.noReplies')}</Text>
                )}
                {(ps.replies ?? []).map((r) => {
                  const isBeingBlocked = ps.blocking === r.user_id;
                  return (
                    <View key={r.id} style={styles.replyRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.replyName}>{r.profiles?.full_name ?? 'Someone'}</Text>
                        <Text style={styles.replyText}>{r.message}</Text>
                        <Text style={styles.replyTime}>{formatAgo(r.created_at)}</Text>
                      </View>
                      {isOwner && r.user_id !== userId && (
                        <TouchableOpacity
                          style={styles.blockBtn}
                          onPress={() => handleBlock(item.id, r.user_id)}
                          disabled={isBeingBlocked}
                        >
                          {isBeingBlocked
                            ? <ActivityIndicator size="small" color={COLORS.error} />
                            : <Text style={styles.blockBtnText}>⊘</Text>
                          }
                        </TouchableOpacity>
                      )}
                    </View>
                  );
                })}
                {isBlocked ? (
                  <View style={styles.blockedNotice}>
                    <Text style={styles.blockedText}>{t('openChat.blockedFromPost')}</Text>
                  </View>
                ) : (
                  <View style={styles.replyInputRow}>
                    <TextInput
                      style={styles.replyInput}
                      placeholder={t('openChat.replyPlaceholder')}
                      placeholderTextColor={COLORS.textMuted}
                      value={ps.text ?? ''}
                      onChangeText={(v) => patchPost(item.id, { text: v })}
                      returnKeyType="send"
                      onSubmitEditing={() => handleReply(item.id)}
                    />
                    <EmojiPickerButton onEmojiSelected={(e) => patchPost(item.id, { text: (ps.text ?? '') + e })} />
                    <TouchableOpacity
                      style={styles.sendBtn}
                      onPress={() => handleReply(item.id)}
                      disabled={ps.sending}
                    >
                      {ps.sending
                        ? <ActivityIndicator size="small" color={COLORS.black} />
                        : <Text style={styles.sendBtnText}>{t('openChat.send')}</Text>
                      }
                    </TouchableOpacity>
                  </View>
                )}
              </>
            )}
          </View>
        )}
      </View>
     </GradientBorder>
    );
  };

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={styles.safe} behavior="padding">
      <BackHeader title={t('openChat.title')} onBack={() => navigation.goBack()} />

      <FlatList
        ref={flatListRef}
        data={posts}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        onScrollToIndexFailed={(info) => {
          flatListRef.current?.scrollToOffset({ offset: info.averageItemLength * info.index, animated: true });
          setTimeout(() => flatListRef.current?.scrollToIndex({ index: info.index, animated: true }), 100);
        }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={COLORS.primary} />
        }
        ListHeaderComponent={() => (
          <>
            <AdBanner page="OpenChat" />
            <ProfileBanner navigation={navigation} />
          </>
        )}
        ListEmptyComponent={<Text style={styles.empty}>{t('openChat.noPosts')}</Text>}
        renderItem={renderPost}
      />

      <TouchableOpacity
        style={styles.fab}
        onPress={() => navigation.navigate(ROUTES.CREATE_OPEN_CHAT)}
      >
        <Text style={styles.fabText}>+</Text>
      </TouchableOpacity>
      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </KeyboardAvoidingView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.background },
  list: { padding: 16, paddingBottom: 100 },
  empty: { textAlign: 'center', color: COLORS.textMuted, fontSize: 15, marginTop: 60, paddingHorizontal: 32, lineHeight: 22 },
  cardOuter: { marginBottom: 14 },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: 12,
    padding: 16,
  },
  cardHeader: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  avatar: { marginRight: 10 },
  posterName: { fontWeight: '700', fontSize: 14, color: COLORS.text },
  time: { fontSize: 12, color: COLORS.textMuted, marginTop: 1 },
  adminDeleteBtn: { paddingHorizontal: 8, paddingVertical: 4 },
  adminDeleteBtnText: { fontSize: 18 },
  title: { fontSize: 16, fontWeight: '600', color: COLORS.text, marginBottom: 6, lineHeight: 22 },
  venue: { fontSize: 13, color: COLORS.textMuted, marginBottom: 10 },
  postPhoto: { width: '100%', height: 180, borderRadius: 10, marginBottom: 10 },
  replyToggle: { alignSelf: 'flex-start' },
  replyToggleText: { fontSize: 13, color: COLORS.primary, fontWeight: '700' },
  repliesSection: { marginTop: 12, borderTopWidth: 1, borderTopColor: COLORS.border, paddingTop: 12 },
  noReplies: { fontSize: 13, color: COLORS.textMuted, marginBottom: 10 },
  replyRow: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: 12 },
  replyName: { fontSize: 13, fontWeight: '700', color: COLORS.text },
  replyText: { fontSize: 13, color: COLORS.text, marginTop: 1 },
  replyTime: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  blockBtn: { paddingHorizontal: 8, paddingVertical: 4, marginLeft: 8, marginTop: 2 },
  blockBtnText: { fontSize: 18, color: COLORS.error },
  blockedNotice: {
    backgroundColor: 'rgba(231,76,60,0.1)',
    borderRadius: 10, padding: 12, marginTop: 4,
    borderWidth: 1, borderColor: COLORS.error,
  },
  blockedText: { fontSize: 13, color: COLORS.error, textAlign: 'center' },
  replyInputRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  replyInput: {
    flex: 1,
    borderWidth: 1, borderColor: COLORS.borderAccent, borderRadius: 10,
    paddingHorizontal: 12, paddingVertical: 8,
    fontSize: 13, backgroundColor: COLORS.surface, color: COLORS.text,
  },
  sendBtn: {
    backgroundColor: COLORS.primary, borderRadius: 10,
    paddingHorizontal: 14, paddingVertical: 9,
  },
  sendBtnText: { fontSize: 13, fontWeight: '700', color: COLORS.black },
  fab: {
    position: 'absolute', bottom: 24, right: 24,
    width: 56, height: 56, borderRadius: 28,
    backgroundColor: COLORS.primary,
    justifyContent: 'center', alignItems: 'center',
    shadowColor: COLORS.black,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.25, shadowRadius: 8, elevation: 6,
  },
  fabText: { color: COLORS.black, fontSize: 28, lineHeight: 32, fontWeight: '700' },
});

export default OpenChatScreen;
