import React, { useState, useCallback, useMemo } from 'react';
import {
  View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator, Alert, TextInput,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import i18n from '../../lib/i18n';
import { COLORS } from '../../constants/colors';
import { ROUTES } from '../../constants/routes';
import { useFeatureGate } from '../../hooks/useFeatureGate';
import { getSession } from '../../lib/auth';
import { getClub, getClubMembers } from '../../lib/clubs';
import { getMyClubChats, createClubChat, chatErrorMessage, MAX_CHAT_PEOPLE } from '../../lib/clubChats';
import { formatAgo } from '../../utils/format';
import BackHeader from '../../components/common/BackHeader';
import Avatar from '../../components/common/Avatar';

const t = (key, defaultValue, opts) => i18n.t(key, { defaultValue, ...opts });

// My private chats inside one club, plus "start a new private chat" with up to 4 other members.
const ClubChatsScreen = ({ navigation, route }) => {
  const { clubId } = route.params;
  const [club, setClub] = useState(null);
  useFeatureGate(club?.kind === 'watch' ? 'community_watch' : 'club_groups');

  const [userId, setUserId] = useState(null);
  const [chats, setChats] = useState([]);
  const [candidates, setCandidates] = useState([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [picked, setPicked] = useState([]);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const [{ data: { session } }, clubRes, membersRes, chatsRes] = await Promise.all([
      getSession(), getClub(clubId), getClubMembers(clubId), getMyClubChats(clubId),
    ]);
    const uid = session?.user?.id ?? null;
    const c = clubRes.data ?? null;
    setUserId(uid);
    setClub(c);
    setChats(chatsRes.data ?? []);

    // Everyone who can be added: approved members + the club admin, never myself
    const list = (membersRes.data ?? [])
      .filter((m) => m.status === 'approved')
      .map((m) => ({ id: m.user_id, name: m.member?.full_name ?? '?', photo: m.member?.photo_url ?? null }));
    if (c?.admin_id && !list.some((p) => p.id === c.admin_id)) {
      list.push({ id: c.admin_id, name: c.admin?.full_name ?? '?', photo: null });
    }
    setCandidates(list.filter((p) => p.id !== uid).sort((a, b) => a.name.localeCompare(b.name)));
    setLoading(false);
  }, [clubId]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const suspended = club?.status === 'suspended';
  const maxOthers = MAX_CHAT_PEOPLE - 1;

  const toggle = (id) => {
    setPicked((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= maxOthers) {
        Alert.alert(
          t('clubChats.limitTitle', 'Chat is full'),
          t('clubChats.limitDesc', 'A private chat can have at most {{n}} people, including you.', { n: MAX_CHAT_PEOPLE }),
        );
        return prev;
      }
      return [...prev, id];
    });
  };

  const handleCreate = async () => {
    if (!picked.length || saving) return;
    setSaving(true);
    const { data: chatId, error } = await createClubChat(clubId, name.trim(), picked);
    setSaving(false);
    if (error || !chatId) {
      Alert.alert(t('common.error', 'Error'), chatErrorMessage(error, t('clubChats.createFailed', 'Could not start the chat.')));
      return;
    }
    setCreating(false);
    setPicked([]);
    setName('');
    await load();
    navigation.navigate(ROUTES.CLUB_CHAT, { chatId });
  };

  const titleOf = (chat) => {
    if (chat.name) return chat.name;
    const others = (chat.club_chat_members ?? [])
      .filter((m) => m.user_id !== userId)
      .map((m) => m.profiles?.full_name ?? '?');
    return others.join(', ') || t('clubChats.untitled', 'Private chat');
  };

  if (loading) {
    return <View style={styles.center}><ActivityIndicator size="large" color={COLORS.primary} /></View>;
  }

  return (
    <View style={styles.safe}>
      <BackHeader title={t('clubChats.title', 'Private chats')} onBack={() => navigation.goBack()} />

      <FlatList
        data={creating ? [] : chats}
        keyExtractor={(c) => c.id}
        contentContainerStyle={styles.list}
        ListHeaderComponent={(
          <View>
            <Text style={styles.clubName} numberOfLines={1}>{club?.name}</Text>
            <View style={styles.privacyNote}>
              <Text style={styles.privacyNoteText}>
                🔒 {t('clubChats.privacy', 'Only the people in a chat can read it - not the club administrator and not other members. Up to {{n}} people per chat.', { n: MAX_CHAT_PEOPLE })}
              </Text>
            </View>

            {!creating && !suspended && (
              <TouchableOpacity style={styles.newBtn} onPress={() => setCreating(true)} activeOpacity={0.85}>
                <Text style={styles.newBtnText}>＋  {t('clubChats.new', 'New private chat')}</Text>
              </TouchableOpacity>
            )}

            {creating && (
              <View style={styles.createBox}>
                <Text style={styles.createTitle}>
                  {t('clubChats.pick', 'Choose who to chat with')} ({picked.length}/{maxOthers})
                </Text>
                {candidates.length === 0
                  ? <Text style={styles.empty}>{t('clubChats.noOthers', 'There are no other members in this club yet.')}</Text>
                  : candidates.map((p) => {
                    const on = picked.includes(p.id);
                    return (
                      <TouchableOpacity key={p.id} style={styles.pickRow} onPress={() => toggle(p.id)} activeOpacity={0.7}>
                        <Avatar uri={p.photo} name={p.name} size={36} style={{ marginRight: 12 }} />
                        <Text style={styles.pickName}>{p.name}</Text>
                        <View style={[styles.check, on && styles.checkOn]}>
                          {on && <Text style={styles.checkMark}>✓</Text>}
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                <TextInput
                  style={styles.nameInput}
                  placeholder={t('clubChats.namePlaceholder', 'Chat name (optional)')}
                  placeholderTextColor={COLORS.textMuted}
                  value={name}
                  onChangeText={setName}
                  maxLength={60}
                />
                <View style={styles.createActions}>
                  <TouchableOpacity style={styles.cancelBtn} onPress={() => { setCreating(false); setPicked([]); setName(''); }}>
                    <Text style={styles.cancelBtnText}>{t('common.cancel', 'Cancel')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.startBtn, (!picked.length || saving) && styles.startBtnDisabled]}
                    onPress={handleCreate}
                    disabled={!picked.length || saving}
                  >
                    {saving
                      ? <ActivityIndicator size="small" color={COLORS.black} />
                      : <Text style={styles.startBtnText}>{t('clubChats.start', 'Start chat')}</Text>}
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        )}
        ListEmptyComponent={creating ? null : <Text style={styles.empty}>{t('clubChats.empty', 'You have no private chats in this club yet.')}</Text>}
        renderItem={({ item }) => (
          <TouchableOpacity
            style={styles.chatRow}
            onPress={() => navigation.navigate(ROUTES.CLUB_CHAT, { chatId: item.id })}
            activeOpacity={0.8}
          >
            <View style={styles.chatIcon}><Text style={{ fontSize: 18 }}>🔒</Text></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.chatTitle} numberOfLines={1}>{titleOf(item)}</Text>
              <Text style={styles.chatPreview} numberOfLines={1}>
                {item.last_message_content || t('clubChats.noMessages', 'No messages yet')}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={styles.chatTime}>{item.last_message_content ? formatAgo(item.last_message_at) : ''}</Text>
              <Text style={styles.chatCount}>{(item.club_chat_members ?? []).length} 👥</Text>
            </View>
          </TouchableOpacity>
        )}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.background },
  list: { padding: 16, paddingBottom: 48 },
  clubName: { fontSize: 13, color: COLORS.textMuted, marginBottom: 10 },
  privacyNote: {
    backgroundColor: 'rgba(41,93,255,0.1)', borderRadius: 12, padding: 12, marginBottom: 14,
    borderWidth: 1, borderColor: COLORS.borderAccent,
  },
  privacyNoteText: { fontSize: 12, color: COLORS.primary, lineHeight: 17, fontWeight: '600' },
  newBtn: { backgroundColor: COLORS.primary, borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginBottom: 14 },
  newBtnText: { color: COLORS.black, fontWeight: '800', fontSize: 14 },
  createBox: {
    backgroundColor: COLORS.surface, borderRadius: 14, padding: 14, marginBottom: 14,
    borderWidth: 1, borderColor: COLORS.border,
  },
  createTitle: { fontSize: 12, fontWeight: '700', color: COLORS.primary, textTransform: 'uppercase', letterSpacing: 0.6, marginBottom: 10 },
  pickRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8 },
  pickName: { flex: 1, fontSize: 14, color: COLORS.text, fontWeight: '500' },
  check: {
    width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: COLORS.borderAccent,
    alignItems: 'center', justifyContent: 'center',
  },
  checkOn: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  checkMark: { color: COLORS.black, fontWeight: '800', fontSize: 14 },
  nameInput: {
    borderWidth: 1, borderColor: COLORS.borderAccent, borderRadius: 10, marginTop: 12,
    paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: COLORS.text, backgroundColor: COLORS.surfaceAlt,
  },
  createActions: { flexDirection: 'row', gap: 10, marginTop: 12 },
  cancelBtn: { flex: 1, borderWidth: 1, borderColor: COLORS.borderAccent, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  cancelBtnText: { color: COLORS.textMuted, fontWeight: '700', fontSize: 14 },
  startBtn: { flex: 1, backgroundColor: COLORS.primary, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  startBtnDisabled: { opacity: 0.5 },
  startBtnText: { color: COLORS.black, fontWeight: '800', fontSize: 14 },
  empty: { color: COLORS.textMuted, textAlign: 'center', marginTop: 24, fontSize: 14 },
  chatRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.surface, borderRadius: 14,
    padding: 12, marginBottom: 10, borderWidth: 1, borderColor: COLORS.border,
  },
  chatIcon: {
    width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(41,93,255,0.12)',
    alignItems: 'center', justifyContent: 'center', marginRight: 12,
  },
  chatTitle: { fontSize: 15, fontWeight: '700', color: COLORS.text },
  chatPreview: { fontSize: 13, color: COLORS.textMuted, marginTop: 2 },
  chatTime: { fontSize: 11, color: COLORS.textMuted },
  chatCount: { fontSize: 11, color: COLORS.primary, marginTop: 4, fontWeight: '700' },
});

export default ClubChatsScreen;
