import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  appendHistoryEntry,
  deleteAiFilterRecords,
  deleteAiTgPresetGroup,
  deleteHistoryEntry,
  getAiFilterRecordById,
  getAiFilterRecordsByIds,
  getAiTgPresetGroup,
  listAiFilterRecords,
  listHistoryEntries,
  loadAiTgSentKeys,
  markAiFilterLocalPruned,
  reconcileLocallyDeletedAiFiles,
  recordAiTgSentItems,
  rejectPassedAiFilterRecord,
  syncDeletedFilesWithLedgers,
  upsertAiFilterRecord,
  upsertAiTgPresetGroup,
} from './history_ledger.ts';

test('rejectPassedAiFilterRecord moves passed record to rejected and removes only matching history entry', () => {
  const testPresetId = 'preset_test_bidir';
  const tid = '999900001111222233';
  const pk1 = `${tid}_1`;
  const pk2 = `${tid}_2`;
  const fname1 = `${pk1}.jpg`;
  const fname2 = `${pk2}.jpg`;
  const chatA = '-1009998887701';

  try {
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'BidirectionalTest',
      verdict: 'passed',
      x_pair_key: pk1,
      x_tweet_id: tid,
      author: 'tester',
      filename: fname1,
      media_url: `https://pbs.twimg.com/media/${pk1}.jpg`,
      thumb_url: `https://pbs.twimg.com/media/${pk1}?format=jpg&name=small`,
      orig_url: `https://pbs.twimg.com/media/${pk1}?format=jpg&name=orig`,
      source_url: `https://x.com/tester/status/${tid}`,
      reason: 'initial match',
      model: 'gpt-4o',
    });

    appendHistoryEntry({
      filename: fname1,
      platformId: `x:${pk1}`,
      url: `https://x.com/tester/status/${tid}`,
    });
    appendHistoryEntry({
      filename: fname2,
      platformId: `x:${pk2}`,
      url: `https://x.com/tester/status/${tid}`,
    });
    recordAiTgSentItems(chatA, [
      { mediaKey: `x:${pk1}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '701,702' },
      { mediaKey: `x:${pk2}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '703' },
    ]);

    const passedList = listAiFilterRecords('passed', pk1, testPresetId);
    assert.equal(passedList.records.length, 1);
    const recId = passedList.records[0].id;

    const fetched = getAiFilterRecordsByIds([recId, recId]);
    assert.equal(fetched.length, 1);
    assert.equal(fetched[0].id, recId);

    const res = rejectPassedAiFilterRecord(recId);
    assert.equal(res.moved, 1);
    assert.equal(res.alreadyRejected, false);
    assert.ok(res.historyRemoved >= 1);
    assert.equal(res.tgSentRemoved, 1);
    assert.deepEqual(res.tgRecallTargets, [{ targetChatId: chatA, msgIds: [701, 702] }]);
    assert.equal(loadAiTgSentKeys(chatA).has(`x:${pk1}`), false);
    assert.equal(loadAiTgSentKeys(chatA).has(`x:${pk2}`), true);

    const movedRow = getAiFilterRecordById(recId);
    assert.ok(movedRow);
    assert.equal(movedRow.verdict, 'rejected');
    assert.equal(movedRow.thumb_url, `https://pbs.twimg.com/media/${pk1}?format=jpg&name=small`);
    assert.equal(movedRow.orig_url, `https://pbs.twimg.com/media/${pk1}?format=jpg&name=orig`);

    // pk1 history deleted, sibling pk2 preserved
    assert.equal(listHistoryEntries(pk1).entries.length, 0);
    assert.equal(listHistoryEntries(pk2).entries.length, 1);

    // Idempotent second call
    const second = rejectPassedAiFilterRecord(recId);
    assert.equal(second.moved, 0);
    assert.equal(second.alreadyRejected, true);
    assert.equal(second.tgSentRemoved, 0);

    // Rescue back to passed via upsertAiFilterRecord
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'BidirectionalTest',
      verdict: 'passed',
      x_pair_key: pk1,
      x_tweet_id: tid,
      author: 'tester',
      filename: fname1,
      media_url: movedRow.media_url,
      thumb_url: movedRow.thumb_url,
      orig_url: movedRow.orig_url,
      source_url: movedRow.source_url,
      reason: '人工复核补下载',
      model: 'manual_rescue',
    });

    const rescued = listAiFilterRecords('passed', pk1, testPresetId);
    assert.equal(rescued.records.length, 1);
    assert.equal(listAiFilterRecords('rejected', pk1, testPresetId).records.length, 0);
  } finally {
    deleteAiFilterRecords({ presetId: testPresetId, clearAll: true });
    for (const e of listHistoryEntries(tid).entries) {
      deleteHistoryEntry({ id: e.id });
    }
  }
});

