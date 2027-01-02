import express from 'express';
import { db } from '../db/database.js';
import QSLIDGenerator from '../services/qslGenerator.js';
import { formatUtcSqlTimestamp } from '../utils/utcTime.js';
import { enqueuePrintQueueItem, printQueue, queueIdCounter } from '../services/printQueueStore.js';
import { toSqlLikePattern } from '../utils/sqlLikePattern.js';
import { normalizeInventoryTimestamp } from '../utils/qslBackfill.js';
import { buildCreatedAtUpdatesFromUpdatedAt } from '../utils/qslCreatedAtRepair.js';

const router = express.Router();

// 添加到打印队列的辅助函数
const addToPrintQueue = (qslId, layout, logIds, qslMessage = 'PSE') => {
  // 获取日志数据用于打印
  const logs = db.prepare(`
    SELECT l.* FROM logs l
    JOIN qsl_log_link ll ON l.id = ll.log_id
    WHERE ll.qsl_id = ?
    ORDER BY l.qso_date, l.time_on
  `).all(qslId);

  const queueItem = {
    type: 'qsl_label',
    qsl_id: qslId,
    layout: layout,
    log_ids: logIds,
    logs: logs, // 直接存储日志数据
    // PSE/TNX 标签文字选择：PSE -> "PSE QSL"，TNX -> "QSL TNX"
    qsl_message: qslMessage === 'TNX' ? 'TNX' : 'PSE',
    status: 'ready', // 数据已准备好，可直接打印
    created_at: new Date().toISOString()
  };

  const persisted = enqueuePrintQueueItem(queueItem);
  console.log(`Added QSL ${qslId} to print queue with ${logs.length} logs, layout ${layout}`);
  return persisted;
};

/**
 * 生成 QSL 卡片（分配卡号）
 * POST /api/qsl/generate
 * Body: { log_ids: [1, 2], direction: 'TC', mode: 'multi', year: 2026 }
 */
