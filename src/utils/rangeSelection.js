/**
 * Expand exactly two selected endpoint keys into an inclusive contiguous range
 * using the same row order currently rendered by the table.
 */
export function expandContiguousSelection(rows, selectedKeys, keyField) {
  if (!Array.isArray(rows) || !Array.isArray(selectedKeys) || selectedKeys.length !== 2) {
    return { ok: false, reason: '请先只勾选范围的首尾两条记录' };
  }

  const indexByKey = new Map(rows.map((row, index) => [String(row?.[keyField]), index]));
  const firstIndex = indexByKey.get(String(selectedKeys[0]));
  const lastIndex = indexByKey.get(String(selectedKeys[1]));
  if (firstIndex === undefined || lastIndex === undefined || firstIndex === lastIndex) {
    return { ok: false, reason: '首尾记录必须都位于当前页且不能是同一条记录' };
  }

  const start = Math.min(firstIndex, lastIndex);
  const end = Math.max(firstIndex, lastIndex);
  return {
    ok: true,
    keys: rows.slice(start, end + 1).map((row) => row[keyField]),
    count: end - start + 1,
  };
}
