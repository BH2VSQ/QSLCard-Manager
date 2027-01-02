import { useEffect, useState } from 'react';
import {
  Table,
  Button,
  Space,
  Input,
  Select,
  Card,
  message,
  Modal,
  Typography,
  Popconfirm,
  Radio,
  Descriptions,
  DatePicker,
} from 'antd';
import {
  PlusOutlined,
  EditOutlined,
  DeleteOutlined,
  ReloadOutlined,
  ImportOutlined,
  ExportOutlined,
  SortAscendingOutlined,
  MergeCellsOutlined,
  PrinterOutlined,
  DisconnectOutlined,
  EyeOutlined,
} from '@ant-design/icons';
import { useNavigate, useSearchParams } from 'react-router-dom';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import { logsApi, qslApi, printApi } from '../api';
import { MODES_LIST } from '../utils/constants';
import { formatDate, formatTime } from '../utils/formatters';
import { expandContiguousSelection } from '../utils/rangeSelection';

dayjs.extend(utc);

const { Title } = Typography;

const LogManagement = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [rangeSelecting, setRangeSelecting] = useState(false);
  const [pagination, setPagination] = useState({
    current: 1,
    pageSize: 50,
    total: 0,
  });
  const [filters, setFilters] = useState({
    my_callsign: '',
    my_gridsquare: '',
    callsign: '',
    mode: '',
    qsl_id: '',
    start_date: '',
    end_date: '',
  });

  // 生成卡片选项（仅配置编号分配方式）
  const [generateModal, setGenerateModal] = useState({
    open: false,
    direction: 'RC',
    logIds: [],
    year: new Date().getUTCFullYear(),
    initialStatus: 'pending',
    processedAt: `${new Date().getUTCFullYear()}-12-31 08:00:00`,
  });
  const [mergeModal, setMergeModal] = useState({
    open: false,
    direction: 'RC',
    searchText: '',
    targetQslId: '',
    detectedResults: [],
    results: [],
    detecting: false,
    searching: false,
  });
  const [mergeLoading, setMergeLoading] = useState(false);
  const [genMode, setGenMode] = useState('multi');

  // 打印标签时的 PSE/TNX 选择
  const [qslMessageModal, setQslMessageModal] = useState({
    open: false,
    resolve: null,
  });
  const [tempQslMessage, setTempQslMessage] = useState('PSE');

  const promptQslMessage = () =>
    new Promise((resolve) => {
      setTempQslMessage('PSE');
      setQslMessageModal({ open: true, resolve });
    });

  // 日志详情查看
  const [detailModal, setDetailModal] = useState({ open: false, loading: false, log: null });

  const handleViewDetail = async (id) => {
    setDetailModal({ open: true, loading: true, log: null });
    try {
      const response = await logsApi.getById(id);
      if (response.success) {
        setDetailModal({ open: true, loading: false, log: response.data });
      } else {
        setDetailModal({ open: false, loading: false, log: null });
      }
    } catch (error) {
      message.error('获取日志详情失败');
      setDetailModal({ open: false, loading: false, log: null });
    }
  };

  const extractQsoYear = (qsoDate) => {
    const match = String(qsoDate || '').match(/^(\d{4})/);
    const year = match ? Number(match[1]) : NaN;
    return Number.isInteger(year) && year >= 2000 && year <= 2099 ? year : null;
  };

  useEffect(() => {
    fetchLogs();
    
    // 检查是否有导入操作
    if (searchParams.get('action') === 'import') {
      handleImportAdif();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pagination.current, pagination.pageSize, filters]);

  const fetchLogs = async () => {
    try {
      setLoading(true);
      const params = {
        page: pagination.current,
        limit: pagination.pageSize,
        my_callsign: filters.my_callsign,
        my_gridsquare: filters.my_gridsquare,
        station_callsign: filters.callsign,
        mode: filters.mode === '全部模式' ? '' : filters.mode,
        qsl_id: filters.qsl_id,
        start_date: filters.start_date,
        end_date: filters.end_date,
      };

      const response = await logsApi.getList(params);
      if (response.success) {
        setLogs(response.data.logs);
        setPagination((prev) => ({
          ...prev,
          total: response.data.total,
        }));
      }
    } catch (error) {
      message.error('获取日志列表失败');
      console.error('Fetch logs error:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleTableChange = (newPagination) => {
    setPagination(newPagination);
  };

  const handleFilterChange = (key, value) => {
    setSelectedRowKeys([]);
    setFilters((prev) => ({ ...prev, [key]: value }));
    setPagination((prev) => ({ ...prev, current: 1 }));
  };

  const handleResetFilters = () => {
    setSelectedRowKeys([]);
    setFilters({
      my_callsign: '',
      my_gridsquare: '',
      callsign: '',
      mode: '',
      qsl_id: '',
      start_date: '',
      end_date: '',
    });
    setPagination((prev) => ({ ...prev, current: 1 }));
  };

  const handleDelete = async (id) => {
    try {
      const response = await logsApi.delete(id);
      if (response.success) {
        message.success('删除成功');
        fetchLogs();
      }
    } catch (error) {
      message.error('删除失败');
    }
  };

  const handleBatchDelete = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要删除的日志');
      return;
    }

    Modal.confirm({
      title: '确认删除',
      content: `确定要删除选中的 ${selectedRowKeys.length} 条日志吗？`,
      onOk: async () => {
        try {
          const response = await logsApi.batchDelete(selectedRowKeys);
          if (response.success) {
            message.success(`成功删除 ${selectedRowKeys.length} 条日志`);
            setSelectedRowKeys([]);
            fetchLogs();
          }
        } catch (error) {
          message.error('批量删除失败');
        }
      },
    });
  };

  const handleReorder = async () => {
    try {
      const response = await logsApi.reorder();
      if (response.success) {
        message.success('重排序成功');
        fetchLogs();
      }
    } catch (error) {
      message.error('重排序失败');
    }
  };

  const handleDeduplicate = async () => {
    Modal.confirm({
      title: '检查并合并重复项',
      content: '将检查并合并重复的日志记录（5分钟窗口），是否继续？',
      onOk: async () => {
        try {
          const response = await logsApi.deduplicate();
          if (response.success) {
            message.success(`去重完成，合并了 ${response.data.merged_count} 条记录`);
            fetchLogs();
          }
        } catch (error) {
          message.error('去重失败');
        }
      },
    });
  };

  const handleImportAdif = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.adi,.adif';
    input.onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;

      // 导入可能耗时较长（慢网络 / 低性能服务器），使用持续加载提示，避免用户误以为卡死
      const hide = message.loading('正在导入 ADIF 文件，请耐心等待...', 0);
      try {
        setLoading(true);
        const response = await logsApi.importAdif(file);
        if (response.success) {
          const { imported_count, merged_count, duplicate_count, error_count } = response.data;
          let successMsg = `导入成功：${imported_count} 条新记录`;

          if (merged_count > 0) {
            successMsg += `，合并 ${merged_count} 条记录`;
          }

          if (duplicate_count > 0) {
            successMsg += `，跳过 ${duplicate_count} 条重复记录`;
          }

          if (error_count > 0) {
            successMsg += `，${error_count} 条记录处理失败`;
          }

          message.success(successMsg);
          fetchLogs();
        }
      } catch (error) {
        message.error('导入失败：' + (error.response?.data?.error || error.message || '未知错误'));
      } finally {
        hide();
        setLoading(false);
      }
    };
    input.click();
  };

  const handleExportAdif = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要导出的日志');
      return;
    }

    try {
      const response = await logsApi.exportAdif(selectedRowKeys);
      if (response.success) {
        const blob = new Blob([response.data], { type: 'text/plain' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `qso_export_${Date.now()}.adi`;
        a.click();
        window.URL.revokeObjectURL(url);
        message.success('导出成功');
      }
    } catch (error) {
      message.error('导出失败');
    }
  };

  const handleMergeSelected = async () => {
    const qslId = mergeModal.targetQslId.trim().toUpperCase();
    if (!qslId) {
      message.warning('请先搜索并选择目标 QSL 编号');
      return;
    }
    if (selectedRowKeys.length === 0) return;
    try {
      setMergeLoading(true);
      const response = await qslApi.mergeLogs({ qsl_id: qslId, log_ids: selectedRowKeys, direction: mergeModal.direction });
      if (response.success) {
        const movedCount = response.data?.merged_count ?? selectedRowKeys.length;
        const skippedCount = response.data?.skipped_log_ids?.length || 0;
        const removedSources = response.data?.emptied_source_qsl_ids || [];
        message.success(`已合并 ${movedCount} 条日志到 ${qslId}${skippedCount ? `，跳过 ${skippedCount} 条已在目标编号中的日志` : ''}${removedSources.length ? `，已回收空源编号 ${removedSources.join(', ')}` : ''}`);
        setSelectedRowKeys([]);
        setMergeModal({ open: false, direction: 'RC', searchText: '', targetQslId: '', detectedResults: [], results: [], detecting: false, searching: false });
        fetchLogs();
      }
    } catch (error) {
      message.error(error.response?.data?.error || error.message || '合并日志失败');
    } finally {
      setMergeLoading(false);
    }
  };

  const detectMergeTargets = async (logIds, direction) => {
    try {
      const response = await qslApi.getMergeCandidates(logIds, direction);
      const detectedResults = response.success ? response.data || [] : [];
      setMergeModal((current) => {
        if (!current.open || current.direction !== direction) return current;
        const nextTarget = current.targetQslId && detectedResults.some((card) => card.qsl_id === current.targetQslId)
          ? current.targetQslId
          : detectedResults.length === 1 ? detectedResults[0].qsl_id : '';
        return { ...current, detectedResults, detecting: false, targetQslId: nextTarget };
      });
    } catch (error) {
      setMergeModal((current) => current.open && current.direction === direction
        ? { ...current, detectedResults: [], detecting: false }
        : current);
      message.error(error.response?.data?.error || error.message || '自动识别已有编号失败');
    }
  };

  const openMergeModal = () => {
    const direction = 'RC';
    const logIds = [...selectedRowKeys];
    setMergeModal({
      open: true,
      direction,
      searchText: '',
      targetQslId: '',
      detectedResults: [],
      results: [],
      detecting: true,
      searching: false,
    });
    detectMergeTargets(logIds, direction);
  };

  const changeMergeDirection = (direction) => {
    setMergeModal((current) => ({
      ...current,
      direction,
      searchText: '',
      targetQslId: '',
      detectedResults: [],
      results: [],
      detecting: true,
      searching: false,
    }));
    detectMergeTargets([...selectedRowKeys], direction);
  };

  const searchMergeTargets = async () => {
    const searchText = mergeModal.searchText.trim();
    const direction = mergeModal.direction;
    if (!searchText) {
      message.warning('请输入呼号或 QSL 编号进行搜索');
      return;
    }
    setMergeModal((current) => ({ ...current, searching: true }));
    try {
      const response = await qslApi.searchForMerge(searchText, direction);
      const results = response.success ? response.data || [] : [];
      setMergeModal((current) => {
        if (!current.open || current.direction !== direction) return current;
        const availableIds = new Set([...current.detectedResults, ...results].map((card) => card.qsl_id));
        return {
          ...current,
          results,
          searching: false,
          targetQslId: current.targetQslId && availableIds.has(current.targetQslId) ? current.targetQslId : '',
        };
      });
      if (results.length === 0) message.info('没有找到匹配的已有编号');
    } catch (error) {
      setMergeModal((current) => current.open && current.direction === direction
        ? { ...current, searching: false, results: [] }
        : current);
      message.error(error.response?.data?.error || error.message || '搜索已有编号失败');
    }
  };

  const handleReassignQsl = async (direction) => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择需要重新分配编号的日志');
      return;
    }
    const action = direction === 'TC' ? '发卡' : '收卡';
    Modal.confirm({
      title: `重新分配${action}编号`,
      content: `将为选中的 ${selectedRowKeys.length} 条日志重新分配当前年份的${action}编号。可识别的旧卡片会保留状态；只有已标记但找不到编号的日志会按“已${action === '发卡' ? '出库' : '入库'}”恢复。`,
      okText: '重新分配',
      cancelText: '取消',
      onOk: async () => {
        setLoading(true);
        try {
          const response = await qslApi.reassign({
            log_ids: selectedRowKeys,
            direction,
            year: new Date().getUTCFullYear(),
            initial_status: direction === 'TC' ? 'out_stock' : 'in_stock',
          });
          const data = response.data || [];
          message.success(response.message || `已重新分配 ${data.length} 个编号`);
          setSelectedRowKeys([]);
          await fetchLogs();
        } catch (error) {
          message.error(error.response?.data?.error || error.message || '重新分配编号失败');
        } finally {
          setLoading(false);
        }
      },
    });
  };

  const handleGenerateQsl = async (direction) => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要处理的日志');
      return;
    }

    try {
      setLoading(true);

      // 检查哪些日志需要处理
      const logsToProcess = [];
      const selectedQsoYears = new Set();
      let skippedCount = 0;

      for (const logId of selectedRowKeys) {
        const response = await logsApi.getById(logId);
        if (response.success) {
          const log = response.data;

          // TC (发卡): 跳过已发卡的
          if (direction === 'TC' && log.qsl_sent === 'Y') {
            skippedCount++;
            continue;
          }

          // RC (收卡): 跳过已收卡的
          if (direction === 'RC' && log.qsl_rcvd === 'Y') {
            skippedCount++;
            continue;
          }

          logsToProcess.push(logId);
          const qsoYear = extractQsoYear(log.qso_date);
          if (qsoYear) selectedQsoYears.add(qsoYear);
        }
      }

      setLoading(false);

      if (logsToProcess.length === 0) {
        message.info('所有勾选的日志都已经有相应的卡片记录，已全部跳过。');
        return;
      }

      // 弹出选项对话框：仅设置多条日志的编号分配方式
      setGenMode('multi');
      const currentYear = new Date().getUTCFullYear();
      const defaultYear = selectedQsoYears.size === 1 ? [...selectedQsoYears][0] : currentYear;
      setGenerateModal({ open: true, direction, logIds: logsToProcess, year: defaultYear, initialStatus: 'pending', processedAt: `${defaultYear}-12-31 08:00:00` });
    } catch (error) {
      setLoading(false);
      message.error('生成卡片失败');
      console.error('Generate QSL error:', error);
    }
  };

  const handleConfirmGenerate = async () => {
    const { direction, logIds } = generateModal;
    const mode = logIds.length > 1 ? genMode : 'multi';
    try {
      setLoading(true);
      const response = await qslApi.generate({
        log_ids: logIds,
        direction,
        mode,
        year: generateModal.year,
        initial_status: generateModal.initialStatus === 'processed' ? (direction === 'TC' ? 'out_stock' : 'in_stock') : 'pending',
        processed_at: generateModal.initialStatus === 'processed' ? generateModal.processedAt : undefined,
        enqueue_print: false,
      });

      if (response.success) {
        const count = response.data.length || logIds.length;
        message.success(`成功为 ${count} 条日志分配 QSL 编号。需要打印时请在卡片管理中选择任务加入打印队列。`);
        setSelectedRowKeys([]);
        fetchLogs();
      }
    } catch (error) {
      message.error('生成卡片失败');
      console.error('Generate QSL error:', error);
    } finally {
      setLoading(false);
      setGenerateModal((prev) => ({ ...prev, open: false }));
    }
  };

  const handleReprint = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请勾选一个日志进行打印');
      return;
    }

    if (selectedRowKeys.length > 1) {
      message.warning('请一次只选择一个日志进行打印');
      return;
    }

    const logId = selectedRowKeys[0];

    try {
      const response = await logsApi.getById(logId);
      if (response.success && response.data.qsl_cards && response.data.qsl_cards.length > 0) {
        const cards = response.data.qsl_cards;

        // 如果只有一张卡，直接打印
        if (cards.length === 1) {
          const card = cards[0];
          // 只有发卡(TC)标签才需要选择 PSE/TNX
          let qslMessage = 'PSE';
          if (card.direction === 'TC') {
            const chosen = await promptQslMessage();
            if (!chosen) return; // 用户取消
            qslMessage = chosen;
          }
          await printApi.addToQueue({
            type: 'qsl_label',
            qsl_id: card.qsl_id,
            layout: card.direction === 'TC' ? 1 : 2,
            qsl_message: qslMessage,
          });
          message.success('已添加到打印队列');
        } else {
          // 多张卡，让用户选择
          Modal.confirm({
            title: '选择要打印的标签',
            content: (
              <div>
                {cards.map(card => (
                  <div key={card.qsl_id} style={{ marginBottom: 8 }}>
                    <Button
                      block
                      onClick={async () => {
                        let qslMessage = 'PSE';
                        if (card.direction === 'TC') {
                          const chosen = await promptQslMessage();
                          if (!chosen) return;
                          qslMessage = chosen;
                        }
                        await printApi.addToQueue({
                          type: 'qsl_label',
                          qsl_id: card.qsl_id,
                          layout: card.direction === 'TC' ? 1 : 2,
                          qsl_message: qslMessage,
                        });
                        message.success('已添加到打印队列');
                        Modal.destroyAll();
                      }}
                    >
                      {card.direction === 'TC' ? '发卡' : '收卡'}: {card.qsl_id}
                    </Button>
                  </div>
                ))}
              </div>
            ),
            footer: null,
          });
        }
      } else {
        message.info('所选日志没有关联的QSL卡');
      }
    } catch (error) {
      message.error('获取卡片信息失败');
      console.error('Reprint error:', error);
    }
  };

  const handleRecycleCard = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要回收卡号的日志');
      return;
    }

    Modal.confirm({
      title: '回收卡号',
      content: `确定要回收选中的 ${selectedRowKeys.length} 条日志的卡号吗？`,
      onOk: async () => {
        try {
          let successCount = 0;
          for (const logId of selectedRowKeys) {
            const response = await logsApi.getById(logId);
            if (response.success && response.data.qsl_cards) {
              for (const card of response.data.qsl_cards) {
                await qslApi.recycle(card.qsl_id, logId);
                successCount++;
              }
            }
          }
          message.success(`成功回收 ${successCount} 个卡号`);
          setSelectedRowKeys([]);
          fetchLogs();
        } catch (error) {
          message.error('回收卡号失败');
        }
      },
    });
  };

  // 列定义 - 严格按照 Python 原版
  // Python: ["ID", "我方呼号", "对方呼号", "日期", "时间", "TX 波段", "RX 波段", "TX 频率", "RX 频率", "模式", "已发?", "已收?", "备注"]
  const columns = [
    {
      title: 'ID',
      dataIndex: 'id',
      key: 'id',
      width: 60,
      fixed: 'left',
    },
    {
      title: '我方呼号',
      dataIndex: 'my_callsign',
      key: 'my_callsign',
      width: 90,
    },
    {
      title: '对方呼号',
      dataIndex: 'station_callsign',
      key: 'station_callsign',
      width: 90,
    },
    {
      title: '日期',
      dataIndex: 'qso_date',
      key: 'qso_date',
      width: 90,
      render: (text) => {
        if (!text) return '';
        const str = text.toString();
        return `${str.slice(2, 4)}-${str.slice(4, 6)}-${str.slice(6, 8)}`;
      },
    },
    {
      title: '时间',
      dataIndex: 'time_on',
      key: 'time_on',
      width: 60,
      render: (text) => {
        if (!text) return '';
        const str = text.toString().padStart(4, '0');
        return `${str.slice(0, 2)}:${str.slice(2, 4)}`;
      },
    },
    {
      title: 'TX频率',
      dataIndex: 'freq',
      key: 'freq',
      width: 80,
      render: (text) => text ? `${text}` : '',
    },
    {
      title: '模式',
      dataIndex: 'mode',
      key: 'mode',
      width: 60,
    },
    {
      title: '已发?',
      dataIndex: 'qsl_sent',
      key: 'qsl_sent',
      width: 50,
      align: 'center',
      render: (text) => (
        <span style={{ color: text === 'Y' ? 'green' : 'red', fontSize: '14px' }}>
          {text === 'Y' ? '✔' : '✖'}
        </span>
      ),
    },
    {
      title: '已收?',
      dataIndex: 'qsl_rcvd',
      key: 'qsl_rcvd',
      width: 50,
      align: 'center',
      render: (text) => (
        <span style={{ color: text === 'Y' ? 'green' : 'red', fontSize: '14px' }}>
          {text === 'Y' ? '✔' : '✖'}
        </span>
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 160,
      fixed: 'right',
      render: (_, record) => (
        <Space size="small">
          <Button
            type="link"
            size="small"
            icon={<EyeOutlined />}
            onClick={() => handleViewDetail(record.id)}
          >
            详情
          </Button>
          <Button
            type="link"
            size="small"
            icon={<EditOutlined />}
            onClick={() => navigate(`/logs/edit/${record.id}`)}
          >
            编辑
          </Button>
          <Popconfirm
            title="确定删除这条日志吗？"
            onConfirm={() => handleDelete(record.id)}
            okText="确定"
            cancelText="取消"
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const handleSelectLogRange = async () => {
    if (selectedRowKeys.length !== 2) {
      message.warning('请先只勾选范围的首尾两条日志');
      return;
    }
    setRangeSelecting(true);
    try {
      // 日志列表由服务端分页加载；按当前筛选条件一次取回完整有序结果，支持跨页范围选择。
      const response = await logsApi.getList({
        page: 1,
        limit: Math.max(1, Number(pagination.total) || logs.length),
        my_callsign: filters.my_callsign,
        my_gridsquare: filters.my_gridsquare,
        station_callsign: filters.callsign,
        mode: filters.mode === '全部模式' ? '' : filters.mode,
        qsl_id: filters.qsl_id,
        start_date: filters.start_date,
        end_date: filters.end_date,
      });
      if (!response.success) throw new Error('获取完整日志范围失败');
      const orderedLogs = response.data?.logs || [];
      const range = expandContiguousSelection(orderedLogs, selectedRowKeys, 'id');
      if (!range.ok) {
        message.warning(range.reason);
        return;
      }
      setSelectedRowKeys(range.keys);
      message.success(`已按当前筛选结果的表格顺序选择 ${range.count} 条日志`);
    } catch (error) {
      message.error(error.response?.data?.error || error.message || '范围选择失败');
    } finally {
      setRangeSelecting(false);
    }
  };

  const rowSelection = {
    selectedRowKeys,
    onChange: setSelectedRowKeys,
    preserveSelectedRowKeys: true,
  };

  const detectedQslIds = new Set(mergeModal.detectedResults.map((card) => card.qsl_id));
  const mergeCandidateRows = [
    ...mergeModal.detectedResults.map((card) => ({ ...card, autoDetected: true })),
    ...mergeModal.results
      .filter((card) => !detectedQslIds.has(card.qsl_id))
      .map((card) => ({ ...card, autoDetected: false })),
  ];

  return (
    <div>
      <Title level={2}>日志管理</Title>

      {/* 过滤器 */}
      <Card style={{ marginBottom: 16 }}>
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <Space wrap>
            <Input
              placeholder="过滤我方呼号"
              value={filters.my_callsign}
              onChange={(e) => handleFilterChange('my_callsign', e.target.value)}
              style={{ width: 200 }}
              allowClear
            />
            <Input
              placeholder="过滤我方网格"
              value={filters.my_gridsquare}
              onChange={(e) => handleFilterChange('my_gridsquare', e.target.value)}
              style={{ width: 160 }}
              allowClear
            />
            <Input
              placeholder="过滤对方呼号"
              value={filters.callsign}
              onChange={(e) => handleFilterChange('callsign', e.target.value)}
              style={{ width: 200 }}
              allowClear
            />
            <Input
              placeholder="按 QSL 卡号筛选"
              value={filters.qsl_id}
              onChange={(e) => handleFilterChange('qsl_id', e.target.value)}
              style={{ width: 200 }}
              allowClear
            />
            <Input
              type="date"
              aria-label="开始日期"
              value={filters.start_date}
              onChange={(e) => handleFilterChange('start_date', e.target.value)}
              style={{ width: 155 }}
              title="开始日期"
            />
            <Input
              type="date"
              aria-label="结束日期"
              value={filters.end_date}
              onChange={(e) => handleFilterChange('end_date', e.target.value)}
              style={{ width: 155 }}
              title="结束日期"
            />
            <Select
              placeholder="通联模式"
              value={filters.mode || '全部模式'}
              onChange={(value) => handleFilterChange('mode', value)}
              style={{ width: 150 }}
            >
              <Select.Option value="全部模式">全部模式</Select.Option>
              {MODES_LIST.filter(m => m).map((mode) => (
                <Select.Option key={mode} value={mode}>
                  {mode}
                </Select.Option>
              ))}
            </Select>
          </Space>
          <Space>
            <Button icon={<SortAscendingOutlined />} onClick={handleReorder}>
              按时间重排
            </Button>
            <Button onClick={handleResetFilters}>
              重置所有条件
            </Button>
          </Space>
        </Space>
      </Card>

      {/* 操作按钮 */}
      <Card style={{ marginBottom: 16 }}>
        <Space wrap>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => navigate('/logs/new')}
          >
            添加新通联日志
          </Button>
          <Button
            onClick={handleSelectLogRange}
            disabled={selectedRowKeys.length !== 2}
            loading={rangeSelecting}
            title="先勾选当前筛选结果中范围的首尾两条日志，再点击此按钮，包含首尾及中间全部记录，可跨分页。"
          >
            范围选择（首尾两条）
          </Button>
          <Button
            type="primary"
            onClick={() => handleGenerateQsl('RC')}
            disabled={selectedRowKeys.length === 0}
            style={{ backgroundColor: '#1890ff' }}
          >
            确认收卡 (RC)
          </Button>
          <Button
            type="primary"
            onClick={() => handleGenerateQsl('TC')}
            disabled={selectedRowKeys.length === 0}
            style={{ backgroundColor: '#52c41a' }}
          >
            确认发卡 (TC)
          </Button>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => handleReassignQsl('RC')}
            disabled={selectedRowKeys.length === 0}
          >
            重新分配收卡编号
          </Button>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => handleReassignQsl('TC')}
            disabled={selectedRowKeys.length === 0}
          >
            重新分配发卡编号
          </Button>
          <Button
            icon={<PrinterOutlined />}
            onClick={handleReprint}
            disabled={selectedRowKeys.length === 0}
          >
            打印
          </Button>
          <Button
            icon={<DisconnectOutlined />}
            onClick={handleRecycleCard}
            disabled={selectedRowKeys.length === 0}
          >
            回收卡号
          </Button>
          <Button
            icon={<MergeCellsOutlined />}
            onClick={openMergeModal}
            disabled={selectedRowKeys.length === 0}
          >
            合并到已有编号
          </Button>
          <Button
            danger
            icon={<DeleteOutlined />}
            onClick={handleBatchDelete}
            disabled={selectedRowKeys.length === 0}
          >
            删除日志 ({selectedRowKeys.length})
          </Button>
          <Button icon={<ImportOutlined />} onClick={handleImportAdif}>
            导入 ADIF
          </Button>
          <Button
            icon={<ExportOutlined />}
            onClick={handleExportAdif}
            disabled={selectedRowKeys.length === 0}
          >
            导出 ADIF
          </Button>
          <Button icon={<MergeCellsOutlined />} onClick={handleDeduplicate}>
            检查并合并重复项
          </Button>
          <Button icon={<ReloadOutlined />} onClick={fetchLogs} loading={loading}>
            刷新
          </Button>
        </Space>
      </Card>

      {/* 表格 */}
      <Card>
        <Table
          rowSelection={rowSelection}
          columns={columns}
          dataSource={logs}
          rowKey="id"
          loading={loading}
          scroll={{ x: 'max-content' }}
          pagination={{
            ...pagination,
            showSizeChanger: true,
            showTotal: (total) => `共 ${total} 条记录`,
            pageSizeOptions: ['20', '50', '100', '200'],
          }}
          onChange={handleTableChange}
          onRow={(record) => ({
            onDoubleClick: () => navigate(`/logs/edit/${record.id}`),
          })}
        />
      </Card>

      <Modal
        title="合并日志到已有 QSL 编号"
        open={mergeModal.open}
        confirmLoading={mergeLoading}
        onCancel={() => setMergeModal({ open: false, direction: 'RC', searchText: '', targetQslId: '', detectedResults: [], results: [], detecting: false, searching: false })}
        onOk={handleMergeSelected}
        okText="合并到所选编号"
        cancelText="取消"
        width={820}
      >
        <Space direction="vertical" style={{ width: '100%' }} size="middle">
          <div>
            将当前选中的 {selectedRowKeys.length} 条日志合并到目标编号。日志可以来自未分配状态，也可以来自同方向的其他已有编号。
          </div>
          <Space style={{ width: '100%' }}>
            <Select
              value={mergeModal.direction}
              style={{ width: 180 }}
              options={[{ value: 'RC', label: '收卡编号（RC）' }, { value: 'TC', label: '发卡编号（TC）' }]}
              onChange={changeMergeDirection}
            />
            <Input
              value={mergeModal.searchText}
              onChange={(event) => setMergeModal((current) => ({ ...current, searchText: event.target.value }))}
              placeholder="按 QSL 编号或我方/对方呼号搜索"
              onPressEnter={searchMergeTargets}
              allowClear
            />
            <Button type="primary" onClick={searchMergeTargets} loading={mergeModal.searching}>
              搜索
            </Button>
          </Space>
          <div style={{ fontSize: 13 }}>
            {mergeModal.detecting
              ? '正在识别所选日志已经关联的编号…'
              : mergeModal.detectedResults.length > 0
                ? `自动识别到 ${mergeModal.detectedResults.length} 个已有编号，可直接选择。`
                : '所选日志中未识别到已有编号，可继续搜索其他目标编号。'}
          </div>
          <Table
            size="small"
            rowKey="qsl_id"
            loading={mergeModal.searching || mergeModal.detecting}
            dataSource={mergeCandidateRows}
            pagination={{ pageSize: 6, showSizeChanger: false }}
            rowSelection={{
              type: 'radio',
              selectedRowKeys: mergeModal.targetQslId ? [mergeModal.targetQslId] : [],
              onChange: (keys) => setMergeModal((current) => ({ ...current, targetQslId: keys[0] || '' })),
            }}
            columns={[
              { title: '目标 QSL 编号', dataIndex: 'qsl_id', key: 'qsl_id', width: 190, render: (value) => <Typography.Text code strong>{value}</Typography.Text> },
              { title: '包含呼号', dataIndex: 'callsigns', key: 'callsigns', render: (callsigns) => (callsigns || []).join(', ') || '(空呼号)' },
              { title: '日志数', dataIndex: 'log_ids', key: 'log_count', width: 82, render: (ids) => ids?.length || 0 },
              { title: '匹配来源', key: 'match_source', width: 150, render: (_, record) => record.autoDetected
                ? `自动识别（${record.matched_log_count || 0} 条所选日志）`
                : '搜索结果' },
              { title: '状态', dataIndex: 'status', key: 'status', width: 100, render: (status) => status === 'pending' ? '待处理' : status === 'out_stock' ? '已发出' : '已收到' },
            ]}
            locale={{ emptyText: mergeModal.detecting ? '正在识别已有编号…' : '没有可选编号，请通过上方搜索' }}
          />
          <div style={{ color: '#888', fontSize: 12 }}>
            目标编号与来源编号的方向和库存状态需要一致。来源编号中的日志全部移走后，空编号会自动回收。
          </div>
          {mergeModal.targetQslId && (
            <div>当前目标编号：<Typography.Text strong code>{mergeModal.targetQslId}</Typography.Text></div>
          )}
        </Space>
      </Modal>

      {/* 生成卡片选项对话框（编号分配方式） */}
      <Modal
        title="生成 QSL 卡片"
        open={generateModal.open}
        onCancel={() => setGenerateModal((prev) => ({ ...prev, open: false }))}
        onOk={handleConfirmGenerate}
        okText="生成"
        cancelText="取消"
      >
        <Space direction="vertical" style={{ width: '100%' }}>
          <div style={{ width: '100%' }}>
            <div style={{ marginBottom: 8 }}>编号年份：</div>
            <Select
              style={{ width: '100%' }}
              value={generateModal.year}
              onChange={(year) => setGenerateModal((current) => ({ ...current, year, processedAt: `${year}-12-31 08:00:00` }))}
              options={Array.from(
                { length: Math.max(1, new Date().getUTCFullYear() - 2000 + 1) },
                (_, index) => new Date().getUTCFullYear() - index
              ).map((year) => ({ value: year, label: `${year} 年` }))}
            />
            <div style={{ marginTop: 6, color: '#888', fontSize: 12 }}>
              将使用所选年份的独立序号继续分配，卡号仍保留两位年份前缀。
            </div>
          </div>
          <div style={{ width: '100%' }}>
            <div style={{ marginBottom: 8 }}>补录卡片状态：</div>
            <Radio.Group
              value={generateModal.initialStatus}
              onChange={(event) => setGenerateModal((current) => ({ ...current, initialStatus: event.target.value }))}
              optionType="button"
              buttonStyle="solid"
              options={[
                { label: generateModal.direction === 'TC' ? '待出库' : '待入库', value: 'pending' },
                { label: generateModal.direction === 'TC' ? '直接标记已出库' : '直接标记已入库', value: 'processed' },
              ]}
            />
            {generateModal.initialStatus === 'processed' && (
              <div style={{ marginTop: 12 }}>
                <div style={{ marginBottom: 6 }}>出/入库时间（UTC，24 小时制；默认所选年份 12 月 31 日 08:00:00）：</div>
                <DatePicker
                  showTime={{ format: 'HH:mm:ss' }}
                  format="YYYY-MM-DD HH:mm:ss"
                  style={{ width: '100%' }}
                  value={dayjs.utc(generateModal.processedAt)}
                  onChange={(value) => value && setGenerateModal((current) => ({ ...current, processedAt: dayjs.utc(value.format('YYYY-MM-DD HH:mm:ss')).format('YYYY-MM-DD HH:mm:ss') }))}
                  allowClear={false}
                />
                <div style={{ marginTop: 6, color: '#888', fontSize: 12 }}>卡片创建时间自动记录实际创建时的当前 UTC 时间；此处仅设置出/入库时间。</div>
              </div>
            )}
          </div>
          {generateModal.logIds.length > 1 && (
            <div>
              <div style={{ marginBottom: 8 }}>生成模式：</div>
              <Radio.Group value={genMode} onChange={(e) => setGenMode(e.target.value)}>
                <Radio value="multi">每条日志一张卡片</Radio>
                <Radio value="single">所有日志共用一张卡片</Radio>
              </Radio.Group>
            </div>
          )}
        </Space>
      </Modal>

      {/* 打印标签文字选择（PSE/TNX） */}
      <Modal
        title="标签文字"
        open={qslMessageModal.open}
        onCancel={() => {
          qslMessageModal.resolve && qslMessageModal.resolve(null);
          setQslMessageModal({ open: false, resolve: null });
        }}
        onOk={() => {
          qslMessageModal.resolve && qslMessageModal.resolve(tempQslMessage);
          setQslMessageModal({ open: false, resolve: null });
        }}
        okText="确定"
        cancelText="取消"
      >
        <Radio.Group value={tempQslMessage} onChange={(e) => setTempQslMessage(e.target.value)}>
          <Radio value="PSE">PSE QSL</Radio>
          <Radio value="TNX">QSL TNX</Radio>
        </Radio.Group>
      </Modal>

      {/* 日志详情查看 */}
      <Modal
        title="日志详情"
        open={detailModal.open}
        onCancel={() => setDetailModal({ open: false, loading: false, log: null })}
        footer={null}
        width={640}
      >
        {detailModal.loading ? (
          <div style={{ textAlign: 'center', padding: 24 }}>加载中...</div>
        ) : detailModal.log ? (
          <Descriptions bordered column={2} size="small">
            <Descriptions.Item label="ID">{detailModal.log.id}</Descriptions.Item>
            <Descriptions.Item label="我方呼号">{detailModal.log.my_callsign || '-'}</Descriptions.Item>
            <Descriptions.Item label="对方呼号">{detailModal.log.station_callsign || '-'}</Descriptions.Item>
            <Descriptions.Item label="日期">{formatDate(detailModal.log.qso_date)}</Descriptions.Item>
            <Descriptions.Item label="时间">{formatTime(detailModal.log.time_on)}</Descriptions.Item>
            <Descriptions.Item label="模式">{detailModal.log.mode || '-'}</Descriptions.Item>
            <Descriptions.Item label="子模式">{detailModal.log.submode || '-'}</Descriptions.Item>
            <Descriptions.Item label="我方网格 (MY_GRIDSQUARE)">{detailModal.log.my_gridsquare || '-'}</Descriptions.Item>
            <Descriptions.Item label="TX波段">{detailModal.log.band || '-'}</Descriptions.Item>
            <Descriptions.Item label="RX波段">{detailModal.log.band_rx || '-'}</Descriptions.Item>
            <Descriptions.Item label="TX频率 (MHz)">{detailModal.log.freq ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="RX频率 (MHz)">{detailModal.log.freq_rx ?? '-'}</Descriptions.Item>
            <Descriptions.Item label="发送信号报告">{detailModal.log.rst_sent || '-'}</Descriptions.Item>
            <Descriptions.Item label="接收信号报告">{detailModal.log.rst_rcvd || '-'}</Descriptions.Item>
            <Descriptions.Item label="发卡状态">
              {detailModal.log.qsl_sent !== 'Y'
                ? '未发'
                : (detailModal.log.qsl_sent_date ? '已发出' : '待出库')}
            </Descriptions.Item>
            <Descriptions.Item label="收卡状态">
              {detailModal.log.qsl_rcvd !== 'Y'
                ? '未收'
                : (detailModal.log.qsl_rcvd_date ? '已收到' : '待入库')}
            </Descriptions.Item>
            <Descriptions.Item label="发卡日期">{detailModal.log.qsl_sent_date ? formatDate(detailModal.log.qsl_sent_date) : '-'}</Descriptions.Item>
            <Descriptions.Item label="收卡日期">{detailModal.log.qsl_rcvd_date ? formatDate(detailModal.log.qsl_rcvd_date) : '-'}</Descriptions.Item>
            <Descriptions.Item label="发卡编号">
              {(detailModal.log.qsl_cards || []).filter((card) => card.direction === 'TC').map((card) => String(card.qsl_id || '').slice(0, 10)).filter(Boolean).join(', ') || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="收卡编号">
              {(detailModal.log.qsl_cards || []).filter((card) => card.direction === 'RC').map((card) => String(card.qsl_id || '').slice(0, 10)).filter(Boolean).join(', ') || '-'}
            </Descriptions.Item>
            <Descriptions.Item label="卫星">{detailModal.log.sat_name || '-'}</Descriptions.Item>
            <Descriptions.Item label="传播模式">{detailModal.log.prop_mode || '-'}</Descriptions.Item>
            <Descriptions.Item label="备注" span={2}>{detailModal.log.comment || '-'}</Descriptions.Item>
          </Descriptions>
        ) : null}
      </Modal>
    </div>
  );
};

export default LogManagement;