router.post('/generate', (req, res) => {
  try {
    const { log_ids, direction, mode = 'multi', year = new Date().getUTCFullYear(), initial_status = 'pending', processed_at = null, qsl_message = 'PSE', enqueue_print = false } = req.body;

    if (!log_ids || !Array.isArray(log_ids) || log_ids.length === 0) {
      return res.status(400).json({ success: false, error: 'Invalid log_ids' });
    }

    if (!['RC', 'TC'].includes(direction)) {
      return res.status(400).json({ success: false, error: 'Invalid direction' });
    }

    const completedStatus = direction === 'TC' ? 'out_stock' : 'in_stock';
    if (!['pending', completedStatus].includes(initial_status)) {
      return res.status(400).json({ success: false, error: `该方向只允许 pending 或 ${completedStatus} 状态` });
    }
    let backfillTimestamp = null;
    if (initial_status !== 'pending') {
      try {
        backfillTimestamp = normalizeInventoryTimestamp(year, processed_at);
      } catch (error) {
        return res.status(400).json({ success: false, error: error.message });
      }
    }

    const generatedCards = [];
    const now = formatUtcSqlTimestamp();
    const createdAt = backfillTimestamp?.created_at || now;
    const cardStatus = initial_status;

    if (mode === 'single') {
      // 单卡模式：所有日志共用一个卡号
      const qslId = QSLIDGenerator.generate(direction, year);
      
      // 插入卡片
      db.prepare(`
        INSERT INTO qsl_cards (qsl_id, direction, status, processed_at, created_at)
        VALUES (?, ?, ?, ?, ?)
      `).run(qslId, direction, cardStatus, backfillTimestamp?.timestamp || null, createdAt);

      // 关联所有日志
      const linkStmt = db.prepare('INSERT INTO qsl_log_link (qsl_id, log_id) VALUES (?, ?)');
      log_ids.forEach(logId => linkStmt.run(qslId, logId));

      // 更新日志状态
      updateLogStatus(log_ids, direction, backfillTimestamp?.date || null);

      generatedCards.push({ qsl_id: qslId, log_ids, status: cardStatus, processed_at: backfillTimestamp?.timestamp || null });

    } else {
      // 多卡模式：每条日志一个卡号
      log_ids.forEach(logId => {
        const qslId = QSLIDGenerator.generate(direction, year);
        
        // 插入卡片
        db.prepare(`
          INSERT INTO qsl_cards (qsl_id, direction, status, processed_at, created_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(qslId, direction, cardStatus, backfillTimestamp?.timestamp || null, createdAt);

        // 关联日志
        db.prepare('INSERT INTO qsl_log_link (qsl_id, log_id) VALUES (?, ?)').run(qslId, logId);

        // 更新日志状态
        updateLogStatus([logId], direction, backfillTimestamp?.date || null);

        generatedCards.push({ qsl_id: qslId, log_ids: [logId], status: cardStatus, processed_at: backfillTimestamp?.timestamp || null });
      });
    }

    // 编号分配与打印入队分离。只有调用方明确要求时才创建打印任务。
    const printQueueItems = [];
    if (enqueue_print === true) {
      for (const card of generatedCards) {
        const layout = direction === 'TC' ? 1 : 2;
        printQueueItems.push(addToPrintQueue(card.qsl_id, layout, card.log_ids, qsl_message));
      }
    }

    res.status(201).json({
      success: true,
      data: generatedCards,
      print_queue_items: printQueueItems,
      message: enqueue_print === true
        ? `Generated ${generatedCards.length} QSL card(s) and added to print queue`
        : `Generated ${generatedCards.length} QSL card(s)`
    });
  } catch (error) {
    console.error('Generate QSL error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 将未分配日志或其他同方向编号中的日志条目合并到目标 QSL 卡片。
 * POST /api/qsl/merge { qsl_id, log_ids, direction? }
 */
router.post('/merge', (req, res) => {
  try {
    const qslId = String(req.body?.qsl_id || '').trim().toUpperCase();
    const ids = Array.isArray(req.body?.log_ids)
      ? [...new Set(req.body.log_ids.map(value => Number(value)).filter(value => Number.isSafeInteger(value) && value > 0))]
      : [];
    const requestedDirection = req.body?.direction;
    if (!qslId || ids.length === 0) {
      return res.status(400).json({ success: false, error: 'qsl_id and non-empty log_ids are required' });
    }

    const card = db.prepare('SELECT * FROM qsl_cards WHERE qsl_id = ?').get(qslId);
    if (!card) return res.status(404).json({ success: false, error: '目标 QSL 编号不存在' });
    if (!['RC', 'TC'].includes(card.direction)) {
      return res.status(400).json({ success: false, error: '目标 QSL 编号方向无效' });
    }
    if (requestedDirection && requestedDirection !== card.direction) {
      return res.status(400).json({ success: false, error: '目标编号方向与所选方向不一致' });
    }

    const statusField = card.direction === 'TC' ? 'qsl_sent' : 'qsl_rcvd';
    const dateField = card.direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';
    const mergedIds = [];
    const skippedIds = [];
    const sourceCardIds = new Set();
    const targetProcessedDate = db.prepare(`
      SELECT MAX(l.${dateField}) AS processed_date
      FROM logs l
      JOIN qsl_log_link link ON link.log_id = l.id
      WHERE link.qsl_id = ?
    `).get(qslId)?.processed_date || null;

    db.transaction(() => {
      for (const logId of ids) {
        const log = db.prepare(`SELECT id, qsl_sent, qsl_rcvd, ${dateField} FROM logs WHERE id = ?`).get(logId);
        if (!log) throw new Error(`日志 ${logId} 不存在`);

        const existingCards = db.prepare(`
          SELECT q.qsl_id, q.status FROM qsl_log_link link
          JOIN qsl_cards q ON q.qsl_id = link.qsl_id
          WHERE link.log_id = ? AND q.direction = ?
        `).all(logId, card.direction);
        const existingTarget = existingCards.find((item) => item.qsl_id === qslId);
        const otherCards = existingCards.filter((item) => item.qsl_id !== qslId);

        if (existingTarget) {
          if (otherCards.length > 0) {
            throw new Error(`日志 ${logId} 同时关联目标编号和其他编号，请先检查数据`);
          }
          skippedIds.push(logId);
          continue;
        }
        if (otherCards.length > 1) {
          throw new Error(`日志 ${logId} 同时关联多个${card.direction === 'TC' ? '发卡' : '收卡'}编号，请先检查数据`);
        }

        const sourceCard = otherCards[0];
        if (sourceCard && (sourceCard.status || 'pending') !== (card.status || 'pending')) {
          throw new Error(`日志 ${logId} 所属编号 ${sourceCard.qsl_id} 与目标编号状态不同，无法合并`);
        }

        if (!sourceCard && String(log[statusField] || 'N').toUpperCase() === 'Y') {
          throw new Error(`日志 ${logId} 的${card.direction === 'TC' ? '发卡' : '收卡'}状态已标记，但没有找到对应编号关联，无法安全合并`);
        }

        if (sourceCard) {
          db.prepare('DELETE FROM qsl_log_link WHERE qsl_id = ? AND log_id = ?').run(sourceCard.qsl_id, logId);
          sourceCardIds.add(sourceCard.qsl_id);
        }

        db.prepare('INSERT INTO qsl_log_link (qsl_id, log_id) VALUES (?, ?)').run(qslId, logId);

        if (sourceCard || (card.status || 'pending') === 'pending') {
          db.prepare(`UPDATE logs SET ${statusField} = 'Y', updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(logId);
        } else {
          const assignedDate = targetProcessedDate || log[dateField] || new Date().toISOString().slice(0, 10).replaceAll('-', '');
          db.prepare(`UPDATE logs SET ${statusField} = 'Y', ${dateField} = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?`).run(assignedDate, logId);
        }
        mergedIds.push(logId);
      }

      for (const sourceQslId of sourceCardIds) {
        const remaining = db.prepare('SELECT COUNT(*) AS count FROM qsl_log_link WHERE qsl_id = ?').get(sourceQslId);
        if (remaining.count === 0) {
          db.prepare('DELETE FROM qsl_cards WHERE qsl_id = ?').run(sourceQslId);
        }
      }

      if (mergedIds.length > 0) {
        db.prepare('UPDATE qsl_cards SET updated_at = CURRENT_TIMESTAMP WHERE qsl_id = ?').run(qslId);
      }
    });

    res.json({
      success: true,
      data: {
        qsl_id: qslId,
        direction: card.direction,
        merged_count: mergedIds.length,
        merged_log_ids: mergedIds,
        skipped_log_ids: skippedIds,
        emptied_source_qsl_ids: [...sourceCardIds].filter((sourceQslId) => !db.prepare('SELECT 1 FROM qsl_cards WHERE qsl_id = ?').get(sourceQslId)),
      },
      message: `Merged ${mergedIds.length} log(s) into ${qslId}`,
    });
  } catch (error) {
    console.error('Merge logs into QSL error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

/**
 * 根据当前选中的日志，自动识别其已关联的同方向 QSL 编号。
 * POST /api/qsl/merge-candidates { log_ids, direction }
 */
router.post('/merge-candidates', (req, res) => {
  try {
    const ids = Array.isArray(req.body?.log_ids)
      ? [...new Set(req.body.log_ids.map((value) => Number(value)).filter((value) => Number.isSafeInteger(value) && value > 0))]
      : [];
    const direction = String(req.body?.direction || '').trim().toUpperCase();

    if (ids.length === 0) {
      return res.status(400).json({ success: false, error: 'log_ids must contain at least one valid log id' });
    }
    if (!['RC', 'TC'].includes(direction)) {
      return res.status(400).json({ success: false, error: 'direction must be RC or TC' });
    }

    const placeholders = ids.map(() => '?').join(',');
    const cards = db.prepare(`
      SELECT
        q.qsl_id,
        q.direction,
        q.status,
        q.created_at,
        q.updated_at,
        COUNT(DISTINCT selected_link.log_id) AS matched_log_count
      FROM qsl_cards q
      JOIN qsl_log_link selected_link ON selected_link.qsl_id = q.qsl_id
      WHERE selected_link.log_id IN (${placeholders})
        AND q.direction = ?
      GROUP BY q.qsl_id
      ORDER BY q.created_at DESC, q.qsl_id
    `).all(...ids, direction);

    const cardsWithLogs = cards.map((card) => {
      const logs = db.prepare(`
        SELECT l.id, l.station_callsign, l.my_callsign
        FROM logs l
        JOIN qsl_log_link link ON link.log_id = l.id
        WHERE link.qsl_id = ?
        ORDER BY UPPER(COALESCE(l.station_callsign, '')), l.qso_date, l.time_on
      `).all(card.qsl_id);
      const matchedLogs = db.prepare(`
        SELECT log_id
        FROM qsl_log_link
        WHERE qsl_id = ? AND log_id IN (${placeholders})
        ORDER BY log_id
      `).all(card.qsl_id, ...ids);

      return {
        ...card,
        log_ids: logs.map((log) => log.id),
        callsigns: [...new Set(logs.map((log) => String(log.station_callsign || '').trim().toUpperCase()).filter(Boolean))],
        matched_log_ids: matchedLogs.map((row) => row.log_id),
      };
    });

    res.json({ success: true, data: cardsWithLogs });
  } catch (error) {
    console.error('Find merge candidates error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 获取日志关联的 QSL 卡片
 * GET /api/qsl/by-log/:log_id
 */
router.get('/by-log/:log_id', (req, res) => {
  try {
    const cards = db.prepare(`
      SELECT q.* FROM qsl_cards q
      JOIN qsl_log_link ql ON q.qsl_id = ql.qsl_id
      WHERE ql.log_id = ?
    `).all(req.params.log_id);

    res.json({ success: true, data: cards });
  } catch (error) {
    console.error('Get QSL by log error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 获取 QSL 卡片关联的日志
 * GET /api/qsl/:qsl_id/logs
 */
router.get('/:qsl_id/logs', (req, res) => {
  try {
    const logs = db.prepare(`
      SELECT l.* FROM logs l
      JOIN qsl_log_link ql ON l.id = ql.log_id
      WHERE ql.qsl_id = ?
    `).all(req.params.qsl_id);

    res.json({ success: true, data: logs });
  } catch (error) {
    console.error('Get logs by QSL error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 查询 QSL 卡片（前缀匹配）
 * GET /api/qsl/search?prefix=24000001&status=pending,in_stock,out_stock
 */
router.get('/search', (req, res) => {
  try {
    const { prefix, status, search, direction } = req.query;

    let query = 'SELECT q.* FROM qsl_cards q';
    const conditions = [];
    const params = [];

    if (prefix && typeof prefix === 'string' && prefix.trim().length > 0) {
      conditions.push('UPPER(q.qsl_id) LIKE ? ESCAPE CHAR(92)');
      params.push(toSqlLikePattern(prefix, { defaultMatch: 'prefix' }));
    }

    if (search && typeof search === 'string' && search.trim().length > 0) {
      const pattern = toSqlLikePattern(search, { defaultMatch: 'contains' });
      conditions.push(`(
        UPPER(q.qsl_id) LIKE ? ESCAPE CHAR(92)
        OR EXISTS (
          SELECT 1 FROM qsl_log_link search_link
          JOIN logs search_log ON search_log.id = search_link.log_id
          WHERE search_link.qsl_id = q.qsl_id
            AND (
              UPPER(COALESCE(search_log.station_callsign, '')) LIKE ? ESCAPE CHAR(92)
              OR UPPER(COALESCE(search_log.my_callsign, '')) LIKE ? ESCAPE CHAR(92)
            )
        )
      )`);
      params.push(pattern, pattern, pattern);
    }

    if (direction && ['RC', 'TC'].includes(String(direction).toUpperCase())) {
      conditions.push('q.direction = ?');
      params.push(String(direction).toUpperCase());
    }

    if (status && typeof status === 'string') {
      const statusList = status.split(',').map((value) => value.trim()).filter(Boolean);
      if (statusList.length > 0) {
        const placeholders = statusList.map(() => '?').join(',');
        conditions.push(`q.status IN (${placeholders})`);
        params.push(...statusList);
      }
    }

    if (conditions.length > 0) query += ` WHERE ${conditions.join(' AND ')}`;
    query += ' ORDER BY q.created_at DESC, q.qsl_id';

    const cards = db.prepare(query).all(...params);
    const cardsWithLogs = cards.map((card) => {
      const logs = db.prepare(`
        SELECT l.id, l.station_callsign, l.my_callsign
        FROM logs l
        JOIN qsl_log_link link ON link.log_id = l.id
        WHERE link.qsl_id = ?
        ORDER BY UPPER(COALESCE(l.station_callsign, '')), l.qso_date, l.time_on
      `).all(card.qsl_id);

      return {
        ...card,
        log_ids: logs.map((log) => log.id),
        callsigns: [...new Set(logs.map((log) => String(log.station_callsign || '').trim().toUpperCase()).filter(Boolean))],
      };
    });

    res.json({ success: true, data: cardsWithLogs });
  } catch (error) {
    console.error('Search QSL error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 重新分配一个或多个 QSL 编号。
 * POST /api/qsl/reassign
 * Body: { qsl_id?: string, log_ids?: number[], direction: 'TC'|'RC', year?: number, initial_status?: string }
 * - qsl_id: 将整张卡片更换为全新的编号，保留卡片状态和关联日志。
 * - log_ids: 修复日志的孤立 QSL 状态，或仅迁移所选日志；原卡片未被选中的日志继续保留原编号。
 */
router.post('/reassign', (req, res) => {
  try {
    const direction = String(req.body?.direction || '').toUpperCase();
    if (!['RC', 'TC'].includes(direction)) {
      return res.status(400).json({ success: false, error: 'direction must be RC or TC' });
    }

    const requestedQslId = String(req.body?.qsl_id || '').trim().toUpperCase();
    const requestedLogIds = Array.isArray(req.body?.log_ids)
      ? [...new Set(req.body.log_ids.map(Number).filter(value => Number.isSafeInteger(value) && value > 0))]
      : [];
    const year = Number(req.body?.year || new Date().getUTCFullYear());
    if (!Number.isInteger(year) || year < 2000 || year > 2099) {
      return res.status(400).json({ success: false, error: 'year must be between 2000 and 2099' });
    }

    const requestedStatus = String(req.body?.initial_status || (direction === 'TC' ? 'out_stock' : 'in_stock'));
    const completedStatus = direction === 'TC' ? 'out_stock' : 'in_stock';
    if (!['pending', completedStatus].includes(requestedStatus)) {
      return res.status(400).json({ success: false, error: `initial_status must be pending or ${completedStatus}` });
    }

    const sourceCard = requestedQslId
      ? db.prepare('SELECT * FROM qsl_cards WHERE qsl_id = ?').get(requestedQslId)
      : null;
    if (sourceCard && sourceCard.direction !== direction) {
      return res.status(400).json({ success: false, error: '卡片方向与重新分配方向不一致' });
    }

    let targetLogIds = requestedLogIds;
    if (sourceCard && targetLogIds.length === 0) {
      targetLogIds = db.prepare('SELECT log_id FROM qsl_log_link WHERE qsl_id = ? ORDER BY log_id').all(requestedQslId)
        .map(row => Number(row.log_id));
    }
    if (targetLogIds.length === 0) {
      return res.status(sourceCard ? 400 : 404).json({
        success: false,
        error: sourceCard ? '该卡片没有关联日志，无法安全重分配' : '未找到旧卡片，请同时提供有效的 log_ids 以修复孤立状态',
      });
    }

    const statusField = direction === 'TC' ? 'qsl_sent' : 'qsl_rcvd';
    const dateField = direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';
    const now = formatUtcSqlTimestamp();
    const currentDate = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const groups = new Map();

    for (const logId of targetLogIds) {
      const log = db.prepare(`SELECT id, station_callsign, ${statusField}, ${dateField} FROM logs WHERE id = ?`).get(logId);
      if (!log) throw new Error(`日志 ${logId} 不存在`);
      const links = db.prepare(`
        SELECT q.qsl_id, q.status, q.direction, q.processed_at, q.created_at
        FROM qsl_log_link link JOIN qsl_cards q ON q.qsl_id = link.qsl_id
        WHERE link.log_id = ? AND q.direction = ?
      `).all(logId, direction);
      if (links.length > 1) throw new Error(`日志 ${logId} 同时关联多个${direction === 'TC' ? '发卡' : '收卡'}编号，请先清理重复关联`);
      const linked = links[0] || null;
      if (requestedQslId && linked && linked.qsl_id !== requestedQslId) {
        // For a card-level reallocation, do not silently steal logs from another card.
        if (requestedLogIds.length === 0) throw new Error(`日志 ${logId} 已关联其他编号 ${linked.qsl_id}`);
      }
      const orphanCallsign = String(log.station_callsign || '').trim().toUpperCase() || `LOG-${logId}`;
      const groupKey = linked?.qsl_id || `orphan:${direction}:${orphanCallsign}`;
      if (!groups.has(groupKey)) {
        groups.set(groupKey, {
          source: linked,
          logIds: [],
          status: linked ? (linked.status || 'pending') : requestedStatus,
          processedAt: linked?.processed_at || null,
        });
      }
      groups.get(groupKey).logIds.push(logId);
    }

    const newCards = [];
    const oldQslIds = new Set();
    db.transaction(() => {
      for (const group of groups.values()) {
        const status = group.status;
        if (!['pending', completedStatus].includes(status)) throw new Error(`源卡片状态 ${status} 与方向不匹配`);
        const newQslId = QSLIDGenerator.generate(direction, year);
        const processedAt = status === 'pending' ? null : (group.processedAt || now);
        db.prepare(`
          INSERT INTO qsl_cards (qsl_id, direction, status, processed_at, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, ?)
        `).run(newQslId, direction, status, processedAt, now, now);

        const insertLink = db.prepare('INSERT INTO qsl_log_link (qsl_id, log_id) VALUES (?, ?)');
        const deleteLink = db.prepare('DELETE FROM qsl_log_link WHERE qsl_id = ? AND log_id = ?');
        for (const logId of group.logIds) {
          if (group.source?.qsl_id) {
            deleteLink.run(group.source.qsl_id, logId);
            oldQslIds.add(group.source.qsl_id);
          }
          insertLink.run(newQslId, logId);
          if (status === 'pending') {
            db.prepare(`UPDATE logs SET ${statusField} = 'Y', ${dateField} = NULL, updated_at = ? WHERE id = ?`).run(now, logId);
          } else {
            const date = String(processedAt).slice(0, 10).replaceAll('-', '') || currentDate;
            db.prepare(`UPDATE logs SET ${statusField} = 'Y', ${dateField} = ?, updated_at = ? WHERE id = ?`).run(date, now, logId);
          }
        }
        newCards.push({
          qsl_id: newQslId,
          old_qsl_id: group.source?.qsl_id || null,
          direction,
          status,
          processed_at: processedAt,
          log_ids: group.logIds,
        });
      }

      for (const oldQslId of oldQslIds) {
        const remaining = db.prepare('SELECT COUNT(*) AS count FROM qsl_log_link WHERE qsl_id = ?').get(oldQslId)?.count || 0;
        if (remaining === 0) db.prepare('DELETE FROM qsl_cards WHERE qsl_id = ?').run(oldQslId);
        else db.prepare('UPDATE qsl_cards SET updated_at = ? WHERE qsl_id = ?').run(now, oldQslId);
      }
    });

    res.json({
      success: true,
      data: newCards,
      old_qsl_ids: [...oldQslIds],
      message: `已重新分配 ${newCards.length} 个 QSL 编号`,
    });
  } catch (error) {
    console.error('Reassign QSL error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

/**
 * 批量修正 QSL 编号创建时间。
 * POST /api/qsl/repair-created-at { qsl_ids: [...] }
 * 仅允许同一方向；将每张卡片的 created_at 校正为该卡片自己的 updated_at。
 * updated_at 本身保持不变，不生成当前时间或人为的连续时间。
 */
router.post('/repair-created-at', (req, res) => {
  try {
    const ids = Array.isArray(req.body?.qsl_ids)
      ? [...new Set(req.body.qsl_ids.map(value => String(value || '').trim().toUpperCase()).filter(Boolean))]
      : [];
    if (ids.length === 0) return res.status(400).json({ success: false, error: 'qsl_ids must contain at least one QSL ID' });

    const placeholders = ids.map(() => '?').join(',');
    const cards = db.prepare(`SELECT qsl_id, direction, updated_at FROM qsl_cards WHERE qsl_id IN (${placeholders})`).all(...ids);
    const found = new Set(cards.map(card => card.qsl_id));
    const missing = ids.filter(id => !found.has(id));
    if (missing.length) return res.status(404).json({ success: false, error: `卡片不存在：${missing.join(', ')}` });

    const directions = new Set(cards.map(card => card.direction));
    if (directions.size !== 1 || !['TC', 'RC'].includes(cards[0].direction)) {
      return res.status(400).json({ success: false, error: '创建时间修正只能选择同一方向的发卡或收卡编号，不能混合选择' });
    }

    const updates = buildCreatedAtUpdatesFromUpdatedAt(cards);
    const update = db.prepare('UPDATE qsl_cards SET created_at = ? WHERE qsl_id = ?');
    db.transaction(() => {
      for (const item of updates) update.run(item.created_at, item.qsl_id);
    })();

    res.json({
      success: true,
      data: {
        direction: cards[0].direction,
        count: updates.length,
        updated_qsl_ids: updates.map(item => item.qsl_id),
        corrected_created_at: updates.map(item => ({ qsl_id: item.qsl_id, created_at: item.created_at })),
      },
      message: `已将 ${updates.length} 张卡片的创建时间校正为各自的更新时间（UTC），原更新时间保持不变`,
    });
  } catch (error) {
    console.error('Repair QSL created_at error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

/**
 * 批量出库/入库。所有卡片必须属于同一方向；已完成的卡片保持原处理时间。
 * POST /api/qsl/batch-process { qsl_ids: [...] }
 */
router.post('/batch-process', (req, res) => {
  try {
    const ids = Array.isArray(req.body?.qsl_ids)
      ? [...new Set(req.body.qsl_ids.map(value => String(value || '').trim().toUpperCase()).filter(Boolean))]
      : [];
    if (ids.length === 0) return res.status(400).json({ success: false, error: 'qsl_ids must contain at least one QSL ID' });

    const cards = ids.map(id => db.prepare('SELECT * FROM qsl_cards WHERE qsl_id = ?').get(id));
    const missing = ids.filter((id, index) => !cards[index]);
    if (missing.length) return res.status(404).json({ success: false, error: `卡片不存在：${missing.join(', ')}` });
    const directions = new Set(cards.map(card => card.direction));
    if (directions.size !== 1 || !['TC', 'RC'].includes(cards[0].direction)) {
      return res.status(400).json({ success: false, error: '批量出入库只能选择同一方向的卡片' });
    }

    const direction = cards[0].direction;
    const status = direction === 'TC' ? 'out_stock' : 'in_stock';
    const dateField = direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';
    const statusField = direction === 'TC' ? 'qsl_sent' : 'qsl_rcvd';
    const now = formatUtcSqlTimestamp();
    const date = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const updated = [];
    const skipped = [];

    db.transaction(() => {
      for (const card of cards) {
        if (card.status === status) {
          skipped.push(card.qsl_id);
          continue;
        }
        if (card.status !== 'pending') throw new Error(`卡片 ${card.qsl_id} 状态为 ${card.status}，不能直接批量处理`);
        const logIds = db.prepare('SELECT log_id FROM qsl_log_link WHERE qsl_id = ?').all(card.qsl_id).map(row => Number(row.log_id));
        if (logIds.length === 0) throw new Error(`卡片 ${card.qsl_id} 没有关联日志，无法出入库`);
        db.prepare('UPDATE qsl_cards SET status = ?, processed_at = ?, updated_at = ? WHERE qsl_id = ?')
          .run(status, now, now, card.qsl_id);
        const placeholders = logIds.map(() => '?').join(',');
        db.prepare(`UPDATE logs SET ${statusField} = 'Y', ${dateField} = ?, updated_at = ? WHERE id IN (${placeholders})`)
          .run(date, now, ...logIds);
        updated.push(card.qsl_id);
      }
    });

    res.json({
      success: true,
      data: { direction, status, processed_at: now, date, updated_qsl_ids: updated, skipped_qsl_ids: skipped },
      message: `已${direction === 'TC' ? '出库' : '入库'} ${updated.length} 张卡片${skipped.length ? `，${skipped.length} 张已处理并跳过` : ''}`,
    });
  } catch (error) {
    console.error('Batch process QSL error:', error);
    res.status(400).json({ success: false, error: error.message });
  }
});

/**
 * 扫码出入库（状态更新）
 * POST /api/qsl/scan
 * Body: { qsl_id: '24000001TC...' }
 */
router.post('/scan', (req, res) => {
  try {
    const { qsl_id } = req.body;

    if (!qsl_id) {
      return res.status(400).json({ success: false, error: 'QSL ID required' });
    }

    // 查询卡片信息
    const card = db.prepare('SELECT * FROM qsl_cards WHERE qsl_id = ?').get(qsl_id);

    if (!card) {
      return res.status(404).json({ success: false, error: 'QSL card not found' });
    }

    const currentDate = new Date().toISOString().slice(0, 10).replaceAll('-', '');
    const processedAt = formatUtcSqlTimestamp();
    const direction = card.direction;

    // 确定更新字段
    const dateField = direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';
    const newStatus = direction === 'TC' ? 'out_stock' : 'in_stock';

    // 查询关联的日志和呼号信息
    const logs = db.prepare(`
      SELECT l.id, l.${dateField}, l.station_callsign, l.my_callsign
      FROM logs l
      JOIN qsl_log_link ql ON l.id = ql.log_id
      WHERE ql.qsl_id = ?
    `).all(qsl_id);

    if (logs.length === 0) {
      return res.status(404).json({ success: false, error: 'No associated logs found' });
    }

    // 获取呼号信息（使用第一条日志的呼号）
    const firstLog = logs[0];
    const callsign = firstLog.station_callsign; // 对方呼号
    const stationCallsign = firstLog.my_callsign; // 我方呼号

    // 检查是否已处理
    const firstLogDate = logs[0][dateField];
    if (firstLogDate === currentDate) {
      return res.json({
        success: true,
        message: `Already processed today (${currentDate})`,
        already_processed: true
      });
    }

    // 更新日志日期
    const logIds = logs.map(l => l.id);
    const placeholders = logIds.map(() => '?').join(',');
    db.prepare(`
      UPDATE logs 
      SET ${dateField} = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id IN (${placeholders})
    `).run(currentDate, ...logIds);

    // 更新卡片状态
    db.prepare(`
      UPDATE qsl_cards 
      SET status = ?, processed_at = ?, updated_at = CURRENT_TIMESTAMP
      WHERE qsl_id = ?
    `).run(newStatus, processedAt, qsl_id);

    const actionText = direction === 'TC' ? '已出库' : '已入库';

    res.json({
      success: true,
      message: `Card ${actionText} (Date: ${currentDate})`,
      data: {
        qsl_id,
        direction,
        status: newStatus,
        date: currentDate,
        processed_at: processedAt,
        updated_logs: logIds.length,
        callsign: callsign, // 对方呼号
        station_callsign: stationCallsign, // 我方呼号
        log_count: logIds.length
      }
    });
  } catch (error) {
    console.error('Scan QSL error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 回收 QSL 卡号
 * DELETE /api/qsl/:qsl_id/log/:log_id
 */
router.delete('/:qsl_id/log/:log_id', (req, res) => {
  try {
    const { qsl_id, log_id } = req.params;

    // 获取卡片方向
    const card = db.prepare('SELECT direction FROM qsl_cards WHERE qsl_id = ?').get(qsl_id);
    
    if (!card) {
      return res.status(404).json({ success: false, error: 'QSL card not found' });
    }

    const statusField = card.direction === 'TC' ? 'qsl_sent' : 'qsl_rcvd';
    const dateField = card.direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';

    // 重置日志状态
    db.prepare(`
      UPDATE logs 
      SET ${statusField} = 'N', ${dateField} = NULL, updated_at = CURRENT_TIMESTAMP
      WHERE id = ?
    `).run(log_id);

    // 删除关联
    db.prepare('DELETE FROM qsl_log_link WHERE qsl_id = ? AND log_id = ?').run(qsl_id, log_id);

    // 检查是否还有其他关联
    const remainingLinks = db.prepare('SELECT COUNT(*) as count FROM qsl_log_link WHERE qsl_id = ?').get(qsl_id);

    if (remainingLinks.count === 0) {
      // 删除卡片
      db.prepare('DELETE FROM qsl_cards WHERE qsl_id = ?').run(qsl_id);
    }

    res.json({
      success: true,
      message: 'QSL card recycled',
      card_deleted: remainingLinks.count === 0
    });
  } catch (error) {
    console.error('Recycle QSL error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

/**
 * 获取 QSL 卡片详情
 * GET /api/qsl/:qsl_id
 */
router.get('/:qsl_id', (req, res) => {
  try {
    const card = db.prepare('SELECT * FROM qsl_cards WHERE qsl_id = ?').get(req.params.qsl_id);

    if (!card) {
      return res.status(404).json({ success: false, error: 'QSL card not found' });
    }

    // 获取关联的日志
    const logs = db.prepare(`
      SELECT l.* FROM logs l
      JOIN qsl_log_link ql ON l.id = ql.log_id
      WHERE ql.qsl_id = ?
    `).all(req.params.qsl_id);

    res.json({
      success: true,
      data: {
        ...card,
        logs
      }
    });
  } catch (error) {
    console.error('Get QSL detail error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ========== 辅助函数 ==========

/**
 * 更新日志的 QSL 状态
 */
function updateLogStatus(logIds, direction, processedDate = null) {
  const statusField = direction === 'TC' ? 'qsl_sent' : 'qsl_rcvd';
  const dateField = direction === 'TC' ? 'qsl_sent_date' : 'qsl_rcvd_date';
  const placeholders = logIds.map(() => '?').join(',');
  if (processedDate) {
    db.prepare(`
      UPDATE logs
      SET ${statusField} = 'Y', ${dateField} = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id IN (${placeholders})
    `).run(processedDate, ...logIds);
    return;
  }
  db.prepare(`
    UPDATE logs
    SET ${statusField} = 'Y', updated_at = CURRENT_TIMESTAMP
    WHERE id IN (${placeholders})
  `).run(...logIds);
}

export default router;

// 导出打印队列供其他模块使用
export { printQueue, queueIdCounter };
