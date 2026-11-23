import React, { useState, useCallback, useRef, useEffect } from 'react';
import {
  View, Text, FlatList, TouchableOpacity, StyleSheet, TextInput, ActivityIndicator,
  SafeAreaView, Alert, StatusBar, Modal,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useFocusEffect } from '@react-navigation/native';
import i18n from '../../lib/i18n';
import { COLORS } from '../../constants/colors';
import { getSession } from '../../lib/auth';
import { supabase } from '../../lib/supabase';
import { getClub, getClubMembers } from '../../lib/clubs';
import {
  getClubChat, getClubChatMessages, sendClubChatMessage, deleteClubChatMessage,
  leaveClubChat, addClubChatMember, chatErrorMessage, MAX_CHAT_PEOPLE,
} from '../../lib/clubChats';
import { blockMember } from '../../lib/friends';
import { setOpenConversationId } from '../../lib/pushNotifications';
import { formatAgo } from '../../utils/format';
import Avatar from '../../components/common/Avatar';
import EmojiPickerButton from '../../components/common/EmojiPickerButton';
import ReportModal from '../../components/common/ReportModal';

const t = (key, defaultValue, opts) => i18n.t(key, { defaultValue, ...opts });

// A private conversation between 2-5 members of a club. Only the people in it can read it.
const ClubChatScreen = ({ navigation, route }) => {
  const { chatId } = route.params;
  const [myId, setMyId] = useState(null);
  const [chat, setChat] = useState(null);
  const [messages, setMessages] = useState([]);
  const [text, setText] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [reportTarget, setReportTarget] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [addList, setAddList] = useState([]);
  const flatListRef = useRef(null);
  const statusBarHeight = StatusBar.currentHeight ?? 44;

  const people = chat?.club_chat_members ?? [];
  const isCreator = chat?.created_by === myId;

  const loadChat = useCallback(async () => {
    const { data, error } = await getClubChat(chatId);
    if (error || !data) {
      // No longer a member of the chat (or of the club)
      Alert.alert(t('common.error', 'Error'), t('clubChats.noAccess', 'This chat is no longer available.'));
      navigation.goBack();
      return false;
    }
    setChat(data);
    return true;
  }, [chatId, navigation]);

  const loadMessages = useCallback(async () => {
    const { data, error } = await getClubChatMessages(chatId);
    if (!error) setMessages(data ?? []);
    setLoading(false);
  }, [chatId]);

  useFocusEffect(useCallback(() => {
    let channel;
    let timer;
    let cancelled = false;
    // Don't pop a banner for a chat that's already on screen
    setOpenConversationId(chatId);
    getSession().then(async ({ data: { session } }) => {
      if (cancelled || !session) return;
      setMyId(session.user.id);
      // Opening the chat clears its alert
      supabase.from('notifications').update({ read: true })
        .eq('user_id', session.user.id).eq('type', 'club_chat_message').eq('reference_id', chatId).then(() => {});
      supabase.realtime.setAuth(session.access_token);
      if (!(await loadChat())) return;
      loadMessages();
      channel = supabase
        .channel(`clubchat:${chatId}`)
        .on('postgres_changes', {
          event: 'INSERT', schema: 'public', table: 'club_chat_messages', filter: `chat_id=eq.${chatId}`,
        }, () => loadMessages())
        .subscribe();
      // Slow fallback poll in case a realtime event is missed
      timer = setInterval(loadMessages, 20000);
    });
    return () => {
      cancelled = true;
      setOpenConversationId(null);
      if (timer) clearInterval(timer);
      if (channel) supabase.removeChannel(channel);
    };
  }, [chatId, loadChat, loadMessages]));

  useEffect(() => {
    if (messages.length > 0) setTimeout(() => flatListRef.current?.scrollToEnd({ animated: false }), 80);
  }, [messages]);

  const handleSend = async () => {
    const content = text.trim();
    if (!content || !myId) return;
    setText('');
    setSending(true);
    const { error } = await sendClubChatMessage(chatId, myId, content);
    if (error) {
      setText(content);
      Alert.alert(t('common.error', 'Error'), t('clubChats.sendFailed', 'Could not send your message.'));
    } else {
      await loadMessages();
    }
    setSending(false);
  };

  const handleMessagePress = (m) => {
    if (m.sender_id === myId) {
      Alert.alert(t('clubChats.deleteTitle', 'Delete message?'), t('clubChats.deleteDesc', 'This will permanently remove your message.'), [
        { text: t('common.cancel', 'Cancel'), style: 'cancel' },
        {
          text: t('common.delete', 'Delete'), style: 'destructive',
          onPress: async () => {
            const { error } = await deleteClubChatMessage(m.id, myId);
            if (!error) setMessages((prev) => prev.filter((x) => x.id !== m.id));
          },
        },
      ]);
      return;
    }
    const name = m.sender?.full_name ?? t('notifications.someone', 'Someone');
    Alert.alert(name, undefined, [
      { text: t('common.cancel', 'Cancel'), style: 'cancel' },
      {
        text: `🚩 ${t('report.title', 'Report')}`,
        onPress: () => setReportTarget({
          targetType: 'club_chat_message', targetId: m.id, reportedUserId: m.sender_id, contentExcerpt: m.content,
        }),
      },
      {
        text: `⊘ ${t('friends.block', 'Block')}`, style: 'destructive',
        onPress: async () => {
          const { error } = await blockMember(myId, m.sender_id);
          if (error) Alert.alert(t('common.error', 'Error'), t('friends.errors.blockFailed', 'Could not block this member.'));
          else { Alert.alert(t('friends.block', 'Block'), t('clubChats.blocked', '{{name}} is blocked. Their messages are hidden from you.', { name })); loadMessages(); }
        },
      },
    ]);
  };

  const openAdd = async () => {
    if (people.length >= MAX_CHAT_PEOPLE) {
      Alert.alert(t('clubChats.limitTitle', 'Chat is full'), t('clubChats.limitDesc', 'A private chat can have at most {{n}} people, including you.', { n: MAX_CHAT_PEOPLE }));
      return;
    }
    const [{ data: club }, { data: members }] = await Promise.all([getClub(chat.club_id), getClubMembers(chat.club_id)]);
    const inChat = new Set(people.map((p) => p.user_id));
    const list = (members ?? [])
      .filter((m) => m.status === 'approved' && !inChat.has(m.user_id))
      .map((m) => ({ id: m.user_id, name: m.member?.full_name ?? '?', photo: m.member?.photo_url ?? null }));
    if (club?.admin_id && !inChat.has(club.admin_id) && !list.some((p) => p.id === club.admin_id)) {
      list.push({ id: club.admin_id, name: club.admin?.full_name ?? '?', photo: null });
    }
    setAddList(list.sort((a, b) => a.name.localeCompare(b.name)));
    setAddOpen(true);
  };

  const handleAdd = async (person) => {
    const { error } = await addClubChatMember(chatId, person.id);
    if (error) {
      Alert.alert(t('common.error', 'Error'), chatErrorMessage(error, t('clubChats.addFailed', 'Could not add this member.')));
      return;
    }
    setAddOpen(false);
    await loadChat();
  };

  const showPeople = () => {
    const names = people.map((p) => p.profiles?.full_name ?? '?').join('\n');
    const buttons = [{ text: t('common.cancel', 'Cancel'), style: 'cancel' }];
    if (isCreator) buttons.push({ text: t('clubChats.addPerson', 'Add a person'), onPress: openAdd });
    buttons.push({
      text: t('clubChats.leave', 'Leave chat'), style: 'destructive',
      onPress: () => Alert.alert(
        t('clubChats.leaveTitle', 'Leave this chat?'),
        t('clubChats.leaveDesc', 'You will no longer see this conversation.'),
        [
          { text: t('common.cancel', 'Cancel'), style: 'cancel' },
          {
            text: t('clubChats.leave', 'Leave chat'), style: 'destructive',
            onPress: async () => {
              const { error } = await leaveClubChat(chatId, myId);
              if (!error) navigation.goBack();
            },
          },
        ],
      ),
    });
    Alert.alert(`${t('clubChats.people', 'People in this chat')} (${people.length}/${MAX_CHAT_PEOPLE})`, names, buttons);
  };

  const title = chat?.name
    || people.filter((p) => p.user_id !== myId).map((p) => p.profiles?.full_name ?? '?').join(', ')
    || t('clubChats.untitled', 'Private chat');

  if (loading || !chat) {
    return <View style={styles.center}><ActivityIndicator size="large" color={COLORS.primary} /></View>;
  }

  return (
    <SafeAreaView style={styles.safe}>
      <View style={[styles.header, { paddingTop: statusBarHeight + 16 }]}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.back}>
          <Text style={styles.backText}>‹</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.headerCenter} onPress={showPeople} activeOpacity={0.7}>
          <View style={{ flexShrink: 1, alignItems: 'center' }}>
            <Text style={styles.headerTitle} numberOfLines={1}>🔒 {title}</Text>
            <Text style={styles.headerSub}>{people.length} {t('clubChats.peopleShort', 'people')} · {t('clubChats.tapForPeople', 'tap for details')}</Text>
          </View>
        </TouchableOpacity>
        <View style={{ width: 40 }} />
      </View>

      <KeyboardAvoidingView style={styles.flex} behavior="padding">
        <FlatList
          ref={flatListRef}
          data={messages}
          keyExtractor={(m) => m.id}
          contentContainerStyle={styles.list}
          ListEmptyComponent={<Text style={styles.empty}>{t('clubChats.noMessagesYet', 'No messages yet. Say hello!')}</Text>}
          onContentSizeChange={() => flatListRef.current?.scrollToEnd({ animated: false })}
          renderItem={({ item }) => {
            const isMe = item.sender_id === myId;
            return (
              <View style={[styles.bubbleWrap, isMe ? styles.bubbleWrapMe : styles.bubbleWrapThem]}>
                {!isMe && <Text style={styles.sender}>{item.sender?.full_name ?? ''}</Text>}
                <TouchableOpacity
                  style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleThem]}
                  onLongPress={() => handleMessagePress(item)}
                  activeOpacity={0.7}
                >
                  <Text style={[styles.bubbleText, isMe && styles.bubbleTextMe]}>{item.content}</Text>
                </TouchableOpacity>
                <Text style={[styles.bubbleTime, isMe && styles.bubbleTimeMe]}>{formatAgo(item.created_at)}</Text>
              </View>
            );
          }}
        />

        <View style={styles.inputRow}>
          <TextInput
            style={styles.input}
            value={text}
            onChangeText={setText}
            placeholder={t('messages.messagePlaceholder', 'Message')}
            placeholderTextColor={COLORS.textMuted}
            multiline
            maxLength={1000}
          />
          <EmojiPickerButton onEmojiSelected={(e) => setText((prev) => prev + e)} style={styles.emojiBtn} />
          <TouchableOpacity
            style={[styles.sendBtn, (!text.trim() || sending) && styles.sendBtnDisabled]}
            onPress={handleSend}
            disabled={!text.trim() || sending}
          >
            {sending ? <ActivityIndicator size="small" color={COLORS.white} /> : <Text style={styles.sendBtnText}>↑</Text>}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <Modal visible={addOpen} transparent animationType="fade" onRequestClose={() => setAddOpen(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>{t('clubChats.addPerson', 'Add a person')}</Text>
            <FlatList
              data={addList}
              keyExtractor={(p) => p.id}
              style={{ maxHeight: 320 }}
              ListEmptyComponent={<Text style={styles.empty}>{t('clubChats.nobodyToAdd', 'Everyone in the club is already here.')}</Text>}
              renderItem={({ item }) => (
                <TouchableOpacity style={styles.addRow} onPress={() => handleAdd(item)}>
                  <Avatar uri={item.photo} name={item.name} size={34} style={{ marginRight: 12 }} />
                  <Text style={styles.addName}>{item.name}</Text>
                </TouchableOpacity>
              )}
            />
            <TouchableOpacity style={styles.modalClose} onPress={() => setAddOpen(false)}>
              <Text style={styles.modalCloseText}>{t('common.cancel', 'Cancel')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      <ReportModal target={reportTarget} onClose={() => setReportTarget(null)} />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  flex: { flex: 1 },
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: COLORS.background },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12, backgroundColor: COLORS.surface,
    borderBottomWidth: 1, borderBottomColor: COLORS.border,
  },
  back: { width: 40, alignItems: 'flex-start' },
  backText: { fontSize: 30, color: COLORS.primary, lineHeight: 34 },
  headerCenter: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 16, fontWeight: '700', color: COLORS.text },
  headerSub: { fontSize: 11, color: COLORS.textMuted, marginTop: 2 },
  list: { padding: 12, paddingBottom: 8 },
  empty: { color: COLORS.textMuted, textAlign: 'center', marginTop: 60, fontSize: 14 },
  bubbleWrap: { marginBottom: 10, maxWidth: '78%' },
  bubbleWrapMe: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bubbleWrapThem: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  sender: { fontSize: 11, fontWeight: '700', color: COLORS.primary, marginBottom: 3, marginLeft: 4 },
  bubble: { borderRadius: 18, paddingHorizontal: 14, paddingVertical: 9 },
  bubbleMe: { backgroundColor: COLORS.primary, borderBottomRightRadius: 4 },
  bubbleThem: { backgroundColor: COLORS.surface, borderWidth: 1, borderColor: COLORS.border, borderBottomLeftRadius: 4 },
  bubbleText: { fontSize: 15, color: COLORS.text, lineHeight: 21 },
  bubbleTextMe: { color: COLORS.white },
  bubbleTime: { fontSize: 10, color: COLORS.textMuted, marginTop: 3, marginHorizontal: 4 },
  bubbleTimeMe: { textAlign: 'right' },
  inputRow: {
    flexDirection: 'row', alignItems: 'flex-end', paddingHorizontal: 12, paddingVertical: 10,
    borderTopWidth: 1, borderTopColor: COLORS.border, backgroundColor: COLORS.surface,
  },
  input: {
    flex: 1, borderWidth: 1.5, borderColor: COLORS.border, borderRadius: 22, paddingHorizontal: 16,
    paddingVertical: 10, fontSize: 15, color: COLORS.text, maxHeight: 100, backgroundColor: COLORS.background, marginRight: 8,
  },
  emojiBtn: { marginRight: 8 },
  sendBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: COLORS.primary, justifyContent: 'center', alignItems: 'center' },
  sendBtnDisabled: { backgroundColor: COLORS.border },
  sendBtnText: { color: COLORS.white, fontSize: 20, fontWeight: '700', lineHeight: 22 },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 24 },
  modalSheet: { backgroundColor: COLORS.surface, borderRadius: 16, padding: 16, borderWidth: 1, borderColor: COLORS.borderAccent },
  modalTitle: { fontSize: 16, fontWeight: '800', color: COLORS.text, marginBottom: 10 },
  addRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  addName: { fontSize: 14, color: COLORS.text, fontWeight: '500' },
  modalClose: { marginTop: 10, alignItems: 'center', paddingVertical: 10 },
  modalCloseText: { color: COLORS.textMuted, fontWeight: '700', fontSize: 14 },
});

export default ClubChatScreen;
