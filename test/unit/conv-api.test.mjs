import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ConversationApi } from '../../src/runtime/conv-api.mjs';

function startMockConversationServer(records) {
  const deletedIds = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      const id = parsed.conversationId;
      res.setHeader('Content-Type', 'application/json');
      if (req.url?.endsWith('/GetConversation')) {
        const rec = records[id];
        if (!rec) {
          res.statusCode = 404;
          res.end(JSON.stringify({ code: 'not_found' }));
          return;
        }
        res.statusCode = 200;
        res.end(JSON.stringify({ conversation: rec }));
        return;
      }
      if (req.url?.endsWith('/DeleteConversation')) {
        deletedIds.push(id);
        res.statusCode = 200;
        res.end(JSON.stringify({ deleted: true, conversationId: id }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ error: 'unknown' }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        lsAddress: `127.0.0.1:${addr.port}`,
        deletedIds,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

test('ConversationApi deleteConversation blocks active session and untagged conversations', async () => {
  const activeId = 'conv-active-self-1111';
  const userId = 'conv-user-untagged-2222';
  const spawnedId = 'conv-spawned-pb-3333';

  const mock = await startMockConversationServer({
    [activeId]: {
      id: activeId,
      metadata: { tags: ['peer-bridge'] },
      annotations: { title: 'peer-bridge:self' },
    },
    [userId]: {
      id: userId,
      metadata: { tags: [] },
      annotations: { title: 'Main work session' },
      state: { summary: 'Working on peer-bridge architecture' },
    },
    [spawnedId]: {
      id: spawnedId,
      metadata: { tags: ['peer-bridge', 'spawned'] },
      annotations: { title: 'peer-bridge:worker' },
    },
  });

  const prevEnv = process.env.ANTIGRAVITY_CONVERSATION_ID;
  process.env.ANTIGRAVITY_CONVERSATION_ID = activeId;

  const api = new ConversationApi({
    lsAddress: mock.lsAddress,
    csrfToken: 'test-csrf',
    projectId: 'test-project',
  });

  try {
    // 1. Active caller conversation blocked unconditionally even with force=true
    await assert.rejects(
      () => api.deleteConversation(activeId, { force: true }),
      /SELF_DELETE_BLOCKED/,
    );
    assert.equal(mock.deletedIds.length, 0);

    // 2. Untagged user conversation mentioning peer-bridge in summary is blocked without force
    await assert.rejects(
      () => api.deleteConversation(userId, { force: false }),
      /OWNERSHIP_MISMATCH/,
    );
    assert.equal(mock.deletedIds.length, 0);

    // 3. Peer-bridge owned spawned conversation succeeds without force
    const res = await api.deleteConversation(spawnedId, { force: false });
    assert.equal(res.deleted, true);
    assert.deepEqual(mock.deletedIds, [spawnedId]);
  } finally {
    if (prevEnv === undefined) delete process.env.ANTIGRAVITY_CONVERSATION_ID;
    else process.env.ANTIGRAVITY_CONVERSATION_ID = prevEnv;
    await mock.close();
  }
});
