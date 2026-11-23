import { supabase } from './supabase';
import i18n from './i18n';

// Private chats inside a club: 2-5 people (the creator + up to 4 others), all members of that club.
// Only the people in a chat can read it. Creating a chat / adding a person goes through database
// functions so the 5-person limit and the "must be a club member" rule can't be bypassed.
export const MAX_CHAT_PEOPLE = 5;

export const getMyClubChats = (clubId) =>
  supabase
    .from('club_chats')
    .select('id, name, created_by, last_message_at, last_message_content, club_chat_members(user_id, profiles:user_id(full_name, photo_url))')
    .eq('club_id', clubId)
    .order('last_message_at', { ascending: false });

export const getClubChat = (chatId) =>
  supabase
    .from('club_chats')
    .select('id, club_id, name, created_by, club_chat_members(user_id, profiles:user_id(full_name, photo_url))')
    .eq('id', chatId)
    .single();

export const createClubChat = (clubId, name, memberIds) =>
  supabase.rpc('create_club_chat', { p_club: clubId, p_name: name || null, p_members: memberIds });

export const addClubChatMember = (chatId, userId) =>
  supabase.rpc('add_club_chat_member', { p_chat: chatId, p_user: userId });

export const leaveClubChat = (chatId, userId) =>
  supabase.from('club_chat_members').delete().eq('chat_id', chatId).eq('user_id', userId);

export const getClubChatMessages = (chatId) =>
  supabase
    .from('club_chat_messages')
    .select('id, chat_id, sender_id, content, created_at, sender:profiles!club_chat_messages_sender_id_fkey(id, full_name)')
    .eq('chat_id', chatId)
    .order('created_at', { ascending: true });

export const sendClubChatMessage = (chatId, senderId, content) =>
  supabase.from('club_chat_messages').insert({ chat_id: chatId, sender_id: senderId, content });

export const deleteClubChatMessage = (id, senderId) =>
  supabase.from('club_chat_messages').delete().eq('id', id).eq('sender_id', senderId);

// Friendly text for the errors the database functions raise
export const chatErrorMessage = (error, fallback) => {
  const m = error?.message ?? '';
  const e = (k, d) => i18n.t('clubChats.err.' + k, { defaultValue: d });
  if (/at most 5/i.test(m)) return e('max', 'A private chat can have at most 5 people.');
  if (/at least one/i.test(m)) return e('atLeastOne', 'Pick at least one other member.');
  if (/cannot (start|add)/i.test(m)) return e('cannot', 'You cannot chat with this member.');
  if (/suspended/i.test(m)) return e('suspended', 'This club is suspended.');
  if (/member of (the|this) club/i.test(m)) return e('notMember', 'Everyone in the chat must be a member of the club.');
  return fallback;
};
