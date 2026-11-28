import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import type { PresencePeer } from '../game/types';
import {
  GAME_EVENT_TYPES,
  type GameEvent,
  type GameEventPayloadMap,
  type GameEventType,
} from './protocol';
import type {
  ConnectionStateListener,
  ConnectionStatus,
  GameEventListener,
  GameTransport,
  PresenceListener,
} from './transport';

function getSupabaseEnv(): { url: string; anonKey: string } {
  const url = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() ?? '';
  const anonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() ?? '';
  return { url, anonKey };
}

export function isSupabaseConfigured(): boolean {
  const { url, anonKey } = getSupabaseEnv();
  return url.length > 0 && anonKey.length > 0;
}

function isPresencePeer(value: unknown): value is PresencePeer {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.clientId === 'string' &&
    (candidate.role === 'vr' || candidate.role === 'director') &&
    typeof candidate.ready === 'boolean' &&
    typeof candidate.calibrated === 'boolean' &&
    typeof candidate.joinedAt === 'number'
  );
}

/**
 * In-memory Supabase Realtime transport using Broadcast and Presence on `room:<CODE>`.
 * Never accesses Postgres tables, migrations, or RLS policies.
 */
export class SupabaseRealtimeTransport implements GameTransport {
  private client: SupabaseClient | null = null;
  private channel: RealtimeChannel | null = null;
  private currentPeer: PresencePeer | null = null;
  private connectionState: ConnectionStatus = 'disconnected';

  private readonly eventListeners = new Set<GameEventListener>();
  private readonly presenceListeners = new Set<PresenceListener>();
  private readonly connectionListeners = new Set<ConnectionStateListener>();

  public getConnectionState(): ConnectionStatus {
    return this.connectionState;
  }

  public onEvent(listener: GameEventListener): () => void {
    this.eventListeners.add(listener);
    return () => {
      this.eventListeners.delete(listener);
    };
  }

  public onPresenceChange(listener: PresenceListener): () => void {
    this.presenceListeners.add(listener);
    return () => {
      this.presenceListeners.delete(listener);
    };
  }

  public onConnectionStateChange(listener: ConnectionStateListener): () => void {
    this.connectionListeners.add(listener);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  public async connect(roomCode: string, peer: PresencePeer): Promise<void> {
    await this.disconnect();

    const { url, anonKey } = getSupabaseEnv();
    if (!url || !anonKey) {
      this.setConnectionState(
        'error',
        'Falta configurar VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY.',
      );
      throw new Error('Missing Supabase environment configuration.');
    }

    this.currentPeer = { ...peer };
    this.setConnectionState('connecting');

    if (!this.client) {
      this.client = createClient(url, anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
        },
        realtime: {
          params: {
            eventsPerSecond: 20,
          },
        },
      });
    }

    const channelName = `room:${roomCode}`;
    const channel = this.client.channel(channelName, {
      config: {
        broadcast: {
          self: false,
          ack: false,
        },
        presence: {
          key: peer.clientId,
        },
      },
    });

    this.channel = channel;

    for (const eventType of GAME_EVENT_TYPES) {
      channel.on('broadcast', { event: eventType }, (envelope: { payload?: unknown }) => {
        const event = {
          type: eventType,
          payload: envelope.payload,
        } as GameEvent;
        for (const listener of this.eventListeners) {
          listener(event);
        }
      });
    }

    const syncPresence = () => {
      const state = channel.presenceState();
      const peers: PresencePeer[] = [];
      for (const entries of Object.values(state)) {
        if (!Array.isArray(entries)) {
          continue;
        }
        for (const entry of entries) {
          if (isPresencePeer(entry)) {
            peers.push(entry);
          }
        }
      }
      peers.sort((a, b) => a.joinedAt - b.joinedAt);
      for (const listener of this.presenceListeners) {
        listener(peers);
      }
    };

    channel.on('presence', { event: 'sync' }, syncPresence);
    channel.on('presence', { event: 'join' }, syncPresence);
    channel.on('presence', { event: 'leave' }, syncPresence);

    await new Promise<void>((resolve, reject) => {
      let settled = false;

      channel.subscribe(async (status: string, err?: Error) => {
        if (status === 'SUBSCRIBED') {
          try {
            if (this.currentPeer) {
              await channel.track(this.currentPeer);
            }
            this.setConnectionState('connected');
            if (!settled) {
              settled = true;
              resolve();
            }
          } catch (trackError) {
            const msg = trackError instanceof Error ? trackError.message : 'Presence track failed';
            this.setConnectionState('error', msg);
            if (!settled) {
              settled = true;
              reject(new Error(msg));
            }
          }
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          const msg = err?.message ?? `Realtime connection failed (${status})`;
          this.setConnectionState('error', msg);
          if (!settled) {
            settled = true;
            reject(new Error(msg));
          }
        } else if (status === 'CLOSED') {
          if (this.connectionState !== 'disconnected') {
            this.setConnectionState('disconnected');
          }
        }
      });
    });
  }

  public async updatePresence(partial: Partial<PresencePeer>): Promise<void> {
    if (!this.channel || !this.currentPeer) {
      return;
    }
    this.currentPeer = {
      ...this.currentPeer,
      ...partial,
    };
    await this.channel.track(this.currentPeer);
  }

  public async send<T extends GameEventType>(
    type: T,
    payload: GameEventPayloadMap[T],
  ): Promise<void> {
    if (!this.channel || this.connectionState !== 'connected') {
      return;
    }
    await this.channel.send({
      type: 'broadcast',
      event: type,
      payload,
    });
  }

  public async disconnect(): Promise<void> {
    const channel = this.channel;
    this.channel = null;
    this.currentPeer = null;

    if (channel) {
      try {
        await channel.untrack();
      } catch {
        // Ignore cleanup untrack failures on already-closed sockets.
      }
      try {
        await channel.unsubscribe();
      } catch {
        // Ignore unsubscribe failures on teardown.
      }
      if (this.client) {
        try {
          await this.client.removeChannel(channel);
        } catch {
          // Ignore removeChannel cleanup errors.
        }
      }
    }

    this.setConnectionState('disconnected');
  }

  private setConnectionState(status: ConnectionStatus, error?: string): void {
    this.connectionState = status;
    for (const listener of this.connectionListeners) {
      listener(status, error);
    }
  }
}
