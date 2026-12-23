import { describe, expect, it } from 'vitest';
import { GamesRoomManager, type SocketLike } from '../../server/gamesRoomServer';

function createMockSocket() {
  const sent: Array<Record<string, unknown>> = [];
  const socket: SocketLike = {
    readyState: 1,
    send(data: string) {
      sent.push(JSON.parse(data) as Record<string, unknown>);
    },
  };
  return { socket, sent };
}

describe('GamesRoomManager', () => {
  it('creates a team room, lets a second player join, starts game, and relays actions & chat', () => {
    const mgr = new GamesRoomManager(false);
    const a = createMockSocket();
    const b = createMockSocket();
    mgr.registerSocket(a.socket);
    mgr.registerSocket(b.socket);

    mgr.handleRawMessage(
      a.socket,
      JSON.stringify({
        type: 'create_room',
        game: 'ludo',
        mode: 'team',
        playerId: 'u1',
        playerName: 'Alice',
        maxPlayers: 4,
      })
    );
    const joinedA = a.sent[0];
    expect(joinedA.type).toBe('room_joined');
    const code = (joinedA.room as { code: string }).code;
    expect(code).toHaveLength(6);

    mgr.handleRawMessage(
      b.socket,
      JSON.stringify({
        type: 'join_room',
        code,
        playerId: 'u2',
        playerName: 'Bob',
      })
    );
    expect(b.sent[0].type).toBe('room_joined');
    expect((a.sent[1].room as { players: unknown[] }).players).toHaveLength(2);

    mgr.handleRawMessage(a.socket, JSON.stringify({ type: 'start_game' }));
    expect(b.sent.some((m) => m.type === 'game_started')).toBe(true);

    mgr.handleRawMessage(
      a.socket,
      JSON.stringify({
        type: 'game_action',
        actionType: 'ludo_roll',
        payload: { value: 6 },
      })
    );
    const relayed = b.sent.find((m) => m.type === 'game_action');
    expect(relayed).toBeDefined();
    expect((relayed!.action as { payload: { value: number } }).payload.value).toBe(6);

    mgr.handleRawMessage(
      b.socket,
      JSON.stringify({ type: 'chat', text: 'GG!', isReaction: true })
    );
    expect(a.sent.some((m) => m.type === 'chat')).toBe(true);

    mgr.dispose();
  });

  it('matches two universal players into the same quick-match room', () => {
    const mgr = new GamesRoomManager(false);
    const a = createMockSocket();
    const b = createMockSocket();
    mgr.registerSocket(a.socket);
    mgr.registerSocket(b.socket);

    mgr.handleRawMessage(
      a.socket,
      JSON.stringify({ type: 'quick_match', game: 'chess', playerId: 'u1', playerName: 'P1' })
    );
    mgr.handleRawMessage(
      b.socket,
      JSON.stringify({ type: 'quick_match', game: 'chess', playerId: 'u2', playerName: 'P2' })
    );

    const roomA = (a.sent[0].room as { code: string }).code;
    const roomB = (b.sent[0].room as { code: string }).code;
    expect(roomA).toBe(roomB);
    expect(mgr.roomCount).toBe(1);
    mgr.dispose();
  });
});