test('AI TG preset group mapping and per-chat send ledger deduplication work across updates', () => {
  const testPresetId = 'preset_test_tg_sync';
  const chatA = '-1009998887771';
  const chatB = '-1009998887772';
  try {
    upsertAiTgPresetGroup({
      presetId: testPresetId,
      groupTitle: 'AI精选 · 测试预设',
      chatId: chatA,
      accessHash: '123456',
      isMegagroup: true,
    });
    const row = getAiTgPresetGroup(testPresetId);
    assert.ok(row);
    assert.equal(row.chat_id, chatA);
    assert.equal(row.group_title, 'AI精选 · 测试预设');
    assert.equal(row.is_megagroup, true);

    recordAiTgSentItems(chatA, [
      { mediaKey: 'tg:-100111:42:0', presetId: testPresetId, platform: 'telegram', deliveryMode: 'forward', tgMsgId: '11' },
      { mediaKey: 'x:1897421583019241472_1', presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '12' },
    ]);
    // Conflict upsert updates without throwing
    recordAiTgSentItems(chatA, [
      { mediaKey: 'tg:-100111:42:0', presetId: testPresetId, platform: 'telegram', deliveryMode: 'upload', tgMsgId: '15' },
    ]);

    const sentA = loadAiTgSentKeys(chatA);
    assert.equal(sentA.has('tg:-100111:42:0'), true);
    assert.equal(sentA.has('x:1897421583019241472_1'), true);
    assert.equal(loadAiTgSentKeys(chatB).has('tg:-100111:42:0'), false);

    deleteAiTgPresetGroup(testPresetId);
    assert.equal(getAiTgPresetGroup(testPresetId), null);
  } finally {
    deleteAiTgPresetGroup(testPresetId);
  }
});

