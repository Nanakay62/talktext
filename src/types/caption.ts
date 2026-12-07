export type SpeechLang = 'en-GH' | 'en-US' | 'en-GB';

export type SpeechEnginePreference = 'auto' | 'browser';

export const SPEECH_LANG_LABELS: Record<SpeechLang, string> = {
  'en-GH': 'English (Ghana)',
  'en-US': 'English (US)',
  'en-GB': 'English (UK)',
};

export type ThemePreference = 'system' | 'light' | 'dark';

export interface CaptionItem {
  id: string;
  dbId?: number;
  senderId?: string;
  senderName: string;
  isReaderReply?: boolean;
  isLocal?: boolean;
  nameAlertMatched?: boolean;
  text: string;
  lang: string;
  createdAt: string;
}

export interface SavedPhrase {
  id: string;
  text: string;
}

export interface WordFix {
  id: string;
  wrong: string;
  correct: string;
}

export interface InterimCaption {
  senderId: string;
  senderName: string;
  text: string;
  updatedAt: number;
}

export interface Room {
  id: string;
  code: string;
  reader_id: string;
  created_at: string;
  ended_at: string | null;
  active_speaker_id: string | null;
  active_speaker_name: string | null;
  turn_started_at: string | null;
  turn_expires_at: string | null;
}

export interface ActiveTurn {
  speakerId: string;
  speakerName: string;
  expiresAtMs: number | null;
}

export type MemberStatus = 'pending' | 'approved' | 'removed';

export interface Member {
  room_id: string;
  user_id: string;
  display_name: string;
  status: MemberStatus;
  joined_at: string;
}

export interface MessageRow {
  id: number;
  room_id: string;
  sender_id: string;
  text: string;
  lang: string;
  created_at: string;
}

export type ConnectionState =
  | 'idle'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected';

export type ReaderMicStatus =
  | 'ready'
  | 'idle'
  | 'listening'
  | 'restarting'
  | 'paused_for_speaker'
  | 'resume_required'
  | 'error';
