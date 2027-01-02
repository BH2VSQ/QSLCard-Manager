import { useState, useEffect } from 'react';
import {
  Card,
  Table,
  Button,
  Space,
  message,
  Tag,
  Popconfirm,
  Input,
  Typography,
  Modal,
  Tabs,
  Tooltip,
  Radio,
  Descriptions,
  Divider,
} from 'antd';
import {
  SearchOutlined,
  DisconnectOutlined,
  ReloadOutlined,
  InfoCircleOutlined,
  PrinterOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
} from '@ant-design/icons';
import { qslApi, printApi } from '../api';
import { matchesWildcard } from '../utils/wildcardSearch';
import { formatDateTime } from '../utils/formatters';
import { expandContiguousSelection } from '../utils/rangeSelection';

const { Title, Text } = Typography;

const CardManagement = () => {
  const [loading, setLoading] = useState(false);
  const [allCards, setAllCards] = useState([]); // 存储所有卡片
  const [searchText, setSearchText] = useState('');
  const [activeTab, setActiveTab] = useState('all');
  const [selectedCardKeys, setSelectedCardKeys] = useState([]);
  const [batchPrinting, setBatchPrinting] = useState(false);
  const [batchProcessing, setBatchProcessing] = useState(false);
  const [detailModal, setDetailModal] = useState({ open: false, loading: false, card: null, logs: [] });
  const [pagination, setPagination] = useState({
    current: 1,
    pageSize: 20,
    total: 0,
  });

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

  useEffect(() => {
    fetchAllCards();
  }, []);

  const fetchAllCards = async () => {
    try {
      setLoading(true);
      
      // 获取所有卡片
      const response = await qslApi.search('', 'pending,in_stock,out_stock');
      if (response.success) {
        const cards = response.data || [];
        setAllCards(cards);
        setPagination(prev => ({
          ...prev,
          current: 1,
          total: getFilteredCards(cards, activeTab).length,
        }));
      }
    } catch (error) {
      message.error('获取卡片列表失败');
      console.error('Fetch cards error:', error);
    } finally {
      setLoading(false);
    }
  };

  // 根据标签页过滤卡片
  const getFilteredCards = (cards, tab) => {
    switch (tab) {
      case 'pending_out':
        return cards.filter(card => card.status === 'pending' && card.direction === 'TC');
      case 'pending_in':
        return cards.filter(card => card.status === 'pending' && card.direction === 'RC');
      case 'out_stock':
        return cards.filter(card => card.status === 'out_stock');
      case 'in_stock':
        return cards.filter(card => card.status === 'in_stock');
      default:
        return cards;
    }
  };

  // 当标签切换时，更新分页总数
  useEffect(() => {
    const filtered = getFilteredCards(allCards, activeTab);
    setPagination(prev => ({
      ...prev,
      current: 1,
      total: filtered.length,
    }));
  }, [activeTab, allCards]);

  const handleUnbind = async (record) => {
    try {
      const logIds = record.log_ids || [];
      // 遍历该卡片关联的所有日志，逐一解绑；当最后一条关联移除后后端会自动回收卡号
      for (const logId of logIds) {
        await qslApi.recycle(record.qsl_id, logId);
      }
      message.success('卡片已解绑并回收');
      fetchAllCards(); // 重新获取所有数据
    } catch (error) {
      message.error('解绑失败');
      console.error('Unbind error:', error);
    }
  };

  const handleReprint = async (record) => {
    try {
      // 只有发卡(TC)标签才需要选择 PSE/TNX
      let qslMessage = 'PSE';
      if (record.direction === 'TC') {
        const chosen = await promptQslMessage();
        if (!chosen) return; // 用户取消
        qslMessage = chosen;
      }

      // 添加到打印队列
      const response = await printApi.addToQueue({
        type: 'qsl_label',
        qsl_id: record.qsl_id,
        layout: record.direction === 'TC' ? 1 : 2,
        log_ids: record.log_ids,
        qsl_message: qslMessage,
      });

      if (response.success) {
        message.success('已添加到打印队列');
      }
    } catch (error) {
      message.error('添加到打印队列失败');
      console.error('Reprint error:', error);
    }
  };

  const handleBatchPrint = async () => {
    const selected = filteredCards.filter((card) => selectedCardKeys.includes(card.qsl_id));
    if (selected.length === 0) {
      message.warning('请先选择待打印卡片');
      return;
    }
    const direction = selected[0].direction;
    if (selected.some((card) => card.direction !== direction)) {
      message.warning('请在同一方向的卡片标签页中选择卡片');
      return;
    }
    let qslMessage = 'PSE';
    if (direction === 'TC') {
      const chosen = await promptQslMessage();
      if (!chosen) return;
      qslMessage = chosen;
    }
    setBatchPrinting(true);
    try {
      let count = 0;
      for (const card of selected) {
        const response = await printApi.addToQueue({
          type: 'qsl_label',
          qsl_id: card.qsl_id,
          layout: direction === 'TC' ? 1 : 2,
          log_ids: card.log_ids || [],
          qsl_message: qslMessage,
        });
        if (response.success) count++;
      }
      message.success(`已将 ${count} 张卡片加入打印队列`);
      setSelectedCardKeys([]);
    } catch (error) {
      message.error(error.response?.data?.error || error.message || '批量加入打印队列失败');
    } finally {
      setBatchPrinting(false);
    }
  };

  const handleReassign = async (record) => {
    try {
      const response = await qslApi.reassign({ qsl_id: record.qsl_id, direction: record.direction });
      const newIds = (response.data || []).map((item) => item.qsl_id).filter(Boolean);
      message.success(`已重新分配编号：${newIds.join('、') || '完成'}`);
      setDetailModal({ open: false, loading: false, card: null, logs: [] });
      setSelectedCardKeys([]);
      await fetchAllCards();
    } catch (error) {
      message.error(error.response?.data?.error || error.message || '重新分配编号失败');
    }
  };

  const handleBatchInventory = async () => {
    const selected = allCards.filter((card) => selectedCardKeys.includes(card.qsl_id));
    if (selected.length === 0) {
      message.warning('请先选择卡片');
      return;
    }
    const directions = new Set(selected.map((card) => card.direction));
    if (directions.size !== 1) {
      message.warning('批量出入库只能选择同一方向的卡片');
      return;
    }
    const direction = selected[0].direction;
    const action = direction === 'TC' ? '出库' : '入库';
    Modal.confirm({
      title: `确认批量${action}`,
      content: `即将处理 ${selected.length} 张${direction === 'TC' ? '发出' : '收到'}卡片。已完成的卡片会跳过，待处理卡片将统一记录为当前 UTC 时间。`,
      okText: `确认${action}`,
      cancelText: '取消',
      onOk: async () => {
        setBatchProcessing(true);
        try {
          const response = await qslApi.batchProcess(selected.map((card) => card.qsl_id));
          const data = response.data || {};
          message.success(response.message || `批量${action}完成：${(data.updated_qsl_ids || []).length} 张`);
          setSelectedCardKeys([]);
          await fetchAllCards();
        } catch (error) {
          message.error(error.response?.data?.error || error.message || `批量${action}失败`);
        } finally {
          setBatchProcessing(false);
        }
      },
    });
  };

  const handleRepairCreatedAt = async () => {
    const selected = allCards.filter((card) => selectedCardKeys.includes(card.qsl_id));
    if (selected.length === 0) {
      message.warning('请先选择需要修正创建时间的卡片');
      return;
    }
    const directions = new Set(selected.map((card) => card.direction));
    if (directions.size !== 1) {
      message.warning('创建时间修正只能选择同一方向的发卡或收卡编号');
      return;
    }
    const direction = selected[0].direction;
    const directionText = direction === 'TC' ? '发卡' : '收卡';
    Modal.confirm({
      title: '批量修正 QSL 编号创建时间',
      content: `即将修正 ${selected.length} 张${directionText}编号。系统会将每张卡片的创建时间直接校正为该卡片当前记录的更新时间（UTC），不生成新的时间，也不会修改更新时间。此操作只修改创建时间，不改变编号、关联日志、出入库状态及出入库时间。`,
      okText: '确认修正',
      cancelText: '取消',
      onOk: async () => {
        setBatchProcessing(true);
        try {
          const response = await qslApi.repairCreatedAt(selected.map((card) => card.qsl_id));
          const data = response.data || {};
          message.success(response.message || `已修正 ${data.count || selected.length} 张卡片的创建时间`);
          setSelectedCardKeys([]);
          await fetchAllCards();
        } catch (error) {
          message.error(error.response?.data?.error || error.message || '批量修正创建时间失败');
        } finally {
          setBatchProcessing(false);
        }
      },
    });
  };

  const showCardDetails = async (record) => {
    setDetailModal({ open: true, loading: true, card: record, logs: [] });
    try {
      const response = await qslApi.getDetail(record.qsl_id);
      if (!response.success) throw new Error('获取卡片关联日志失败');
      setDetailModal({
        open: true,
        loading: false,
        card: response.data,
        logs: Array.isArray(response.data?.logs) ? response.data.logs : [],
      });
    } catch (error) {
      message.error(error.response?.data?.error || error.message || '获取卡片详情失败');
      setDetailModal((current) => ({ ...current, loading: false }));
    }
  };

  const detailLogGroups = (() => {
    const groups = new Map();
    for (const log of detailModal.logs || []) {
      const callsign = String(log.station_callsign || '').trim().toUpperCase() || '(空呼号)';
      if (!groups.has(callsign)) groups.set(callsign, []);
      groups.get(callsign).push(log);
    }
    return [...groups.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([callsign, groupLogs]) => ({
        callsign,
        logs: groupLogs.sort((left, right) =>
          `${left.qso_date || ''}${left.time_on || ''}`.localeCompare(`${right.qso_date || ''}${right.time_on || ''}`)
        ),
      }));
  })();

  const detailLogColumns = [
    { title: '日志ID', dataIndex: 'id', key: 'id', width: 76 },
    { title: '我方呼号', dataIndex: 'my_callsign', key: 'my_callsign', width: 110 },
    { title: '日期', dataIndex: 'qso_date', key: 'qso_date', width: 100 },
    { title: 'UTC', dataIndex: 'time_on', key: 'time_on', width: 76 },
    { title: 'TX波段', dataIndex: 'band', key: 'band', width: 72 },
    { title: 'TX频率', dataIndex: 'freq', key: 'freq', width: 96 },
    { title: 'RX波段', dataIndex: 'band_rx', key: 'band_rx', width: 72, render: (value) => value || '-' },
    { title: 'RX频率', dataIndex: 'freq_rx', key: 'freq_rx', width: 96, render: (value) => value ?? '-' },
    { title: '卫星', dataIndex: 'sat_name', key: 'sat_name', width: 100, render: (value) => value || '-' },
    { title: '模式', dataIndex: 'mode', key: 'mode', width: 84 },
    { title: '备注', dataIndex: 'comment', key: 'comment', ellipsis: true },
  ];

  const columns = [
    {
      title: 'QSL卡号',
      dataIndex: 'qsl_id',
      key: 'qsl_id',
      width: 150,
      render: (text) => <Text strong code>{text}</Text>,
    },
    {
      title: '方向',
      dataIndex: 'direction',
      key: 'direction',
      width: 100,
      render: (direction) => (
        <Tag color={direction === 'TC' ? 'blue' : 'green'}>
          {direction === 'TC' ? '发出' : '收到'}
        </Tag>
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 120,
      render: (status, record) => {
        const isTC = record.direction === 'TC';
        let text = status;
        let color = 'default';
        if (status === 'pending') {
          text = isTC ? '待出库' : '待入库';
          color = 'orange';
        } else if (status === 'out_stock') {
          text = '已发出';
          color = 'green';
        } else if (status === 'in_stock') {
          text = '已收到';
          color = 'blue';
        }
        return <Tag color={color}>{text}</Tag>;
      },
    },
    {
      title: '关联日志数',
      dataIndex: 'log_ids',
      key: 'log_count',
      width: 120,
      render: (log_ids) => log_ids?.length || 0,
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 180,
      render: (text) => formatDateTime(text) || '-',
    },
    {
      title: '操作',
      key: 'action',
      width: 330,
      fixed: 'right',
      render: (_, record) => (
        <Space size="small">
          <Tooltip title="查看详情">
            <Button
              type="link"
              size="small"
              icon={<InfoCircleOutlined />}
              onClick={() => showCardDetails(record)}
            >
              详情
            </Button>
          </Tooltip>
          <Tooltip title="打印标签">
            <Button
              type="link"
              size="small"
              icon={<PrinterOutlined />}
              onClick={() => handleReprint(record)}
            >
              打印
            </Button>
          </Tooltip>
          <Popconfirm
            title="确定重新分配此卡片的 QSL 编号吗？"
            description="将生成一个当前年份的新编号，保留关联日志和现有出入库状态。"
            onConfirm={() => handleReassign(record)}
            okText="重新分配"
            cancelText="取消"
          >
            <Button type="link" size="small" icon={<ReloadOutlined />}>
              重分配
            </Button>
          </Popconfirm>
          <Popconfirm
            title="确定要解绑此卡片吗？"
            description="解绑后卡片将回到未分配状态，关联的日志不会被删除"
            onConfirm={() => handleUnbind(record)}
            okText="确定"
            cancelText="取消"
          >
            <Button
              type="link"
              danger
              size="small"
              icon={<DisconnectOutlined />}
            >
              解绑
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const handleTableChange = (newPagination) => {
    setPagination(newPagination);
  };

  // 获取当前标签页的卡片
  const currentCards = getFilteredCards(allCards, activeTab);
  
  // 应用搜索过滤
  const filteredCards = searchText
    ? currentCards.filter(card =>
        matchesWildcard(card.qsl_id, searchText) ||
        card.log_ids?.some(id => matchesWildcard(id, searchText))
      )
    : currentCards;

  // 卡片列表已在客户端载入全部结果，范围可跨分页，但仅限当前标签及搜索结果。
  const handleSelectCardRange = () => {
    const range = expandContiguousSelection(filteredCards, selectedCardKeys, 'qsl_id');
    if (!range.ok) {
      message.warning(range.reason);
      return;
    }
    const rangeCards = filteredCards.filter((card) => range.keys.includes(card.qsl_id));
    if (new Set(rangeCards.map((card) => card.direction)).size !== 1) {
      message.warning('所选范围同时包含发卡和收卡编号，请调整首尾记录，使范围保持同一方向');
      return;
    }
    setSelectedCardKeys(range.keys);
    message.success(`已按当前表格顺序选择 ${range.count} 张卡片`);
  };

  const selectedCardsForBulk = allCards.filter((card) => selectedCardKeys.includes(card.qsl_id));
  const selectedDirections = new Set(selectedCardsForBulk.map((card) => card.direction));
  const batchInventorySelectionValid = selectedCardsForBulk.length > 0
    && selectedDirections.size === 1
    && selectedCardsForBulk.some((card) => card.status === 'pending')
    && selectedCardsForBulk.every((card) => card.status === 'pending' || card.status === (card.direction === 'TC' ? 'out_stock' : 'in_stock'));
  // 待处理卡片和已完成出入库的卡片均可多选加入打印队列。
  // 当前标签页保持单一方向，避免混合发出/收到布局。
  const canBatchPrint = ['pending_out', 'pending_in', 'out_stock', 'in_stock'].includes(activeTab);
  const rowSelection = {
    selectedRowKeys: selectedCardKeys,
    onChange: (keys, selectedRows) => {
      const directions = new Set(selectedRows.map((card) => card.direction));
      if (directions.size > 1) {
        const firstDirection = selectedRows[0]?.direction;
        const sameDirectionKeys = selectedRows
          .filter((card) => card.direction === firstDirection)
          .map((card) => card.qsl_id);
        message.warning('发卡（TC）和收卡（RC）不能同时选择，已保留先选方向的卡片');
        setSelectedCardKeys(sameDirectionKeys);
        return;
      }
      setSelectedCardKeys(keys);
    },
    getCheckboxProps: (record) => ({
      disabled: selectedCardsForBulk.length > 0
        && selectedDirections.size === 1
        && record.direction !== selectedCardsForBulk[0].direction,
    }),
    preserveSelectedRowKeys: true,
  };

  // 计算各标签的数量（基于所有卡片）
  const tabItems = [
    {
      key: 'all',
      label: `全部 (${allCards.length})`,
    },
    {
      key: 'pending_out',
      label: `待出库 (${allCards.filter(c => c.status === 'pending' && c.direction === 'TC').length})`,
    },
    {
      key: 'pending_in',
      label: `待入库 (${allCards.filter(c => c.status === 'pending' && c.direction === 'RC').length})`,
    },
    {
      key: 'out_stock',
      label: `已发出 (${allCards.filter(c => c.status === 'out_stock').length})`,
    },
    {
      key: 'in_stock',
      label: `已收到 (${allCards.filter(c => c.status === 'in_stock').length})`,
    },
  ];

  return (
    <div>
      <Title level={2}>卡片管理</Title>
      <Text type="secondary">
        查看和管理 QSL 卡片，支持重新分配编号、批量修正创建时间、批量出入库、打印及解绑
      </Text>

      <Card style={{ marginTop: 24 }}>
        <Tabs
          activeKey={activeTab}
          onChange={(key) => { setActiveTab(key); setSelectedCardKeys([]); }}
          items={tabItems}
          style={{ marginBottom: 16 }}
        />

        <Space style={{ marginBottom: 16 }}>
          <Input
            placeholder="搜索QSL卡号或日志ID"
            prefix={<SearchOutlined />}
            value={searchText}
            onChange={(e) => { setSearchText(e.target.value); setSelectedCardKeys([]); }}
            style={{ width: 300 }}
            allowClear
          />
          <Button
            icon={<ReloadOutlined />}
            onClick={fetchAllCards}
            loading={loading}
          >
            刷新
          </Button>
          <Tooltip title="先勾选当前筛选结果中范围的首尾两张卡片，再点击此按钮；将按表格当前顺序选中首尾之间的全部卡片，可跨分页。">
            <Button
              onClick={handleSelectCardRange}
              disabled={selectedCardKeys.length !== 2}
            >
              范围选择（首尾两条）
            </Button>
          </Tooltip>
          <Button
            icon={<ClockCircleOutlined />}
            onClick={handleRepairCreatedAt}
            loading={batchProcessing}
            disabled={selectedCardKeys.length === 0 || selectedDirections.size !== 1}
          >
            修正创建时间 ({selectedCardKeys.length})
          </Button>
          {canBatchPrint && (
            <Button
              type="primary"
              icon={<PrinterOutlined />}
              onClick={handleBatchPrint}
              loading={batchPrinting}
              disabled={selectedCardKeys.length === 0}
            >
              加入打印队列 ({selectedCardKeys.length})
            </Button>
          )}
          <Button
            type="primary"
            ghost
            icon={<CheckCircleOutlined />}
            onClick={handleBatchInventory}
            loading={batchProcessing}
            disabled={!batchInventorySelectionValid}
          >
            批量出库 / 入库 ({selectedCardKeys.length})
          </Button>
        </Space>

        <Table
          rowSelection={rowSelection}
          columns={columns}
          dataSource={filteredCards}
          rowKey="qsl_id"
          loading={loading}
          pagination={{
            ...pagination,
            showSizeChanger: true,
            showTotal: (total) => `当前标签页共 ${currentCards.length} 张卡片，搜索结果 ${total} 张`,
            pageSizeOptions: ['20', '50', '100', '200'],
          }}
          onChange={handleTableChange}
          scroll={{ x: 1280 }}
        />
      </Card>

      <Modal
        title={`卡片详情 - ${detailModal.card?.qsl_id || ''}`}
        open={detailModal.open}
        onCancel={() => setDetailModal({ open: false, loading: false, card: null, logs: [] })}
        footer={null}
        width={1120}
        destroyOnClose
      >
        {detailModal.card && (
          <Descriptions bordered size="small" column={2} style={{ marginBottom: 16 }}>
            <Descriptions.Item label="方向">
              {detailModal.card.direction === 'TC' ? '发出' : '收到'}
            </Descriptions.Item>
            <Descriptions.Item label="状态">
              <Tag color={
                detailModal.card.status === 'pending' ? 'orange' :
                detailModal.card.status === 'out_stock' ? 'green' : 'blue'
              }>
                {detailModal.card.status === 'pending'
                  ? (detailModal.card.direction === 'TC' ? '待出库' : '待入库')
                  : detailModal.card.status === 'out_stock' ? '已发出' : '已收到'}
              </Tag>
            </Descriptions.Item>
            <Descriptions.Item label="创建时间（UTC）">{formatDateTime(detailModal.card.created_at) || '-'}</Descriptions.Item>
            <Descriptions.Item label="更新时间（UTC）">{formatDateTime(detailModal.card.updated_at) || '-'}</Descriptions.Item>
            <Descriptions.Item label="关联日志数">{detailModal.logs.length}</Descriptions.Item>
            <Descriptions.Item label="QSL 编号">{detailModal.card.qsl_id}</Descriptions.Item>
          </Descriptions>
        )}

        <Divider orientation="left">关联日志，按对方呼号分组</Divider>
        {detailModal.loading ? (
          <div style={{ padding: 32, textAlign: 'center' }}>正在加载日志信息...</div>
        ) : detailLogGroups.length === 0 ? (
          <div style={{ padding: 24, textAlign: 'center', color: '#888' }}>该编号当前没有关联日志</div>
        ) : (
          detailLogGroups.map((group) => (
            <div key={group.callsign} style={{ marginBottom: 18 }}>
              <div style={{ marginBottom: 8, fontWeight: 600 }}>
                <Tag color="blue">{group.callsign}</Tag>
                <Text type="secondary">{group.logs.length} 条日志</Text>
              </div>
              <Table
                size="small"
                columns={detailLogColumns}
                dataSource={group.logs}
                rowKey="id"
                pagination={false}
                tableLayout="fixed"
                scroll={{ x: 1080 }}
              />
            </div>
          ))
        )}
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
    </div>
  );
};

export default CardManagement;