test('reconcileLocallyDeletedAiFiles moves missing non-pruned files to rejected and returns TG recall targets', () => {
  const testPresetId = 'preset_test_reconcile';
  const tid = '999900001111222300';
  const pkAlive = `${tid}_1`;
  const pkMissing = `${tid}_2`;
  const pkPruned = `${tid}_3`;
  const pkOtherDir = `${tid}_4`;
  const chatId = '-1009998887702';

  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-reconcile-test-'));
  const outputDir = path.join(tempRoot, 'downloads');
  const otherDir = path.join(tempRoot, 'other_downloads');
  const presetDir = path.join(outputDir, 'ReconcilePreset');
  fs.mkdirSync(presetDir, { recursive: true });
  fs.mkdirSync(otherDir, { recursive: true });

  const alivePath = path.join(presetDir, `${pkAlive}.jpg`);
  const missingPath = path.join(presetDir, `${pkMissing}.jpg`);
  const prunedPath = path.join(presetDir, `${pkPruned}.jpg`);
  const otherDirPath = path.join(otherDir, `${pkOtherDir}.jpg`);
  fs.writeFileSync(alivePath, Buffer.from([0xff, 0xd8, 0xff]));

  try {
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'ReconcilePreset',
      verdict: 'passed',
      x_pair_key: pkAlive,
      x_tweet_id: tid,
      author: 'tester',
      filename: `${pkAlive}.jpg`,
      local_path: alivePath,
      reason: 'alive',
    });
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'ReconcilePreset',
      verdict: 'passed',
      x_pair_key: pkMissing,
      x_tweet_id: tid,
      author: 'tester',
      filename: `${pkMissing}.jpg`,
      local_path: missingPath,
      reason: 'will be deleted externally',
    });
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'ReconcilePreset',
      verdict: 'passed',
      x_pair_key: pkPruned,
      x_tweet_id: tid,
      author: 'tester',
      filename: `${pkPruned}.jpg`,
      local_path: prunedPath,
      reason: 'will be pruned after tg push',
    });
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'ReconcilePreset',
      verdict: 'passed',
      x_pair_key: pkOtherDir,
      x_tweet_id: tid,
      author: 'tester',
      filename: `${pkOtherDir}.jpg`,
      local_path: otherDirPath,
      reason: 'lives in another outputDir',
    });

    const prunedChanges = markAiFilterLocalPruned({ presetId: testPresetId, localPath: prunedPath });
    assert.equal(prunedChanges, 1);

    appendHistoryEntry({ filename: `${pkMissing}.jpg`, platformId: `x:${pkMissing}`, url: `https://x.com/t/status/${tid}` });
    appendHistoryEntry({ filename: `${pkAlive}.jpg`, platformId: `x:${pkAlive}`, url: `https://x.com/t/status/${tid}` });

    recordAiTgSentItems(chatId, [
      { mediaKey: `x:${pkAlive}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '1001' },
      { mediaKey: `x:${pkMissing}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '1002,1003' },
      { mediaKey: `x:${pkPruned}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '1004' },
    ]);

    // Non-existent root dir should not trigger deletions
    const safeSkip = reconcileLocallyDeletedAiFiles({ outputDir: path.join(tempRoot, 'does_not_exist') });
    assert.equal(safeSkip.movedToRejected, 0);

    const rec = reconcileLocallyDeletedAiFiles({
      outputDir,
      presets: [{ id: testPresetId, name: 'ReconcilePreset', folderName: 'ReconcilePreset' }],
    });
    assert.equal(rec.movedToRejected, 1);
    assert.ok(rec.historyRemoved >= 1);
    assert.equal(rec.tgSentRemoved, 1);
    assert.deepEqual(rec.tgRecallTargets, [{ targetChatId: chatId, msgIds: [1002, 1003] }]);

    const passedAfter = listAiFilterRecords('passed', tid, testPresetId).records.map((r) => r.x_pair_key);
    assert.deepEqual(passedAfter.sort(), [pkAlive, pkOtherDir, pkPruned].sort());

    const rejectedAfter = listAiFilterRecords('rejected', tid, testPresetId).records;
    assert.equal(rejectedAfter.length, 1);
    assert.equal(rejectedAfter[0].x_pair_key, pkMissing);
    assert.equal(rejectedAfter[0].reason, '本地文件已删除');

    assert.equal(listHistoryEntries(pkMissing).entries.length, 0);
    assert.equal(listHistoryEntries(pkAlive).entries.length, 1);
    assert.equal(loadAiTgSentKeys(chatId).has(`x:${pkMissing}`), false);
    assert.equal(loadAiTgSentKeys(chatId).has(`x:${pkPruned}`), true);
  } finally {
    deleteAiFilterRecords({ presetId: testPresetId, clearAll: true });
    for (const e of listHistoryEntries(tid).entries) {
      deleteHistoryEntry({ id: e.id });
    }
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('deleteAiFilterRecords (verdict scoped), deleteHistoryEntry, and syncDeletedFilesWithLedgers return TG recall targets cleanly', () => {
  const testPresetId = 'preset_test_cleanup_scope';
  const tid = '999900001111222400';
  const pkRejected = `${tid}_1`;
  const pkPassed = `${tid}_2`;
  const pkHistOnly = `${tid}_3`;
  const pkSyncDelete = `${tid}_4`;
  const chatId = '-1009998887703';

  try {
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'CleanupScope',
      verdict: 'rejected',
      x_pair_key: pkRejected,
      x_tweet_id: tid,
      filename: `${pkRejected}.jpg`,
      reason: 'nope',
    });
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'CleanupScope',
      verdict: 'passed',
      x_pair_key: pkPassed,
      x_tweet_id: tid,
      filename: `${pkPassed}.jpg`,
      reason: 'ok',
    });
    upsertAiFilterRecord({
      preset_id: testPresetId,
      preset_name: 'CleanupScope',
      verdict: 'passed',
      x_pair_key: pkSyncDelete,
      x_tweet_id: tid,
      filename: `${pkSyncDelete}.jpg`,
      reason: 'ok',
    });
    appendHistoryEntry({ filename: `${pkHistOnly}.jpg`, platformId: `x:${pkHistOnly}`, url: `https://x.com/t/status/${tid}` });
    appendHistoryEntry({ filename: `${pkSyncDelete}.jpg`, platformId: `x:${pkSyncDelete}`, url: `https://x.com/t/status/${tid}` });

    recordAiTgSentItems(chatId, [
      { mediaKey: `x:${pkRejected}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '2001' },
      { mediaKey: `x:${pkPassed}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '2002' },
      { mediaKey: `x:${pkHistOnly}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '2003' },
      { mediaKey: `x:${pkSyncDelete}`, presetId: testPresetId, platform: 'x', deliveryMode: 'upload', tgMsgId: '2004' },
    ]);

    // Deleting a REJECTED AI record must NOT consume ai_tg_sent_records
    const rejRow = listAiFilterRecords('rejected', pkRejected, testPresetId).records[0];
    const delRej = deleteAiFilterRecords({ id: rejRow.id });
    assert.equal(delRej.removed, 1);
    assert.equal(delRej.tgSentRemoved, 0);
    assert.equal(loadAiTgSentKeys(chatId).has(`x:${pkRejected}`), true);

    // Deleting a PASSED AI record MUST consume ai_tg_sent_records and return recall target
    const passRow = listAiFilterRecords('passed', pkPassed, testPresetId).records[0];
    const delPass = deleteAiFilterRecords({ id: passRow.id });
    assert.equal(delPass.removed, 1);
    assert.equal(delPass.tgSentRemoved, 1);
    assert.deepEqual(delPass.tgRecallTargets, [{ targetChatId: chatId, msgIds: [2002] }]);

    // Deleting a global history entry MUST consume ai_tg_sent_records and return recall target
    const histEntry = listHistoryEntries(pkHistOnly).entries[0];
    const delHist = deleteHistoryEntry({ id: histEntry.id });
    assert.equal(delHist.removed, 1);
    assert.equal(delHist.tgSentRemoved, 1);
    assert.deepEqual(delHist.tgRecallTargets, [{ targetChatId: chatId, msgIds: [2003] }]);

    // Deleting a local file via syncDeletedFilesWithLedgers MUST update history, AI passed->rejected, and TG recall
    const syncDel = syncDeletedFilesWithLedgers([`CleanupScope/${pkSyncDelete}.jpg`]);
    assert.ok(syncDel.historyRemoved >= 1);
    assert.equal(syncDel.aiMovedToRejected, 1);
    assert.equal(syncDel.tgSentRemoved, 1);
    assert.deepEqual(syncDel.tgRecallTargets, [{ targetChatId: chatId, msgIds: [2004] }]);
  } finally {
    deleteAiFilterRecords({ presetId: testPresetId, clearAll: true });
    for (const e of listHistoryEntries(tid).entries) {
      deleteHistoryEntry({ id: e.id });
    }
  }
});

