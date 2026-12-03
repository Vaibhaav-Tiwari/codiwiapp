import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildServer } from '../src/server.js';

test('Cloud Server - Workspace Creation & Invite Flow', async () => {
  const { app } = buildServer({ port: 8093, host: '127.0.0.1' });
  await app.listen({ port: 8093, host: '127.0.0.1' });

  try {
    // 1. Create Workspace
    const createRes = await app.inject({
      method: 'POST',
      url: '/api/workspaces',
      payload: { name: 'SkyOps', developerId: 'dev_owner' },
    });
    assert.equal(createRes.statusCode, 201);
    const wsData = JSON.parse(createRes.body);
    assert.equal(wsData.name, 'SkyOps');
    assert.ok(wsData.workspaceId);
    assert.ok(wsData.inviteCode);
    assert.equal(wsData.members.length, 1);
    assert.equal(wsData.members[0].developerId, 'dev_owner');

    // Get Workspace
    const getRes = await app.inject({
      method: 'GET',
      url: `/api/workspaces/${wsData.workspaceId}`,
    });
    assert.equal(getRes.statusCode, 200);
    assert.equal(JSON.parse(getRes.body).workspaceId, wsData.workspaceId);

    // Create Invite Code
    const inviteRes = await app.inject({
      method: 'POST',
      url: '/api/invites/create',
      payload: { workspaceId: wsData.workspaceId },
    });
    assert.equal(inviteRes.statusCode, 200);
    assert.equal(JSON.parse(inviteRes.body).inviteCode, wsData.inviteCode);

    // Accept Invite (Join Workspace)
    const acceptRes = await app.inject({
      method: 'POST',
      url: '/api/invites/accept',
      payload: {
        inviteCode: wsData.inviteCode,
        developerId: 'dev_teammate',
        environment: 'cursor',
      },
    });
    assert.equal(acceptRes.statusCode, 200);
    const updatedWs = JSON.parse(acceptRes.body);
    assert.equal(updatedWs.members.length, 2);
    assert.equal(updatedWs.members[1].developerId, 'dev_teammate');
    assert.equal(updatedWs.members[1].environment, 'cursor');
  } finally {
    await app.close();
  }
});

test('Cloud Server - Pairing Request Creation, Expiration, & Token Lifecycles', async () => {
  const { app, services } = buildServer({ port: 8094, host: '127.0.0.1' });
  await app.listen({ port: 8094, host: '127.0.0.1' });

  try {
    const ws = services.pairingService.createWorkspace('AlphaWorkspace', 'dev_1');

    // 2. Pairing Request Creation
    const reqRes = await app.inject({
      method: 'POST',
      url: '/api/pairing/request',
      payload: { workspaceId: ws.workspaceId, developerId: 'dev_1', ttlMs: 1000 }, // 1000ms TTL for testing expiration
    });
    assert.equal(reqRes.statusCode, 201);
    const tokData = JSON.parse(reqRes.body);
    assert.ok(tokData.token.startsWith('pair_tok_'));
    assert.equal(tokData.workspaceId, ws.workspaceId);
    assert.equal(tokData.status, 'pending');

    // Check status before expiration
    const statusRes1 = await app.inject({
      method: 'GET',
      url: `/api/pairing/status/${tokData.token}`,
    });
    assert.equal(statusRes1.statusCode, 200);
    assert.equal(JSON.parse(statusRes1.body).status, 'pending');

    // Wait 1050ms for token expiration
    await new Promise((r) => setTimeout(r, 1050));

    // 3. Pairing Token Expiration
    const statusRes2 = await app.inject({
      method: 'GET',
      url: `/api/pairing/status/${tokData.token}`,
    });
    assert.equal(statusRes2.statusCode, 200);
    assert.equal(JSON.parse(statusRes2.body).status, 'expired');

    // 7. Invalid Pairing Rejection on Expired Token
    const exchangeExpRes = await app.inject({
      method: 'POST',
      url: '/api/pairing/exchange',
      payload: { pairingToken: tokData.token, machineId: 'mach_exp' },
    });
    assert.equal(exchangeExpRes.statusCode, 400);
    assert.match(JSON.parse(exchangeExpRes.body).error, /expired/i);
  } finally {
    await app.close();
  }
});

test('Cloud Server - Single-Use Token Behavior, Workspace-Scoped Pairing, & Agent Pairing', async () => {
  const { app, services } = buildServer({ port: 8095, host: '127.0.0.1' });
  await app.listen({ port: 8095, host: '127.0.0.1' });

  try {
    const wsA = services.pairingService.createWorkspace('Workspace A', 'dev_A');
    const wsB = services.pairingService.createWorkspace('Workspace B', 'dev_B');

    // Create pairing token for Workspace A
    const tokRecord = services.pairingService.createPairingRequest(wsA.workspaceId, 'dev_A');

    // 5. Workspace-scoped check & 6. Successful Agent Pairing
    const claimRes = await app.inject({
      method: 'POST',
      url: '/api/pairing/exchange',
      payload: {
        pairingToken: tokRecord.token,
        machineId: 'mach_A1',
        machineName: 'Hitesh Mac',
      },
    });
    assert.equal(claimRes.statusCode, 200);
    const claimData = JSON.parse(claimRes.body);
    assert.equal(claimData.success, true);
    assert.equal(claimData.workspaceId, wsA.workspaceId);

    // Verify machine is registered under Workspace A
    const wsARec = services.pairingService.getWorkspace(wsA.workspaceId);
    assert.equal(wsARec?.connectedMachines.length, 1);
    assert.equal(wsARec?.connectedMachines[0].machineId, 'mach_A1');

    // Verify Workspace B is unaffected
    const wsBRec = services.pairingService.getWorkspace(wsB.workspaceId);
    assert.equal(wsBRec?.connectedMachines.length, 0);

    // 4. Pairing Token Single-Use Behavior (2nd claim attempt rejected)
    const reClaimRes = await app.inject({
      method: 'POST',
      url: '/api/pairing/exchange',
      payload: {
        pairingToken: tokRecord.token,
        machineId: 'mach_attacker',
      },
    });
    assert.equal(reClaimRes.statusCode, 400);
    assert.match(JSON.parse(reClaimRes.body).error, /already been used/i);
  } finally {
    await app.close();
  }
});
