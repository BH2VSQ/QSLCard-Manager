import { formatUtcSqlTimestamp, parseUtcTimestamp } from './utcTime.js';

/**
 * Correct each card's creation timestamp from that same card's last-update
 * timestamp. The updated_at value remains untouched and no synthetic/current
 * timestamp is generated.
 */
export function buildCreatedAtUpdatesFromUpdatedAt(cards) {
  return cards.map((card) => {
    const updatedAtMs = parseUtcTimestamp(card.updated_at);
    if (!Number.isFinite(updatedAtMs)) {
      throw new Error(`卡片 ${card.qsl_id} 的更新时间无效，无法修正创建时间`);
    }
    return {
      qsl_id: card.qsl_id,
      created_at: formatUtcSqlTimestamp(new Date(updatedAtMs)),
    };
  });
}
