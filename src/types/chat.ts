export type MatchScope = 'campus' | 'open';

export type AppScreen = 'landing' | 'rules' | 'chat';

export type ChatPhase = 'idle' | 'waiting' | 'connected' | 'ended';

export type InfoModalType = 'help' | 'feedback' | 'updates' | 'terms' | 'privacy' | null;

export interface ChatMessage {
  id: string;
  sender: 'you' | 'stranger' | 'system';
  text: string;
  timestamp: number;
  clientMsgId?: string;
}

export interface ActiveMatchInfo {
  roomId: string;
  scope: MatchScope;
  topic: string;
}
