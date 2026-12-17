import test from 'node:test';
import assert from 'node:assert/strict';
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
  recordAiTgSentItems,
  rejectPassedAiFilterRecord,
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
      { mediaKey: 'tg:-100111:42:0', presetId: testPresetId, platform: 'telegram', deliveryMode: 'forward' },
      { mediaKey: 'x:1897421583019241472_1', presetId: testPresetId, platform: 'x', deliveryMode: 'upload' },
    ]);
    // Conflict upsert updates without throwing
    recordAiTgSentItems(chatA, [
      { mediaKey: 'tg:-100111:42:0', presetId: testPresetId, platform: 'telegram', deliveryMode: 'upload' },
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
