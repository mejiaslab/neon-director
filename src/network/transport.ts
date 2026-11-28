import type { PresencePeer } from '../game/types';
import type { GameEvent, GameEventPayloadMap, GameEventType } from './protocol';

export type ConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export type GameEventListener = (event: GameEvent) => void;
export type PresenceListener = (peers: PresencePeer[]) => void;
export type ConnectionStateListener = (status: ConnectionStatus, error?: string) => void;

export interface GameTransport {
  connect(roomCode: string, peer: PresencePeer): Promise<void>;
  disconnect(): Promise<void>;
  send<T extends GameEventType>(type: T, payload: GameEventPayloadMap[T]): Promise<void>;
  updatePresence(partial: Partial<PresencePeer>): Promise<void>;
  onEvent(listener: GameEventListener): () => void;
  onPresenceChange(listener: PresenceListener): () => void;
  onConnectionStateChange(listener: ConnectionStateListener): () => void;
  getConnectionState(): ConnectionStatus;
}
