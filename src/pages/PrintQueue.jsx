import React, { useEffect, useState } from 'react';
import {
  Table,
  Button,
  Space,
  Card,
  message,
  Tag,
  Popconfirm,
  Typography,
  Modal,
  Select,
  Checkbox,
} from 'antd';
import {
  DeleteOutlined,
  PrinterOutlined,
  ClearOutlined,
  ReloadOutlined,
  MergeCellsOutlined,
} from '@ant-design/icons';
import { printApi } from '../api';
import { formatDateTime } from '../utils/formatters';
import { printHtmlInCurrentPage } from '../utils/printFrame';

const { Title, Text } = Typography;

const PrintQueue = () => {
  const [queue, setQueue] = useState([]);
  const [loading, setLoading] = useState(false);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [selectedType, setSelectedType] = useState(null); // 限制同一次批量打印的任务类型
  const [filterType, setFilterType] = useState('all');
  const [printSelectionModal, setPrintSelectionModal] = useState({
    open: false,
    items: [],
    selectedByQueueId: {},
  });
  const [printSelectionLoading, setPrintSelectionLoading] = useState(false);

  const getQueueCategory = (item) => {
    if (item.type === 'address_label') return 'address_label';
    return Number(item.layout) === 1 ? 'qsl_tc' : 'qsl_rc';
  };

  const getQueueCategoryLabel = (item) => ({
    qsl_tc: '发卡标签',
    qsl_rc: '收卡标签',
    address_label: '地址标签',
  }[getQueueCategory(item)] || '未知任务');

  const getQueueCallsigns = (item) => [...new Set(
    (item.logs || []).map((log) => String(log.station_callsign || '').trim().toUpperCase() || '(空呼号)')
  )].sort((left, right) => left.localeCompare(right));

  const openPrintCallsignSelection = (items) => {
    const qslItems = items.filter((item) => item.type === 'qsl_label');
    const selectedByQueueId = Object.fromEntries(
      qslItems.map((item) => [String(item.id), getQueueCallsigns(item)])
    );
    setPrintSelectionModal({ open: true, items: qslItems, selectedByQueueId });
  };

  const updatePrintCallsignSelection = (queueId, callsigns) => {
    setPrintSelectionModal((current) => ({
      ...current,
      selectedByQueueId: {
        ...current.selectedByQueueId,
        [String(queueId)]: callsigns,
      },
    }));
  };

  useEffect(() => {
    fetchQueue();
  }, []);

  const fetchQueue = async () => {
    try {
      setLoading(true);
      const response = await printApi.getQueue();
      if (response.success) {
        setQueue(response.data);
      }
    } catch (error) {
      message.error('获取打印队列失败');
      console.error('Fetch queue error:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleGenerate = async (queueId) => {
    // 数据已经准备好，直接可以打印
    message.info('数据已准备就绪，可以直接打印');
  };

  const handleBatchGenerate = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要生成的项目');
      return;
    }

    Modal.confirm({
      title: '批量准备',
      content: `确定要准备选中的 ${selectedRowKeys.length} 个任务吗？`,
      okText: '确定',
      cancelText: '取消',
      onOk: async () => {
        try {
          const response = await printApi.generateBatch(selectedRowKeys);
          if (response.success) {
            message.success(`成功准备 ${response.data.length} 个打印任务`);
            setSelectedRowKeys([]);
            fetchQueue();
          }
        } catch (error) {
          message.error('批量准备失败');
        }
      },
    });
  };

  const handleMergeAndPrint = async () => {
    if (selectedRowKeys.length === 0) {
      message.warning('请先选择要合并打印的项目');
      return;
    }

    const selectedItems = queue.filter((item) => selectedRowKeys.includes(item.id));
    const category = selectedItems[0] ? getQueueCategory(selectedItems[0]) : null;
    if (selectedItems.some((item) => getQueueCategory(item) !== category)) {
      message.warning('合并打印时请只选择一种任务类型。批量移除支持跨类型多选。');
      return;
    }

    if (selectedItems.every((item) => item.type === 'qsl_label')) {
      openPrintCallsignSelection(selectedItems);
      return;
    }

    const typeDisplayName = '地址标签';
    Modal.confirm({
      title: `合并打印${typeDisplayName}`,
      content: `确定要将选中的 ${selectedItems.length} 个${typeDisplayName}合并打印吗？`,
      okText: '确定',
      cancelText: '取消',
      onOk: () => {
        void startBatchPrint(selectedItems, null, `${typeDisplayName}合并打印`).catch((error) => {
          message.error(`合并打印失败: ${error.message}`);
        });
      },
    });
  };

  const generateSimpleHTML = (queueItem) => {
    const { qsl_id, logs, layout } = queueItem;
    const firstLog = logs?.[0] || {};
    const toRadio = firstLog.station_callsign || 'N/A';
    
    // 使用完整的打印服务生成HTML
    if (layout === 1) {
      // Layout 1: 6x6网格 + QR码
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>QSL Label Layout 1 - ${qsl_id}</title>
          <style>
            @page {
              size: 70mm 50mm;
              margin: 0;
            }
            
            * {
              box-sizing: border-box;
            }

            body {
              margin: 0;
              padding: 0;
              font-family: Arial, sans-serif;
              width: 70mm;
              height: 50mm;
              overflow: hidden;
            }

            .grid-container {
              display: grid;
              grid-template-columns: repeat(6, 1fr);
              grid-template-rows: repeat(6, 1fr);
              width: 70mm;
              height: 50mm;
              gap: 0;
              position: relative;
            }

            .grid-cell {
              display: flex;
              align-items: center;
              justify-content: center;
              text-align: center;
              font-size: 6pt;
              line-height: 1;
              padding: 0.5mm;
              position: relative;
            }

            .header-cell {
              font-size: 10pt;
              font-weight: bold;
              justify-content: flex-start;
              padding-left: 2mm;
              align-items: flex-end;
              padding-bottom: 2.5mm;
            }

            .to-radio-label {
              font-size: 14pt;
              margin-right: 2mm;
            }

            .callsign {
              font-size: 10pt;
            }

            .pse-qsl {
              font-size: 7pt;
              font-weight: bold;
            }

            .column-header {
              font-size: 7pt;
              font-weight: bold;
              border-bottom: 0.5pt solid #000;
            }

            .qso-data {
              font-size: 6pt;
            }

            .qr-area {
              display: flex;
              align-items: center;
              justify-content: center;
              padding: 2mm;
            }

            .qr-placeholder {
              width: 10mm;
              height: 10mm;
              background-color: #000;
              color: #fff;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 4pt;
              text-align: center;
            }

            @media print {
              body {
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
            }
          </style>
        </head>
        <body>
          <div class="grid-container">
            <!-- Header -->
            <div class="grid-cell header-cell" style="grid-column: 1 / 5; grid-row: 1;">
              <span class="to-radio-label">To Radio:</span>
              <span class="callsign">${toRadio}</span>
            </div>
            <div class="grid-cell pse-qsl" style="grid-column: 5; grid-row: 1;">
              PSE QSL TNX
            </div>

            <!-- Column Headers -->
            <div class="grid-cell column-header" style="grid-column: 1; grid-row: 2;">Date</div>
            <div class="grid-cell column-header" style="grid-column: 2; grid-row: 2;">UTC</div>
            <div class="grid-cell column-header" style="grid-column: 3; grid-row: 2;">RST</div>
            <div class="grid-cell column-header" style="grid-column: 4; grid-row: 2;">MHz</div>
            <div class="grid-cell column-header" style="grid-column: 5; grid-row: 2;">Mode</div>

            <!-- QSO Data (simplified for preview) -->
            ${logs?.slice(0, 4).map((log, i) => {
              const gridRow = i + 3;
              let formattedDate = log.qso_date || '';
              if (formattedDate.length === 8) {
                const day = formattedDate.slice(6, 8);
                const month = formattedDate.slice(4, 6);
                const year = formattedDate.slice(0, 4);
                formattedDate = `${year}.${month}.${day}`;
              }
              
              return `
                <div class="grid-cell qso-data" style="grid-column: 1; grid-row: ${gridRow};">${formattedDate}</div>
                <div class="grid-cell qso-data" style="grid-column: 2; grid-row: ${gridRow};">${(log.time_on || '').toString().slice(0, 4)}</div>
                <div class="grid-cell qso-data" style="grid-column: 3; grid-row: ${gridRow};">${log.rst_rcvd || ''}</div>
                <div class="grid-cell qso-data" style="grid-column: 4; grid-row: ${gridRow};">${log.freq || ''}</div>
                <div class="grid-cell qso-data" style="grid-column: 5; grid-row: ${gridRow};">${log.mode || ''}</div>
              `;
            }).join('')}

            <!-- QR Code Area -->
            <div class="qr-area" style="grid-column: 6; grid-row: 2 / 6;">
              <div class="qr-placeholder">QR<br>${qsl_id}</div>
            </div>
          </div>
        </body>
        </html>
      `;
    } else {
      // Layout 2: 单页二维码
      return `
        <!DOCTYPE html>
        <html>
        <head>
          <meta charset="UTF-8">
          <title>QSL Label Layout 2 - ${qsl_id}</title>
          <style>
            @page {
              size: 70mm 50mm;
              margin: 0;
            }
            
            * {
              box-sizing: border-box;
            }

            body {
              margin: 0;
              padding: 0;
              font-family: Arial, sans-serif;
              width: 70mm;
              height: 50mm;
              display: flex;
              align-items: center;
              justify-content: center;
              overflow: hidden;
            }

            .qr-container {
              display: flex;
              flex-direction: column;
              align-items: center;
              justify-content: center;
              text-align: center;
              transform: translateY(5mm);
            }

            .qr-placeholder {
              width: 35mm;
              height: 35mm;
              background-color: #000;
              color: #fff;
              display: flex;
              align-items: center;
              justify-content: center;
              font-size: 8pt;
              text-align: center;
              margin-bottom: 5mm;
            }

            .qsl-id {
              font-size: 12pt;
              font-weight: bold;
              color: #000;
            }

            @media print {
              body {
                -webkit-print-color-adjust: exact;
                print-color-adjust: exact;
              }
            }
          </style>
        </head>
        <body>
          <div class="qr-container">
            <div class="qr-placeholder">QR CODE<br>${qsl_id}</div>
            <div class="qsl-id">${qsl_id}</div>
          </div>
        </body>
        </html>
      `;
    }
  };

  const askPrintSuccessAndRemove = (queueIds, taskDescription = '打印任务', selectedByQueueId = null) => {
    const ids = [...new Set(queueIds.map((id) => Number(id)).filter((id) => Number.isSafeInteger(id) && id > 0))];
    if (ids.length === 0) return;

    Modal.confirm({
      title: '确认打印结果',
      content: selectedByQueueId
        ? `浏览器打印界面已关闭。本次${taskDescription}中勾选的呼号是否已经成功输出？确认后只移除已打印的呼号，未勾选的呼号会继续保留在打印队列。未成功或无法确认时，请选择保留任务。`
        : `浏览器打印界面已关闭。本次${taskDescription}是否已经全部成功输出？确认后将自动从打印队列移除 ${ids.length} 项任务。未成功或无法确认时，请选择保留任务。`,
      okText: '已成功打印，移除任务',
      cancelText: '未成功，保留任务',
      onOk: async () => {
        try {
          let response;
          if (selectedByQueueId) {
            const result = await fetch('/api/print/queue/complete-callsigns', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ selected_callsigns_by_queue: selectedByQueueId }),
            });
            response = await result.json();
            if (!result.ok && response?.success !== true) {
              throw new Error(response?.error || `${result.status}: ${result.statusText}`);
            }
            const removedCount = response.data?.removed_count ?? 0;
            const updatedCount = response.data?.updated_count ?? 0;
            message.success(`已确认打印所选呼号：${removedCount} 项任务已完成，${updatedCount} 项任务保留未打印呼号`);
          } else {
            response = ids.length === 1
              ? await printApi.removeFromQueue(ids[0])
              : await printApi.batchRemoveFromQueue(ids);
            if (!response?.success) {
              throw new Error(response?.error || '服务器未能移除打印任务');
            }
            const removedCount = ids.length === 1
              ? 1
              : (response.data?.removed_count ?? ids.length);
            message.success(`已自动移除 ${removedCount} 项已打印任务`);
          }
          setSelectedRowKeys((current) => current.filter((id) => !ids.includes(Number(id))));
          setSelectedType(null);
          await fetchQueue();
        } catch (error) {
          message.error(`打印任务移除失败，任务仍可能保留在队列中：${error.message}`);
          throw error;
        }
      },
      onCancel: () => message.info('已保留打印任务，可稍后重新打印'),
    });
  };

  const startSingleQslPrint = async (item, selectedCallsigns) => {
    const response = await fetch(`/api/print/html/selected/${item.id}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ selected_callsigns: selectedCallsigns }),
    });
    if (!response.ok) {
      let detail = `${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        detail = errorData.error || detail;
      } catch (_) {
        // Keep the HTTP status as the fallback error message.
      }
      throw new Error(detail);
    }
    const htmlContent = await response.text();
    await printHtmlInCurrentPage(htmlContent, { title: `QSL 标签 ${item.qsl_id}` });
    askPrintSuccessAndRemove([item.id], `QSL 编号 ${item.qsl_id}`, { [String(item.id)]: selectedCallsigns });
  };

  const startBatchPrint = async (items, selectedByQueueId = null, taskDescription = '合并打印') => {
    const queueIds = items.map((item) => item.id);
    const body = { queue_ids: queueIds };
    if (selectedByQueueId) body.selected_callsigns_by_queue = selectedByQueueId;

    const response = await fetch('/api/print/html/batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      let detail = `${response.status}: ${response.statusText}`;
      try {
        const errorData = await response.json();
        detail = errorData.error || detail;
      } catch (_) {
        // Keep the HTTP status as the fallback error message.
      }
      throw new Error(detail);
    }

    const htmlContent = await response.text();
    await printHtmlInCurrentPage(htmlContent, { title: taskDescription });
    askPrintSuccessAndRemove(queueIds, taskDescription, selectedByQueueId);
  };

  const handleConfirmCallsignPrint = async () => {
    const selectedItems = printSelectionModal.items.filter((item) =>
      (printSelectionModal.selectedByQueueId[String(item.id)] || []).length > 0
    );
    if (selectedItems.length === 0) {
      message.warning('请至少为一张卡片选择一个呼号');
      return;
    }

    setPrintSelectionLoading(true);
    try {
      const selectedByQueueId = Object.fromEntries(
        selectedItems.map((item) => [String(item.id), printSelectionModal.selectedByQueueId[String(item.id)] || []])
      );
      const description = selectedItems.length === 1
        ? `QSL 编号 ${selectedItems[0].qsl_id} 打印`
        : `QSL 编号合并打印（${selectedItems.length} 张）`;

      setPrintSelectionModal((current) => ({ ...current, open: false }));
      if (selectedItems.length === 1) {
        await startSingleQslPrint(selectedItems[0], selectedByQueueId[String(selectedItems[0].id)]);
      } else {
        await startBatchPrint(selectedItems, selectedByQueueId, description);
      }
    } catch (error) {
      console.error('Callsign-selected print error:', error);
      message.error(`打印失败: ${error.message}`);
    } finally {
      setPrintSelectionLoading(false);
    }
  };

  const handlePrint = async (record) => {
    if (record.type === 'qsl_label') {
      openPrintCallsignSelection([record]);
      return;
    }

    try {
      const response = await fetch(`/api/print/html/${record.id}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
      const htmlContent = await response.text();
      await printHtmlInCurrentPage(htmlContent, { title: `地址标签 ${record.id}` });
      askPrintSuccessAndRemove([record.id], '地址标签');
    } catch (error) {
      console.error('Print error:', error);
      message.error(`打印失败: ${error.message}`);
    }
  };

  const handleRemove = async (id) => {
    try {
      const response = await printApi.removeFromQueue(id);
      if (response.success) {
        message.success('已从队列移除');
        fetchQueue();
      }
    } catch (error) {
      message.error('移除失败');
    }
  };

  const handleBatchRemove = async () => {
    if (selectedRowKeys.length === 0) return;
    Modal.confirm({
      title: '批量移除打印任务',
      content: `确定从打印队列移除选中的 ${selectedRowKeys.length} 项吗？`,
      okText: '移除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        try {
          const response = await printApi.batchRemoveFromQueue(selectedRowKeys);
          if (response.success) {
            message.success(`已移除 ${response.data?.removed_count ?? selectedRowKeys.length} 项`);
            setSelectedRowKeys([]);
            setSelectedType(null);
            fetchQueue();
          }
        } catch (error) {
          message.error(error.response?.data?.error || error.message || '批量移除失败');
        }
      },
    });
  };

  const handleClearQueue = async () => {
    try {
      const response = await printApi.clearQueue();
      if (response.success) {
        message.success('队列已清空');
        setSelectedRowKeys([]);
        fetchQueue();
      }
    } catch (error) {
      message.error('清空失败');
    }
  };

  const columns = [
    {
      title: '类型',
      dataIndex: 'type',
      key: 'type',
      width: 120,
      render: (_, record) => {
        const category = getQueueCategory(record);
        const color = category === 'qsl_tc' ? 'blue' : category === 'qsl_rc' ? 'purple' : 'green';
        return <Tag color={color}>{getQueueCategoryLabel(record)}</Tag>;
      },
    },
    {
      title: 'QSL ID',
      dataIndex: 'qsl_id',
      key: 'qsl_id',
      width: 150,
      render: (text) => text || '-',
    },
    {
      title: '呼号/姓名',
      key: 'callsign_name',
      width: 240,
      render: (_, record) => {
        if (record.type === 'qsl_label') {
          const callsigns = getQueueCallsigns(record);
          if (callsigns.length === 0) return '-';
          return (
            <Space size={[0, 4]} wrap>
              {callsigns.map((callsign) => <Tag key={callsign}>{callsign}</Tag>)}
            </Space>
          );
        } else if (record.type === 'address_label') {
          // 地址标签：显示收信/发信人姓名
          const addressData = record.sender || record.receiver;
          const name = addressData?.name || '-';
          const type = record.sender ? '发信' : '收信';
          return `${name} (${type})`;
        }
        return '-';
      },
    },
    {
      title: '布局',
      dataIndex: 'layout',
      key: 'layout',
      width: 100,
      render: (layout) => {
        if (!layout) return '-';
        return layout === 1 ? 'Layout 1 (TC)' : 'Layout 2 (RC)';
      },
    },
    {
      title: '日志数量',
      key: 'log_count',
      width: 100,
      render: (_, record) => {
        if (record.type === 'qsl_label') {
          // QSL标签：显示实际日志数量
          return record.logs ? record.logs.length : 0;
        } else {
          // 地址标签：不显示日志数量
          return '-';
        }
      },
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 100,
      render: (status) => (
        <Tag color={status === 'ready' ? 'success' : 'default'}>
          {status === 'ready' ? '就绪' : '准备中'}
        </Tag>
      ),
    },
    {
      title: '创建时间',
      dataIndex: 'created_at',
      key: 'created_at',
      width: 180,
      render: (text) => formatDateTime(text),
    },
    {
      title: '操作',
      key: 'action',
      width: 200,
      fixed: 'right',
      render: (_, record) => (
        <Space size="small">
          <Button
            type="link"
            size="small"
            icon={<PrinterOutlined />}
            onClick={() => handlePrint(record)}
          >
            打印
          </Button>
          <Popconfirm
            title="确定移除吗？"
            onConfirm={() => handleRemove(record.id)}
            okText="确定"
            cancelText="取消"
          >
            <Button type="link" size="small" danger icon={<DeleteOutlined />}>
              移除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  const rowSelection = {
    selectedRowKeys,
    onChange: (newSelectedRowKeys) => {
      setSelectedRowKeys(newSelectedRowKeys);
      const selectedItems = queue.filter((item) => newSelectedRowKeys.includes(item.id));
      const categories = [...new Set(selectedItems.map(getQueueCategory))];
      setSelectedType(categories.length === 1 ? categories[0] : categories.length > 1 ? 'mixed' : null);
    },
  };

  const filteredQueue = filterType === 'all'
    ? queue
    : queue.filter((item) => getQueueCategory(item) === filterType);
  const hasSelectedPrintCallsign = printSelectionModal.items.some((item) =>
    (printSelectionModal.selectedByQueueId[String(item.id)] || []).length > 0
  );

  return (
    <div>
      <Card
        title={
          <Space>
            <Title level={3} style={{ margin: 0 }}>
              打印队列
            </Title>
            <Text type="secondary">({filteredQueue.length} 项 / 共 {queue.length} 项)</Text>
          </Space>
        }
        extra={
          <Space>
            <Button icon={<ReloadOutlined />} onClick={fetchQueue}>
              刷新
            </Button>
            <Popconfirm
              title="确定清空队列吗？"
              description="这将删除队列中的所有项目"
              onConfirm={handleClearQueue}
              okText="确定"
              cancelText="取消"
            >
              <Button danger icon={<ClearOutlined />}>
                清空队列
              </Button>
            </Popconfirm>
          </Space>
        }
      >
        <Space style={{ marginBottom: 16 }} wrap>
          <Select
            value={filterType}
            style={{ width: 170 }}
            onChange={(value) => {
              setFilterType(value);
              setSelectedRowKeys([]);
              setSelectedType(null);
            }}
            options={[
              { value: 'all', label: '全部任务类型' },
              { value: 'qsl_tc', label: '发卡标签' },
              { value: 'qsl_rc', label: '收卡标签' },
              { value: 'address_label', label: '地址标签' },
            ]}
          />
          <Button
            danger
            icon={<DeleteOutlined />}
            onClick={handleBatchRemove}
            disabled={selectedRowKeys.length === 0}
          >
            批量移除 ({selectedRowKeys.length})
          </Button>
          <Button
            type="primary"
            icon={<MergeCellsOutlined />}
            onClick={handleMergeAndPrint}
            disabled={selectedRowKeys.length === 0}
          >
            合并打印{selectedType === 'qsl_tc' ? '发卡标签' : selectedType === 'qsl_rc' ? '收卡标签' : selectedType === 'address_label' ? '地址标签' : ''} ({selectedRowKeys.length})
          </Button>
        </Space>

        <Table
          rowSelection={rowSelection}
          columns={columns}
          dataSource={filteredQueue}
          rowKey="id"
          loading={loading}
          pagination={{ pageSize: 20 }}
          scroll={{ x: 1000 }}
        />
      </Card>

      <Modal
        title="选择本次打印的呼号"
        open={printSelectionModal.open}
        onCancel={() => setPrintSelectionModal({ open: false, items: [], selectedByQueueId: {} })}
        onOk={handleConfirmCallsignPrint}
        confirmLoading={printSelectionLoading}
        okButtonProps={{ disabled: !hasSelectedPrintCallsign }}
        okText="确认打印"
        cancelText="取消"
        width={620}
        destroyOnClose
      >
        <Text type="secondary">
          每个 QSL 编号会按呼号分别生成标签。默认全选，可取消不需要打印的呼号。
        </Text>
        <div style={{ marginTop: 16, maxHeight: 460, overflowY: 'auto' }}>
          {printSelectionModal.items.map((item) => {
            const callsigns = getQueueCallsigns(item);
            return (
              <Card
                key={item.id}
                size="small"
                title={<Space><Text strong>{item.qsl_id}</Text><Tag color={item.layout === 1 ? 'blue' : 'purple'}>{item.layout === 1 ? '发卡' : '收卡'}</Tag></Space>}
                style={{ marginBottom: 12 }}
              >
                {callsigns.length > 0 ? (
                  <Checkbox.Group
                    style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px' }}
                    options={callsigns.map((callsign) => ({ label: callsign, value: callsign }))}
                    value={printSelectionModal.selectedByQueueId[String(item.id)] || []}
                    onChange={(values) => updatePrintCallsignSelection(item.id, values)}
                  />
                ) : (
                  <Text type="secondary">该编号没有可打印的呼号日志</Text>
                )}
              </Card>
            );
          })}
        </div>
        <Text type="secondary">未勾选任何呼号的卡片会保留在打印队列中。</Text>
      </Modal>
    </div>
  );
};

export default PrintQueue;
