import apiClient from './client';

export const qslApi = {
  // 生成 QSL 卡片
  generate: (data) => apiClient.post('/qsl/generate', data),

  // 将多条日志合并到已有 QSL 编号
  mergeLogs: (data) => apiClient.post('/qsl/merge', data),

  // 重新分配 QSL 编号（可传 qsl_id 整卡更换，或传 log_ids 修复孤立状态）
  reassign: (data) => apiClient.post('/qsl/reassign', data),

  // 批量出库/入库
  batchProcess: (qslIds) => apiClient.post('/qsl/batch-process', { qsl_ids: qslIds }),

  // 批量修正 QSL 编号创建时间（仅同一方向）
  repairCreatedAt: (qslIds) => apiClient.post('/qsl/repair-created-at', { qsl_ids: qslIds }),

  // 获取日志关联的卡片
  getByLog: (logId) => apiClient.get(`/qsl/by-log/${logId}`),

  // 获取卡片关联的日志
  getLogs: (qslId) => apiClient.get(`/qsl/${qslId}/logs`),
  
  // 获取卡片关联的日志（别名）
  getLogsByQslId: (qslId) => apiClient.get(`/qsl/${qslId}/logs`),

  // 搜索卡片
  search: (prefix, status) => {
    const params = {};
    if (prefix) params.prefix = prefix;
    if (status) params.status = status;
    return apiClient.get('/qsl/search', { params });
  },

  // 按 QSL 编号或关联日志中的我方/对方呼号搜索合并目标
  searchForMerge: (search, direction) => apiClient.get('/qsl/search', {
    params: { search, direction },
  }),

  // 自动识别当前选中日志已经关联的同方向 QSL 编号
  getMergeCandidates: (logIds, direction) => apiClient.post('/qsl/merge-candidates', {
    log_ids: logIds,
    direction,
  }),

  // 扫码出入库
  scan: (qslId) => apiClient.post('/qsl/scan', { qsl_id: qslId }),

  // 回收卡号
  recycle: (qslId, logId) => apiClient.delete(`/qsl/${qslId}/log/${logId}`),

  // 获取卡片详情
  getDetail: (qslId) => apiClient.get(`/qsl/${qslId}`),
  
  // 获取卡片详情（别名）
  getById: (qslId) => apiClient.get(`/qsl/${qslId}`),
};

export default qslApi;
